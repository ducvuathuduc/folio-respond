from importlib.util import find_spec
from io import BytesIO
from zipfile import ZipFile

import pytest
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font


def workbook_api():
    assert find_spec("workbook") is not None, "Workbook processing is missing"
    import workbook

    return workbook


@pytest.fixture
def sample():
    book = Workbook()
    sheet = book.active
    sheet.title = "Buyer review"
    sheet["B1"] = "Security questionnaire"
    sheet["B3"] = "Question"
    sheet["D3"] = "Vendor Response"
    sheet["B4"] = "Retention?"
    sheet["D4"] = "30 days"
    sheet["D4"].font = Font(bold=True)
    sheet["F4"] = "=SUM(1,2)"
    sheet["D5"] = "Template guidance"
    sheet["B6"] = "Audit?"
    sheet.merge_cells("D8:E8")
    book.create_sheet("Other")["A1"] = "=3+5"
    out = BytesIO()
    book.save(out)
    return out.getvalue()


def test_inspect_detects_headers_after_title(sample):
    sheets = workbook_api().inspect_book(sample)
    assert [sheet["name"] for sheet in sheets] == ["Buyer review", "Other"]
    assert sheets[0]["preview"][2][:4] == ["", "Question", "", "Vendor Response"]
    assert (sheets[0]["question_col"], sheets[0]["answer_col"], sheets[0]["start_row"]) == (
        "B", "D", 4
    )


def test_extract_keeps_original_row_numbers_and_answers(sample):
    assert workbook_api().extract_rows(sample, "Buyer review", "b", "D", 4) == [
        {"row": 4, "question": "Retention?", "answer": "30 days"},
        {"row": 6, "question": "Audit?", "answer": ""},
    ]


def test_export_writes_text_preserving_formula_style_and_other_parts(sample):
    result = workbook_api().export_book(sample, "Buyer review", "D", {4: "14 days", 6: '=SUM(3,4)'})
    book = load_workbook(BytesIO(result))
    assert book.sheetnames == ["Buyer review", "Other"]
    assert book["Buyer review"]["D4"].value == "14 days"
    assert book["Buyer review"]["D4"].font.bold
    assert book["Buyer review"]["D5"].value == "Template guidance"
    assert book["Buyer review"]["D6"].value == '=SUM(3,4)'
    assert book["Buyer review"]["D6"].data_type == "s"
    assert book["Buyer review"]["F4"].value == "=SUM(1,2)"
    assert book["Other"]["A1"].value == "=3+5"
    with ZipFile(BytesIO(sample)) as before, ZipFile(BytesIO(result)) as after:
        assert set(before.namelist()) == set(after.namelist())
        assert {name for name in before.namelist() if before.read(name) != after.read(name)} == {
            "xl/worksheets/sheet1.xml"
        }


@pytest.mark.parametrize(("col", "row"), [("F", 4), ("D", 8), ("E", 8), ("XFE", 4), ("D", 0)])
def test_export_rejects_conflicting_or_invalid_target(sample, col, row):
    with pytest.raises(ValueError):
        workbook_api().export_book(sample, "Buyer review", col, {row: "text"})


@pytest.mark.parametrize(
    ("question", "answer", "first"), [("D", "D", 1), ("A0", "D", 1), ("B", "D", 0), ("B", "D", 10)]
)
def test_extract_rejects_invalid_mapping(sample, question, answer, first):
    with pytest.raises(ValueError):
        workbook_api().extract_rows(sample, "Buyer review", question, answer, first)


def test_rejects_questionnaire_over_200_rows():
    book = Workbook()
    for i in range(201):
        book.active.append([f"Question {i}"])
    out = BytesIO()
    book.save(out)
    with pytest.raises(ValueError):
        workbook_api().extract_rows(out.getvalue(), "Sheet", "A", "B", 1)


@pytest.mark.parametrize("entry", ["../elsewhere.txt", "xl/vbaProject.bin", "xl/workbook.xml"])
def test_rejects_unsafe_package_entries(sample, entry):
    out = BytesIO(sample)
    if entry == "xl/workbook.xml":
        with pytest.warns(UserWarning), ZipFile(out, "a") as archive:
            archive.writestr(entry, b"unsafe")
    else:
        with ZipFile(out, "a") as archive:
            archive.writestr(entry, b"unsafe")
    with pytest.raises(ValueError):
        workbook_api().inspect_book(out.getvalue())


def test_rejects_xml_document_type(sample):
    out = BytesIO()
    with ZipFile(BytesIO(sample)) as before, ZipFile(out, "w") as archive:
        for member in before.namelist():
            data = before.read(member)
            if member == "xl/worksheets/sheet1.xml":
                data = b"<!DOCTYPE worksheet>" + data
            archive.writestr(member, data)
    with pytest.raises(ValueError):
        workbook_api().inspect_book(out.getvalue())


def test_export_preserves_cells_with_implicit_coordinates(sample):
    out = BytesIO()
    with ZipFile(BytesIO(sample)) as before, ZipFile(out, "w") as archive:
        for member in before.namelist():
            data = before.read(member)
            if member == "xl/worksheets/sheet1.xml":
                data = data.replace(b'<c r="B6"', b'<c r="D6"')
                data = data.replace(b'<row r="6">', b'<row r="6"><c r="A6" t="n"><v>9</v></c><c t="n"><v>8</v></c>')
            archive.writestr(member, data)

    source = out.getvalue()
    result = workbook_api().export_book(source, "Buyer review", "C", {6: "Review"})
    sheet = load_workbook(BytesIO(result))["Buyer review"]
    assert [sheet[f"{column}6"].value for column in "ABCD"] == [9, 8, "Review", "Audit?"]


def test_inspect_prefers_first_complete_header_mapping():
    book = Workbook()
    for row in [["Question", "Answer"], ["Retention?", ""], ["Question", "Answer"], ["Audit?", ""]]:
        book.active.append(row)
    out = BytesIO()
    book.save(out)
    assert workbook_api().inspect_book(out.getvalue())[0]["start_row"] == 2
