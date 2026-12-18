"""Read questionnaire rows and patch answer cells in the original XLSX package."""

from contextlib import contextmanager
from io import BytesIO
import posixpath
import re
from urllib.parse import unquote, urlsplit
from zipfile import BadZipFile, ZIP_DEFLATED, ZIP_STORED, ZipFile

from lxml import etree
from openpyxl.utils.cell import column_index_from_string, get_column_letter, range_boundaries


MAX_UPLOAD = 5 * 1024 * 1024
MAX_UNPACKED = 64 * 1024 * 1024
MAX_QUESTIONS = 200
MAX_ROW = 1_048_576
MAX_COLUMN = 16_384
MAIN = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
OFFICE_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/"
PACKAGE_REL = "{http://schemas.openxmlformats.org/package/2006/relationships}"
CONTENT_TYPE = "{http://schemas.openxmlformats.org/package/2006/content-types}"
XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"
CELL_REF = re.compile(r"([A-Z]{1,3})([1-9][0-9]{0,6})")
QUESTION_HEADERS = {"question", "questions", "question text", "security question", "requirement",
                    "requirements", "control question", "control requirement", "prompt"}
ANSWER_HEADERS = {"answer", "answers", "response", "responses", "vendor response", "vendor answer",
                  "supplier response", "supplier answer", "company response"}
UNSAFE_PARTS = {"activex", "embeddings", "externallinks", "vbaproject.bin", "_xmlsignatures", "connections.xml"}
UNSAFE_RELATIONS = {"vbaproject", "oleobject", "package", "externallink", "connections",
                    "control", "attachedtemplate", "querytable"}


def _xml(data):
    parser = etree.XMLParser(load_dtd=False, resolve_entities=False, no_network=True, strip_cdata=False)
    root = etree.fromstring(data, parser)
    if root.getroottree().docinfo.doctype:
        raise ValueError("Workbook contains an XML document type")
    return root


def _target(owner, target):
    uri = urlsplit(target)
    if uri.scheme or uri.netloc or uri.query or uri.fragment:
        raise ValueError("Invalid workbook relationship")
    path = unquote(uri.path)
    if not path or "\\" in path:
        raise ValueError("Invalid workbook relationship")
    result = posixpath.normpath(posixpath.join(posixpath.dirname(owner), path)).lstrip("/")
    if result.startswith(("../", "_xmlsignatures/")) or result == "..":
        raise ValueError("Invalid workbook relationship")
    return result


def _relationships(root, owner):
    links = {}
    for relation in root.findall(f"{PACKAGE_REL}Relationship"):
        kind = relation.attrib["Type"]
        target = relation.attrib["Target"]
        if kind.rsplit("/", 1)[-1].lower() in UNSAFE_RELATIONS:
            raise ValueError("Workbook contains an unsafe relationship")
        if relation.get("TargetMode", "Internal") != "Internal":
            if kind == OFFICE_REL + "hyperlink" and urlsplit(target).scheme in {"https", "http", "mailto"}:
                continue
            raise ValueError("Workbook contains an unsafe external relationship")
        identifier = relation.attrib["Id"]
        if identifier in links:
            raise ValueError("Workbook contains duplicate relationship IDs")
        links[identifier] = (kind, _target(owner, target))
    return links


@contextmanager
def _open_package(data):
    if not isinstance(data, bytes) or not 0 < len(data) <= MAX_UPLOAD:
        raise ValueError("Upload an XLSX file of at most 5 MiB")
    try:
        with ZipFile(BytesIO(data)) as archive:
            parts = archive.infolist()
            if len(parts) > 4096 or sum(part.file_size for part in parts) > MAX_UNPACKED:
                raise ValueError("Workbook package is too large after decompression")
            names = set()
            for part in parts:
                path = part.orig_filename
                components = path.rstrip("/").lower().split("/")
                if (path != part.filename or path.startswith("/") or "\\" in path or ":" in path
                        or any(item in {"", ".", ".."} for item in components)
                        or UNSAFE_PARTS.intersection(components) or path.lower() in names
                        or part.flag_bits & 1 or part.compress_type not in {ZIP_DEFLATED, ZIP_STORED}):
                    raise ValueError("Workbook contains an unsafe package entry")
                names.add(path.lower())

            relationships = {}
            for part in parts:
                path = part.filename
                if path.lower().endswith((".xml", ".rels", ".vml")):
                    root = _xml(archive.read(part))
                    if path.endswith(".rels"):
                        folder, filename = posixpath.split(path)
                        owner = "" if path == "_rels/.rels" else posixpath.join(
                            posixpath.dirname(folder), filename.removesuffix(".rels")
                        )
                        relationships[owner] = _relationships(root, owner)

            content_types = _xml(archive.read("[Content_Types].xml"))
            workbook_paths = [
                target for kind, target in relationships[""].values()
                if kind == OFFICE_REL + "officeDocument"
            ]
            if len(workbook_paths) != 1:
                raise ValueError("Invalid workbook package")
            workbook_path = workbook_paths[0]
            if not any(override.get("PartName") == f"/{workbook_path}"
                       and override.get("ContentType") == XLSX_TYPE
                       for override in content_types.findall(f"{CONTENT_TYPE}Override")):
                raise ValueError("Only regular XLSX workbooks are supported")
            workbook = _xml(archive.read(workbook_path))
            if workbook.tag != f"{MAIN}workbook":
                raise ValueError("Workbook uses an unsupported spreadsheet format")
            workbook_links = relationships[workbook_path]
            sheets = {}
            for sheet in workbook.findall(f"{MAIN}sheets/{MAIN}sheet"):
                kind, path = workbook_links[sheet.attrib[f"{{{OFFICE_REL.rstrip('/')}}}id"]]
                if kind == OFFICE_REL + "worksheet" and sheet.attrib["name"] not in sheets:
                    sheets[sheet.attrib["name"]] = path
            if not sheets:
                raise ValueError("Workbook has no worksheets")
            shared = next((path for kind, path in workbook_links.values()
                           if kind == OFFICE_REL + "sharedStrings"), None)
            strings = [_rich_text(item) for item in _xml(archive.read(shared)).findall(f"{MAIN}si")] if shared else []
            yield archive, sheets, strings
    except (BadZipFile, etree.XMLSyntaxError, KeyError, TypeError, IndexError, RuntimeError,
            NotImplementedError, OverflowError, OSError) as exc:
        raise ValueError("Invalid or unsupported XLSX workbook") from exc


def _rich_text(element):
    if element is None:
        return ""
    return "".join(
        text.text or "" for text in (
            element.findall(f"{MAIN}t") + element.findall(f"{MAIN}r/{MAIN}t")
        )
    )


def _cell_text(cell, strings):
    if cell is None:
        return ""
    value = cell.findtext(f"{MAIN}v", "")
    kind = cell.get("t")
    if kind == "inlineStr":
        return _rich_text(cell.find(f"{MAIN}is"))
    if kind == "s":
        index = int(value)
        if index < 0 or index >= len(strings):
            raise ValueError("Invalid shared string in workbook")
        return strings[index]
    if kind == "b":
        return "TRUE" if value == "1" else "FALSE"
    return value


def _sheet(archive, sheets, name):
    if name not in sheets:
        raise ValueError("Choose an available worksheet")
    root = _xml(archive.read(sheets[name]))
    if root.tag != f"{MAIN}worksheet" or root.find(f"{MAIN}sheetData") is None:
        raise ValueError("Invalid worksheet")
    return root


def _column(text):
    if not isinstance(text, str) or not re.fullmatch(r"[A-Za-z]{1,3}", text):
        raise ValueError("Use Excel column letters A through XFD")
    number = column_index_from_string(text)
    if number > MAX_COLUMN:
        raise ValueError("Use Excel column letters A through XFD")
    return number


def _row_number(row):
    if type(row) is not int or not 1 <= row <= MAX_ROW:
        raise ValueError("Use an Excel row number from 1 through 1048576")
    return row


def _rows(root):
    previous_row = 0
    for row in root.findall(f"{MAIN}sheetData/{MAIN}row"):
        number = _row_number(int(row.get("r", previous_row + 1)))
        if number <= previous_row:
            raise ValueError("Invalid worksheet row order")
        previous_row = number
        cells = {}
        previous_col = 0
        for cell in row.findall(f"{MAIN}c"):
            coordinate = cell.get("r")
            column = previous_col + 1
            if coordinate is not None:
                match = CELL_REF.fullmatch(coordinate)
                if match is None or int(match[2]) != number:
                    raise ValueError("Invalid worksheet cell coordinate")
                column = _column(match[1])
            if not previous_col < column <= MAX_COLUMN:
                raise ValueError("Invalid worksheet cell order")
            previous_col = column
            cells[column] = cell
        yield number, row, cells


def inspect_book(data: bytes) -> list[dict]:
    """List worksheets with a bounded preview and suggested mapping."""
    with _open_package(data) as (archive, sheets, strings):
        result = []
        for name in sheets:
            preview = []
            question, answer, start = 1, 2, 1
            detected_question = False
            detected_pair = False
            for number, _, cells in _rows(_sheet(archive, sheets, name)):
                if number > 30 or (detected_pair and number > 10):
                    break
                values = {column: _cell_text(cell, strings) for column, cell in cells.items()}
                if number <= 10:
                    preview.extend([] for _ in range(number - len(preview) - 1))
                    preview.append([values.get(c, "")[:500] for c in range(1, min(max(values, default=0), 12) + 1)])
                if detected_pair:
                    continue
                headers = {value.strip().casefold().rstrip("?:"): column for column, value in values.items()}
                q = next((column for header, column in headers.items() if header in QUESTION_HEADERS), None)
                a = next((column for header, column in headers.items() if header in ANSWER_HEADERS), None)
                if q and (not detected_question or a):
                    question, answer, start = q, a or (q + 1 if q < MAX_COLUMN else q - 1), number + 1
                    detected_question = True
                    detected_pair = a is not None
            result.append({
                "name": name, "preview": preview, "question_col": get_column_letter(question),
                "answer_col": get_column_letter(answer), "start_row": start,
            })
        return result


def _range(ref):
    left, top, right, bottom = range_boundaries(ref)
    if not all((left, top, right, bottom)) or not (left <= right <= MAX_COLUMN and top <= bottom <= MAX_ROW):
        raise ValueError("Invalid worksheet range")
    return left, top, right, bottom


def _protected_ranges(root):
    for merged in root.findall(f"{MAIN}mergeCells/{MAIN}mergeCell"):
        yield _range(merged.attrib["ref"]), "merged"
    for formula in root.findall(f"{MAIN}sheetData/{MAIN}row/{MAIN}c/{MAIN}f"):
        if formula.get("ref"):
            yield _range(formula.attrib["ref"]), "formula"


def _check_target(cell, row, column, ranges):
    coordinate = f"{get_column_letter(column)}{row}"
    if cell is not None and cell.find(f"{MAIN}f") is not None:
        raise ValueError(f"Answer cell {coordinate} contains a formula")
    for (left, top, right, bottom), kind in ranges:
        if left <= column <= right and top <= row <= bottom:
            raise ValueError(f"Answer cell {coordinate} is in a {kind} range")


def extract_rows(data: bytes, sheet: str, question_col: str, answer_col: str, start_row: int) -> list[dict]:
    """Extract mapped, nonblank question rows with their existing answers."""
    question, answer = _column(question_col), _column(answer_col)
    _row_number(start_row)
    if question == answer:
        raise ValueError("Choose different question and answer columns")
    with _open_package(data) as (archive, sheets, strings):
        root = _sheet(archive, sheets, sheet)
        ranges = list(_protected_ranges(root))
        result = []
        for number, _, cells in _rows(root):
            if number < start_row:
                continue
            text = _cell_text(cells.get(question), strings).strip()
            if not text:
                continue
            _check_target(cells.get(answer), number, answer, ranges)
            result.append({"row": number, "question": text, "answer": _cell_text(cells.get(answer), strings)})
            if len(result) > MAX_QUESTIONS:
                raise ValueError("A questionnaire can contain at most 200 questions")
        if not result:
            raise ValueError("No questions found in the selected mapping")
        if root.find(f"{MAIN}sheetProtection") is not None:
            raise ValueError("Choose an unprotected worksheet")
        return result


def _write_text(row, cells, number, column, text):
    cell = cells.get(column)
    if cell is None:
        cell = etree.Element(f"{MAIN}c", r=f"{get_column_letter(column)}{number}")
        successor = next((entry for col, entry in cells.items() if col > column), None)
        if successor is None:
            extension = row.find(f"{MAIN}extLst")
            if extension is None:
                row.append(cell)
            else:
                extension.addprevious(cell)
        else:
            successor.addprevious(cell)
    cell.set("t", "inlineStr")
    for value in cell.findall(f"{MAIN}v") + cell.findall(f"{MAIN}is"):
        cell.remove(value)
    inline = etree.Element(f"{MAIN}is")
    cell.insert(0, inline)
    entry = etree.SubElement(inline, f"{MAIN}t")
    if text != text.strip():
        entry.set("{http://www.w3.org/XML/1998/namespace}space", "preserve")
    entry.text = text


def export_book(data: bytes, sheet: str, answer_col: str, answers: dict[int, str]) -> bytes:
    """Patch selected cells as inline text and preserve every other package part."""
    column = _column(answer_col)
    if not isinstance(answers, dict) or len(answers) > MAX_QUESTIONS:
        raise ValueError("Provide at most 200 answers")
    for number, text in answers.items():
        _row_number(number)
        if not isinstance(text, str) or len(text.encode("utf-16-le")) > 65_534:
            raise ValueError("Answers must be text of at most 32767 characters")
    with _open_package(data) as (archive, sheets, _):
        root = _sheet(archive, sheets, sheet)
        if root.find(f"{MAIN}sheetProtection") is not None:
            raise ValueError("Choose an unprotected worksheet")
        ranges = list(_protected_ranges(root))
        pending = set(answers)
        for number, row, cells in _rows(root):
            if number in pending:
                _check_target(cells.get(column), number, column, ranges)
                _write_text(row, cells, number, column, answers[number])
                pending.remove(number)
        if pending:
            raise ValueError(f"Answer row {min(pending)} is absent from the worksheet")
        if not answers:
            return data

        dimension = root.find(f"{MAIN}dimension")
        if dimension is not None:
            left, top, right, bottom = _range(dimension.attrib["ref"])
            first = f"{get_column_letter(min(left, column))}{min(top, min(answers))}"
            last = f"{get_column_letter(max(right, column))}{max(bottom, max(answers))}"
            dimension.set("ref", first if first == last else f"{first}:{last}")

        updated = etree.tostring(root.getroottree(), encoding="UTF-8", xml_declaration=True)
        out = BytesIO()
        with ZipFile(out, "w") as result:
            result.comment = archive.comment
            for member in archive.infolist():
                payload = updated if member.filename == sheets[sheet] else archive.read(member)
                result.writestr(member, payload)
        return out.getvalue()
