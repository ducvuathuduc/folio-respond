"""Actual browser tests of custom imports, integrity, model and workspace boundaries."""
import os
from pathlib import Path
from openpyxl import Workbook, load_workbook
from playwright.sync_api import sync_playwright, expect

base=os.getenv("FOLIO_URL","http://127.0.0.1:8765")
out=Path("artifacts")
out.mkdir(exist_ok=True)
wb=Workbook()
ws=wb.active
ws.title="Buyer"
ws.append(["Question","Answer","Preserve"])
ws.append(["How long is customer data retained after account closure?", "Existing response", "=1+3"])
ws.append(["Do you have a current SOC 2 Type II report?",None,"Leave alone"])
wb.create_sheet("Price").append(["Fixed"])
wb.save(out/"buyer.xlsx")
with sync_playwright() as p:
    browser=p.chromium.launch()
    tab=browser.new_page(viewport={"width":1366,"height":768})
    errors=[]
    tab.on('pageerror',lambda e:errors.append(str(e)))
    tab.set_default_timeout(10000)
    tab.goto(base)
    def nav(name):
        tab.locator(f'[data-nav="{name}"]').first.click()
    def act(name):
        tab.locator(f'[data-act="{name}"]').first.click()
    def submit():
        tab.locator('#modal button[type=submit]').click()
    def field(name,text):
        tab.locator(f'#modal [name="{name}"]').fill(text)
    tab.get_by_text("Vendor Risk Assessment",exact=True).first.wait_for()
    for page in ["profile","documents","knowledge","analytics","rooms","trust","customers","uploads","activity","settings","help","home"]:
        nav(page)
        tab.screenshot(path=out/(page+"-desktop.png"))
        assert tab.locator(".content").inner_text().strip()
    tab.get_by_text("Vendor Risk Assessment",exact=True).first.click()
    tab.locator('[data-review]').nth(1).locator('.qtitle').click()
    tab.get_by_text("Generate answer",exact=True).click()
    act("generate")
    expect(tab.locator("#modal")).to_contain_text("30 days",timeout=30000)
    tab.screenshot(path=out/'generated.png')
    submit()
    nav("home")
    act("new")
    field("company","Seashell")
    submit()
    tab.locator("#xlsx").set_input_files(out/"buyer.xlsx")
    submit()
    field("customer","Orchid")
    tab.screenshot(path=out/'mapping.png')
    submit()
    expect(tab.locator('[data-answer]').first).to_have_value('Existing response')
    assert not tab.locator('.drawer').get_by_text('Atlas Labs').count()
    nav("documents")
    act("source")
    field("title","Deletion policy")
    field("text","Customer data is deleted within 14 days after account closure.")
    submit()
    expect(tab.locator('#modal')).to_be_hidden()
    nav("home")
    tab.get_by_text("buyer",exact=True).click()
    expect(tab.locator('[data-answer]').first).to_have_value("Customer data is deleted within 14 days after account closure.")
    act('approve')
    act('gap')
    act('confirm-gap')
    act('complete')
    with tab.expect_download() as dl:
        act('export')
    dl.value.save_as(out/'orchid.xlsx')
    outbook=load_workbook(out/'orchid.xlsx')
    assert outbook['Buyer']['C2'].value=='=1+3'
    assert outbook['Buyer']['B2'].value.startswith("Customer data")
    assert outbook['Price']['A1'].value=='Fixed'
    nav('home')
    tab.set_viewport_size({"width":390,"height":844})
    tab.locator('[data-tab=completed]').click()
    tab.screenshot(path=out/'mobile.png')
    tab.get_by_text("buyer",exact=True).click()
    tab.screenshot(path=out/'mobile-review.png')
    assert tab.evaluate("document.body.scrollWidth<=innerWidth")
    assert not errors,errors
    print('Passed navigation, local generation, private import, new evidence, formula roundtrip and mobile width')
    browser.close()
