"""Exercise local library approval, filters, CSV, and XLSX in Chromium."""
from datetime import date, timedelta
import os
from pathlib import Path
from tempfile import TemporaryDirectory

from openpyxl import Workbook
from playwright.sync_api import expect, sync_playwright

BASE = os.getenv("FOLIO_URL", "http://127.0.0.1:8765")


def library_button(page, name):
    return page.locator(f'[data-library="{name}"]')


def submit(page):
    page.locator('#modal button[type="submit"]').click()


def open_import(page, name, contents, mime):
    library_button(page, 'import').click()
    page.locator('[name=library_file]').set_input_files({
        'name': name, 'mimeType': mime, 'buffer': contents,
    })
    submit(page)


def approve(page, index=0):
    page.locator(f'[name=library_select_{index}]').check()
    page.locator('[name=library_confirm]').check()
    submit(page)


def main():
    with sync_playwright() as playwright, TemporaryDirectory() as temp:
        browser = playwright.chromium.launch()
        page = browser.new_page(viewport={'width': 1366, 'height': 768}, accept_downloads=True)
        failures = []
        page.on('pageerror', lambda error: failures.append(str(error)))
        page.goto(BASE)
        page.set_default_timeout(20000)

        page.locator('[data-nav=knowledge]').click()
        expect(page.get_by_role('heading', name='Knowledge library')).to_be_visible()
        library_button(page, 'import').click()
        expect(page.locator('#modal')).to_contain_text('clean company workspace')
        page.locator('#modal [data-act=close]').click()

        page.get_by_role('button', name='Settings', exact=True).click()
        page.locator('[data-act=blank]').click()
        page.locator('#modal [name=company]').fill('Library Test')
        submit(page)
        page.locator('[data-nav=knowledge]').click()
        csv = b'Question,Answer,Segment,Customer\r\nAre backups encrypted?,Encrypted,Platform,Private account\r\nContact?,a@example.com,,Buyer\r\n'
        open_import(page, 'prior.csv', csv, 'text/csv')
        expect(page.locator('#modal')).to_contain_text('Review imported responses')
        expect(page.locator('#modal')).not_to_contain_text('Private account')
        expect(page.locator('[name=library_select_0]')).not_to_be_checked()
        approve(page, 1)
        expect(page.get_by_role('alert')).to_contain_text('possible contact')
        page.locator('[name=library_select_1]').uncheck()
        page.locator('[name=library_a_0]').fill('Nightly backups are encrypted.')
        page.locator('[name=library_expiry]').fill(str(date.today() + timedelta(days=5)))
        approve(page)
        expect(page.locator('#modal')).to_be_hidden()
        expect(page.locator('[data-library-reference]')).to_have_count(1)
        expect(page.get_by_text('Nightly backups are encrypted.', exact=True)).to_be_visible()

        page.get_by_role('searchbox', name='Search knowledge base').fill('missing preview')
        expect(page.get_by_text('No references match these filters.')).to_be_visible()
        library_button(page, 'clear').click()
        library_button(page, 'filter').click()
        page.locator('#modal [name=segment]').select_option('platform')
        page.locator('#modal [name=status]').select_option('expiring')
        submit(page)
        expect(page.locator('[data-library-reference]')).to_have_count(1)
        page.locator('[data-library-tab=topics]').click()
        expect(page.locator('summary').filter(has_text='Data protection')).to_be_visible()
        page.locator('[data-library-tab=evidence]').click()
        expect(page.locator('.library-document [data-evidence-state=expiring]')).to_be_visible()
        library_button(page, 'source').click()
        expect(page.locator('#modal')).to_contain_text('Edit document')
        page.locator('#modal [data-act=close]').first.click()
        library_button(page, 'clear').click()
        page.locator('[data-library-tab=answers]').click()

        with page.expect_download() as export:
            library_button(page, 'export').click()
        content = Path(export.value.path()).read_text(encoding='utf-8-sig')
        assert 'Nightly backups are encrypted.' in content and 'a@example.com' not in content

        open_import(page, 'prior.csv', csv, 'text/csv')
        page.locator('[name=library_a_0]').fill('Nightly backups are encrypted.')
        approve(page)
        expect(page.get_by_role('alert')).to_contain_text('duplicates')
        page.locator('[name=library_a_0]').fill('No')
        submit(page)
        expect(page.get_by_role('alert')).to_contain_text('conflicts')
        page.locator('#modal [data-act=close]').first.click()

        workbook = Workbook()
        workbook.active.title = 'Ignore'
        other = workbook.create_sheet('Approved')
        other.append(['Question', 'Answer'])
        other.append(['Require MFA?', 'MFA is mandatory for administrators.'])
        path = Path(temp) / 'prior.xlsx'
        workbook.save(path)
        open_import(page, path.name, path.read_bytes(),
                    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        expect(page.locator('#modal')).to_contain_text('Map prior responses')
        page.locator('[name=library_sheet]').select_option(label='Approved')
        submit(page)
        expect(page.locator('#modal')).to_contain_text('Review imported responses')
        expect(page.locator('[name=library_q_0]')).to_have_value('Require MFA?')
        approve(page)
        expect(page.locator('[data-library-reference]')).to_have_count(2)
        page.reload()
        page.locator('[data-nav=knowledge]').click()
        expect(page.locator('[data-library-reference]')).to_have_count(2)
        page.locator('[data-library-tab=issues]').click()
        expect(page.get_by_text('No duplicate or conflicting questions match these filters.')).to_be_visible()
        page.evaluate("""() => new Promise((resolve, reject) => {
            const request = indexedDB.open('FolioReview');
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                const connection = request.result;
                const tx = connection.transaction('local', 'readwrite');
                const store = tx.objectStore('local');
                const load = store.get('workspace');
                load.onsuccess = () => {
                    const db = load.result;
                    const missing = { ...db.memory[1], question: 'Legacy reference',
                                      q: 'legacy reference', sourceId: 'missing-source' };
                    db.memory.push({ ...db.memory[0] }, missing);
                    store.put(db, 'workspace');
                };
                tx.oncomplete = () => { connection.close(); resolve(); };
                tx.onerror = () => reject(tx.error);
            };
        })""")
        page.reload()
        page.locator('[data-nav=knowledge]').click()
        page.locator('[data-library-tab=issues]').click()
        expect(page.locator('summary').filter(has_text='Duplicate · Require MFA?')).to_be_visible()
        page.locator('[data-library-tab=answers]').click()
        expect(page.get_by_text('Missing source', exact=True).filter(visible=True)).to_be_visible()
        library_button(page, 'stale').click()
        submit(page)
        expect(page.locator('[data-library-reference]')).to_have_count(3)
        expect(page.get_by_text('Legacy reference', exact=True)).not_to_be_visible()
        library_button(page, 'remove').first.click()
        submit(page)
        expect(page.locator('[data-library-reference]')).to_have_count(2)
        screenshots = Path(os.getenv('FOLIO_LIBRARY_SCREENSHOTS', temp))
        screenshots.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=screenshots / 'library-desktop.png')
        page.set_viewport_size({'width': 390, 'height': 844})
        page.screenshot(path=screenshots / 'library-mobile.png')
        assert page.locator('#main .content').evaluate('(el) => el.scrollWidth <= el.clientWidth')
        tab_bounds = page.locator('[data-library-tab=evidence]').bounding_box()
        assert tab_bounds and tab_bounds['x'] + tab_bounds['width'] <= 390
        assert not failures, failures
        print('Library approval, privacy gate, segment and source filters, CSV export, conflicts, XLSX, reload, stale removal, and mobile layout passed.')
        browser.close()


if __name__ == '__main__':
    main()
