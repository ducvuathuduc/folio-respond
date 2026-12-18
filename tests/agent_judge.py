"""Judge path for the Skydive-style agent, with screenshots of every state.

FOLIO_URL   site to test (static preview, or `wrangler dev` with the gateway)
FOLIO_SHOTS folder for screenshots (default artifacts/judge-shots)
FOLIO_FAKE  1 when the gateway runs with GATEWAY_FAKE=1: also checks the Groq tier badge and
            forces the quota path with the `x-folio-test: wai-cap` header.
FOLIO_WIDTHS comma list, default 1440,390

Covers: fresh load, typed command, spoken command (fake microphone WAV through local Whisper),
agent cursor and overlay, takeover pause and resume, Stop and double Esc, show me, Review drafts
(human checkpoint), the blocked SOC 2 gap, completing and exporting the workbook, quota fallback."""
import os, sys
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
from openpyxl import load_workbook
from playwright.sync_api import sync_playwright, expect

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from voice.asr.test_browser import command_clip  # noqa: E402

url = os.getenv('FOLIO_URL', 'http://127.0.0.1:8765')
shots = Path(os.getenv('FOLIO_SHOTS', 'artifacts/judge-shots'))
fake = os.getenv('FOLIO_FAKE') == '1'
widths = [int(w) for w in os.getenv('FOLIO_WIDTHS', '1440,390').split(',')]
shots.mkdir(parents=True, exist_ok=True)


def clip(folder):
    # Voice workstream's helper: 0.3 s lead, 3 s tail, so listen() ends on end of speech by itself.
    return command_clip(folder, 'Fill only the privacy questions please.')


def run(browser, width, tmp):
    height = 900 if width > 600 else 844
    page = browser.new_page(viewport={'width': width, 'height': height}, accept_downloads=True)
    errors, foreign = [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    same = lambda r: urlsplit(r.url).netloc == urlsplit(url).netloc
    page.on('request', lambda r: foreign.append(r.url) if r.url.startswith('http') and (not same(r) or r.method != 'GET' and not urlsplit(r.url).path.startswith('/api/llm/')) else None)
    page.add_init_script("localStorage.setItem('folio.agent.speed','slow')")
    page.set_default_timeout(20000)
    n = [0]

    def shot(name):
        n[0] += 1
        page.screenshot(path=str(shots / f'{width}-{n[0]:02d}-{name}.png'))

    bar, sheet = page.locator('#cb'), page.locator('#agent-console')
    written = lambda: page.locator('[data-mark=written]').count()

    def command(text):
        if page.evaluate("document.activeElement?.id") != 'cb-input':
            page.keyboard.press('Control+Space')
        expect(bar).to_have_attribute('data-expanded', 'true')
        page.locator('#cb-input').fill(text)
        page.locator('#cb-input').press('Enter')

    def close_drawer():
        # On a phone the evidence drawer covers the page; close it before page-level actions.
        if width < 900 and page.locator('.drawer [data-act=close-drawer]').is_visible():
            page.locator('.drawer [data-act=close-drawer]').click()

    def exit_run():
        page.locator('#agent-console [data-bot=exit]').click()
        expect(sheet).to_have_count(0)

    # Fresh load: first paint while local models load, then the workspace.
    page.goto(url, wait_until='domcontentloaded')
    page.locator('#mission').first.wait_for(timeout=60000)
    shot('first-load')
    page.locator('[data-review],[data-act=try-policy]').first.wait_for(timeout=120000)
    shot('home')

    # Typed command through the floating bar; cursor and overlay at work.
    command('Fill this questionnaire using my policies')
    expect(sheet).to_have_attribute('data-phase', 'fill', timeout=30000)
    page.wait_for_function("()=>document.querySelectorAll('[data-mark=written]').length>=1", timeout=30000)
    expect(page.locator('.agent-cursor')).not_to_have_attribute('data-state', 'hidden')
    shot('running-cursor-overlay')
    if fake:
        expect(page.locator('#run-log .agent-event[data-tier=groq]').first).to_be_visible(timeout=10000)
        expect(bar.locator('.tier-badge')).to_have_attribute('data-tier', 'groq')

    # Takeover: the user's mouse pauses the agent; it continues once the user stops.
    page.mouse.move(30, height - 30)
    page.mouse.move(70, height - 70)
    expect(sheet).to_have_attribute('data-agent-state', 'takeover', timeout=3000)
    shot('takeover-paused')
    page.wait_for_function("()=>document.querySelector('#agent-console').dataset.agentState!=='takeover'", timeout=4000)
    expect(page.locator('#run-state')).to_have_text('Ready for review', timeout=40000)
    assert written() == 7, written()
    expect(page.locator('.portal-item[data-mark=blocked]')).to_have_count(1)
    shot('needs-review-checkpoint')
    exit_run()

    # Stop button, then Esc twice within one second.
    command('Fill the form')
    page.wait_for_function("()=>document.querySelectorAll('[data-mark=written]').length>=1", timeout=30000)
    page.locator('#agent-console [data-bot=stop]').click()
    expect(page.locator('#run-state')).to_have_text('Stopped')
    held = written()
    page.wait_for_timeout(600)
    assert written() == held < 7
    shot('stopped')
    exit_run()
    command('Fill the form')
    page.wait_for_function("()=>document.querySelectorAll('[data-mark=written]').length>=1", timeout=30000)
    page.keyboard.press('Escape')
    expect(page.locator('#run-state')).to_have_text('Paused')
    shot('paused-esc')
    page.keyboard.press('Escape')
    expect(page.locator('#run-state')).to_have_text('Stopped')
    exit_run()

    # Show me: points at each answer with its source, writes nothing.
    page.evaluate("localStorage.setItem('folio.agent.speed','fast')")
    command('Show me how to fill the privacy questions')
    expect(sheet).to_have_attribute('data-phase', 'show', timeout=30000)
    expect(page.locator('.agent-callout')).to_contain_text('Suggested:', timeout=10000)
    shot('show-me')
    expect(page.locator('#run-state')).to_have_text('Ready for review', timeout=30000)
    assert written() == 0
    exit_run()

    # Spoken command in the same bar: local Whisper, the agent starts on the transcript.
    page.keyboard.press('Control+Shift+Space')  # opens the bar and starts listening
    expect(bar).to_have_attribute('data-expanded', 'true')
    expect(bar).to_have_attribute('data-input', 'voice')
    expect(page.locator('#cb .cb-wave')).to_be_visible()
    shot('listening')
    expect(page.locator('#run-state')).to_have_text('Ready for review', timeout=90000)
    assert page.locator('#cb-input').input_value().lower().startswith('fill'), page.locator('#cb-input').input_value()
    assert written() == 1, written()
    voice = [m for m in page.evaluate('window.folioMetrics') if m['name'] == 'first-action' and m['input'] == 'voice']
    assert voice, 'no voice first-action metric'
    shot('spoken-done')
    exit_run()

    # Human checkpoint: drafts go to review, nothing is approved by the agent.
    page.evaluate("localStorage.setItem('folio.agent.speed','instant')")
    command('Fill the form')
    expect(page.locator('#run-state')).to_have_text('Ready for review', timeout=40000)
    page.locator('#agent-console [data-bot=review]').click()
    expect(page.locator('[data-review]')).to_have_count(8)
    assert not page.locator('[data-status="approved"]').count()
    shot('review-drafts')
    close_drawer()
    page.locator('[data-act=complete]').first.click()
    expect(page.locator('#modal')).to_contain_text('Review required')
    shot('export-blocked-until-review')
    page.keyboard.press('Escape')

    # Blocked unsupported answer: the SOC 2 row stays a gap with its reason.
    close_drawer()
    page.locator('[data-act=select-all]').check()
    page.locator('[data-act=bulk-approve]').first.click()
    page.locator('[data-act=gap]').first.click()
    shot('blocked-gap')
    page.locator('[data-act=confirm-gap]').click()

    # Complete and export; reopen the workbook.
    close_drawer()
    page.locator('[data-act=complete]').first.click()
    shot('complete')
    with page.expect_download() as download:
        page.locator('[data-act=export]').click()
    path = Path(tmp) / f'review-{width}.xlsx'
    download.value.save_as(path)
    sheet_xlsx = load_workbook(path)['Security']
    assert 'AES-256' in sheet_xlsx['C2'].value and 'Not verified' in sheet_xlsx['C5'].value
    page.keyboard.press('Escape')
    close_drawer()
    page.locator('.crumb [data-nav=home]').click()
    page.locator('[data-act=try-audit]').click()
    expect(page.locator('.drawer')).to_contain_text('provider')
    shot('audit-gap-drawer')
    close_drawer()
    page.locator('.crumb [data-nav=home]').click()

    # Quota fallback: both cloud tiers refuse, the agent continues on this device.
    if fake:
        page.route('**/api/llm/**', lambda route: route.continue_(headers={**route.request.headers, 'x-folio-test': 'wai-cap'}))
        command('Scan this questionnaire for gaps again')
        expect(page.locator('#run-state')).to_have_text('Scan complete', timeout=30000)
        expect(bar).to_have_attribute('data-fallback', 'quota', timeout=10000)
        expect(bar.locator('.cb-notice[data-kind=quota]')).to_be_visible()
        expect(bar.locator('.tier-badge')).to_have_attribute('data-tier', 'local')
        assert 'fallback' not in page.locator('#run-log').inner_text().lower()
        shot('quota-fallback')
        page.unroute('**/api/llm/**')
        exit_run()

    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'), 'horizontal overflow'
    assert not errors, errors
    assert not foreign, foreign
    page.close()
    print(f'PASS judge path at {width}px: {n[0]} screenshots in {shots}', flush=True)


with TemporaryDirectory() as tmp, sync_playwright() as p:
    audio = clip(Path(tmp))
    browser = p.chromium.launch(args=['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
                                      f'--use-file-for-fake-audio-capture={audio}%noloop'])
    for width in widths:
        run(browser, width, tmp)
    browser.close()
