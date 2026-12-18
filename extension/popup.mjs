import { expiryStatus, findAnswers, maximumFileSize, parseLibrary } from './library.mjs'
import { portalField } from './portal.mjs'
import { installBulk } from './popup-bulk.mjs'

const byId = id => document.getElementById(id)
const file = byId('file')
const search = byId('search')
const segment = byId('segment')
const results = byId('results')
const resultCount = byId('result-count')
const preview = byId('preview')
const answer = byId('answer')
const copy = byId('copy')
const insert = byId('insert')
const clear = byId('clear')
const confirmClear = byId('confirm-clear')
const confirm = byId('confirm')
const cancel = byId('cancel')
const token = crypto.randomUUID()
const maximumResults = 75
const storageKey = 'approvedLibrary'

let library = null
let selected = null
let portal = null
let portalMessage = 'Focus a text field on the portal and reopen Folio to insert.'
let busy = false
let bulkBusy = false
const resetBulk = installBulk({
  library: () => library,
  segment: () => segment.value,
  lock: value => {
    bulkBusy = value
    file.disabled = value
    clear.disabled = value
    confirm.disabled = value
    segment.disabled = value
    paintActions()
  },
})

function status(message = '', error = false) {
  byId('status').textContent = message
  byId('status').dataset.error = error
}

function paintActions() {
  const expiry = selected ? expiryStatus(selected.expires) : 'invalid'
  const blocked = expiry === 'expired' || expiry === 'invalid'
  const usable = selected && !blocked && answer.value.trim() && !busy && !bulkBusy
  copy.disabled = !usable
  insert.disabled = !usable || !portal
  answer.readOnly = blocked
  byId('target').textContent = portal ? `Portal field · ${portal.label}` : portalMessage
  if (selected) {
    const expiryLabel = selected.expires || 'No expiry recorded'
    byId('expiry').textContent = blocked ? `${expiryLabel} · Expired or invalid` : expiryLabel
    byId('expiry').dataset.expired = blocked
  }
}

function choose(entry) {
  selected = entry
  const choices = results.querySelectorAll('button')
  for (const choice of choices) choice.setAttribute('aria-pressed', String(choice.entry === entry))
  preview.hidden = !entry
  if (!entry) return
  byId('question').textContent = entry.question
  byId('source').textContent = entry.sourceTitle
  byId('revision').textContent = entry.revision
  answer.value = entry.answer
  status()
  paintActions()
}

function paintResults() {
  const matches = findAnswers(library?.answers ?? [], search.value, segment.value)
  const visible = matches.slice(0, maximumResults)
  if (!visible.includes(selected)) choose(null)
  results.replaceChildren()
  for (const entry of visible) {
    const item = document.createElement('li')
    const button = document.createElement('button')
    button.type = 'button'
    button.entry = entry
    const expired = expiryStatus(entry.expires) === 'expired'
    button.textContent = expired ? `${entry.question} · Expired` : entry.question
    button.dataset.expired = expired
    button.setAttribute('aria-pressed', String(selected === entry))
    button.addEventListener('click', () => choose(entry))
    item.append(button)
    results.append(item)
  }
  results.hidden = !visible.length
  resultCount.hidden = !library?.answers.length
  resultCount.textContent = matches.length > maximumResults
    ? `Showing ${maximumResults} of ${matches.length} matches. Refine your search for more.`
    : `${matches.length} ${matches.length === 1 ? 'match' : 'matches'}`
}

function paintLibrary() {
  choose(null)
  const size = library?.answers.length ?? 0
  byId('library-summary').textContent = library
    ? `${library.company} · ${size ? `${size} approved ${size === 1 ? 'answer' : 'answers'}` : 'No approved answers'}`
    : 'Import an approved answers file to get started.'
  clear.hidden = !library
  confirmClear.hidden = true
  byId('filters').hidden = !size
  const segments = [...new Set(library?.answers.map(entry => entry.segment).filter(Boolean))]
  segment.replaceChildren(new Option('All segments', ''), ...segments.sort().map(value => new Option(value, value)))
  segment.hidden = !segments.length
  search.value = ''
  paintResults()
  resetBulk()
}

async function capturePortal() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (!tab?.id || !/^https?:\/\//.test(tab.url ?? '')) return
    const [capture] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: portalField, args: [token] })
    if (capture.result?.ok && capture.documentId) {
      portal = { tabId: tab.id, documentId: capture.documentId, label: capture.result.label }
    } else if (capture.result?.message) {
      portalMessage = capture.result.message
    }
  } catch {
    portalMessage = 'Folio cannot insert here. Copy the answer and paste it into your portal.'
  }
  paintActions()
}

file.addEventListener('change', async () => {
  const picked = file.files[0]
  if (!picked) return
  file.disabled = true
  clear.disabled = true
  busy = true
  resetBulk()
  byId('bulk-scan').disabled = true
  paintActions()
  try {
    if (picked.size > maximumFileSize) throw new Error('Choose a Folio JSON file up to 4 MB.')
    const replacement = parseLibrary(await picked.text())
    await chrome.storage.local.set({ [storageKey]: replacement })
    library = replacement
    paintLibrary()
    status('Approved answers imported.')
  } catch (error) {
    status(error.message, true)
  } finally {
    file.value = ''
    file.disabled = false
    clear.disabled = false
    busy = false
    byId('bulk-scan').disabled = false
    paintActions()
  }
})

clear.addEventListener('click', () => {
  confirmClear.hidden = false
  cancel.focus()
})
cancel.addEventListener('click', () => {
  confirmClear.hidden = true
  clear.focus()
})
confirm.addEventListener('click', async () => {
  file.disabled = true
  confirm.disabled = true
  busy = true
  resetBulk()
  byId('bulk-scan').disabled = true
  paintActions()
  try {
    await chrome.storage.local.remove(storageKey)
    library = null
    paintLibrary()
    status('Library cleared.')
  } catch {
    status('Could not clear the library. Try again.', true)
  } finally {
    file.disabled = false
    confirm.disabled = false
    busy = false
    byId('bulk-scan').disabled = false
    paintActions()
  }
})

search.addEventListener('input', paintResults)
segment.addEventListener('change', () => {
  paintResults()
  resetBulk()
})
answer.addEventListener('input', paintActions)

copy.addEventListener('click', async () => {
  paintActions()
  if (copy.disabled) return
  try {
    await navigator.clipboard.writeText(answer.value)
    status('Copied.')
  } catch {
    answer.focus()
    answer.select()
    status('Clipboard access was unavailable. Press Ctrl+C or ⌘C to copy.', true)
  }
})

insert.addEventListener('click', async () => {
  paintActions()
  if (insert.disabled) return
  const target = portal
  const text = answer.value
  portal = null
  busy = true
  resetBulk()
  byId('bulk-scan').disabled = true
  paintActions()
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (tab?.id !== target.tabId) throw new Error('Tab changed.')
    const [insertion] = await chrome.scripting.executeScript({
      target: { tabId: target.tabId, documentIds: [target.documentId] },
      func: portalField,
      args: [token, text],
    })
    const result = insertion?.result
    if (!result?.ok) {
      status(result?.message || 'Could not insert the answer. Copy and paste it instead.', true)
    } else {
      status('Inserted. Review it before submitting your questionnaire.')
    }
  } catch {
    status('The portal page is unavailable. Focus the field again or use Copy answer.', true)
  } finally {
    busy = false
    byId('bulk-scan').disabled = false
    paintActions()
  }
})

capturePortal()
try {
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
  const saved = await chrome.storage.local.get(storageKey)
  if (saved[storageKey]) library = parseLibrary(JSON.stringify(saved[storageKey]))
  file.disabled = false
} catch {
  status('The local library could not be loaded. Try reopening Folio.', true)
}
paintLibrary()
