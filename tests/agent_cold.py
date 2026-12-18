"""The agent accepts a request while model download is in progress."""
import asyncio, os
from playwright.async_api import async_playwright, expect

async def main():
    url=os.getenv('FOLIO_URL','http://127.0.0.1:8765')
    async with async_playwright() as p:
        browser=await p.chromium.launch()
        page=await browser.new_page()
        page.set_default_timeout(7000)
        gate=asyncio.Event()
        held=[]
        async def block(route):
            held.append(route.request.url)
            await gate.wait()
            await route.continue_()
        await page.route('**/api/draft',block)
        await page.route('**/weights/index.json',block)
        await page.goto(url,wait_until='domcontentloaded')
        await page.locator('#mission').first.wait_for(timeout=18000)
        await page.locator('.mission-start').click()
        await expect(page.locator('[data-buyer-form] textarea')).to_have_count(8)
        await expect(page.locator('#run-state')).to_have_text('Checking evidence')
        await page.locator('[data-bot=pause]').click()
        assert held
        gate.set()
        await page.locator('[data-open]').first.wait_for(timeout=90000,state='attached')
        await expect(page.locator('#run-state')).to_have_text('Paused')
        await page.locator('[data-bot=resume]').click()
        await expect(page.locator('#run-state')).to_have_text('Ready for review',timeout=60000)
        await expect(page.locator('#run-result')).to_contain_text('7 fields filled')
        await page.locator('[data-bot=review]').click()
        await expect(page.locator('[data-review]')).to_have_count(8)
        print('PASS sent a task before weights arrived, paused through download, resumed seven verified writes')
        await browser.close()

asyncio.run(main())
