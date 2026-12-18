"""In-browser voice smoke test. The microphone is always a synthetic fixture."""
import os, time, json
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

base=os.environ.get('FOLIO_URL','http://127.0.0.1:8765')
out=Path('artifacts')
out.mkdir(exist_ok=True)
fixture=Path('voice/asr/example.wav').resolve()
with sync_playwright() as p:
    browser=p.chromium.launch(args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream',f'--use-file-for-fake-audio-capture={fixture}'])
    page=browser.new_page(viewport={'width':1440,'height':900})
    page.set_default_timeout(90000)
    failures=[]
    bad=[]
    fetched=[]
    page.context.on('request',lambda req:fetched.append(req.url))
    page.on('pageerror',lambda e:failures.append(str(e)))
    # Same-origin POSTs to the LLM gateway are allowed (audit C7); voice itself never sends anything.
    page.on('request',lambda req:bad.append(req.url) if req.url.startswith('http') and (urlsplit(req.url).netloc!=urlsplit(base).netloc or (base.startswith('https') and req.method!='GET' and not (req.method=='POST' and urlsplit(req.url).path.startswith('/api/llm/')))) else None)
    page.on('response',lambda res:print('HTTP',res.status,res.url,flush=True) if res.status>=400 else None)
    page.on('console',lambda m:print(m.type,m.text[:190],flush=True) if m.type=='error' else None)
    page.add_init_script("""window.outputAudio=[];
      const start=AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start=function(...args) {
        const pcm=this.buffer?.getChannelData(0);
        if(pcm) window.outputAudio.push([this.buffer.duration,Math.max(...pcm.subarray(0,24000).map(Math.abs))]);
        return start.apply(this,args);
      }""")
    def press(name):page.locator('[data-voice="'+name+'"]').first.click()
    def command(text):
        page.locator('#voice-command').fill(text)
        page.locator('#voice-command').press('Enter')
    try:
        page.goto(base)
        page.get_by_text('Vendor Risk Assessment',exact=True).first.wait_for()
        press('quick')
        expect(page.locator('.v-id')).to_have_text('C2')
        assert not page.locator('[data-voice=configure]').count()
        start=time.monotonic()
        press('sample')
        expect(page.locator('.v-id')).to_have_text('C3',timeout=100000)
        expect(page.locator('.v-transcript')).to_contain_text('Next question',ignore_case=True)
        print('Whisper sample to navigation',round(time.monotonic()-start,2),flush=True)
        page.screenshot(path=out/'voice-transcript.png')
        start=time.monotonic()
        press('play')
        expect(page.locator('#voice-status')).to_contain_text('Playback finished',timeout=130000)
        expect(page.locator('#voice-status')).to_contain_text('pre-rendered')
        played=page.evaluate('outputAudio')
        assert any(length>0.5 and amplitude>0.015 for length,amplitude in played),played
        assert not any('/tts/kokoro-' in x for x in fetched)
        assert any('/readback/' in x for x in fetched)
        print('Kokoro sample playback',round(time.monotonic()-start,2),played,flush=True)
        page.locator('[data-review]').nth(1).locator('[data-answer]').fill('Review this answer with Morgan.')
        press('play')
        expect(page.locator('#voice-status')).to_contain_text('Playing',timeout=130000)
        assert any('/tts/kokoro-' in x for x in fetched),fetched
        assert len(page.evaluate('outputAudio'))>len(played)
        press('end')
        assert not page.locator('#voice-bar').count()
        press('open')
        press('mic')
        expect(page.locator('#voice-status')).to_contain_text('Listening')
        page.wait_for_timeout(1700)
        press('mic')
        expect(page.locator('.v-transcript')).to_contain_text('Heard',timeout=45000)
        print('Fake mic transcript',page.locator('.v-transcript').inner_text(),flush=True)
        assert page.locator('[data-status=approved]').count()==0
        command('go to retention')
        press('evidence')
        expect(page.locator('#voice-bar')).to_contain_text('30 days')
        page.locator('#voice-file').set_input_files(fixture)
        expect(page.locator('.v-id')).to_have_text('C4',timeout=45000)
        expect(page.locator('.v-transcript')).to_contain_text('Audio file')
        assert not bad,bad
        assert not failures,failures
        print('PASS audio sample, speech synthesis, abort, virtual microphone, upload, trusted origin only')
    except BaseException:
        page.screenshot(path=out/'voice-failure.png')
        print('Browser errors',failures,flush=True)
        if page.locator('#voice-bar').count():print(page.locator('#voice-bar').inner_text()[:650],flush=True)
        raise
    finally:
        browser.close()
