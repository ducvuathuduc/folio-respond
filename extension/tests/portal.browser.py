"""Run with an existing Playwright/Chromium installation in an isolated profile."""

import os
import subprocess
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from time import monotonic, sleep

from playwright.sync_api import sync_playwright


extension = Path(__file__).resolve().parents[1]


class FixtureHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.end_headers()

    def log_message(self, *args):
        pass


@contextmanager
def toolbar_browser(browser, profile, executable, args):
    process = subprocess.Popen(
        [
            executable or browser.chromium.executable_path,
            f"--user-data-dir={profile}", "--headless=new", "--no-first-run",
            "--remote-debugging-port=0", "--enable-unsafe-extension-debugging", *args,
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        endpoint = Path(profile) / "DevToolsActivePort"
        deadline = monotonic() + 8
        while not endpoint.is_file() and monotonic() < deadline and process.poll() is None:
            sleep(0.05)
        if not endpoint.is_file():
            raise RuntimeError("The isolated Chromium browser did not expose a CDP endpoint")
        port = int(endpoint.read_text().splitlines()[0])
        connected = browser.chromium.connect_over_cdp(f"http://127.0.0.1:{port}")
        try:
            yield connected
        finally:
            connected.close()
    finally:
        if process.poll() is None:
            process.terminate()
        process.wait(timeout=10)


with (
    TemporaryDirectory(prefix="folio-chromium-") as profile,
    sync_playwright() as browser,
    ThreadingHTTPServer(("127.0.0.1", 0), FixtureHandler) as server,
):
    Thread(target=server.serve_forever, daemon=True).start()
    executable = os.environ.get("FOLIO_TEST_CHROMIUM")
    args = [f"--disable-extensions-except={extension}", f"--load-extension={extension}"]
    toolbar = os.environ.get("FOLIO_TEST_TOOLBAR") == "1"
    if toolbar:
        managed = toolbar_browser(browser, profile, executable, args)
        connected = managed.__enter__()
        root_session = connected.new_browser_cdp_session()
        context = connected.contexts[0]
    else:
        context = browser.chromium.launch_persistent_context(
            profile, executable_path=executable or None, channel=None if executable else "chromium",
            headless=True, args=args,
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

        page.set_content("""
          <form><label>Backups<textarea id="backup"></textarea></label></form>
          <form><label for="logging">Audit logging</label><input id="logging" value="Private fixture value"></form>
          <form><label for="response" id="response-label">Incident response</label><textarea id="response"></textarea></form>
          <form><label for="history">Recovery procedure</label><textarea id="history"></textarea></form>
          <form><input type="password"><textarea aria-label="Company"></textarea></form>
          <form action="https://example.invalid"><input aria-label="Scope"></form>
          <input aria-label="Payment">
          <input aria-label="Special instructions">
          <input aria-label="Transparency" style="opacity:0">
          <input aria-label="Reporting" hidden>
          <input aria-label="Availability" readonly>
          <input aria-label="Details" autocomplete="cc-number">
          <iframe srcdoc="<input aria-label='Security programme'>"></iframe>
        """)
        bulk = (extension / "portal-bulk.mjs").read_text(encoding="utf-8-sig")
        page.evaluate("void (" + bulk.replace("export function", "window.portalBulk = function", 1) + ")")
        page.evaluate("""() => {
            window.bulkRequest = (operation, payload = {}) => portalBulk(operation, {
                origin: location.origin, url: location.href, token: 'scan-review', ...payload,
            });
            window.submitted = 0;
            document.addEventListener('submit', event => { event.preventDefault(); window.submitted++; });
        }""")
        scan = page.evaluate("bulkRequest('scan')")
        assert [field["label"] for field in scan["fields"]] == ["Backups", "Audit logging", "Incident response", "Recovery procedure"], scan
        assert scan["fields"][1]["occupied"]
        assert "Private fixture value" not in str(scan)
        assert page.locator("#backup").input_value() == ""
        assert not page.evaluate("bulkRequest('write', {id: 1, label: 'Backups', answer: 'Wrong token', expiresAt: '', token: 'unknown'})")["ok"]
        assert not page.evaluate("bulkRequest('write', {id: 1, label: 'Backups', answer: 'Wrong origin', expiresAt: '', origin: 'https://example.invalid'})")["ok"]
        assert not page.evaluate("bulkRequest('write', {id: 1, label: 'Backups', answer: 'Expired', expiresAt: 1})")["ok"]
        assert not page.evaluate("bulkRequest('write', {id: 2, label: 'Audit logging', answer: 'Overwrite', expiresAt: ''})")["ok"]
        page.locator("#response-label").evaluate("(label) => { label.textContent = 'Changed question'; }")
        assert not page.evaluate("bulkRequest('write', {id: 3, label: 'Incident response', answer: 'Wrong label', expiresAt: ''})")["ok"]
        page.locator("#history").evaluate("(field) => field.replaceWith(field.cloneNode())")
        assert not page.evaluate("bulkRequest('write', {id: 4, label: 'Recovery procedure', answer: 'Replacement field', expiresAt: ''})")["ok"]
        assert page.evaluate("bulkRequest('write', {id: 1, label: 'Backups', answer: 'Nightly.', expiresAt: ''})")["ok"]
        assert page.locator("#backup").input_value() == "Nightly."
        assert page.evaluate("bulkRequest('verify', {id: 1, label: 'Backups'})")["ok"]
        page.locator("#backup").fill("Edited by user")
        assert not page.evaluate("bulkRequest('undo', {id: 1, label: 'Backups'})")["ok"]
        assert page.locator("#backup").input_value() == "Edited by user"
        page.locator("#backup").fill("")
        page.evaluate("bulkRequest('scan')")
        assert page.evaluate("bulkRequest('write', {id: 1, label: 'Backups', answer: 'Nightly.', expiresAt: ''})")["ok"]
        assert page.evaluate("bulkRequest('undo', {id: 1, label: 'Backups'})")["ok"]
        assert page.locator("#backup").input_value() == ""
        assert not page.evaluate("bulkRequest('write', {id: 1, label: 'Backups', answer: 'Approval replay', expiresAt: ''})")["ok"]
        assert page.evaluate("window.submitted") == 0
        print("Chromium bulk scan, edit, verification, and undo checks passed")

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
        portal_page = page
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
        page.get_by_role("button", name="Fill supported answers").click()
        page.get_by_text("Open Folio from the toolbar on the portal page and try again.", exact=True).wait_for()
        assert not page.get_by_role("heading", name="Review portal answers").is_visible()
        if toolbar:
            portal_page.set_content("""
              <form>
                <label>Describe encryption<textarea id="encryption"></textarea></label>
                <label>Describe backups<textarea id="backup"></textarea></label>
              </form>
            """)
            portal_page.bring_to_front()
            tabs = root_session.send("Target.getTargets", {"filter": [{"type": "tab"}]})["targetInfos"]
            target = next(tab["targetId"] for tab in tabs if tab["url"] == portal_page.url)
            root_session.send("Extensions.triggerAction", {"id": extension_id, "targetId": target})
            assert page.evaluate("""async () => {
                const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
                const [result] = await chrome.scripting.executeScript({target: {tabId: tab.id}, func: () => location.origin});
                return Boolean(result.result);
            }"""), "Toolbar action must grant permission to the portal tab"

            page.evaluate("document.querySelector('#bulk-scan').click()")
            page.locator("#bulk-matches").get_by_text("Crypto standard", exact=False).wait_for()
            assert page.evaluate("document.querySelectorAll('#bulk-matches input').length") == 1
            assert page.evaluate("document.querySelector('#bulk-origin').textContent") == f"http://127.0.0.1:{server.server_port}"
            assert portal_page.locator("#encryption").input_value() == ""
            page.evaluate("document.querySelector('#bulk-matches input').click()")
            assert page.evaluate("document.querySelector('#bulk-approve').disabled")
            page.evaluate("document.querySelector('#bulk-matches input').click(); document.querySelector('#bulk-approve').click()")
            try:
                page.get_by_text("Verified on page.", exact=True).wait_for(timeout=3000)
            except Exception as error:
                raise AssertionError(page.locator("#bulk-tools").inner_text()) from error
            assert portal_page.locator("#encryption").input_value() == "AES-256."
            assert portal_page.locator("#backup").input_value() == ""
            page.evaluate("document.querySelector('#bulk-undo').click()")
            page.get_by_text("Cleared on page.", exact=True).wait_for()
            assert portal_page.locator("#encryption").input_value() == ""
            print("Chromium toolbar preview, approval, and undo checks passed")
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
        if toolbar:
            managed.__exit__(None, None, None)
        else:
            context.close()
        server.shutdown()
