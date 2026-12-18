"""A first-time visitor can run an evidence change with a new value."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright,expect

origin=os.getenv('FOLIO_URL','http://127.0.0.1:8765')
out=Path('artifacts')
out.mkdir(exist_ok=True)
with sync_playwright() as p:
    browser=p.chromium.launch()
    page=browser.new_page(viewport={'width':1440,'height':900})
    failures=[]
    page.on('pageerror',lambda err: failures.append(str(err)))
    page.set_default_timeout(9000)
    page.goto(origin)
    page.locator('[data-open]').first.wait_for(timeout=90000)
    page.screenshot(path=out/'judge-entry.png')
    assert page.locator('[data-act=try-policy]').count()==1
    page.locator('[data-act=try-policy]').click()
    page.locator('#modal [name=days]').fill('17')
    page.locator('#modal [type=submit]').click()
    expect(page.locator('#modal')).to_contain_text('17 days',timeout=20000)
    expect(page.locator('#modal [data-jump]')).to_have_count(2)
    timing=page.locator('[data-impact-ms]')
    assert timing.count()==1 and float(timing.get_attribute('data-impact-ms'))>0
    print('Impact refresh',timing.inner_text(),flush=True)
    page.screenshot(path=out/'judge-result.png')
    page.locator('#modal [data-jump]').first.click()
    row=page.locator('[data-status=stale]').first
    expect(row).to_contain_text('30 days')
    expect(row).to_contain_text('17 days')
    assert page.locator('[data-status=approved]').count()==0
    page.locator('[data-act=complete]').click()
    expect(page.locator('#modal')).to_contain_text('Review required')
    page.keyboard.press('Escape')
    page.locator('.crumb [data-nav=home]').click()
    page.locator('[data-act=try-audit]').click()
    expect(page.locator('.drawer')).to_contain_text("provider")
    page.locator('.crumb [data-nav=home]').click()
    page.set_viewport_size({'width':390,'height':844})
    page.screenshot(path=out/'judge-mobile.png')
    assert page.locator('.content').evaluate('e=>e.scrollWidth<=e.clientWidth')
    assert not failures,failures
    print('PASS visible first-use test, two changed rows, human gate, scope gap and mobile')
    browser.close()
