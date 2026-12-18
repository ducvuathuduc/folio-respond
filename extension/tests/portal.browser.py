"""Run with an existing Playwright/Chromium installation in an isolated profile."""

import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

from playwright.sync_api import sync_playwright


extension = Path(__file__).resolve().parents[1]


class FixtureHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.end_headers()

    def log_message(self, *args):
        pass


with (
    TemporaryDirectory(prefix="folio-chromium-") as profile,
    sync_playwright() as browser,
    ThreadingHTTPServer(("127.0.0.1", 0), FixtureHandler) as server,
):
    Thread(target=server.serve_forever, daemon=True).start()
    executable = os.environ.get("FOLIO_TEST_CHROMIUM")
    context = browser.chromium.launch_persistent_context(
        profile,
        executable_path=executable or None,
        channel=None if executable else "chromium",
        headless=True,
        args=[f"--disable-extensions-except={extension}", f"--load-extension={extension}"],
    )
    try:
        page = context.pages[0]
        page.goto(f"http://127.0.0.1:{server.server_port}")
        page.set_content("""
          <textarea aria-label="Incident response"></textarea>
          <input aria-label="Organization">
          <input type="password" aria-label="Password">
          <input autocomplete="one-time-code" aria-label="Code">
          <input id="apiKey">
          <span id="card-label">Credit card number</span><input aria-labelledby="card-label">
          <input id="readOnly" readonly>
          <input id="short" maxlength="4">
          <div contenteditable="true" aria-label="Notes"></div>
          <form><input id="login"><input type="password"></form>
          <iframe srcdoc="<input autofocus>"></iframe>
        """)
        module = (extension / "portal.mjs").read_text(encoding="utf-8")
        page.evaluate(module.replace("export function", "window.portalField = function", 1))
        page.evaluate("window.__events = []; document.addEventListener('input', e => window.__events.push(e.target.value))")

        question = page.get_by_role("textbox", name="Incident response")
        question.fill("Before old after")
        question.evaluate("(el) => el.setSelectionRange(7, 10)")
        assert page.evaluate("portalField('question')").get("label") == "Incident response"
        assert question.input_value() == "Before old after", "Preview must never modify a field"
        assert page.evaluate("portalField('question', 'approved')") == {"ok": True}
        assert question.input_value() == "Before approved after"
        assert page.evaluate("window.__events.at(-1)") == "Before approved after"
        assert not page.evaluate("portalField('question', 'replay')")["ok"]

        org = page.get_by_role("textbox", name="Organization")
        org.focus()
        assert page.evaluate("portalField('org')")["ok"]
        question.focus()
        assert not page.evaluate("portalField('org', 'wrong input')")["ok"]
        assert org.input_value() == ""

        org.focus()
        assert page.evaluate("portalField('navigate')")["ok"]
        page.evaluate("history.pushState({}, '', '#next')")
        assert not page.evaluate("portalField('navigate', 'wrong route')")["ok"]

        for selector in [
            'input[type=password]', 'input[autocomplete]', '#apiKey',
            'input[aria-labelledby]', '#readOnly', '#login',
        ]:
            page.locator(selector).first.focus()
            assert not page.evaluate("portalField('blocked')")["ok"], selector
            assert page.locator(selector).first.input_value() == ""

        page.locator("#short").focus()
        assert page.evaluate("portalField('short')")["ok"]
        assert not page.evaluate("portalField('short', 'too long')")["ok"]
        assert page.locator("#short").input_value() == ""

        editor = page.locator("[contenteditable]")
        editor.focus()
        assert page.evaluate("portalField('notes')")["ok"]
        assert page.evaluate("(text) => portalField('notes', text)", "<img src=x>\nSecond line")["ok"]
        assert editor.inner_text() == "<img src=x>\nSecond line"
        assert editor.locator("img").count() == 0
        assert not page.evaluate("portalField('unsolicited', 'no')")["ok"]
        page.frame_locator("iframe").locator("input").focus()
        assert not page.evaluate("portalField('frame')")["ok"]
        print("Chromium portal DOM checks passed")

        extension_page = context.new_page()
        extension_page.goto("chrome://extensions")
        row = extension_page.locator("extensions-item").filter(has_text="Folio for Portals")
        extension_id = row.get_attribute("id")
        extension_page.goto(f"chrome-extension://{extension_id}/popup.html")
        has_injection_access = extension_page.evaluate("""async () => {
            const tabs = await chrome.tabs.query({currentWindow: true});
            const portal = tabs.find(tab => !tab.active);
            if (!portal) throw new Error('Missing portal fixture');
            try {
                await chrome.scripting.executeScript({target: {tabId: portal.id}, func: () => document.title});
                return true;
            } catch (error) {
                if (!/Cannot access contents|host permission/i.test(error.message)) throw error;
                return false;
            }
        }""")
        assert not has_injection_access, "Opening the popup as a page must not grant access to the portal"
        page = extension_page
        page.get_by_role("heading", name="Folio for Portals").wait_for()
        sample = b"""{
            "format":"folio-approved-v1","company":"Example Co",
            "answers":[
                {"question":"Describe encryption","answer":"AES-256.","sourceTitle":"Crypto standard","revision":2,"expires":"","segment":"Platform"},
                {"question":"Describe backups","answer":"Expired text.","sourceTitle":"Backup policy","revision":1,"expires":"2000-01-01","segment":"Platform"}
            ]
        }"""
        chooser = page.locator('input[type="file"]')
        chooser.set_input_files({"name": "approved.json", "mimeType": "application/json", "buffer": sample})
        page.get_by_text("Example Co", exact=False).first.wait_for()
        page.get_by_role("searchbox").fill("encryption")
        page.get_by_role("button", name="Describe encryption").click()
        assert page.get_by_label("Answer preview").input_value() == "AES-256."
        page.get_by_text("Crypto standard", exact=True).wait_for()
        page.get_by_label("Answer preview").fill("Reviewed answer.")
        page.get_by_role("button", name="Copy answer").click()
        page.get_by_text("Copied.", exact=True).wait_for()
        assert page.get_by_role("button", name="Insert answer").is_disabled()
        page.get_by_role("searchbox").fill("backups")
        page.get_by_role("button", name="Describe backups").click()
        assert page.get_by_role("button", name="Copy answer").is_disabled()
        assert page.get_by_role("button", name="Insert answer").is_disabled()

        page.reload()
        page.get_by_text("Example Co", exact=False).first.wait_for()
        chooser.set_input_files({"name": "invalid.json", "mimeType": "application/json", "buffer": b"{"})
        page.get_by_text("This file is not valid JSON.", exact=True).wait_for()
        page.get_by_role("button", name="Clear library").click()
        page.get_by_role("button", name="Yes, clear").click()
        page.reload()
        page.get_by_text("Import an approved answers file to get started.", exact=True).wait_for()
        print("Chromium extension popup checks passed")
    finally:
        context.close()
        server.shutdown()
