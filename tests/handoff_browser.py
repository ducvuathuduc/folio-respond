"""Exchange actual files between isolated Chromium workspaces."""

import json
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def save_assignment(page, row, reviewer):
    row.locator('[data-act=assign]').click()
    page.locator('#modal [name=owner]').fill(reviewer)
    page.get_by_role('button', name='Save assignment').click()
    expect(page.locator('#modal')).to_be_hidden()


def import_file(page, path):
    page.get_by_role('button', name='Import review file').click()
    page.locator('#modal [name=file]').set_input_files(path)
    page.get_by_role('button', name='Open review file').click()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    url = os.getenv('FOLIO_URL', 'http://127.0.0.1:8765')
    founder = browser.new_context(accept_downloads=True).new_page()
    reviewer = browser.new_context(accept_downloads=True, viewport={'width': 390, 'height': 844}).new_page()
    founder.set_default_timeout(20000)
    reviewer.set_default_timeout(20000)
    errors = []
    for page in (founder, reviewer):
        page.on('pageerror', lambda exc: errors.append(str(exc)))
        page.goto(url)

    founder.locator('[data-open]').first.click()
    row = founder.locator('[data-review]').nth(1)
    second = founder.locator('[data-review]').nth(2)
    row_id = row.get_attribute('data-review')
    second_id = second.get_attribute('data-review')
    row.locator('[data-answer]').fill('Fictional draft wording')
    row.locator('[data-notes]').fill('FOUNDER PRIVATE NOTE')
    row.locator('footer [data-act=comment]').click()
    founder.locator('#modal [name=comment]').fill('FOUNDER PRIVATE COMMENT')
    founder.get_by_role('button', name='Add comment').click()
    save_assignment(founder, row, 'Independent Reviewer')
    save_assignment(founder, second, 'Independent Reviewer')
    founder.locator('[data-nav=tasks]').click()
    founder.get_by_role('button', name='Create review request').click()
    founder.locator('#modal [name=assignment]').select_option(index=1)
    founder.get_by_role('button', name='Preview request').click()
    expect(founder.locator('#modal')).to_contain_text('Fictional draft wording')
    expect(founder.locator('#modal')).to_contain_text('sensitive information')
    founder.locator(f'#modal [name=row-{row_id}]').check()
    founder.locator(f'#modal [name=row-{second_id}]').check()
    with founder.expect_download() as item:
        founder.get_by_role('button', name='Download request').click()
    request_path = item.value.path()
    request_text = Path(request_path).read_text(encoding='utf-8')
    request = json.loads(request_text)
    assert set(request) == {'type', 'v', 'id', 'book', 'reviewer', 'rows'}
    assert set(request['rows'][0]) == {'row', 'question', 'wording'}
    assert {item['row'] for item in request['rows']} == {int(row_id), int(second_id)}
    assert 'FOUNDER PRIVATE' not in request_text

    reviewer.get_by_role('button', name='Show navigation').click()
    reviewer.locator('[data-nav=tasks]').click()
    traffic = []
    reviewer.on('request', lambda req: traffic.append(req.url) if req.method != 'GET' else None)
    import_file(reviewer, {'name': 'broken.json', 'mimeType': 'application/json', 'buffer': b'{broken'})
    expect(reviewer.locator('#problem')).to_contain_text('Invalid Folio review handoff')
    reviewer.get_by_role('button', name='Close dialog').click()
    import_file(reviewer, request_path)
    expect(reviewer.locator('#modal')).to_contain_text('Respond to review request')
    expect(reviewer.locator('#modal')).to_contain_text('Fictional draft wording')
    reviewer.locator(f'#modal [name=wording-{row_id}]').fill('Independent reviewer wording')
    reviewer.locator(f'#modal [name=comment-{row_id}]').fill('<img src=x onerror=alert(1)>')
    reviewer.locator(f'#modal [name=comment-{second_id}]').fill('Check the latest answer.')
    with reviewer.expect_download() as item:
        reviewer.get_by_role('button', name='Download response').click()
    response_path = item.value.path()
    assert traffic == []

    import_file(reviewer, response_path)
    expect(reviewer.locator('#problem')).to_contain_text('not created in this workspace')
    reviewer.get_by_role('button', name='Close dialog').click()

    founder.reload()
    founder.locator('[data-nav=tasks]').click()
    founder.locator(f'[data-task="{second_id}"]').click()
    save_assignment(founder, second, 'Another Reviewer')
    founder.locator('[data-nav=tasks]').click()
    import_file(founder, response_path)
    expect(founder.locator('#modal')).to_contain_text('Review returned suggestions')
    expect(founder.locator('#modal')).to_contain_text('Row or evidence changed')
    expect(founder.locator('#modal')).to_contain_text('<img src=x onerror=alert(1)>')
    expect(founder.locator('#modal img')).to_have_count(0)
    expect(founder.locator(f'#modal [name=row-{second_id}]')).to_have_count(0)
    founder.locator(f'#modal [name=row-{row_id}]').select_option('draft')
    founder.get_by_role('button', name='Apply selected suggestions').click()
    expect(founder.locator('#modal')).to_be_hidden()

    founder.reload()
    founder.locator('[data-nav=tasks]').click()
    import_file(founder, response_path)
    expect(founder.locator('#modal')).to_contain_text('Already applied')
    expect(founder.get_by_role('button', name='Apply selected suggestions')).to_have_count(0)
    founder.get_by_role('button', name='Close dialog').click()
    founder.locator(f'[data-task="{row_id}"]').click()
    expect(row.locator('[data-answer]')).to_have_value('Independent reviewer wording')
    expect(row).to_have_attribute('data-status', 'pending')
    row.locator('footer [data-act=comment]').click()
    expect(founder.locator('#modal')).to_contain_text('FOUNDER PRIVATE COMMENT')
    expect(founder.locator('#modal')).to_contain_text('<img src=x onerror=alert(1)>')
    expect(founder.locator('#modal img')).to_have_count(0)
    assert not errors, errors
    browser.close()
    print('PASS Chromium review handoff, isolated files, scope, escaping, drift and replay protection')
