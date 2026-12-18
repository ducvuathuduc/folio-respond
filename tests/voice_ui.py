"""Real browser interaction with a fresh local or public Folio workspace."""
from playwright.sync_api import sync_playwright,expect
from pathlib import Path
import os
out=Path('artifacts')
out.mkdir(exist_ok=True)
base=os.environ.get('FOLIO_URL','http://127.0.0.1:8765')
with sync_playwright() as p:
    browser=p.chromium.launch()
    page=browser.new_page(viewport={'width':1440,'height':920})
    errors=[]
    page.on('pageerror',lambda err: errors.append(str(err)))
    page.set_default_timeout(10000)
    page.goto(base)
    page.get_by_text('Vendor Risk Assessment',exact=True).first.wait_for(timeout=90000)
    page.get_by_text('Vendor Risk Assessment',exact=True).first.click()
    assert page.locator('[data-voice="open"]').count()==1
    def voice(command):
        page.locator(f'[data-voice="{command}"]').first.click()
    def type_cmd(text):
        page.locator('#voice-command').fill(text)
        page.locator('#voice-command').press('Enter')
    voice('open')
    expect(page.locator('#voice-bar')).to_contain_text('C2')
    type_cmd('Show the evidence for data retention')
    expect(page.locator('#voice-bar')).to_contain_text('C3')
    expect(page.locator('#voice-bar')).to_contain_text('30 days')
    page.screenshot(path=out/'voice-open.png')
    type_cmd('Approve it and send it.')
    expect(page.locator('#voice-bar')).to_contain_text('on screen')
    expect(page.locator('[data-review]').nth(1)).to_have_attribute('data-status','pending')
    type_cmd('Change answer to within 14 days')
    expect(page.locator('#voice-bar')).to_contain_text('does not match')
    assert page.locator('[data-voice=apply]').count()==0
    type_cmd('Add note Confirm the deletion policy with IT')
    expect(page.locator('[data-notes]').nth(1)).to_have_value('')
    voice('apply')
    expect(page.locator('[data-notes]').nth(1)).to_have_value('Confirm the deletion policy with IT')
    type_cmd('Next gap')
    expect(page.locator('#voice-bar')).to_contain_text('C5')
    expect(page.locator('#voice-bar')).to_contain_text('provider')
    type_cmd('Change answer to Yes')
    assert page.locator('[data-voice=apply]').count()==0
    type_cmd('Go to retention')
    type_cmd('Add note This must not apply')
    voice('next')
    assert not page.locator('[data-voice=apply]').count()
    expect(page.locator('[data-notes]').nth(1)).to_have_value('Confirm the deletion policy with IT')
    voice('mic')
    expect(page.locator('#voice-status')).to_have_class('voice-error',timeout=9000)
    expect(page.locator('#voice-status')).to_contain_text('microphone',ignore_case=True)
    voice('end')
    assert page.locator('#voice-bar').count()==0
    page.locator('.crumb [data-nav=home]').click()
    page.locator('[data-voice=quick]').first.click()
    expect(page.locator('#voice-bar')).to_be_visible()
    page.set_viewport_size({'width':390,'height':844})
    expect(page.locator('.drawer')).to_have_count(0)
    page.screenshot(path=out/'voice-mobile.png')
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    page.keyboard.press('Escape')
    expect(page.locator('#voice-bar')).to_have_count(0)
    assert not errors,errors
    browser.close()
    print('PASS voice navigation, evidence, cross-row cancellation, dictation, no auto-approval, mic denial and mobile')
