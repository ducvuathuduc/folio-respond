"""Inspect and stage reviewed Folio answers in a restricted Chromium session."""

import argparse
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from ipaddress import ip_address
import json
import math
import os
from pathlib import Path
import re
import socket
import sys
import unicodedata
from urllib.parse import unquote, urlsplit

from playwright.sync_api import Error, sync_playwright


GOALS = {
    "scan the form": "scan",
    "scan this form": "scan",
    "fill the form with approved folio answers": "fill",
    "fill this form with approved folio answers": "fill",
}
EXPIRY = re.compile(r"\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))?")
BLOCKED_URL = re.compile(r"(?i)(?:^|[/_.-])(?:admin|account|auth|login|log-in|signin|sign-in|sso|oauth\d*|saml|password|checkout|payment|token)(?:$|[/_.-])")
HOST = re.compile(r"(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?", re.I)
SECRET_VALUE = re.compile(
    r"-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|"
    r"\b(?:sk_live_|sk_test_|sk-proj-|ghp_|github_pat_|xox[baprs]-)[\w-]{10,}|"
    r"\beyJ[\w-]+\.[\w-]+\.[\w-]+\b", re.ASCII,
)
MAX_PACKET = 4 * 1024 * 1024
DOM = Path(__file__).with_name("portal-dom.js")


class PortalError(Exception):
    pass


@dataclass(frozen=True)
class Answer:
    question: str
    answer: str
    source: str
    revision: str
    expiry: str
    segment: str


def parse_goal(goal):
    command = GOALS.get(" ".join(goal.lower().strip().rstrip(".").split()))
    if not command:
        raise PortalError('Use "Scan the form" or "Fill this form with approved Folio answers".')
    return command


def validate_url(url, *, testing=False):
    if not url or any(character.isspace() or ord(character) < 32 for character in url) or "\\" in url:
        raise PortalError("Enter a plain buyer portal URL.")
    try:
        parsed = urlsplit(url)
        host, port = parsed.hostname or "", parsed.port
    except ValueError:
        raise PortalError("Enter a valid buyer portal URL.") from None
    if parsed.username or parsed.password or "@" in parsed.netloc or parsed.query or parsed.fragment:
        raise PortalError("Use a URL without credentials, query parameters or fragments.")
    if BLOCKED_URL.search(host) or BLOCKED_URL.search(unquote(parsed.path)):
        raise PortalError("Use a buyer questionnaire URL outside account, payment or administration areas.")
    if testing and parsed.scheme == "http" and host == "127.0.0.1" and port is not None:
        return parsed
    try:
        ip_address(host)
    except ValueError:
        pass
    else:
        raise PortalError("Use a public HTTPS hostname.")
    if (
        parsed.scheme != "https" or not HOST.fullmatch(host) or port not in (None, 443)
        or host.endswith((".localhost", ".local", ".internal", ".home", ".test", ".onion", ".invalid"))
    ):
        raise PortalError("Use a public HTTPS hostname.")
    return parsed


def normalized(value):
    result = " ".join(unicodedata.normalize("NFKC", value).lower().split())
    return result.removesuffix("*").rstrip().removesuffix("?").strip()


def expiry_time(value):
    if not EXPIRY.fullmatch(value):
        raise ValueError("Invalid expiry")
    if len(value) == 10:
        return datetime.combine(date.fromisoformat(value) + timedelta(days=1), time(), timezone.utc)
    return datetime.fromisoformat(value)


def expiry_is_current(value, now):
    return not value or now < expiry_time(value)


def text_value(entry, key, *, optional=False):
    value = entry.get(key)
    if optional and value is None:
        return ""
    if not isinstance(value, str) or (not optional and not value.strip()):
        raise ValueError("Expected text")
    return value.strip()


def load_packet(path):
    try:
        with path.open("rb") as stream:
            data = stream.read(MAX_PACKET + 1)
        if len(data) > MAX_PACKET:
            raise ValueError("Packet exceeds limit")
        packet = json.loads(data.decode("utf-8-sig"))
        if not isinstance(packet, dict) or packet.get("format") != "folio-approved-v1":
            raise ValueError("Wrong format")
        text_value(packet, "company")
        if not isinstance(packet.get("answers"), list):
            raise ValueError("Expected answers")
    except (OSError, ValueError, RecursionError):
        raise PortalError("Choose a valid Folio approved answers JSON export up to 4 MB.") from None
    answers = []
    for position, entry in enumerate(packet["answers"], start=1):
        try:
            expiry = text_value(entry, "expires", optional=True)
            if expiry:
                expiry_time(expiry)
            revision = entry.get("revision")
            if isinstance(revision, bool) or not isinstance(revision, (int, float)) or not math.isfinite(revision):
                revision = text_value(entry, "revision")
            answers.append(Answer(
                text_value(entry, "question"), text_value(entry, "answer").replace("\r\n", "\n").replace("\r", "\n"),
                text_value(entry, "sourceTitle"), str(revision), expiry, text_value(entry, "segment", optional=True),
            ))
        except (AttributeError, OverflowError, ValueError):
            raise PortalError(f"Answer {position} has invalid text, evidence or expiry.") from None
    return answers


def safe_display(value):
    return "".join(character if not unicodedata.category(character).startswith("C") else
                   f"\\u{ord(character):04x}" for character in value)


@contextmanager
def browser_page(url, *, testing=False):
    parsed = validate_url(url, testing=testing)
    if not testing:
        try:
            addresses = socket.getaddrinfo(parsed.hostname, 443, type=socket.SOCK_STREAM)
        except OSError:
            raise PortalError("The buyer portal hostname could not be resolved.") from None
        if not addresses or any(not ip_address(address[4][0]).is_global for address in addresses):
            raise PortalError("The buyer portal hostname must resolve to public addresses.")
    authority = parsed.hostname
    if parsed.port is not None and parsed.port != 443:
        authority += f":{parsed.port}"
    # Match Chromium's exact network URL for a conventional ASCII path.
    target = f"{parsed.scheme}://{authority}{parsed.path or '/'}"
    if not target.isascii() or re.search(r"/(?:\.{1,2}|%2e(?:%2e)?)(?:/|$)", parsed.path, re.I):
        raise PortalError("Use a canonical browser URL with an ASCII or percent-encoded path.")

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=testing, chromium_sandbox=True, timeout=15000)
        try:
            context = browser.new_context(java_script_enabled=False, service_workers="block", accept_downloads=False)
            request_context = playwright.request.new_context()
            try:
                page = context.new_page()
                loaded = False

                def route_request(route):
                    nonlocal loaded
                    request = route.request
                    if loaded or request.url != target or request.method != "GET" or not request.is_navigation_request():
                        route.abort()
                        return
                    loaded = True
                    try:
                        response = request_context.get(target, max_redirects=0, timeout=15000, headers={
                            "Accept": "text/html",
                        })
                        content_type = response.headers.get("content-type", "")
                        if response.status != 200 or content_type.split(";")[0].strip().lower() != "text/html":
                            route.abort()
                            return
                        route.fulfill(status=200, body=response.body(), headers={
                            "Content-Type": content_type,
                            "Content-Security-Policy": (
                                "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
                            ),
                            "Referrer-Policy": "no-referrer",
                        })
                    except Error:
                        route.abort()

                context.route("**/*", route_request)
                context.route_web_socket("**/*", lambda socket: socket.close())
                try:
                    page.goto(target, wait_until="domcontentloaded", timeout=20000)
                except Error:
                    raise PortalError("Could not open the exact HTML page. Use the final public questionnaire URL.") from None
                context.set_offline(True)
                if page.url != target:
                    raise PortalError("The page address changed before inspection.")
                yield page
            finally:
                request_context.dispose()
                context.close()
        finally:
            browser.close()


def matching(fields, answers, segment):
    by_question = {}
    for entry in answers:
        if not segment or not entry.segment or segment == entry.segment:
            by_question.setdefault(normalized(entry.question), []).append(entry)
    for field in fields:
        candidates = by_question.get(normalized(field["label"]), [])
        if not field["eligible"] or len(candidates) != 1:
            continue
        entry = candidates[0]
        if SECRET_VALUE.search(entry.answer):
            continue
        if not expiry_is_current(entry.expiry, datetime.now(timezone.utc)):
            continue
        if not field["multiline"] and "\n" in entry.answer:
            continue
        length = len(entry.answer.encode("utf-16-le", errors="surrogatepass")) // 2
        if field["maxLength"] >= 0 and length > field["maxLength"]:
            continue
        yield field, entry


def run(page, url, command, answers, segment, confirm):
    parsed = urlsplit(url)
    current = page.url
    if (urlsplit(current).hostname, urlsplit(current).scheme) != (parsed.hostname, parsed.scheme):
        raise PortalError("The browser is outside the requested origin.")
    session = page.evaluate_handle(DOM.read_text(encoding="utf-8"))
    try:
        fields = session.evaluate("session => session.scan()")
        print(f"{len(fields)} labeled text fields at {safe_display(urlsplit(current).netloc)}")
        for field in fields:
            print(f"  {safe_display(field['label'])} [{field['reason'] or 'available'}]")
        if command == "scan":
            return 0

        plan = list(matching(fields, answers, segment))
        if not plan:
            print("No unambiguous eligible fields matched current approved answers.")
            return 0
        for field, entry in plan:
            print(f"\nField  {safe_display(field['label'])}")
            print(f"Value  {safe_display(entry.answer)}")
            print(f"Evidence  {safe_display(entry.source)} (revision {safe_display(entry.revision)})")
            print(f"Expires  {safe_display(entry.expiry) or 'unspecified'}")

        token = f"FILL {urlsplit(current).netloc}"
        if confirm(token) != token:
            print("Approval declined. No values staged.")
            return 0
        verified = 0
        for field, entry in plan:
            if page.url != current or not expiry_is_current(entry.expiry, datetime.now(timezone.utc)):
                print("Page address or expiry changed. Stopped staging values.")
                break
            result = session.evaluate(
                "(session, args) => session.write(...args)", [field, entry.answer, entry.expiry, current],
            )
            if not result:
                print(f"Field changed or failed verification. Stopped at {safe_display(field['label'])}.")
                break
            verified += 1
        print(f"Verified {verified} of {len(plan)} staged values.")
        return verified
    finally:
        try:
            session.dispose()
        except Error:
            pass


def terminal_confirm(token):
    if not sys.stdin.isatty():
        return ""
    try:
        return input(f"Stage the listed values in this offline browser? Type {token} to approve [No] ")
    except EOFError:
        return ""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("goal", help='“Scan the form” or “Fill this form with approved Folio answers”')
    parser.add_argument("--url", required=True, help="Final public HTTPS buyer form URL")
    parser.add_argument("--packet", type=Path, help="Folio approved answers JSON")
    parser.add_argument("--segment", default="", help="Optional exact segment from the packet")
    args = parser.parse_args()
    for variable in ("DEBUG", "PWDEBUG"):
        os.environ.pop(variable, None)
    try:
        command = parse_goal(args.goal)
        if command == "fill" and args.packet is None:
            raise PortalError("Pass the reviewed export with --packet to stage answers.")
        if command == "fill" and not sys.stdin.isatty():
            raise PortalError("Open an interactive terminal so you can review and approve the fill.")
        answers = load_packet(args.packet) if command == "fill" else []
        with browser_page(args.url) as page:
            run(page, args.url, command, answers, args.segment, terminal_confirm)
            if sys.stdin.isatty():
                input("Review the offline browser. Press Enter to close it. ")
    except PortalError as failure:
        print(str(failure), file=sys.stderr)
        return 1
    except Error:
        print("Chromium could not launch or the page session ended. Check the setup in automation/README.md.", file=sys.stderr)
        return 1
    except (EOFError, KeyboardInterrupt):
        return 130
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
