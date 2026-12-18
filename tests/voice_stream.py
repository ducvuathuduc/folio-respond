"""Stream a synthetic spoken command through web/voice-stream.mjs listen() with Chromium's fake microphone.

Asserts rolling local Whisper partials before the final transcript, end-of-speech auto-stop, the
NoSpeech error on silence, and that audio never leaves the page (same-origin GETs only).
"""
import json
import os
import sys
import time
import wave
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from voice.asr.test_browser import command_clip

BASE = os.environ.get('FOLIO_URL', 'http://127.0.0.1:8765').rstrip('/')
PAGE = """import {listen, createWaveform} from '/voice-stream.mjs';
window.runs = [];
document.querySelector('#start').addEventListener('click', () => {
  const run = {events: []};
  window.runs.push(run);
  const wave = createWaveform(document.querySelector('canvas'));
  const listener = listen(window.listenOptions || {});
  for (const type of ['start', 'level', 'partial', 'final', 'error', 'end']) {
    listener.addEventListener(type, event => {
      if (type === 'level') { wave.push(event.detail.level); run.levels = (run.levels || 0) + 1; return; }
      run.events.push({type, ...event.detail, state: listener.state});
      if (type === 'end') { wave.destroy(); run.done = true; }
    });
  }
});"""


def wait(page, predicate, seconds):
    # wait_for_function evaluates strings, which the production CSP forbids; poll instead.
    deadline = time.monotonic() + seconds
    while not page.evaluate(predicate):
        assert time.monotonic() < deadline, f'timed out waiting for {predicate}'
        page.wait_for_timeout(100)


def run(p, clip, options):
    browser = p.chromium.launch(args=[
        '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
        f'--use-file-for-fake-audio-capture={clip}%noloop'])
    page = browser.new_page()
    page.set_default_timeout(60000)
    bad, errors = [], []
    origin = urlsplit(BASE).netloc
    page.on('request', lambda r: bad.append((r.method, r.url))
            if r.url.startswith('http') and (urlsplit(r.url).netloc != origin or r.method != 'GET') else None)
    page.on('pageerror', lambda e: errors.append(str(e)))
    csp = page.request.get(f'{BASE}/voice-stream.mjs').headers.get('content-security-policy', '')
    page.route(f'{BASE}/voice-stream-test.mjs', lambda route: route.fulfill(content_type='text/javascript', body=PAGE))
    page.route(f'{BASE}/voice-stream-test', lambda route: route.fulfill(
        content_type='text/html', headers={'content-security-policy': csp} if csp else {},
        body='<!doctype html><button id="start">Speak</button><canvas width="96" height="24"></canvas>'
             '<script type="module" src="/voice-stream-test.mjs"></script>'))
    page.goto(f'{BASE}/voice-stream-test')
    wait(page, '() => !!window.runs', 10)
    page.evaluate('options => { window.listenOptions = options; }', options)
    page.get_by_role('button', name='Speak').click()
    wait(page, '() => !!window.runs[0]?.done', 60)
    result = page.evaluate('window.runs[0]')
    metrics = page.evaluate('window.folioMetrics || []')
    browser.close()
    assert not bad, bad
    assert not errors, errors
    return result, metrics


with TemporaryDirectory() as temp, sync_playwright() as p:
    folder = Path(temp)
    clip = command_clip(folder, 'Fill only the privacy questions please.')
    result, metrics = run(p, clip, {})
    events = result['events']
    types = [event['type'] for event in events]
    print('Events', json.dumps(events), flush=True)
    print('ASR metrics', json.dumps(metrics), flush=True)
    assert types[0] == 'start', types
    assert types[-2:] == ['final', 'end'], types
    assert types.count('final') == 1, types
    assert 'partial' in types and types.index('partial') < types.index('final'), types
    final = next(event for event in events if event['type'] == 'final')
    assert 'fill' in final['text'].lower(), final
    assert events[-1]['reason'] == 'final', events[-1]
    assert result['levels'] >= 20, result['levels']
    first = next(event for event in events if event['type'] == 'partial')
    print(f"first partial {first['ms']} ms after start: {first['text']!r}; final {final['ms']} ms: {final['text']!r}", flush=True)

    silent = folder / 'silent.wav'
    with wave.open(str(silent), 'wb') as file:
        file.setparams((1, 2, 16000, 0, 'NONE', 'not compressed'))
        file.writeframes(b'\x00\x00' * 16000 * 3)
    result, _ = run(p, silent, {'maxSeconds': 2})
    types = [event['type'] for event in result['events']]
    assert 'final' not in types and 'partial' not in types, types
    assert result['events'][-2]['type'] == 'error' and result['events'][-2]['name'] == 'NoSpeech', result['events']
    print('PASS streaming partials before final, auto-stop on end of speech, NoSpeech on silence, audio stays on the page')
