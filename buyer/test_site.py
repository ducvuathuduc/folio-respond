"""Exercise the standalone assessment with an isolated Chromium context."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright

from sample import CONTROLS


def test_portal_draft_lifecycle():
    directory = Path(__file__).resolve().parent
    handler = partial(SimpleHTTPRequestHandler, directory=directory)
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            verify_browser(f"http://127.0.0.1:{server.server_port}")
        finally:
            server.shutdown()
            worker.join()


def verify_browser(url):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page()
        page.set_default_timeout(3000)
        requests = []
        errors = []
        page.on("request", lambda request: requests.append((request.method, request.url)))
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(url)
        expect(page.get_by_role("heading", name="Vendor Risk Assessment")).to_be_visible()
        expect(page.locator("#connect-folio")).to_be_enabled()
        expect(page.locator("#answer-count")).to_have_text("0 of 8 answered")

        for number, (_, question, _) in enumerate(CONTROLS, 2):
            field = page.get_by_label(question, exact=True)
            expect(field).to_be_visible()
            expect(field).to_have_attribute("id", f"q{number}")
            expect(field).to_have_attribute("data-key", str(number))
            expect(field).to_have_value("")
            field.fill(f"Fictional test answer {number}")

        expect(page.locator("#answer-count")).to_have_text("8 of 8 answered")
        page.get_by_label("Vendor name", exact=True).fill("Atlas Labs")
        page.get_by_label("Contact name", exact=True).fill("Test reviewer")
        page.get_by_role("button", name="Saved draft", exact=True).click()
        expect(page.locator("#draft")).to_contain_text("Atlas Labs")
        page.reload()
        expect(page.locator("#q9")).to_have_value("Fictional test answer 9")
        page.get_by_role("button", name="Final review", exact=True).first.click()
        expect(page.locator("#review")).to_contain_text("Fictional test answer 9")
        ready = page.get_by_role("button", name="Mark ready for review")
        ready.click()
        expect(page.locator("#assessment-status")).to_have_text("Ready for review")
        page.get_by_role("button", name="Assessment", exact=True).click()
        page.locator("#q5").fill("")
        expect(page.locator("#assessment-status")).to_have_text("Draft")
        page.get_by_role("button", name="Final review", exact=True).first.click()
        expect(ready).to_be_disabled()
        expect(page.locator("#review")).to_contain_text("Unanswered")

        page.set_viewport_size({"width": 390, "height": 844})
        assert page.evaluate("document.documentElement.scrollWidth") == 390
        assert not errors
        assert all(method == "GET" and address.startswith(url) for method, address in requests)
