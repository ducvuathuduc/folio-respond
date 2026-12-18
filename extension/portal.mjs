// Runs in the tab's isolated world. No state from the extension page is in scope.
export function portalField(token, text) {
  const fail = message => ({ ok: false, message })
  if (!['http:', 'https:'].includes(location.protocol) || window.top !== window) {
    return fail('Insertion requires a text field on the main portal page.')
  }
  const field = document.activeElement
  const input = field instanceof HTMLInputElement
  const textarea = field instanceof HTMLTextAreaElement
  const editor = field instanceof HTMLElement && field.isContentEditable
  const usable = (textarea || (input && ['text', 'search'].includes(field.type)) || editor)
    && !field.matches(':disabled, [readonly], [aria-readonly="true"], [aria-disabled="true"]')
    && !field.closest('[inert], [hidden], [aria-hidden="true"]')
    && field.getClientRects().length > 0
    && getComputedStyle(field).visibility === 'visible'
  const binding = globalThis.__folioPortalTarget
  globalThis.__folioPortalTarget = undefined
  if (!usable) return fail('Focus a writable text field on the portal and reopen Folio.')

  const labelledBy = (field.getAttribute('aria-labelledby') ?? '').trim().split(/\s+/)
    .map(id => document.getElementById(id)?.textContent).filter(Boolean).join(' ')
  const label = labelledBy || field.getAttribute('aria-label') || [...(field.labels ?? [])].map(item => item.textContent).join(' ')
  const inferredLabel = label || field.getAttribute('placeholder') || field.getAttribute('title') || ''
  const autocomplete = field.getAttribute('autocomplete') ?? ''
  const details = [field.id, field.getAttribute('name'), inferredLabel].join(' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase()
  const sensitive = /(?:^|\s)(?:username|email|tel|current-password|new-password|one-time-code|webauthn|cc-[\w-]+|transaction-[\w-]+)(?=\s|$)/i
  const credential = /\b(?:password|passcode|passwd|pwd|pin|otp|cvv|cvc|ssn|user ?name|api ?key|access ?token|secret ?key|card ?number|cc ?number|credit ?card|security ?code|verification ?code|social ?security|bank ?account)\b/i
  if (sensitive.test(autocomplete) || credential.test(details) || field.form?.querySelector('input[type="password" i]')) {
    return fail('This field may contain credentials or payment details. Insertion is unavailable.')
  }
  if (text === undefined) {
    globalThis.__folioPortalTarget = { token, field, url: location.href, time: Date.now() }
    return { ok: true, label: inferredLabel.trim().slice(0, 160) || 'Focused text field' }
  }
  if (binding?.token !== token || binding.field !== field || binding.url !== location.href || Date.now() - binding.time > 300_000) {
    return fail('The portal field changed. Focus it and reopen Folio.')
  }
  if (!text.trim()) return fail('Enter answer text before inserting.')
  if (editor) {
    const selection = window.getSelection()
    if (!selection?.rangeCount || !field.contains(selection.anchorNode) || !field.contains(selection.focusNode)) {
      return fail('Place your cursor inside the field and reopen Folio.')
    }
    // Chrome performs a plain-text editing operation for contenteditable, preserving its undo stack.
    if (!document.execCommand('insertText', false, text)) return fail('This editor requires manual paste.')
    return { ok: true }
  }
  if (input && /[\r\n]/.test(text)) return fail('This field accepts one line. Edit the answer or choose a multiline field.')
  const { selectionStart, selectionEnd, value, maxLength } = field
  const updated = value.slice(0, selectionStart) + text + value.slice(selectionEnd)
  if (maxLength >= 0 && updated.length > maxLength) return fail(`This field accepts at most ${maxLength} characters.`)
  const prototype = input ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, updated)
  field.setSelectionRange(selectionStart + text.length, selectionStart + text.length)
  field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }))
  return { ok: true }
}
