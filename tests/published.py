"""Check the public HTTPS app with fictional inputs in a new Chromium context."""
import os,time,io
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright,expect
from openpyxl import load_workbook

base=os.environ['FOLIO_URL']
out=Path('artifacts')
out.mkdir(exist_ok=True)
with sync_playwright() as driver:
    browser=driver.chromium.launch()
    page=browser.new_page(viewport={'width':1600,'height':900},accept_downloads=True)
    page.set_default_timeout(90000)
    errors=[]
    requests=[]
    page.on('request',lambda req: requests.append((req.method,req.url)))
    page.on('response',lambda r: print('Bad status',r.status,r.url,flush=True) if r.status>=400 else None)
    page.on('console',lambda m:print('Console',m.type,m.text[:200],flush=True) if m.type=='error' else None)
    page.on('pageerror',lambda e: errors.append(str(e)))
    t=time.monotonic()
    try:
        response=page.goto(base,wait_until='domcontentloaded')
        print('Initial status',response.status,'CSP',response.headers.get('content-security-policy','absent')[:105],flush=True)
        page.get_by_text('Vendor Risk Assessment',exact=True).first.wait_for()
        print('Time to interactive sample, seconds',round(time.monotonic()-t,2),flush=True)
        page.screenshot(path=out/'public-home.png')
        page.locator('[data-nav=settings]').first.click()
        expect(page.locator('main')).to_contain_text('MiniLM',timeout=4000)
        page.locator('[data-nav=home]').click()
        page.get_by_text('Vendor Risk Assessment',exact=True).click()
        row=page.locator('[data-review]').nth(1)
        row.locator('.qtitle').click()
        page.get_by_text('Generate answer',exact=True).first.click()
        t=time.monotonic()
        page.locator('[data-act=generate]').first.click()
        expect(page.locator('#modal')).to_contain_text('FLAN-T5',timeout=90000)
        print('Generator dialog, seconds',round(time.monotonic()-t,2),flush=True)
        expect(page.locator('#modal')).to_contain_text('30 days')
        page.screenshot(path=out/'public-generator.png')
        page.locator('#modal button[type=submit]').click()
        page.locator('[data-act=select-all]').check()
        page.locator('[data-act=bulk-approve]').click()
        page.locator('[data-act=gap]').first.click()
        page.locator('[data-act=confirm-gap]').click()
        page.locator('[data-act=complete]').click()
        with page.expect_download() as dl:
            page.locator('[data-act=export]').click()
        dl.value.save_as(out/'public-approved.xlsx')
        sheets=load_workbook(out/'public-approved.xlsx')
        assert '30 days' in sheets['Security']['C3'].value
        assert 'Not verified' in sheets['Security']['C5'].value
        page.locator('[data-nav=documents]').click()
        page.locator('[data-edit-source]').filter(has_text='30 days').first.click()
        text=page.locator('#modal [name=text]')
        text.fill(text.input_value().replace('30 days','45 days'))
        page.locator('#modal button[type=submit]').click()
        page.locator('#modal').wait_for(state='hidden')
        page.locator('[data-nav=home]').click()
        page.get_by_text('Vendor Risk Assessment',exact=True).click()
        expect(row).to_have_attribute('data-status','stale')
        expect(page.locator('[data-review]').first).to_have_attribute('data-status','approved')
        row.locator('.qtitle').click()
        expect(row.locator('textarea[data-answer]')).to_have_value('Customer data is deleted within 45 days after account closure.')
        page.screenshot(path=out/'public-change.png')
        row.locator('[data-act=approve]').click()
        page.locator('[data-act=complete]').click()
        with page.expect_download() as dl:
            page.locator('[data-act=export]').click()
        dl.value.save_as(out/'public-revised.xlsx')
        assert '45 days' in load_workbook(out/'public-revised.xlsx')['Security']['C3'].value
        bad=[(m,url) for m,url in requests if url.startswith('http') and (m!='GET' or urlsplit(url).netloc!=urlsplit(base).netloc)]
        assert not bad,bad
        assert not errors,errors
        print('PASS two reviewed downloads, 30 to 45 days, provider gap, only same-origin GETs.',len(requests),flush=True)
    except Exception:
        page.screenshot(path=out/'public-error.png')
        print(errors,page.locator('body').inner_text()[:230])
        raise
    finally:
        browser.close()
