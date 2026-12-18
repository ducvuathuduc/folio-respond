"""Exercise the DOM driver against a local Chromium form."""

from pathlib import Path
from playwright.sync_api import sync_playwright


SOURCE = Path(__file__).resolve().parents[1] / "web" / "agent-driver.mjs"

TEST = r"""
async source => {
  const url = URL.createObjectURL(new Blob([source], {type: 'text/javascript'}));
  const {scan, createDriver} = await import(url);
  URL.revokeObjectURL(url);
  const form = document.querySelector('[data-buyer-form]');
  const field = document.querySelector('#one');
  const two = document.querySelector('#two');
  const stale = document.querySelector('#stale');
  const assert = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  const find = (key, items) => items.find(item => item.key === key);
  const items = scan(form);
  assert(items.map(item => item.key).join() ===
    'a,b,locked,mismatch,stale,side-effect,dup,dup', 'visible fields only in DOM order');
  assert(find('a', items).question === 'Evidence retained?', 'normalized label without nested controls');
  assert(find('a', items).eligible, 'blank textarea eligible');
  assert(!find('locked', items).eligible, 'read-only textarea ineligible');
  assert(!items.filter(item => item.key === 'dup').some(item => item.eligible), 'duplicate keys ineligible');
  const driver = createDriver(form);
  const events = [];
  for (const type of ['input', 'change']) {
    field.addEventListener(type, () => events.push(type));
  }
  assert(driver.fill('a', 'Evidence   retained?', 'Thirty days.').ok, 'native fill');
  assert(document.activeElement === field && field.value === 'Thirty days.', 'focus and observed value');
  assert(events.join() === 'input,change', 'native events delivered in order');
  assert(find('a', driver.scan()).occupied, 'scan reflects live value');
  assert(!driver.fill('a', 'Evidence retained?', 'Overwrite').ok, 'no overwriting');
  assert(driver.verify()[0].ok, 'verified untouched write');
  assert(!driver.fill('secret', 'Enter your API key', 'value').ok, 'no credentials');
  assert(!driver.fill('hidden', 'Hidden?', 'value').ok, 'no hidden controls');
  assert(!driver.fill('locked', 'Locked?', 'value').ok, 'no readonly controls');
  assert(!driver.fill('outside', 'Outside?', 'value').ok, 'no outside controls');
  assert(!driver.fill('dup', 'First?', 'value').ok, 'no ambiguous controls');
  document.querySelector('#first').remove();
  assert(!driver.fill('dup', 'Second?', 'value').ok, 'ambiguous baseline never grants write access');
  assert(!driver.fill('b', 'Renewal?', 'value').ok, 'wrong label rejected');
  stale.replaceWith(stale.cloneNode(true));
  assert(!driver.fill('stale', 'Stale?', 'value').ok, 'same id with new node rejected');
  document.querySelector('[for=mismatch]').textContent = 'Changed?';
  assert(!driver.fill('mismatch', 'Changed?', 'value').ok, 'pre-run label changed');
  document.querySelector('#side-effect').addEventListener('focus', event => {
    event.target.value = 'Entered on focus';
  });
  assert(!driver.fill('side-effect', 'Focus effect?', 'value').ok, 'recheck after focus');
  assert(document.querySelector('#side-effect').value === 'Entered on focus', 'keep focus edits');
  assert(driver.fill('b', 'Deletion?', 'On request.').ok, 'second native fill');
  two.value = 'Human edit';
  two.dispatchEvent(new Event('input', {bubbles: true}));
  two.value = 'On request.';
  assert(!find('b', driver.verify()).ok, 'detect edits even after old value was restored');
  const undone = driver.undo();
  assert(find('a', undone).ok && !find('b', undone).ok, 'undo only untouched write');
  assert(!field.value && two.value === 'On request.', 'undo readback');
  assert(driver.fill('a', 'Evidence retained?', 'Ninety days.').ok, 'fill after undo');
  driver.clear();
  assert(!driver.verify().length && !driver.undo().length && field.value === 'Ninety days.',
    'clear forgets history without changing form');
}
"""


with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    page = browser.new_page()
    page.set_content("""
      <form data-buyer-form>
        <label for="one"> Evidence <button type="button"><span>Skip</span></button> retained? </label>
        <textarea id="one" data-key="a"></textarea>
        <label for="two">Deletion?</label><textarea id="two" data-key="b"></textarea>
        <label for="locked">Locked?</label><textarea readonly id="locked" data-key="locked"></textarea>
        <label for="mismatch">Mismatch?</label><textarea id="mismatch" data-key="mismatch"></textarea>
        <label for="stale">Stale?</label><textarea id="stale" data-key="stale"></textarea>
        <label for="side-effect">Focus effect?</label><textarea id="side-effect" data-key="side-effect"></textarea>
        <label for="secret">Enter your API key</label><textarea id="secret" data-key="secret"></textarea>
        <label for="pw">Password?</label><input id="pw" data-key="pw" type="password">
        <label for="hidden">Hidden?</label><textarea hidden id="hidden" data-key="hidden"></textarea>
        <label for="first">First?</label><textarea id="first" data-key="dup"></textarea>
        <label for="second">Second?</label><textarea id="second" data-key="dup"></textarea>
      </form>
      <label for="outside">Outside?</label><textarea id="outside" data-key="outside"></textarea>
    """)
    page.evaluate(TEST, SOURCE.read_text(encoding="utf-8"))
    browser.close()

print("PASS Chromium DOM scan, fill, verification, guarded undo, and credential/scope boundaries")
