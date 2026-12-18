"""Use real synthetic PCM examples and observe the actual worksheet target."""
from playwright.sync_api import sync_playwright, expect
import os
from pathlib import Path
from urllib.parse import urlsplit

base=os.getenv('FOLIO_URL','http://127.0.0.1:8765')
out=Path("artifacts")
out.mkdir(exist_ok=True)
with sync_playwright() as p:
    browser=p.chromium.launch()
    tab=browser.new_page(viewport={'width':1440,'height':910})
    errors=[]
    sent=[]
    tab.on('pageerror',lambda err: errors.append(str(err)))
    tab.on('request',lambda req:sent.append(req.url) if req.url.startswith('http') and urlsplit(req.url).netloc!=urlsplit(base).netloc else None)
    tab.set_default_timeout(6000)
    tab.goto(base)
    tab.locator('[data-voice=quick]').first.wait_for(timeout=90000)
    tab.locator('[data-voice=quick]').first.click()
    assert tab.locator('#voice-example').count()==1
    for name,value,expectation in [('example','Next question','C3'),('next-gap','Next gap','C5'),('what-changed','What changed','C5')]:
        tab.locator('#voice-example').select_option(name)
        tab.locator('[data-voice=sample]').click()
        expect(tab.locator('.v-transcript')).to_contain_text(value,ignore_case=True,timeout=60000)
        expect(tab.locator('.v-id')).to_have_text(expectation)
        print(name,tab.locator('.v-transcript').inner_text(),expectation,flush=True)
    expect(tab.locator('#voice-status')).to_contain_text('No changes')
    tab.screenshot(path=out/'voice-examples.png')
    assert not errors and not sent,(errors,sent)
    tab.set_viewport_size({'width':390,'height':844})
    expect(tab.locator('.drawer')).to_have_count(0)
    assert tab.evaluate('document.documentElement.scrollWidth<=innerWidth')
    tab.screenshot(path=out/'voice-examples-mobile.png')
    browser.close()
