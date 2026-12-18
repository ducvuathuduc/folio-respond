"""Exercise the actual microphone worklet and Whisper on a synthetic English command."""
import os, sys, wave, time
from pathlib import Path
from tempfile import TemporaryDirectory
from base64 import b64decode
from playwright.sync_api import sync_playwright,expect

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from voice.asr.test_browser import sapi_fixture
with TemporaryDirectory() as tmp, sync_playwright() as p:
    folder=Path(tmp)
    clip=folder/'command.wav'
    with wave.open(str(folder/'padded.wav'),'wb') as result:
        clip.write_bytes(b64decode(sapi_fixture(folder,'Fill the form.')))
        with wave.open(str(clip),'rb') as source:
            result.setparams(source.getparams())
            result.writeframes(b'\x00'*6400+source.readframes(source.getnframes())+b'\x00'*32000)
    browser=p.chromium.launch(args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream',f"--use-file-for-fake-audio-capture={folder/'padded.wav'}%noloop"])
    page=browser.new_page()
    page.set_default_timeout(60000)
    page.goto(os.environ.get('FOLIO_URL','http://127.0.0.1:8765'))
    page.locator('[data-open]').first.wait_for()
    page.locator('[data-bot=speak]').click()
    expect(page.locator('#mission-feedback')).to_contain_text('Listening')
    page.wait_for_timeout(1800)
    page.locator('[data-bot=speak]').click()
    page.locator('#agent-console').or_(page.locator('#mission-feedback').filter(has_text='Try ')).first.wait_for(timeout=75000)
    print('Recognized:',page.locator('#mission').input_value(),page.locator('#mission-feedback').inner_text(),flush=True)
    expect(page.locator('#run-state')).to_have_text('Ready for review',timeout=12000)
    assert page.locator('[data-mark=written]').count()==7
    assert not page.locator('[data-status=approved]').count()
    print('PASS audio to ASR to browser action to 7 read-backs, no approval or submission')
    browser.close()
