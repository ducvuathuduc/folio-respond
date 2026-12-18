"""Exercise the founder's attachment and reference disclosure boundaries."""
import json,os
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright,expect

with sync_playwright() as p, TemporaryDirectory() as folder:
    b=p.chromium.launch()
    page=b.new_page(viewport={'width':1440,'height':940})
    page.set_default_timeout(7000)
    errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.goto(os.environ.get('FOLIO_URL','http://127.0.0.1:8765'))
    page.get_by_text('Vendor Risk Assessment',exact=True).first.wait_for(timeout=90000)
    page.get_by_text('Vendor Risk Assessment',exact=True).first.click()
    def act(name):
        page.locator(f'[data-act="{name}"]').first.click()
    def save():
        page.locator('#modal [type=submit]').click()
        expect(page.locator('#modal')).to_be_hidden()
    def nav(name):
        page.locator(f'.sidebar [data-nav="{name}"]').first.click()
    assert page.locator('[data-act="attach"]').count()==8
    act('attach')
    page.locator('input[name="attachment"]').first.check()
    save()
    expect(page.locator('[data-review]').first).to_contain_text("1 attachment")
    page.keyboard.press('Alt+ArrowDown')
    expect(page.locator('.drawer').locator('.source-link').first).to_contain_text('retention')
    page.keyboard.press('Alt+ArrowUp')
    act('approve')
    nav('knowledge')
    act('extension')
    with page.expect_download() as dl:
        save()
    target=Path(folder)/'references.json'
    dl.value.save_as(target)
    packet=json.loads(target.read_text(encoding='utf8'))
    assert packet['format']=='folio-approved-v1'
    assert len(packet['answers'])==1 and 'AES-256' in packet['answers'][0]['answer']
    assert 'Meridian Health' not in target.read_text(encoding='utf8')
    nav('home')
    page.get_by_text('Vendor Risk Assessment',exact=True).first.click()
    act('select-all')
    act('bulk-approve')
    act('gap')
    act('confirm-gap')
    act('complete')
    with page.expect_download() as dl:
        act('attachments')
    target=Path(folder)/'evidence.txt'
    dl.value.save_as(target)
    assert 'AES-256' in target.read_text(encoding='utf8')
    assert 'Nimbus' not in target.read_text(encoding='utf8')
    assert not errors,errors
    print('PASS row attachments, hotkeys, approved-only portal references, scoped evidence download')
    b.close()
