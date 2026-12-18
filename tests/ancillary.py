"""Browser coverage for ancillary workspace persistence and local exports."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright


BASE = os.getenv("FOLIO_URL", "http://127.0.0.1:8765")
PUBLIC = "Evidence-based overview <b>literal markup</b>"
PRIVATE = "Internal incident rota"
CURRENT_EVIDENCE = "Sanitized external audit statement for QA."
EXPIRED_EVIDENCE = "Historical audit statement for QA."


with TemporaryDirectory() as out, sync_playwright() as p:
    browser = p.chromium.launch()
    tab = browser.new_page(viewport={"width": 1366, "height": 768})
    errors = []
    tab.on("pageerror", lambda error: errors.append(str(error)))
    tab.set_default_timeout(8000)
    tab.goto(BASE)

    def nav(name):
        tab.locator(f'[data-nav="{name}"]').first.click()

    def click(label):
        tab.get_by_role("button", name=label, exact=True).click()

    def add_document(title, content, expiry=""):
        tab.locator('[data-act="source"]').first.click()
        modal = tab.locator("#modal")
        modal.locator('[name="title"]').fill(title)
        modal.locator('[name="text"]').fill(content)
        if expiry:
            modal.locator('[name="expires"]').fill(expiry)
        modal.locator('button[type="submit"]').click()
        expect(modal).to_be_hidden()

    def downloaded_text(button, filename):
        with tab.expect_download() as event:
            click(button)
        path = Path(out) / filename
        event.value.save_as(path)
        return path.read_text(encoding="utf-8")

    tab.get_by_text("Vendor Risk Assessment", exact=True).first.wait_for()
    nav("profile")
    click("Edit profile")
    tab.locator('[data-field="summary"]').fill(PUBLIC)
    tab.get_by_label("Incident response").fill(PRIVATE)
    click("Save profile")
    expect(tab.get_by_text(PUBLIC, exact=True)).to_be_visible()

    nav("customers")
    click("New customer")
    tab.get_by_label("Customer name").fill("Juniper Labs")
    tab.get_by_label("Contact name").fill("Lee Rivera")
    tab.get_by_label("Contact email").fill("lee@example.com")
    click("Save customer")
    expect(tab.get_by_text("Juniper Labs", exact=True)).to_be_visible()

    tab.reload()
    nav("customers")
    row = tab.get_by_role("row").filter(has_text="Juniper Labs")
    expect(row).to_contain_text("Lee Rivera")
    expect(row).to_contain_text("lee@example.com")
    click("Vendor Risk Assessment")
    expect(tab.locator('[data-review]').first).to_be_visible()
    nav("profile")
    expect(tab.get_by_text(PUBLIC, exact=True)).to_be_visible()
    expect(tab.get_by_text(PRIVATE, exact=True)).to_be_visible()

    nav("trust")
    tab.get_by_label("Page title").fill("Juniper Trust <center>")
    tab.get_by_role("checkbox", name="Company overview", exact=True).check()
    click("Save draft")
    preview = tab.locator(".ex-trust-preview")
    expect(preview).to_contain_text(PUBLIC)
    expect(preview).not_to_contain_text(PRIVATE)
    html = downloaded_text("Export HTML", "trust.html")
    assert "Juniper Trust &lt;center&gt;" in html
    assert "Evidence-based overview &lt;b&gt;literal markup&lt;/b&gt;" in html
    assert "<b>literal markup</b>" not in html and PRIVATE not in html

    nav("documents")
    add_document("Current audit extract", CURRENT_EVIDENCE)
    add_document("Expired audit extract", EXPIRED_EVIDENCE, "2000-01-01")
    nav("rooms")
    click("New data room")
    tab.get_by_label("Room name").fill("Juniper review")
    tab.get_by_label("Customer", exact=True).fill("Juniper Labs")
    expect(tab.get_by_role("checkbox", name="Expired audit extract")).to_have_count(0)
    tab.get_by_role("checkbox", name="Current audit extract").check()
    click("Save room")
    expect(tab.get_by_role("row").filter(has_text="Juniper review")).to_be_visible()
    tab.reload()
    nav("rooms")
    tab.get_by_role("row").filter(has_text="Juniper review").get_by_role("button", name="View").click()
    expect(tab.get_by_text(CURRENT_EVIDENCE, exact=True)).to_be_visible()
    pack = downloaded_text("Download evidence", "evidence.txt")
    assert "Customer: Juniper Labs" in pack and CURRENT_EVIDENCE in pack
    assert EXPIRED_EVIDENCE not in pack

    nav("analytics")
    expect(tab.locator(".ex-metrics")).to_contain_text("Question rows")
    expect(tab.get_by_text("Added Current audit extract", exact=False)).to_be_visible()
    assert not errors, errors
    browser.close()
    print("Passed profile and customer reload, workbook link, selective trust HTML, current evidence pack and analytics history")
