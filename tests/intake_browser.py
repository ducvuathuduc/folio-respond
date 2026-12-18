"""Exercise real questionnaire intake and export on a running Folio instance."""
import io
import os
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from openpyxl import load_workbook
from playwright.sync_api import expect, sync_playwright

BASE = os.getenv("FOLIO_URL", "http://127.0.0.1:8765")


def word_file(prefix="", extra=None):
    cells = [
        ("Question", "Response"),
        ("Describe Word retention.", "Word source answer."),
    ]
    rows = "".join(
        "<w:tr>" + "".join(f"<w:tc><w:p><w:r><w:t>{value}</w:t></w:r></w:p></w:tc>"
                           for value in row) + "</w:tr>"
        for row in cells
    )
    stream = io.BytesIO()
    with ZipFile(stream, "w", compression=ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml",
                         '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                         '<Override PartName="/word/document.xml" ContentType="application/'
                         'vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
                         '</Types>')
        archive.writestr("word/document.xml", prefix +
                         '<w:document xmlns:w="http://schemas.openxmlformats.org/'
                         f'wordprocessingml/2006/main"><w:body><w:tbl>{rows}</w:tbl></w:body></w:document>')
        if extra:
            archive.writestr(extra, "ignored")
    return stream.getvalue()


with sync_playwright() as manager:
    browser = manager.chromium.launch()
    context = browser.new_context(permissions=["clipboard-read", "clipboard-write"], accept_downloads=True)
    page = context.new_page()
    page.set_default_timeout(30000)
    failures = []
    page.on("pageerror", lambda error: failures.append(str(error)))
    external = []
    page.on("request", lambda request: external.append(request.url) if "buyer.example" in request.url else None)
    page.goto(BASE)
    dialog = page.locator("#modal")

    def open_mode(mode):
        page.locator('[data-act="new"]').first.click()
        dialog.locator(f'[data-intake="{mode}"]').click()

    def submit():
        dialog.locator('button[type="submit"]').click()

    def finish_intake(title, question, original):
        expect(dialog.locator("table")).to_contain_text(question)
        dialog.locator('[name="title"]').fill(title)
        dialog.locator('[name="customer"]').fill("Intake buyer")
        submit()
        expect(page.locator("[data-review]")).to_have_count(1)
        expect(page.locator("[data-review]").first).to_contain_text(question)
        expect(page.locator("textarea[data-answer]").first).to_have_value(original)

    page.locator('[data-act="new"]').first.click()
    dialog.locator('[name="company"]').fill("Intake test company")
    submit()
    dialog.locator('[data-intake="paste"]').click()
    dialog.locator("#intake-source").fill("Describe <portal> retention.\tExisting portal answer.")
    dialog.locator('[name="portal_url"]').fill("https://buyer.example/questionnaire")
    submit()
    finish_intake("Portal intake", "Describe <portal> retention.", "Existing portal answer.")
    page.locator('[data-act="gap"]').first.click()
    page.locator('[data-act="confirm-gap"]').click()
    page.locator('[data-act="complete"]').first.click()
    with page.expect_download() as download:
        page.locator('[data-act="export"]').click()
    expect(dialog).to_be_hidden()
    sheet = load_workbook(io.BytesIO(Path(download.value.path()).read_bytes()))["Questionnaire"]
    assert sheet["A2"].value == "Describe <portal> retention."
    assert sheet["B2"].value.startswith("Not verified.")
    copy = page.locator('[data-act="copy-answers"]')
    page.locator('[data-act="complete"]').first.click()
    copy.click()
    expect(page.locator("#toast")).to_contain_text("Copied 1 answers")
    assert "Describe <portal> retention.\tNot verified." in page.evaluate("navigator.clipboard.readText()")
    if dialog.is_visible():
        dialog.locator('[data-act="close"]').first.click()
    assert not external, external

    page.locator('[data-nav="home"]').first.click()
    open_mode("csv")
    dialog.locator("#intake-source").set_input_files({
        "name": "Export.csv", "mimeType": "text/csv",
        "buffer": b'ID,Question,Response\r\n1,"Do you support ""A, B""?","Line 1\r\nLine 2"\r\n',
    })
    submit()
    finish_intake("CSV intake", 'Do you support "A, B"?', "Line 1\nLine 2")

    page.locator('[data-nav="home"]').first.click()
    open_mode("docx")
    word_type = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    source = dialog.locator("#intake-source")
    source.set_input_files({"name": "Rejected.docx", "mimeType": word_type,
                            "buffer": word_file('<!DOCTYPE document [<!ENTITY probe "blocked">]>')})
    submit()
    expect(dialog.locator("#problem")).to_contain_text("entity declarations")
    source.set_input_files({"name": "Unsafe.docx", "mimeType": word_type, "buffer": word_file(extra="../escape")})
    submit()
    expect(dialog.locator("#problem")).to_contain_text("ZIP package")
    source.set_input_files({"name": "Questionnaire.docx", "mimeType": word_type, "buffer": word_file()})
    submit()
    finish_intake("Word intake", "Describe Word retention.", "Word source answer.")
    page.locator('[data-act="gap"]').first.click()
    page.locator('[data-act="confirm-gap"]').click()
    page.locator('[data-act="complete"]').first.click()
    with page.expect_download() as download:
        page.locator('[data-act="export"]').click()
    assert download.value.suggested_filename.endswith(".xlsx")
    sheet = load_workbook(io.BytesIO(Path(download.value.path()).read_bytes()))["Questionnaire"]
    assert sheet["A2"].value == "Describe Word retention."
    assert not failures, failures
    browser.close()
    print("Portal paste and clipboard, quoted CSV, DOCX preflight, and reviewed XLSX downloads passed")
