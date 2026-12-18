"""Render docs/architecture.svg to docs/architecture.png at 1600 px wide.

Usage: uv run --locked python docs/render_diagram.py
Needs the Playwright Chromium binary (uv run --locked playwright install chromium).
"""
from pathlib import Path

from playwright.sync_api import sync_playwright

DOCS = Path(__file__).resolve().parent
SVG = DOCS / "architecture.svg"
PNG = DOCS / "architecture.png"
FONT = DOCS.parent / "web" / "inter.woff2"


def main() -> None:
    svg = SVG.read_text(encoding="utf-8")
    html = (
        "<!doctype html><meta charset='utf-8'><style>"
        f"@font-face{{font-family:Inter;src:url('{FONT.as_uri()}') format('woff2');font-weight:100 900}}"
        "html,body{margin:0;background:#f4f5f3}svg{display:block}</style>" + svg
    )
    page_file = DOCS / ".render_diagram.html"
    page_file.write_text(html, encoding="utf-8")
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page(viewport={"width": 1600, "height": 1000})
            page.goto(page_file.as_uri())
            page.evaluate("document.fonts.ready")
            page.locator("svg").first.screenshot(path=str(PNG))
            browser.close()
    finally:
        page_file.unlink(missing_ok=True)
    print(f"wrote {PNG.relative_to(DOCS.parent)}")


if __name__ == "__main__":
    main()
