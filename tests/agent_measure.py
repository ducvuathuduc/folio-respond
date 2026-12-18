"""Measure the numbers the submission docs report (plan.md §3.5). Prints one JSON object.

FOLIO_URL          site to measure (wrangler dev with the gateway, or the static preview)
FOLIO_REAL=1       gateway runs against real Groq / Workers AI: tier round trips use unique texts
                   (no cache) and count against the free quotas: 5 Groq + 3 Workers AI calls, plus
                   at most a few browser runs (identical commands are served from the gateway cache)
FOLIO_PREFER=1     server started with GATEWAY_ALLOW_PREFER=1, so Workers AI can be measured
FOLIO_VOICE=0      skip the spoken-command measurement
FOLIO_MEASURE_OUT  optional path for the JSON
Nothing here reads or prints a key."""
import json, os, statistics, sys, time, uuid, wave
from base64 import b64decode
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib import request as urlreq, error as urlerr
from playwright.sync_api import sync_playwright, expect

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
url = os.getenv('FOLIO_URL', 'http://127.0.0.1:8765').rstrip('/')
real = os.getenv('FOLIO_REAL') == '1'
prefer = os.getenv('FOLIO_PREFER') == '1'
out = {'measured_on': None, 'origin': url, 'real_tiers': real}
median = lambda xs: round(statistics.median(xs)) if xs else None
# The gateway allows 6 upstream calls per client per minute; real runs space their calls so none is refused.
pace = (lambda: time.sleep(11)) if real else (lambda: None)


def post(path, body, headers=None):
    data = json.dumps(body).encode()
    req = urlreq.Request(url + path, data=data, method='POST', headers={'content-type': 'application/json', **(headers or {})})
    start = time.perf_counter()
    try:
        with urlreq.urlopen(req, timeout=20) as resp:
            payload = json.loads(resp.read())
    except urlerr.HTTPError as err:
        payload = json.loads(err.read() or b'{}')
    except (urlerr.URLError, ValueError):
        payload = {}
    return round((time.perf_counter() - start) * 1000), payload


def tiers():
    """Round trips per tier, measured from this machine against the gateway."""
    questions = [{'key': '3', 'question': 'How long is customer data retained after account closure?'}]
    body = lambda text, **extra: {'v': 1, 'client': str(uuid.uuid4()), 'text': text, 'context': {
        'page': 'home', 'running': False, 'localPlan': {'action': 'unknown', 'scope': 'all'}, 'questions': questions, 'instructions': ''}, **extra}
    groq, groq_tiers = [], []
    for i in range(5):
        text = f'Fill only the privacy questions please, run {uuid.uuid4().hex[:8]}' if real else 'Fill only the privacy questions please'
        pace()
        ms, data = post('/api/llm/plan', body(text))
        groq_tiers.append(data.get('tier'))
        if data.get('tier') == 'groq' and not data.get('cached'):
            groq.append(ms)
        if not real:
            break
    out['groq_rtt_ms'] = groq
    out['groq_rtt_ms_median'] = median(groq)
    out['groq_rtt_ms_p90'] = round(sorted(groq)[max(0, int(len(groq) * 0.9 + 0.5) - 1)]) if groq else None
    out['groq_tiers_seen'] = groq_tiers
    cache = []
    pace()
    for _ in range(3):
        ms, data = post('/api/llm/plan', body('Fill only the privacy questions please'))
        if data.get('cached'):
            cache.append(ms)
    out['cache_hit_ms_median'] = median(cache)
    if prefer:
        wai = []
        for i in range(3 if real else 1):
            pace()
            ms, data = post('/api/llm/plan', body(f'Scan the security questions, run {uuid.uuid4().hex[:8]}', prefer='workers-ai'))
            if data.get('tier') == 'workers-ai':
                wai.append(ms)
        out['wai_rtt_ms'] = wai
        out['wai_rtt_ms_median'] = median(wai)
    pace()
    out['fake_gateway'] = bool(post('/api/llm/plan', body('Scan this form'))[1].get('fake'))
    if real:
        time.sleep(61)  # let the per-minute window empty before the browser runs


def browser_metrics(p, folder):
    args = []
    if os.getenv('FOLIO_VOICE', '1') == '1':
        from voice.asr.test_browser import sapi_fixture
        raw = folder / 'raw.wav'
        raw.write_bytes(b64decode(sapi_fixture(folder, 'Fill the form.')))
        clip = folder / 'clip.wav'
        with wave.open(str(raw), 'rb') as s, wave.open(str(clip), 'wb') as o:
            o.setparams(s.getparams())
            o.writeframes(b'\x00' * 6400 + s.readframes(s.getnframes()) + b'\x00' * 64000)
        args = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', f'--use-file-for-fake-audio-capture={clip}%noloop']
    browser = p.chromium.launch(args=args)
    out['measured_on'] = f"{time.strftime('%Y-%m-%d')}, {os.getenv('COMPUTERNAME', 'local machine')}, headless Chromium {browser.version}"

    def fresh(speed='normal'):
        page = browser.new_page(viewport={'width': 1440, 'height': 900}, accept_downloads=True)
        page.add_init_script(f"localStorage.setItem('folio.agent.speed','{speed}')")
        page.set_default_timeout(30000)
        start = time.perf_counter()
        page.goto(url)
        page.locator('[data-review],[data-act=try-policy]').first.wait_for(timeout=120000)
        return page, time.perf_counter() - start

    def typed(page, text):
        if page.evaluate("document.activeElement?.id") != 'cb-input':
            page.keyboard.press('Control+Space')
        page.locator('#cb-input').fill(text)
        page.locator('#cb-input').press('Enter')

    def receipt(page):
        with page.expect_download() as dl:
            page.locator('#agent-console [data-bot=receipt]').click()
        return json.loads(Path(dl.value.path()).read_text(encoding='utf8'))

    # Cold start to a usable workspace, and the LLM cost of exactly one run on a fresh page.
    page, cold = fresh()
    out['cold_ready_s'] = round(cold, 2)
    out['local_plan_ms_median'] = page.evaluate("""async()=>{const {planIntent}=await import('/agent-command.mjs');
      const cmds=['Fill this questionnaire using my policies','Fill only privacy questions','Scan this form','Show me how to fill the security questions',
       'What needs my attention?','Fill the form and send it','open settings','Điền các câu có bằng chứng','stop','undo'];
      const xs=[];for(let k=0;k<9;k++){const t=performance.now();for(let j=0;j<50;j++)for(const c of cmds)planIntent(c);xs.push((performance.now()-t)/(50*cmds.length))}
      xs.sort((a,b)=>a-b);return Math.round(xs[xs.length>>1]*1000)/1000}""")
    typed(page, 'Fill this questionnaire using my policies')
    expect(page.locator('#run-state')).to_have_text('Ready for review', timeout=60000)
    one = receipt(page)
    llm = one.get('llm') or {}
    out['llm_calls_per_run'] = llm.get('calls')
    out['llm_cached_per_run'] = llm.get('cached')
    out['llm_tiers_per_run'] = llm.get('tiers')
    # Uncached cost of one run: tokens billed now plus the original usage of any cache hits.
    out['llm_input_tokens_per_run'] = (llm.get('input') or 0) + (llm.get('cachedInput') or 0)
    out['llm_output_tokens_per_run'] = (llm.get('output') or 0) + (llm.get('cachedOutput') or 0)
    out['wai_neurons_per_run'] = llm.get('neurons')
    out['plan_tier'] = one.get('planTier')
    page.close()

    # First useful action and scan-to-read-back, typed, at normal and instant mouse speed.
    for speed, key in (('normal', 'scan_to_readback_ms_median'), ('instant', 'scan_to_readback_instant_ms_median')):
        page, _ = fresh(speed)
        elapsed = []
        for _ in range(3):
            typed(page, 'Fill this questionnaire using my policies')
            expect(page.locator('#run-state')).to_have_text('Ready for review', timeout=60000)
            elapsed.append(receipt(page)['elapsedMs'])
            page.locator('#agent-console [data-bot=exit]').click()
        firsts = [m['ms'] for m in page.evaluate('window.folioMetrics') if m['name'] == 'first-action' and m['input'] == 'typed']
        out[key] = median(elapsed)
        if speed == 'normal':
            out['first_action_typed_ms'] = firsts
            out['first_action_typed_ms_median'] = median(firsts)
        page.close()

    # Spoken command: first action counted from the first partial transcript.
    if args:
        page, _ = fresh()
        page.keyboard.press('Control+Shift+Space')
        expect(page.locator('#run-state')).to_have_text('Ready for review', timeout=90000)
        voice = [m['ms'] for m in page.evaluate('window.folioMetrics') if m['name'] == 'first-action' and m['input'] == 'voice']
        out['first_action_voice_ms_median'] = median(voice)
        page.close()

    # Scripted manual path vs agent path, to the same end point: 7 supported answers drafted, gap left.
    page, _ = fresh()
    typed(page, 'Scan this form')
    expect(page.locator('#run-state')).to_have_text('Scan complete', timeout=60000)
    texts = ['Customer data is encrypted at rest using AES-256.', 'Customer data is deleted within 30 days after account closure.',
             'Multi-factor authentication (MFA) is required for all employees.', None,
             'Employee access rights are reviewed quarterly by the security team.', 'Data in transit is encrypted using TLS 1.3.',
             'Encrypted backups are performed daily and stored in a separate region.', 'Customers are notified within 72 hours of a confirmed security incident.']
    actions = 0
    start = time.perf_counter()
    fields = page.locator('[data-buyer-form] textarea')
    for i, text in enumerate(texts):
        if not text:
            continue
        page.locator(f'[data-buyer-form] .portal-item >> nth={i} >> [data-inspect]').click()  # read the source
        fields.nth(i).click()
        fields.nth(i).press_sequentially(text, delay=60)  # about 40 words per minute
        actions += 3
    out['manual_seconds_scripted'] = round(time.perf_counter() - start, 1)
    out['manual_actions'] = actions
    out['manual_note'] = 'Scripted: open the source, click the field, type at 60 ms per character. Reading and copy-checking time not included.'
    page.locator('#agent-console [data-bot=exit]').click()
    typed(page, 'Fill this questionnaire using my policies')
    start = time.perf_counter()
    expect(page.locator('#run-state')).to_have_text('Ready for review', timeout=60000)
    out['agent_seconds'] = round(time.perf_counter() - start, 1)
    out['agent_actions'] = 1
    page.close()
    browser.close()


tiers()
with TemporaryDirectory() as tmp, sync_playwright() as p:
    browser_metrics(p, Path(tmp))
text = json.dumps(out, indent=1, ensure_ascii=False)
print(text)
if os.getenv('FOLIO_MEASURE_OUT'):
    Path(os.environ['FOLIO_MEASURE_OUT']).write_text(text, encoding='utf8')
