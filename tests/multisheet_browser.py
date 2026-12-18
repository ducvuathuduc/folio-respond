"""Verify linked worksheet import, rollback, review and combined XLSX export."""
import io
import os
from pathlib import Path

from openpyxl import Workbook, load_workbook
from playwright.sync_api import expect, sync_playwright

BASE = os.getenv("FOLIO_URL", "http://127.0.0.1:8765")
RETENTION = "Customer data is deleted within 14 days after account closure."


def questionnaire():
    workbook = Workbook()
    access = workbook.active
    access.title = "Access"
    access.append(["Question", "Answer", "Preserve"])
    access.append(["Is customer data protected by passkeys?", None, "=1+3"])
    retention = workbook.create_sheet("Retention")
    retention["C3"], retention["D3"] = "Question", "Answer"
    retention["C4"] = "How long is customer data retained after account closure?"
    retention["D4"] = "Leave this cell alone."
    prices = workbook.create_sheet("Pricing")
    prices["A1"], prices["B1"] = "Price", 500
    stream = io.BytesIO()
    workbook.save(stream)
    return {
        "name": "Buyer.xlsx",
        "mimeType": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "buffer": stream.getvalue(),
    }


with sync_playwright() as manager:
    browser = manager.chromium.launch()
    page = browser.new_page(accept_downloads=True)
    page.set_default_timeout(30000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(BASE)
    dialog = page.locator("#modal")
    upload = questionnaire()

    def action(name):
        page.locator(f'[data-act="{name}"]').first.click()

    def nav(name):
        page.locator(f'[data-nav="{name}"]').first.click()

    def submit():
        dialog.locator('button[type="submit"]').click()

    def field(name, value):
        dialog.locator(f'[name="{name}"]').fill(value)

    def map_workbook(name):
        dialog.locator("#xlsx").set_input_files(upload)
        submit()
        field("title", name)
        field("customer", "Acme")

    action("new")
    field("company", "Valid Company")
    submit()
    map_workbook("Single review")
    submit()
    expect(page.locator("[data-review]")).to_have_count(1)
    expect(page.locator("[data-review]").first).to_contain_text("Is customer data protected by passkeys?")

    nav("documents")
    action("source")
    field("title", "Deletion policy")
    field("text", RETENTION)
    submit()
    expect(dialog).to_be_hidden()

    nav("home")
    action("new")
    map_workbook("Linked review")
    action("multi-setup")
    submit()
    expect(dialog.locator("#problem")).to_contain_text("at least two")
    dialog.get_by_role("checkbox", name="Retention").check()
    submit()
    expect(dialog.get_by_role("table", name="Access preview")).to_contain_text("Preserve")
    expect(dialog.get_by_role("table", name="Retention preview")).to_contain_text("Leave this cell alone.")
    field("a1", "E")
    field("r1", "100")
    submit()
    expect(dialog.locator("#problem")).to_contain_text("Retention: No questions")
    action("close")
    expect(page.get_by_text("Single review", exact=True)).to_be_visible()
    expect(page.get_by_text("Linked review · Access", exact=True)).to_have_count(0)
    page.reload()
    expect(page.get_by_text("Single review", exact=True)).to_be_visible()
    expect(page.get_by_text("Linked review · Access", exact=True)).to_have_count(0)

    action("new")
    map_workbook("Linked review")
    action("multi-setup")
    dialog.get_by_role("checkbox", name="Retention").check()
    submit()
    field("a1", "E")
    submit()
    expect(dialog).to_be_hidden()
    expect(page.locator("[data-review]").first).to_contain_text("Is customer data protected by passkeys?")
    action("gap")
    action("confirm-gap")
    action("complete")
    expect(dialog).to_contain_text("1 of 2 worksheets reviewed")
    expect(dialog.locator('[data-act="multi-export"]')).to_have_count(0)
    dialog.get_by_role("button", name="Review Retention").click()
    expect(page.locator("textarea[data-answer]").first).to_have_value(RETENTION)
    action("approve")
    action("complete")
    expect(dialog).to_contain_text("2 of 2 worksheets reviewed")
    with page.expect_download() as download:
        action("multi-export")
    assert download.value.suggested_filename == "Linked review - Reviewed.xlsx"
    result = load_workbook(io.BytesIO(Path(download.value.path()).read_bytes()))
    assert result["Access"]["B2"].value.startswith("Not verified.")
    assert result["Access"]["C2"].value == "=1+3"
    assert result["Retention"]["E4"].value == RETENTION
    assert result["Retention"]["D4"].value == "Leave this cell alone."
    assert result["Pricing"]["B1"].value == 500
    expect(dialog).to_be_hidden()
    nav("home")
    page.locator('[data-tab="completed"]').first.click()
    for sheet in ("Access", "Retention"):
        expect(page.get_by_text(f"Linked review · {sheet}", exact=True)).to_be_visible()
    assert not errors, errors
    browser.close()
    print("Single worksheet, atomic rollback, two-sheet review, combined XLSX and unselected tab preservation passed")
