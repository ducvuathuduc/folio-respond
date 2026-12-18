"""Browser actions, interruption, preview isolation, approval and changed input. No media captures."""
import os, time, json
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from openpyxl import load_workbook
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

url=os.getenv('FOLIO_URL','http://127.0.0.1:8765')
with sync_playwright() as p, TemporaryDirectory() as tmp:
    browser=p.chromium.launch()
    page=browser.new_page(viewport={'width':1440,'height':900})
    errors=[]
    unsafe=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    # Same-origin POSTs to the LLM gateway (/api/llm/*) are allowed; everything else must stay GET on this origin.
    llm=lambda r: r.method=='POST' and urlsplit(r.url).netloc==urlsplit(url).netloc and urlsplit(r.url).path.startswith('/api/llm/')
    page.on('request',lambda r: unsafe.append(r.url) if r.url.startswith('http') and (urlsplit(r.url).netloc!=urlsplit(url).netloc or url.startswith('https:') and r.method!='GET' and not llm(r)) else None)
    page.set_default_timeout(9000)
    page.goto(url)
    page.locator('[data-open]').first.wait_for(timeout=90000)
    assert page.locator('#mission').count()==1
    def click(action):
        page.locator(f'[data-bot="{action}"]').first.click()
    def go(text):
        page.locator('#mission').fill(text)
        page.locator('#mission').press('Enter')
    go('Fill this form and send it')
    expect(page.locator('#mission-feedback')).to_contain_text('submit')
    assert not page.locator('[data-buyer-form]').count()
    go('Scan this form')
    expect(page.locator('#run-state')).to_have_text('Scan complete',timeout=30000)
    fields=page.locator('[data-buyer-form] textarea')
    assert fields.count()==8
    values=lambda:fields.evaluate_all('els=>els.map(e=>e.value)')
    assert not any(values())
    fields.nth(1).fill('Already set')
    click('fill')
    expect(page.locator('#run-state')).to_have_text('Ready for review',timeout=30000)
    assert sum(bool(v) for v in values())==7
    assert values()[1]=='Already set' and values()[3]==''
    assert 'AES-256' in values()[0]
    fields.first.fill('Edited by a human')
    click('undo')
    assert values()[:2]==['Edited by a human','Already set']
    assert not any(values()[2:])
    click('exit')
    go('Fill only privacy questions')
    expect(page.locator('#run-state')).to_have_text('Ready for review')
    assert sum(bool(v) for v in values())==1
    assert '30 days' in values()[1]
    click('exit')
    go('Fill the form')
    click('pause')
    expect(page.locator('#run-state')).to_have_text('Paused')
    partial=values()
    page.wait_for_timeout(200)
    assert partial==values()
    click('resume')
    expect(page.locator('#run-state')).to_have_text('Ready for review',timeout=30000)
    assert sum(bool(v) for v in values())==7
    assert values()[3]==''
    print('Metrics',page.locator('#run-result').inner_text(),flush=True)
    click('gap')
    expect(page.locator('#finding')).to_contain_text('provider')
    assert page.locator('[data-bot=receipt]').count()==1
    with page.expect_download() as saved:
        click('receipt')
    receipt=Path(tmp)/'run.json'
    saved.value.save_as(receipt)
    data=json.loads(receipt.read_text(encoding='utf8'))
    assert len(data['fields'])==8 and data['verified']==7
    assert data['fields'][3]['state']=='blocked' and data['batches']>0
    assert 'AES-256' not in receipt.read_text(encoding='utf8')
    fields.first.fill('My checked wording for AES-256')
    click('queue')
    click('review')
    expect(page.locator('[data-review]')).to_have_count(8)
    expect(page.locator('[data-review]').nth(3)).to_contain_text('Assigned to Alex Morgan')
    expect(page.locator('textarea[data-answer]').first).to_have_value('My checked wording for AES-256')
    assert not page.locator('[data-status="approved"]').count()
    page.locator('[data-act=complete]').first.click()
    expect(page.locator('#modal')).to_contain_text('Review required')
    page.keyboard.press('Escape')
    page.locator('[data-act=select-all]').check()
    page.locator('[data-act=bulk-approve]').first.click()
    page.locator('[data-act=gap]').first.click()
    page.locator('[data-act=confirm-gap]').click()
    page.locator('[data-act=complete]').first.click()
    with page.expect_download() as download:
        page.locator('[data-act=export]').click()
    path=Path(tmp)/'review.xlsx'
    download.value.save_as(path)
    sheet=load_workbook(path)['Security']
    assert 'AES-256' in sheet['C2'].value and 'Not verified' in sheet['C5'].value
    page.locator('.crumb [data-nav=home]').click()
    page.locator('[data-act=try-policy]').click()
    page.locator('#modal [name=days]').fill('27')
    page.locator('#modal [type=submit]').click()
    expect(page.locator('#modal')).to_contain_text('27 days',timeout=20000)
    page.keyboard.press('Escape')
    go('Điền các câu có bằng chứng và để lại câu chưa rõ')
    expect(page.locator('#run-state')).to_have_text('Ready for review',timeout=30000)
    assert '27 days' in values()[1]
    for width in [390,768,1280,1600]:
        page.set_viewport_size({'width':width,'height':860})
        assert page.locator('#agent-console').evaluate('el=>el.scrollWidth<=el.clientWidth+1')
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    assert not errors and not unsafe,(errors,unsafe)
    browser.close()
    print('PASS browser agent scan, edit, protected undo, pause, resume, verified writes, gap, Excel, scope, changed policy and responsive layout')
