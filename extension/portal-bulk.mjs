// This function is serialized by Chrome and runs in the main frame's isolated world.
export function portalBulk(operation, request) {
  const fail = message => ({ ok: false, message })
  const offer = 'Scan the current portal page again.'
  const unsafe = /\b(?:password|passphrase|passcode|passwd|pwd|pin|otp|cvv|cvc|ssn|user ?name|credentials?|(?:api|access|auth|session|bearer) ?(?:key|token)|private ?key|secret ?key|card ?number|cc ?number|(?:credit|debit) ?card|security ?code|verification ?code|social ?security|bank ?account|routing ?number|birth ?date|date of birth|passport|(?:full|first|last|given|family|legal) name|email|phone|telephone|personal address|street address|payment|billing|sign ?in|log ?in|instructions?|ignore (?:all|previous|prior)|system prompt)\b/i
  const sensitiveAutocomplete = /(?:^|\s)(?:username|name|(?:given|family|additional)-name|email|tel(?:-[\w-]+)?|current-password|new-password|one-time-code|webauthn|cc-[\w-]+|transaction-[\w-]+|bday(?:-[\w-]+)?|street-address|address-line[123])(?=\s|$)/i
  const unsupportedContext = '[hidden], [inert], [aria-hidden="true" i], [aria-disabled="true" i], [aria-readonly="true" i], [contenteditable="true"]'
  const authPath = /(?:^|\/)(?:auth|oauth|sso|login|log-in|sign-in|signin|register|registration|password|checkout|payment|billing)(?:\/|$)/i
  const state = globalThis.__folioBulk
  if (!['http:', 'https:'].includes(location.protocol) || window.top !== window || location.origin !== request.origin) {
    return fail('Open Folio on the main portal page.')
  }
  if (authPath.test(location.pathname)) return fail('Bulk fill is unavailable on sign-in and payment pages.')

  function clean(text) {
    return text.replace(/\s+/g, ' ').trim()
  }

  function visible(node) {
    return !node.closest(unsupportedContext) && [...node.getClientRects()].some(rect => rect.width > 0 && rect.height > 0)
      && getComputedStyle(node).visibility === 'visible'
      && ![node, ...ancestors(node)].some(element => {
        const style = getComputedStyle(element)
        return Number(style.opacity) === 0 || style.contentVisibility === 'hidden'
      })
  }

  function ancestors(node) {
    const lineage = []
    for (let parent = node.parentElement; parent; parent = parent.parentElement) lineage.push(parent)
    return lineage
  }

  function labelText(node) {
    if (!visible(node)) return ''
    const reader = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
    const parts = []
    let size = 0
    for (let text = reader.nextNode(); text; text = reader.nextNode()) {
      const parent = text.parentElement
      if (parent.closest('input, select, textarea, button, script, style') || !visible(parent)) continue
      size += text.data.length
      if (size > 400) return ''
      parts.push(text.data)
    }
    return clean(parts.join(' '))
  }

  function inspect(field) {
    const multiline = field instanceof HTMLTextAreaElement
    if (!field.isConnected || (!multiline && field.type !== 'text') || field.getRootNode() !== document
      || field.matches(':disabled, [readonly], [pattern], [list]') || !visible(field)) return null
    const box = field.getBoundingClientRect()
    if (box.width <= 1 || box.height <= 1) return null
    const form = field.form
    const formTarget = form?.getAttribute('target') ?? document.querySelector('base[target]')?.getAttribute('target')
    let action
    if (form) {
      try {
        const configuredAction = form.getAttribute('action')
        action = configuredAction ? new URL(configuredAction, document.baseURI) : new URL(location.href)
      } catch {
        return null
      }
      if (action.origin !== location.origin || authPath.test(action.pathname)
        || (formTarget && formTarget.toLowerCase() !== '_self')
        || [...form.elements].some(control => control.type === 'password' || /(?:^|\s)(?:cc-[\w-]+|transaction-[\w-]+|one-time-code)(?=\s|$)/i.test(control.autocomplete ?? ''))
        || /\b(?:sign ?in|log ?in|payment|checkout)\b/i.test([form.id, form.getAttribute('name'), form.getAttribute('aria-label')].join(' '))) return null
    } else if ([...document.querySelectorAll('input[type="password" i]')].some(input => !input.form && visible(input))) {
      return null
    }

    const idrefs = clean(field.getAttribute('aria-labelledby') ?? '')
    const labels = idrefs
      ? idrefs.split(' ').flatMap(id => [...document.querySelectorAll('#' + CSS.escape(id))])
      : [...(field.labels ?? [])]
    if (idrefs && labels.length !== new Set(idrefs.split(' ')).size) return null
    const nativeLabel = clean(labels.map(labelText).join(' '))
    const ariaLabel = clean(field.getAttribute('aria-label') ?? '')
    if (idrefs && !nativeLabel) return null
    const label = idrefs ? nativeLabel : ariaLabel || nativeLabel
    const details = [field.id, field.name, ariaLabel, nativeLabel, field.placeholder, field.title]
      .join(' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ')
    if (!label || label.length > 400 || unsafe.test(details) || sensitiveAutocomplete.test(field.autocomplete)) return null

    return {
      label, multiline, maxLength: field.maxLength, form, labels,
      context: [field.getAttribute('type'), field.id, field.name, field.autocomplete, details, idrefs, action?.href, form?.getAttribute('method'), formTarget],
      placement: [field.previousElementSibling, field.nextElementSibling, ...ancestors(field)],
    }
  }

  function identical(left, right) {
    return left.length === right.length && left.every((item, index) => item === right[index])
  }

  function validated(saved) {
    if (!saved) return null
    const current = inspect(saved.field)
    const original = saved.snapshot
    if (!current || original.label !== current.label || original.maxLength !== current.maxLength
      || original.form !== current.form || original.multiline !== current.multiline
      || !identical(original.placement, current.placement) || !identical(original.context, current.context)
      || !identical(original.labels, current.labels)) return null
    return current
  }

  if (operation === 'scan') {
    globalThis.__folioBulk = undefined
    if (request.url !== location.href) return fail(offer)
    const elements = document.querySelectorAll('input, textarea')
    if (elements.length > 500) return fail('This page has over 500 controls. Open one questionnaire section at a time.')
    const fields = []
    const bindings = new Map()
    for (const field of elements) {
      const snapshot = inspect(field)
      if (!snapshot) continue
      const id = fields.length + 1
      const occupied = field.value.length > 0
      fields.push({ id, label: snapshot.label, multiline: snapshot.multiline, maxLength: snapshot.maxLength, occupied })
      bindings.set(id, { field, snapshot, occupied })
    }
    globalThis.__folioBulk = { token: request.token, url: location.href, until: Date.now() + 300_000, bindings }
    return { ok: true, fields }
  }

  if (state?.token !== request.token || state.url !== location.href || request.url !== location.href || Date.now() >= state.until) return fail(offer)
  const saved = state.bindings.get(request.id)
  const current = validated(saved)
  if (!current || current.label !== request.label) return fail('The field or its label changed.')
  const { field, written } = saved
  if (operation === 'verify') return written !== undefined && field.value === written ? { ok: true } : fail('The inserted text changed.')
  if (operation !== 'write' && operation !== 'undo') return fail(offer)

  const undo = operation === 'undo'
  if (undo && (written === undefined || field.value !== written)) return fail('The field changed after insertion.')
  if (!undo && (saved.occupied || written !== undefined || field.value.length)) return fail('The field already contains text.')
  if (!undo && request.expiresAt !== '' && (!Number.isFinite(request.expiresAt) || Date.now() >= request.expiresAt)) return fail('The approved answer expired.')
  const answer = undo ? '' : request.answer
  if (typeof answer !== 'string' || (!undo && !answer.trim()) || /\r/.test(answer)
    || (!current.multiline && /\n/.test(answer)) || (current.maxLength >= 0 && answer.length > current.maxLength)) return fail('The answer does not fit this field.')

  const prototype = current.multiline ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, answer)
  saved.written = undo ? undefined : answer
  if (undo) saved.occupied = true
  field.dispatchEvent(new InputEvent('input', {
    bubbles: true, composed: true, inputType: undo ? 'deleteContentBackward' : 'insertText',
  }))
  if (!validated(saved) || field.value !== answer) return { ...fail('The portal changed the field after the edit.'), attempted: true }
  return { ok: true, attempted: true }
}
