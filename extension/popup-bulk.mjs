import { expiryTime, matchPortalAnswers } from './library.mjs'
import { portalBulk } from './portal-bulk.mjs'

export function installBulk({ library, segment, lock }) {
  const byId = id => document.getElementById(id)
  const scan = byId('bulk-scan')
  const review = byId('bulk-review')
  const items = byId('bulk-matches')
  const approve = byId('bulk-approve')
  const cancel = byId('bulk-cancel')
  const undo = byId('bulk-undo')
  const state = byId('bulk-status')
  let target = null
  let rows = []
  let running = false
  let stopped = false

  function reset() {
    target = null
    rows = []
    items.replaceChildren()
    review.hidden = true
    state.textContent = ''
    byId('bulk-tools').hidden = !library()?.answers.length
  }

  function setRunning(value) {
    running = value
    scan.disabled = value
    lock(value)
  }

  function showSelection() {
    const count = rows.filter(row => row.checkbox.checked).length
    approve.disabled = count === 0
    approve.textContent = count ? 'Approve fill (' + count + ')' : 'Approve fill'
  }

  function render(match) {
    const { entry } = match
    const row = document.createElement('li')
    const label = document.createElement('label')
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.checked = true
    checkbox.addEventListener('change', showSelection)
    label.append(checkbox, match.label)
    const source = document.createElement('p')
    source.className = 'subtle'
    source.textContent = [entry.sourceTitle, 'Revision ' + entry.revision, entry.segment, entry.expires || 'No expiry recorded'].filter(Boolean).join(' · ')
    const details = document.createElement('details')
    details.open = true
    const summary = document.createElement('summary')
    summary.textContent = 'View answer'
    const text = document.createElement('p')
    text.textContent = entry.answer
    details.append(summary, text)
    const outcome = document.createElement('p')
    outcome.className = 'subtle'
    row.append(label, source, details, outcome)
    items.append(row)
    return { match, checkbox, outcome, attempted: false, verified: false }
  }

  async function request(operation, match) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (tab?.id !== target.tabId || tab.url !== target.url) throw new Error('Portal tab changed.')
    const args = { origin: target.origin, url: target.url, token: target.token, label: match.label, id: match.id }
    if (operation === 'write') {
      args.answer = match.entry.answer
      args.expiresAt = match.entry.expires ? expiryTime(match.entry.expires) : ''
    }
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: target.tabId, documentIds: [target.documentId] },
      func: portalBulk,
      args: [operation, args],
    })
    if (!injection?.result) throw new Error('Portal unavailable.')
    return injection.result
  }

  scan.addEventListener('click', async () => {
    if (running || !library()?.answers.length) return
    reset()
    setRunning(true)
    state.textContent = 'Scanning this portal page…'
    const entries = library().answers
    const scope = segment()
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
      if (!tab?.id || !/^https?:\/\//.test(tab.url ?? '')) throw new Error()
      const origin = new URL(tab.url).origin
      const token = crypto.randomUUID()
      const [injection] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: portalBulk,
        args: ['scan', { origin, url: tab.url, token }],
      })
      if (!injection?.result || !injection.documentId) throw new Error()
      if (!injection.result.ok) {
        state.textContent = injection.result.message
        return
      }
      const matches = matchPortalAnswers(injection.result.fields, entries, scope)
      if (!matches.length) {
        state.textContent = 'No blank fields matched a single current approved answer.'
        return
      }
      target = { tabId: tab.id, url: tab.url, origin, token, documentId: injection.documentId }
      rows = matches.map(render)
      byId('bulk-origin').textContent = origin
      const empty = injection.result.fields.filter(field => !field.occupied).length
      state.textContent = matches.length + ' ready to review · ' + (empty - matches.length) + ' blank fields without a match'
      review.hidden = false
      approve.hidden = false
      undo.hidden = true
      cancel.hidden = false
      cancel.textContent = 'Cancel'
      showSelection()
    } catch {
      state.textContent = 'Open Folio from the toolbar on the portal page and try again.'
    } finally {
      setRunning(false)
    }
  })

  cancel.addEventListener('click', () => {
    if (running) {
      stopped = true
      cancel.disabled = true
      state.textContent = 'Stopping before the next field…'
    } else {
      reset()
      scan.focus()
    }
  })

  approve.addEventListener('click', async () => {
    if (running || !target || approve.disabled) return
    const selected = rows.filter(row => row.checkbox.checked)
    setRunning(true)
    stopped = false
    approve.hidden = true
    cancel.textContent = 'Stop filling'
    for (const row of rows) row.checkbox.disabled = true
    state.textContent = 'Filling approved fields…'
    let portalLost = false
    try {
      for (const row of selected) {
        if (stopped) break
        try {
          const result = await request('write', row.match)
          row.attempted = Boolean(result.attempted)
          row.outcome.textContent = result.ok ? 'Inserted. Verifying…' : result.message
        } catch {
          row.outcome.textContent = 'Portal unavailable. Check this field on the page.'
          portalLost = true
          break
        }
      }
      await new Promise(resolve => setTimeout(resolve, 120))
      for (const row of selected) {
        if (!row.attempted) {
          row.outcome.textContent ||= 'Skipped.'
          continue
        }
        try {
          const result = await request('verify', row.match)
          row.verified = result.ok
          row.outcome.textContent = result.ok ? 'Verified on page.' : result.message
        } catch {
          row.outcome.textContent = 'Could not verify on the page.'
        }
      }
      const filled = selected.filter(row => row.verified).length
      state.textContent = 'Verified ' + filled + ' of ' + selected.length + ' selected fields.'
        + (stopped ? ' Fill stopped.' : '') + (portalLost ? ' The portal became unavailable.' : '')
        + ' Review the portal before submitting.'
      undo.hidden = !rows.some(row => row.attempted)
    } finally {
      cancel.disabled = false
      cancel.textContent = 'Close review'
      setRunning(false)
    }
  })

  undo.addEventListener('click', async () => {
    if (running || !target) return
    setRunning(true)
    undo.hidden = true
    cancel.hidden = true
    const attempted = rows.filter(row => row.attempted)
    let cleared = 0
    try {
      for (const row of attempted) {
        try {
          const result = await request('undo', row.match)
          if (result.ok) cleared += 1
          row.outcome.textContent = result.ok ? 'Cleared on page.' : result.message
        } catch {
          row.outcome.textContent = 'Could not clear this field.'
        }
      }
      state.textContent = 'Cleared ' + cleared + ' of ' + attempted.length + ' edited fields. Check any changes the portal already saved.'
    } finally {
      cancel.hidden = false
      setRunning(false)
    }
  })

  return reset
}
