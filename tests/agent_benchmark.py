"""Warm, synthetic browser benchmark. No input delay or human review is simulated."""
import os,statistics,time
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from urllib.parse import urlsplit
import json

url=os.getenv('FOLIO_URL','http://127.0.0.1:8765')
with sync_playwright() as p:
    browser=p.chromium.launch()
    page=browser.new_page(viewport={'width':1366,'height':820})
    start=time.monotonic()
    page.goto(url,wait_until='domcontentloaded')
    page.locator('#mission').first.wait_for(timeout=60000)
    launch=round(1000*(time.monotonic()-start))
    page.locator('[data-open]').first.wait_for(timeout=120000)
    prep=round(1000*(time.monotonic()-start))
    bad=[]
    # Same-origin POSTs to the LLM gateway (/api/llm/*) are allowed.
    llm=lambda req: req.method=='POST' and urlsplit(req.url).netloc==urlsplit(url).netloc and urlsplit(req.url).path.startswith('/api/llm/')
    page.on('request',lambda req:bad.append(req.method) if req.url.startswith('https:') and (req.method!='GET' and not llm(req) or urlsplit(url).netloc!=urlsplit(req.url).netloc) else None)
    observed=[]
    for iteration in range(5):
        page.locator('.mission-start').click()
        expect(page.locator('#run-state')).to_have_text('Ready for review',timeout=30000)
        assert 'fallback' not in page.locator('#run-log').inner_text().lower()
        answers=page.locator('[data-buyer-form] textarea').evaluate_all('items=>items.map(el=>el.value)')
        expected=['AES-256','30 days','MFA','','quarterly','TLS 1.3','daily','72 hours']
        for i,word in enumerate(expected):
            if word:assert word in answers[i],(i,word,answers[i])
            else:assert not answers[i]
        assert page.locator('[data-mark=written]').count()==7
        with page.expect_download() as dl:page.locator('[data-bot=receipt]').click()
        receipt=json.loads(dl.value.path().read_text())
        assert receipt['verified']==7 and receipt['approvedByAgent']==0 and not receipt['submitted']
        assert receipt['batches']>0
        observed.append(receipt['elapsedMs'])
        page.locator('[data-bot=exit]').click()
    assert not bad
    print(json.dumps(dict(origin=url,toCommandMs=launch,toWorkspaceMs=prep,verified=7,blocked=1,scanToReadbackMs=observed,medianMs=statistics.median(observed),n=5)))
    browser.close()
