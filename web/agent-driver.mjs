const LABEL_CONTROLS = 'a[href],button,input,select,textarea,option,[role=button],[role=checkbox],[contenteditable],script,style';
const CREDENTIAL_FIELD = /(?:^|[^a-z])(?:pass(?:word|code|phrase|wd)|credentials?|secret|(?:api|access|private|signing)[ _-]*key|(?:auth|bearer|access|refresh)[ _-]*token|otp|one-time-code|username|cc-number|cc-csc)(?:$|[^a-z])/i;
const CREDENTIAL_REQUEST = /^(?:(?:please\s+)?(?:enter|paste|provide|supply|share|confirm|set|submit)\b[^?.!]*|(?:your|the|current|new)\s+)?(?:password|passcode|passphrase|credentials?|secret|(?:api|access|private|signing)\s+key|(?:auth|bearer|access|refresh)\s+token|one.time\s+(?:code|password)|verification\s+code|username)(?:\b|$)/i;
const AMBIGUOUS = 'Field key is ambiguous.';

function normalize(value) {
  return typeof value === 'string' ? value.normalize('NFC').replace(/\s+/gu, ' ').trim() : '';
}

function decoratedHidden(element) {
  return element.closest('[hidden],[inert],[aria-hidden="true"]');
}

function visible(element) {
  if (!element.isConnected || decoratedHidden(element)) return false;
  if (!Array.from(element.getClientRects()).some(rect => rect.width && rect.height)) return false;
  return element.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true })
    ?? element.ownerDocument.defaultView.getComputedStyle(element).visibility === 'visible';
}

function labelText(node) {
  if (node.nodeType === 3) return node.textContent;
  if (node.nodeType !== 1 || node.matches(LABEL_CONTROLS) || decoratedHidden(node)) return '';
  const style = node.ownerDocument.defaultView.getComputedStyle(node);
  if (style.display === 'none' || style.visibility !== 'visible' || style.opacity === '0') return '';
  return Array.from(node.childNodes, labelText).join('');
}

function problem(field, occupied) {
  if (field.matches(':disabled') || field.closest('[aria-disabled="true"]')) return 'Field is disabled.';
  if (field.readOnly || field.getAttribute('aria-readonly') === 'true') return 'Field is read-only.';
  if (occupied) return 'Field already has a response.';
  return '';
}

function inspect(form) {
  if (form?.localName !== 'form' || !form.isConnected) return [];
  const fields = [...form.querySelectorAll('textarea[data-key][id]')];
  const keyCounts = new Map();
  for (const field of fields) {
    if (field.form === form) keyCounts.set(field.dataset.key, (keyCounts.get(field.dataset.key) ?? 0) + 1);
  }
  const records = [];
  for (const field of fields) {
    const key = field.dataset.key;
    if (!normalize(key) || field.form !== form || !visible(field)) continue;
    if ([field.name, field.id, field.autocomplete, field.getAttribute('aria-label')]
      .some(value => CREDENTIAL_FIELD.test(value ?? ''))) continue;
    const labels = Array.from(field.labels ?? []).filter(label =>
      form.contains(label) && label.htmlFor === field.id && label.control === field && visible(label));
    if (labels.length !== 1) continue;
    const question = normalize(labelText(labels[0]));
    if (!question || CREDENTIAL_REQUEST.test(question)) continue;
    const occupied = field.value !== '';
    const reason = keyCounts.get(key) !== 1 ? AMBIGUOUS : problem(field, occupied);
    records.push({ field, item: { key, question, occupied, eligible: !reason, reason } });
  }
  return records;
}

export function scan(form) {
  return inspect(form).map(record => record.item);
}

function outcome(ok, reason = '') {
  return { ok, reason };
}

export function createDriver(form) {
  const baseline = new Map(inspect(form)
    .filter(record => record.item.reason !== AMBIGUOUS)
    .map(record => [record.item.key, record]));
  const writes = new Map();
  const driverEvents = new WeakSet();

  function locate(key, expectedQuestion) {
    const original = baseline.get(key);
    if (!original || !expectedQuestion || original.item.question !== expectedQuestion) return null;
    const current = inspect(form).find(record => record.item.key === key);
    if (!current || current.field !== original.field || current.item.question !== expectedQuestion ||
        current.item.reason === AMBIGUOUS) return null;
    return current;
  }

  function write(field, value) {
    const realm = field.ownerDocument.defaultView;
    const setter = Object.getOwnPropertyDescriptor(realm.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(field, value);
    for (const type of ['input', 'change']) {
      const event = new realm.Event(type, { bubbles: true, composed: type === 'input' });
      driverEvents.add(event);
      field.dispatchEvent(event);
    }
  }

  function assess(key, record) {
    if (!locate(key, record.question)) return outcome(false, 'Field or question changed.');
    if (record.edited || record.field.value !== record.written) return outcome(false, 'Response changed after writing.');
    return outcome(true);
  }

  function forget(key, record) {
    record.field.removeEventListener('input', record.onEdit);
    record.field.removeEventListener('change', record.onEdit);
    writes.delete(key);
  }

  function fill(key, expectedQuestion, text) {
    const question = normalize(expectedQuestion);
    if (!normalize(text)) return outcome(false, 'Response must be non-empty text.');
    const response = text.replace(/\r\n?/g, '\n');
    try {
      const initial = locate(key, question);
      if (!initial) return outcome(false, 'Field or question changed.');
      if (!initial.item.eligible || writes.has(key)) {
        return outcome(false, initial.item.reason || 'Field already has a receipt from this run.');
      }
      const { field } = initial;
      field.focus();
      const focused = locate(key, question);
      if (!focused?.item.eligible || field.ownerDocument.activeElement !== field) {
        return outcome(false, focused?.item.reason || 'Field changed or could not be focused.');
      }
      if (field.maxLength >= 0 && response.length > field.maxLength) return outcome(false, 'Response exceeds field limit.');

      const record = { field, question, written: response, edited: false };
      record.onEdit = event => {
        if (!driverEvents.has(event)) record.edited = true;
      };
      field.addEventListener('input', record.onEdit);
      field.addEventListener('change', record.onEdit);
      writes.set(key, record);
      write(field, response);
      return assess(key, record);
    } catch {
      return outcome(false, 'Field could not be written and verified.');
    }
  }

  function verify() {
    return Array.from(writes, ([key, record]) => ({ key, ...assess(key, record) }));
  }

  function undo() {
    return Array.from(writes, ([key, record]) => {
      let result = assess(key, record);
      if (result.ok) {
        const barrier = problem(record.field, false);
        if (barrier) result = outcome(false, barrier);
        else {
          try {
            write(record.field, '');
            if (record.field.value !== '') result = outcome(false, 'Field did not retain the restored value.');
          } catch {
            result = outcome(false, 'Field could not be restored.');
          }
        }
      }
      forget(key, record);
      return { key, ...result };
    });
  }

  return {
    scan: () => scan(form),
    fill,
    verify,
    undo,
    clear() {
      for (const [key, record] of writes) forget(key, record);
    }
  };
}
