"""Exercise Folio through a running loopback instance in a fresh browser."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from openpyxl import load_workbook

base=os.getenv('FOLIO_URL','http://127.0.0.1:8765')
out=Path('artifacts')
out.mkdir(exist_ok=True)
with sync_playwright() as p:
    browser=p.chromium.launch()
    page=browser.new_page(viewport={'width':1600,'height':794},accept_downloads=True)
    failures=[]
    page.on('pageerror',lambda e: failures.append(str(e)))
    page.goto(base)
    page.set_default_timeout(15000)
    page.get_by_text('Vendor Risk Assessment',exact=True).first.wait_for()
    page.screenshot(path=out/'home.png')
    page.get_by_text('Vendor Risk Assessment',exact=True).first.click()
    page.locator('[data-review]').first.wait_for()
    page.screenshot(path=out/'review.png')
    assert page.locator('[data-review]').count()==8
    assert 'AES-256' in page.locator('textarea[data-answer]').first.input_value()
    page.locator('[data-act="approve"]').first.click()
    page.reload()
    page.get_by_text('Vendor Risk Assessment',exact=True).first.click()
    expect(page.locator('[data-review]').first).to_have_attribute('data-status','approved')
    page.locator('[data-act="select-all"]').first.click()
    page.locator('[data-act="bulk-approve"]').click()
    page.locator('[data-act="gap"]').first.click()
    page.locator('[data-act="confirm-gap"]').click()
    page.locator('[data-act="complete"]').first.click()
    with page.expect_download() as dl:
        page.locator('[data-act="export"]').click()
    dl.value.save_as(out/'approved.xlsx')
    book=load_workbook(out/'approved.xlsx')
    assert 'AES-256' in book['Security']['C2'].value
    assert '30 days' in book['Security']['C3'].value
    assert any('Not verified' in str(row[2].value) for row in list(book['Security'].rows)[1:])
    page.locator('[data-nav="documents"]').first.click()
    page.locator('[data-edit-source]').filter(has_text='30 days').first.click()
    text=page.locator('#modal textarea[name=text]')
    text.fill(text.input_value().replace('30 days','14 days'))
    page.locator('#modal button[type=submit]').click()
    page.locator('#modal').wait_for(state='hidden')
    page.locator('[data-nav="home"]').first.click()
    page.get_by_text('Vendor Risk Assessment',exact=True).first.click()
    expect(page.locator('[data-review]').first).to_have_attribute('data-status','approved')
    expect(page.locator('[data-review]').nth(1)).to_have_attribute('data-status','stale')
    assert '14 days' in page.locator('[data-answer]').nth(1).input_value()
    page.screenshot(path=out/'changed.png')
    page.locator('[data-review]').nth(1).locator('[data-act="approve"]').click()
    page.locator('[data-act="complete"]').first.click()
    with page.expect_download() as dl:
        page.locator('[data-act="export"]').click()
    dl.value.save_as(out/'revised.xlsx')
    assert '14 days' in load_workbook(out/'revised.xlsx')['Security']['C3'].value
    assert not failures,failures
    print('Real browser review, reload, gap, export, changed evidence and second export passed')
    browser.close()
