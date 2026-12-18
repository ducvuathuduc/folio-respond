"""Exercise the local document library with synthetic evidence in Chromium."""
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def date_in(days):
    return (datetime.now(timezone.utc).date() + timedelta(days=days)).isoformat()


base = os.getenv('FOLIO_URL', 'http://127.0.0.1:8765')
with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={'width': 1440, 'height': 900}, accept_downloads=True)
    page.set_default_timeout(20000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(base)
    page.locator('[data-nav="documents"]').click()
    old = page.locator('[data-edit-source]').filter(has_text='30 days').first
    row = old.locator('..')
    row.get_by_role('button', name='Impact', exact=True).click()
    modal = page.locator('#modal')
    impact = modal.locator('[data-doc="row"]').first
    source_row = impact.get_attribute('data-row')
    impact.click()
    expect(page.locator('.drawer')).to_be_visible()
    expect(page.locator(f'[data-review="{source_row}"].focused')).to_be_visible()
    page.locator('[data-nav="documents"]').click()
    old.click()
    editor = modal.locator('textarea[name="text"]')
    editor.fill(editor.input_value().replace('30 days', '14 days'))
    modal.get_by_label('Folder').fill('Compliance evidence')
    modal.get_by_label('Tags (comma separated)').fill('Synthetic, Audit, synthetic')
    modal.get_by_label('NDA required').check()
    modal.get_by_label('Allow attachment').uncheck()
    modal.get_by_label('Valid through').fill(date_in(5))
    modal.get_by_label('In-app reminder days before expiry (0 turns it off)').fill('7')
    modal.get_by_role('button', name='Save document').click()
    expect(modal).to_be_hidden()
    expect(page.get_by_role('heading', name='Expiry reminders (1)')).to_be_visible()
    expect(page.get_by_role('heading', name='Recent document edits')).to_be_visible()
    expect(page.locator('.doc-audit')).to_contain_text('Revised')
    if path := os.getenv('FOLIO_DOC_SCREENSHOT'):
        page.screenshot(path=path)

    page.get_by_role('button', name='Expiring soon', exact=True).click()
    expect(page.locator('[data-edit-source]')).to_have_count(1)
    page.get_by_role('button', name='All folders', exact=True).click()
    modal.get_by_role('button', name='Compliance evidence', exact=True).click()
    query = page.get_by_role('searchbox', name='Search documents')
    query.fill('unmatched-query')
    expect(page.locator('[data-edit-source]')).to_have_count(0)
    query.fill('synthetic')
    expect(page.locator('[data-edit-source]')).to_have_count(1)
    page.get_by_role('button', name='Expiry dates', exact=True).click()
    modal.get_by_label('From').fill(date_in(6))
    modal.get_by_role('button', name='Apply').click()
    expect(page.locator('[data-edit-source]')).to_have_count(0)
    page.get_by_role('button', name='Clear dates', exact=True).click()

    revised = page.locator('.doc-library-row').filter(has_text='14 days')
    expect(revised).to_contain_text('NDA required')
    expect(revised).to_contain_text('Internal use')
    revised.get_by_role('button', name='Preview', exact=True).click()
    expect(modal.locator('pre')).to_contain_text('14 days')
    with page.expect_download() as capture:
        modal.get_by_role('button', name='Download text', exact=True).click()
    assert '14 days' in Path(capture.value.path()).read_text(encoding='utf-8')
    modal.get_by_role('button', name='Version history', exact=True).click()
    modal.get_by_role('button', name='Compare version 1', exact=True).click()
    expect(modal.locator('pre').first).to_contain_text('30 days')
    expect(modal.locator('pre').last).to_contain_text('14 days')

    page.reload()
    page.locator('[data-nav="documents"]').click()
    revised.get_by_role('button', name='Versions', exact=True).click()
    expect(modal.get_by_role('button', name='Compare version 1', exact=True)).to_be_visible()
    modal.get_by_role('button', name='Close dialog').click()
    page.locator('[data-act="source"]').click()
    expect(modal.get_by_role('heading', name='Add document')).to_be_visible()
    modal.get_by_label('Document title').fill('Expired test evidence')
    modal.get_by_label('Valid through').fill(date_in(-1))
    modal.get_by_label('Source text').fill('Synthetic expiration test only.')
    modal.get_by_role('button', name='Save document').click()
    expect(modal).to_be_hidden()
    page.get_by_role('button', name='Expired', exact=True).click()
    expired = page.locator('[data-edit-source]').filter(has_text='Expired test evidence')
    expect(expired).to_be_visible()
    page.set_viewport_size({'width': 390, 'height': 844})
    assert page.locator('.content').evaluate('(e) => e.scrollWidth === e.clientWidth')
    expired.click()
    modal.get_by_role('button', name='Remove document').click()
    modal.get_by_role('button', name='Remove', exact=True).click()
    expect(modal).to_be_hidden()
    expect(expired).to_have_count(0)
    expect(page.locator('.doc-audit')).to_contain_text('Removed Expired test evidence')
    assert not errors, errors
    print('Document metadata, date filters, citation links, preview, download, audit, reminders and revision persistence passed')
    browser.close()
