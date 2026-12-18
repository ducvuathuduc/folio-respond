from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

import pytest

from automation import portal


HTML = b"""<html><head><link rel="stylesheet" href="/styles.css"></head><body><form>
<label for="answer">Do you encrypt data?</label><textarea id="answer"></textarea>
<label for="password">Enter your password</label><input id="password" type="text">
<label>How do you back up data?<textarea>existing</textarea></label>
<label>How often do you test?<input type="text"></label>
<label>What is your SLA?<textarea></textarea></label>
<label>What is your SLA?<textarea></textarea></label>
<button type="submit">Send</button>
</form><script>
document.body.dataset.scriptRan = 'true';
document.querySelector('#answer').addEventListener('input', () => fetch('/autosave'));
</script></body></html>"""


@pytest.fixture
def buyer():
    requests = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            requests.append(self.path)
            if self.path == "/redirect":
                self.send_response(302)
                self.send_header("Location", "/next")
                self.end_headers()
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.end_headers()
            self.wfile.write(HTML)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    worker = Thread(target=server.serve_forever, daemon=True)
    worker.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}", requests
    finally:
        server.shutdown()
        server.server_close()
        worker.join()


def packet(tmp_path):
    result = tmp_path / "packet.json"
    result.write_text("""{"format":"folio-approved-v1","company":"Folio Test","answers":[
        {"question":"DO YOU ENCRYPT DATA *","answer":"AES-256","sourceTitle":"Encryption policy","revision":2},
        {"question":"How do you back up data?","answer":"Daily","sourceTitle":"Backup policy","revision":1},
        {"question":"How often do you test?","answer":"Monthly","sourceTitle":"Testing policy","revision":1,"expires":"2000-01-01"},
        {"question":"What is your SLA?","answer":"99%","sourceTitle":"SLA policy","revision":1},
        {"question":"Enter your password","answer":"Sensitive","sourceTitle":"Private","revision":1}
    ]}""", encoding="utf-8")
    return portal.load_packet(result)


@pytest.mark.parametrize("answer", ["", "yes", None])
def test_default_deny(buyer, tmp_path, capsys, answer):
    url, requests = buyer
    with portal.browser_page(url, testing=True) as page:
        count = portal.run(page, url, "fill", packet(tmp_path), "", lambda _: answer)
        assert count == 0
        assert page.locator("#answer").input_value() == ""
    assert requests == ["/"]
    output = capsys.readouterr().out
    assert "Encryption policy" in output
    assert "AES-256" in output
    assert "Sensitive" not in output
    assert "existing" not in output


def test_fill_and_verify(buyer, tmp_path, capsys):
    url, requests = buyer
    with portal.browser_page(url, testing=True) as page:
        assert page.locator("body").get_attribute("data-script-ran") is None
        count = portal.run(page, url, "fill", packet(tmp_path), "", lambda token: token)
        assert count == 1
        assert page.locator("#answer").input_value() == "AES-256"
        assert page.locator("#password").input_value() == ""
        assert page.locator("textarea").nth(1).input_value() == "existing"
        assert page.locator("textarea").nth(2).input_value() == ""
    assert requests == ["/"]
    assert "Verified 1" in capsys.readouterr().out


@pytest.mark.parametrize("change", [
    "document.querySelector('#answer').value = 'other'",
    "document.querySelector('label').textContent = 'Another question?'",
    "document.querySelector('#answer').replaceWith(document.querySelector('#answer').cloneNode())",
    "document.querySelector('#answer').setAttribute('autocomplete', 'new-password')",
    "history.pushState(null, '', '/other')",
])
def test_changes_block_write(buyer, tmp_path, change):
    url, _ = buyer
    with portal.browser_page(url, testing=True) as page:
        def confirm(token):
            page.evaluate(change)
            return token
        assert portal.run(page, url, "fill", packet(tmp_path), "", confirm) == 0
        assert page.locator("#answer").input_value() != "AES-256"


def test_block_navigation_and_scan(buyer):
    url, requests = buyer
    with pytest.raises(portal.PortalError):
        with portal.browser_page(url + "/redirect", testing=True):
            pytest.fail("An unsolicited redirect reached the inspection step")
    assert "/next" not in requests
    with portal.browser_page(url, testing=True) as page:
        assert portal.run(page, url, "scan", [], "", lambda _: pytest.fail("Scan requested approval")) == 0
        assert page.locator("#answer").input_value() == ""


def test_inputs_are_narrow():
    for url in ("http://example.com", "file:///a", "https://localhost", "https://127.0.0.1",
                "https://admin:secret@example.com", "https://example.com/#abc", "https://example.com/login",
                "https://example.com/?token=abc"):
        with pytest.raises(portal.PortalError):
            portal.validate_url(url)
    with pytest.raises(portal.PortalError):
        portal.parse_goal("Fill the form and submit it")
    assert portal.parse_goal("Scan the form") == "scan"
    assert portal.parse_goal("Fill this form with approved Folio answers") == "fill"
    assert portal.expiry_is_current("2026-12-18", datetime(2026, 12, 18, 23, 59, tzinfo=timezone.utc))
    assert not portal.expiry_is_current("2026-12-18", datetime(2026, 12, 19, tzinfo=timezone.utc))
