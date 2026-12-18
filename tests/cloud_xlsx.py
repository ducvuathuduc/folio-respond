"""Exercise the static workbook module in Chromium and verify exports with openpyxl."""

from base64 import b64decode, b64encode
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

import pytest
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font
from playwright.sync_api import sync_playwright

from sample import make_sample


CLOUD = Path(__file__).resolve().parents[1] / "cloud"
SITE = CLOUD.parent / "artifacts" / "site"


@pytest.fixture(scope="module")
def browser():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        yield browser
        browser.close()


@pytest.fixture
def page(browser):
    assert (CLOUD / "xlsx.mjs").is_file(), "Static workbook module is missing"
    fflate = next((d / "fflate.js" for d in (CLOUD, SITE) if (d / "fflate.js").is_file()), None)
    assert fflate, "Local fflate UMD is missing"
    page = browser.new_page()

    def respond(route):
        name = route.request.url.rsplit("/", 1)[-1]
        if name in {"xlsx.mjs", "fflate.js"}:
            route.fulfill(path=fflate if name == "fflate.js" else CLOUD / name,
                          content_type="application/javascript")
        else:
            route.fulfill(body='<script src="/fflate.js"></script>', content_type="text/html")
    page.route("https://folio.test/**", respond)
    page.goto("https://folio.test/")
    yield page
    page.close()


def packed(book):
    out = BytesIO()
    book.save(out)
    return out.getvalue()


def encode(binary):
    return b64encode(binary).decode()


def mapping(data, **overrides):
    return {"data": data, "sheet": "Security", "question_col": "B", "answer_col": "C",
            "start_row": 2, **overrides}


@pytest.mark.parametrize("variant,count", [(0, 8), (1, 5), (2, 3)])
def test_variants(page, variant, count):
    payload = mapping(make_sample(variant)["data"])
    preview, rows = page.evaluate("""async payload => {
        const {inspect, rows} = await import('/xlsx.mjs');
        return [inspect(payload), rows(payload)];
    }""", payload)
    assert [sheet["name"] for sheet in preview] == ["Security", "Instructions"]
    assert preview[0]["preview"][0] == ["Topic", "Question", "Answer"]
    assert (preview[0]["question_col"], preview[0]["answer_col"], preview[0]["start_row"]) == ("B", "C", 2)
    assert len(rows) == count
    assert rows[0]["row"] == 2


def test_export_patches_only_target_part(page):
    book = Workbook()
    sheet = book.active
    sheet.title = "Security"
    sheet.append(["", "Question", "Answer"])
    sheet.append(["", "Retention?", "30 days", "=SUM(2,3)"])
    sheet["C2"].font = Font(bold=True)
    sheet["B5"] = "Audit?"
    book.create_sheet("Other")["A1"] = "=3*5"
    original = packed(book)
    payload = mapping(encode(original), reviews=[
        {"row": 2, "answer": " 14 days ", "status": "approved"},
        {"row": 5, "answer": "=1+1", "status": "gap"},
    ])
    exported = b64decode(page.evaluate("""async payload => {
        const {exportBook} = await import('/xlsx.mjs');
        const bytes = new Uint8Array(await exportBook(payload).arrayBuffer());
        return btoa(String.fromCharCode(...bytes));
    }""", payload))
    reopened = load_workbook(BytesIO(exported))
    assert reopened.sheetnames == ["Security", "Other"]
    assert reopened["Security"]["C2"].value == " 14 days "
    assert reopened["Security"]["C2"].font.bold
    assert reopened["Security"]["D2"].value == "=SUM(2,3)"
    assert reopened["Security"]["C5"].value == "=1+1"
    assert reopened["Security"]["C5"].data_type == "s"
    assert reopened["Other"]["A1"].value == "=3*5"
    with ZipFile(BytesIO(original)) as before, ZipFile(BytesIO(exported)) as after:
        assert set(before.namelist()) == set(after.namelist())
        assert {n for n in before.namelist() if before.read(n) != after.read(n)} == {
            "xl/worksheets/sheet1.xml"
        }


def test_export_rejects_invalid_reviews_and_targets(page):
    book = Workbook()
    sheet = book.active
    sheet.title = "Security"
    sheet.append(["", "Question", "Answer"])
    sheet.append(["", "Retention?", "30 days", "=SUM(2,3)"])
    sheet["B5"] = "Audit?"
    sheet.merge_cells("E2:F2")
    data = encode(packed(book))
    payload = mapping(data, reviews=[{"row": 2, "answer": "14 days", "status": "approved"}])
    result = page.evaluate("""async payload => {
        const {exportBook, rows} = await import('/xlsx.mjs');
        const checks = [() => exportBook(payload),
            () => rows({...payload, answer_col:'D'}),
            () => rows({...payload, answer_col:'E'}),
            () => rows({...payload, start_row:0})];
        return checks.map(action => {
            try { action(); return 'accepted'; }
            catch (error) { return error.message; }
        });
    }""", payload)
    assert "every question" in result[0]
    assert "formula" in result[1]
    assert "merged" in result[2]
    assert "row number" in result[3]


@pytest.mark.parametrize("part", ["../bad.xml", "xl/vbaProject.bin", "__proto__", "bomb", "doctype"])
def test_inspect_rejects_unsafe_package(page, part):
    original = b64decode(make_sample()["data"])
    out = BytesIO()
    with ZipFile(BytesIO(original)) as before, ZipFile(out, "w", compression=ZIP_DEFLATED) as after:
        for name in before.namelist():
            data = before.read(name)
            if part == "doctype" and name == "xl/worksheets/sheet1.xml":
                data = b"<!DOCTYPE worksheet>" + data
            after.writestr(name, data)
        if part == "bomb":
            after.writestr("large.bin", b"x" * (64 * 1024 * 1024))
        elif part != "doctype":
            after.writestr(part, b"unsafe")
    result = page.evaluate("""async data => {
        const {inspect} = await import('/xlsx.mjs');
        try { inspect({data}); return 'accepted'; }
        catch (error) { return error.message; }
    }""", encode(out.getvalue()))
    assert result != "accepted"


def test_reads_shared_string_cells(page):
    original = b64decode(make_sample()["data"])
    out = BytesIO()
    with ZipFile(BytesIO(original)) as before, ZipFile(out, "w", compression=ZIP_DEFLATED) as after:
        for name in before.namelist():
            data = before.read(name)
            if name == "xl/worksheets/sheet1.xml":
                source = b'<c r="B2" s="2" t="inlineStr"><is><t>How is customer data encrypted at rest?</t></is></c>'
                assert source in data
                data = data.replace(source, b'<c r="B2" s="2" t="s"><v>0</v></c>')
            if name == "xl/_rels/workbook.xml.rels":
                relation = (b'<Relationship Type="http://schemas.openxmlformats.org/officeDocument/'
                            b'2006/relationships/sharedStrings" Target="sharedStrings.xml" Id="strings"/>')
                data = data.replace(b"</Relationships>", relation + b"</Relationships>")
            after.writestr(name, data)
        after.writestr("xl/sharedStrings.xml",
                       b'<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                       b'<si><r><t>Question from </t></r><r><t>shared strings?</t></r></si></sst>')
    selected = page.evaluate("""async payload => {
        const {rows} = await import('/xlsx.mjs');
        return rows(payload)[0].question;
    }""", mapping(encode(out.getvalue())))
    assert selected == "Question from shared strings?"
