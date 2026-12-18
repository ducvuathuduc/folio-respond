"""Skydive-style agent behaviour on the static preview (no gateway, so plans stay on-device).

Command bar shortcut, typed command, visible cursor and ring, takeover pause and auto-resume,
Pause/Resume, Stop, double Esc, show-me without writes, the click deny-list, settings and
reset memory (workspace untouched), and no horizontal overflow at 390 and 1440 px."""
import json, os, time
from playwright.sync_api import sync_playwright, expect

url = os.getenv('FOLIO_URL', 'http://127.0.0.1:8765')
DUMP_IDB = """async()=>{const out={};for(const info of await indexedDB.databases()){const db=await new Promise((ok,no)=>{const r=indexedDB.open(info.name);r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
 for(const name of db.objectStoreNames){out[info.name+'/'+name]=await new Promise(ok=>{const q=db.transaction(name).objectStore(name).getAll();q.onsuccess=()=>ok(JSON.stringify(q.result))})}db.close()}return out}"""


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={'width': 1440, 'height': 900})
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.add_init_script("localStorage.setItem('folio.agent.speed','slow')")
        page.set_default_timeout(15000)
        page.goto(url)
        page.locator('[data-review],[data-act=try-policy]').first.wait_for(timeout=90000)
        bar = page.locator('#cb')
        sheet_state = lambda: page.locator('#agent-console').get_attribute('data-agent-state')
        fields = page.locator('[data-buyer-form] textarea')
        values = lambda: fields.evaluate_all('els=>els.map(e=>e.value)')
        written = lambda: page.locator('[data-mark=written]').count()

        def command(text):
            if page.evaluate("document.activeElement?.id") != 'cb-input':
                page.keyboard.press('Control+Space')
            expect(bar).to_have_attribute('data-expanded', 'true')
            page.locator('#cb-input').fill(text)
            page.locator('#cb-input').press('Enter')

        def wait_running_fill():
            expect(page.locator('#agent-console')).to_have_attribute('data-phase', 'fill', timeout=30000)

        # 1. Ctrl+Space opens the bar and focuses the input; Esc with nothing running closes it.
        expect(bar).to_have_attribute('data-expanded', 'false')
        page.keyboard.press('Control+Space')
        expect(bar).to_have_attribute('data-expanded', 'true')
        assert page.evaluate("document.activeElement.id") == 'cb-input'
        page.keyboard.press('Escape')
        expect(bar).to_have_attribute('data-expanded', 'false')

        # 2. Typed command runs; the cursor is visible and moves; the ring sits on the active field.
        command('Fill the form')
        wait_running_fill()
        cursor = page.locator('.agent-cursor')
        assert cursor.get_attribute('data-state') != 'hidden'
        first = cursor.evaluate('e=>e.style.transform')
        page.wait_for_function('t=>document.querySelector(".agent-cursor").style.transform!==t', arg=first, timeout=10000)
        ring = page.locator('.agent-ring')
        expect(ring).not_to_have_attribute('hidden', '')
        box = ring.bounding_box()
        assert box and box['width'] > 20 and box['height'] > 10
        active = page.evaluate("""()=>{const r=document.querySelector('.agent-ring').getBoundingClientRect();
          const cx=r.left+r.width/2,cy=r.top+r.height/2;return [...document.querySelectorAll('[data-buyer-form] textarea')].some(t=>{const b=t.getBoundingClientRect();return cx>=b.left&&cx<=b.right&&cy>=b.top&&cy<=b.bottom})}""")
        assert active, 'ring is not on a form field'
        expect(bar.locator('.tier-badge')).to_have_attribute('data-tier', 'local')
        metrics = page.evaluate('window.folioMetrics')
        first_action = [m for m in metrics if m['name'] == 'first-action']
        assert first_action and first_action[0]['input'] == 'typed' and first_action[0]['ms'] < 2000, metrics

        # 3. Takeover: the user's mouse pauses the agent; it resumes on its own after the user stops.
        page.mouse.move(40, 860)
        page.mouse.move(80, 820)
        expect(page.locator('#agent-console')).to_have_attribute('data-agent-state', 'takeover', timeout=3000)
        expect(page.locator('#run-state')).to_have_text('Paused')
        expect(bar.locator('.cb-notice[data-kind=takeover]')).to_be_visible()
        held = written()
        page.wait_for_timeout(700)
        assert written() == held, 'agent wrote while the user had control'
        page.wait_for_function("()=>document.querySelector('#agent-console').dataset.agentState!=='takeover'", timeout=3000)
        expect(page.locator('#run-state')).to_have_text('Ready for review', timeout=30000)
        assert written() == 7
        # Human checkpoint: the agent points at Review drafts and never clicks it.
        expect(ring).to_have_attribute('data-kind', 'warn')
        expect(page.locator('.agent-callout')).to_contain_text('Your decision')
        page.wait_for_timeout(400)
        assert page.locator('[data-review]').count() == 0
        page.locator('[data-bot=exit]').click()

        # 4. Pause then Resume from the sheet.
        command('Fill the form')
        wait_running_fill()
        page.locator('#agent-console [data-bot=pause]').click()
        expect(page.locator('#agent-console')).to_have_attribute('data-agent-state', 'paused')
        held = written()
        page.wait_for_timeout(2200)
        assert written() == held and sheet_state() == 'paused', 'explicit pause must not auto-resume'
        page.locator('#agent-console [data-bot=resume]').click()
        expect(page.locator('#run-state')).to_have_text('Ready for review', timeout=30000)
        page.locator('[data-bot=exit]').click()

        # 5. Stop button: no further writes, completed drafts stay, Undo and Review stay available.
        command('Fill the form')
        page.wait_for_function("()=>document.querySelectorAll('[data-mark=written]').length>=1", timeout=30000)
        page.locator('#agent-console [data-bot=stop]').click()
        expect(page.locator('#run-state')).to_have_text('Stopped')
        expect(page.locator('#agent-console')).to_have_attribute('data-agent-state', 'stopped')
        held = written()
        page.wait_for_timeout(800)
        assert written() == held and 1 <= held < 7
        expect(page.locator('#agent-console [data-bot=undo]')).to_be_visible()
        expect(page.locator('#agent-console [data-bot=review]')).to_be_visible()
        page.locator('[data-bot=exit]').click()

        # 6. Esc pauses, a second Esc within one second stops.
        command('Fill the form')
        page.wait_for_function("()=>document.querySelectorAll('[data-mark=written]').length>=1", timeout=30000)
        page.keyboard.press('Escape')
        expect(page.locator('#run-state')).to_have_text('Paused')
        expect(page.locator('#agent-step')).to_contain_text('Esc again')
        page.keyboard.press('Escape')
        expect(page.locator('#run-state')).to_have_text('Stopped')
        held = written()
        page.wait_for_timeout(800)
        assert written() == held < 7
        page.locator('[data-bot=exit]').click()

        # 7. Settings: speed persists; show-me points at answers and writes nothing.
        page.locator('#cb [data-bot=settings]').click()
        settings = page.locator('#agent-settings')
        expect(settings).to_be_visible()
        settings.locator('[name=agent-speed]').select_option('fast')
        assert page.evaluate("localStorage.getItem('folio.agent.speed')") == 'fast'
        settings.locator('[data-bot=settings-close]').click()
        expect(settings).to_have_count(0)
        page.locator('#cb [data-bot=mode]').click()
        expect(page.locator('#cb [data-bot=mode]')).to_have_attribute('aria-pressed', 'true')
        command('Fill the form')
        expect(page.locator('#agent-console')).to_have_attribute('data-phase', 'show', timeout=30000)
        expect(page.locator('.agent-callout')).to_contain_text('Suggested:', timeout=10000)
        expect(page.locator('#run-state')).to_have_text('Ready for review', timeout=30000)
        assert not any(values()) and written() == 0
        expect(page.locator('#agent-console [data-bot=fill]')).to_be_visible()
        expect(page.locator('#agent-console [data-bot=review]')).to_be_hidden()
        page.locator('[data-bot=exit]').click()
        page.locator('#cb [data-bot=mode]').click()

        # 8. Deny-list unit check in the page: the cursor refuses export and approve.
        refused = page.evaluate("""async()=>{const {createCursor,denied}=await import('/agent-cursor.mjs');const c=createCursor();const out=[];
          for(const act of ['export','approve','bulk-approve','confirm-gap','finish']){const b=document.createElement('button');b.dataset.act=act;b.textContent=act;let hit=false;b.onclick=()=>hit=true;document.body.append(b);
           out.push({act,denied:denied(b),clicked:await c.click(b),hit});b.remove()}
          const ok=document.createElement('button');let hit=false;ok.onclick=()=>hit=true;document.body.append(ok);const clicked=await c.click(ok);ok.remove();c.destroy();return {out,plain:{clicked,hit}}}""")
        assert all(r['denied'] and not r['clicked'] and not r['hit'] for r in refused['out']), refused
        assert refused['plain'] == {'clicked': True, 'hit': True}, refused

        # 9. Reset memory clears folio.agent.* only; the workspace stays byte-identical.
        page.evaluate("localStorage.setItem('folio.agent.recent','[\"x\"]');localStorage.setItem('folio.agent.instructions','Be brief')")
        client = page.evaluate("localStorage.getItem('folio.agent.client')")
        before = page.evaluate(DUMP_IDB)
        assert before, 'no IndexedDB workspace found'
        page.locator('#cb [data-bot=settings]').click()
        page.locator('#agent-settings [data-bot=reset-memory]').click()
        expect(page.locator('#agent-settings .agent-models')).to_contain_text('Agent memory cleared')
        left = page.evaluate("Object.keys(localStorage).filter(k=>k.startsWith('folio.agent.'))")
        assert set(left) <= {'folio.agent.client'}, left
        if client:
            assert page.evaluate("localStorage.getItem('folio.agent.client')") == client
        assert page.evaluate(DUMP_IDB) == before, 'reset memory changed the workspace'
        page.keyboard.press('Escape')

        # 10. Blocked command: warns and does nothing.
        command('Fill the form and send it to the buyer')
        expect(bar.locator('.cb-status')).to_contain_text('submit')
        assert page.locator('#agent-console').count() == 0

        # 11. No horizontal overflow with the bar open and a run sheet, at 390 and 1440.
        command('Scan this form')
        expect(page.locator('#run-state')).to_have_text('Scan complete', timeout=30000)
        for width in (390, 1440):
            page.set_viewport_size({'width': width, 'height': 844})
            page.keyboard.press('Control+Space') if page.locator('#cb').get_attribute('data-expanded') != 'true' else None
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'), width

        # 12. From the review page the bar targets the open (non-first) questionnaire, and a founder's
        # review-page edit made while the run is open survives Review drafts.
        page.set_viewport_size({'width': 1440, 'height': 900})
        page.locator('#agent-console [data-bot=exit]').click()
        expect(page.locator('#agent-console')).to_have_count(0)
        first_title = page.locator('[data-open]').first.locator('strong').inner_text().strip()
        page.locator('[data-open]').nth(1).click()
        page.locator('[data-review]').first.wait_for()
        title = page.locator('.reviewHead .crumb b').inner_text().strip()
        assert title and title != first_title, (title, first_title)
        command('Fill the form')
        expect(page.locator('#run-state')).to_have_text('Ready for review', timeout=30000)
        sheet_title = page.locator('#agent-console .portal-scroll h2').inner_text().strip()
        assert sheet_title == title, ('sheet acts on another questionnaire', sheet_title, title)
        key = page.locator('#agent-console [data-mark=written]').first.get_attribute('data-cell')
        assert key, 'no draft written on the second questionnaire'
        founder = 'Founder wording, typed on the review page.'
        page.locator(f'[data-review="{key}"] textarea[data-answer]').fill(founder)
        page.locator('#agent-console [data-bot=review]').click()
        expect(page.locator('#agent-console')).to_have_count(0)
        expect(page.locator('.reviewHead .crumb b')).to_have_text(title)
        expect(page.locator(f'[data-review="{key}"] textarea[data-answer]')).to_have_value(founder)
        expect(page.locator('#toast')).to_contain_text('you edited on the review page')
        assert not errors, errors
        browser.close()
        print('PASS command bar, typed command, cursor and ring, takeover pause and resume, pause/resume, stop, double Esc, '
              'show me without writes, deny-list, settings, reset memory, blocked warning, 390/1440 layout, '
              'open questionnaire targeted, review-page edit kept')


main()
