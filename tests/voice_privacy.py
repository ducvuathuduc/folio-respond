"""Run locally only. Synthetic token, local transport interception, no vendor request."""
from playwright.sync_api import sync_playwright,expect
from pathlib import Path
import os
base=os.getenv("FOLIO_PRIVATE_URL","http://127.0.0.1:8767")
assert base.startswith("http://127.0.0.1:")
with sync_playwright() as driver:
    browser=driver.chromium.launch()
    page=browser.new_page(viewport={'width':1440,'height':900})
    outbound=[]
    errors=[]
    page.on('pageerror',lambda err: errors.append(str(err)))
    page.route('https://**/*',lambda route:(outbound.append(route.request.method),route.abort()))
    page.set_default_timeout(6500)
    page.goto(base)
    press=lambda name:page.locator(f'[data-voice="{name}"]').first.click()
    def cmd(text):
        page.locator('#voice-command').fill(text)
        page.locator('#voice-command').press('Enter')
    press('quick')
    press('configure')
    page.locator('[name=token]').fill('sk_reject_this_fake_key')
    page.get_by_role('button',name='Use Cartesia').click()
    expect(page.locator('dialog[open]')).to_contain_text('short-lived')
    page.locator('[name=token]').fill('dummy-secret-only-in-memory')
    page.get_by_role('button',name='Use Cartesia').click()
    expect(page.locator('#voice-bar')).to_contain_text('Cartesia')
    cmd('Read answer')
    page.wait_for_timeout(600)
    assert not outbound, 'Transcription triggered an unconfirmed call'
    expect(page.locator('#voice-status')).to_contain_text('Read aloud')
    page.locator('[data-answer]').first.fill('Updated for private review')
    expect(page.locator('.v-passage')).to_contain_text('Updated for private review')
    press('play')
    expect(page.locator('#voice-status')).to_contain_text('Cartesia voice request failed')
    assert outbound==['POST']
    page.locator('[data-act=find]').click()
    cmd('Add note Security review')
    page.locator('#search').fill('incident')
    assert page.locator('[data-voice=apply]').count()==0
    assert 'encrypted at rest' not in page.locator('#voice-bar').inner_text()
    press('end')
    assert not page.locator('[name=token]').count()
    assert not errors,errors
    print('PASS bearer key refusal, no speech-initiated upload, visible text, stale search cancellation')
    browser.close()
