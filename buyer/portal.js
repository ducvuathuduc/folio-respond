// Fictional buyer portal for testing Folio. Static, same-origin, no network calls.
'use strict'
;(() => {
 const QUESTIONS = [
  'How is customer data encrypted at rest?',
  'How long is customer data retained after account closure?',
  'Is multi-factor authentication required for employees?',
  'Do you have a current SOC 2 Type II report?',
  'How often do you review employee access?',
  'What encryption protects data in transit?',
  'How often are backups performed?',
  'When are customers notified of a security incident?',
 ]
 const KEY = 'meridian.vendor-risk.draft'
 const $ = sel => document.querySelector(sel)
 const list = $('#controls')
 let ready = false

 QUESTIONS.forEach((question, i) => {
  const n = i + 2
  const item = document.createElement('li')
  item.className = 'control'
  const label = document.createElement('label')
  label.htmlFor = 'q' + n
  label.textContent = question
  const area = document.createElement('textarea')
  area.id = 'q' + n
  area.name = 'q' + n
  area.dataset.key = String(n)
  area.rows = 3
  area.maxLength = 4000
  item.append(label, area)
  list.append(item)
 })
 const fields = () => [...list.querySelectorAll('textarea')]
 const answered = () => fields().filter(f => f.value.trim()).length

 function setStatus(isReady) {
  ready = isReady
  const el = $('#assessment-status')
  el.textContent = isReady ? 'Ready for review' : 'Draft'
  el.dataset.state = isReady ? 'ready' : 'draft'
 }
 function count() {
  $('#answer-count').textContent = `${answered()} of ${QUESTIONS.length} answered`
 }
 function snapshot() {
  return {
   vendor: $('#vendor').value, contact: $('#contact').value,
   answers: Object.fromEntries(fields().map(f => [f.id, f.value])), savedAt: new Date().toISOString(),
  }
 }
 function restore() {
  let data = null
  try { data = JSON.parse(localStorage.getItem(KEY) || 'null') } catch { data = null }
  if (!data || typeof data !== 'object') return
  $('#vendor').value = String(data.vendor || '')
  $('#contact').value = String(data.contact || '')
  for (const f of fields()) f.value = String(data.answers?.[f.id] || '')
  describeDraft(data)
 }
 function describeDraft(data) {
  const when = new Date(data.savedAt)
  const time = isNaN(when) ? '' : ' at ' + when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  $('#draft').textContent = `Draft saved for ${data.vendor || 'unnamed vendor'}${time}. It stays in this browser.`
 }
 function show(tab) {
  const review = tab === 'review'
  $('#assessment').hidden = review
  $('#review').hidden = !review
  for (const button of document.querySelectorAll('.tab')) button.setAttribute('aria-pressed', String(button.dataset.tab === tab))
  if (review) renderReview()
 }
 function renderReview() {
  const box = $('#review')
  box.replaceChildren()
  const head = document.createElement('h2')
  head.textContent = 'Final review'
  const who = document.createElement('p')
  who.className = 'note'
  who.textContent = `${$('#vendor').value || 'Vendor name missing'} · ${$('#contact').value || 'Contact name missing'}`
  const dl = document.createElement('dl')
  QUESTIONS.forEach((question, i) => {
   const value = $('#q' + (i + 2)).value.trim()
   const dt = document.createElement('dt')
   dt.textContent = question
   const dd = document.createElement('dd')
   dd.textContent = value || 'Unanswered'
   if (!value) dd.className = 'missing'
   dl.append(dt, dd)
  })
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'primary'
  button.id = 'mark-ready'
  button.textContent = 'Mark ready for review'
  const complete = answered() === QUESTIONS.length
  button.disabled = !complete || ready
  button.addEventListener('click', () => { setStatus(true); button.disabled = true })
  const hint = document.createElement('p')
  hint.className = 'note'
  hint.textContent = complete ? 'Marking ready notifies nobody in this demo.' : 'Answer every control before marking the assessment ready.'
  box.append(head, who, dl, button, hint)
 }

 list.addEventListener('input', () => { count(); if (ready) setStatus(false) })
 $('#vendor-form').addEventListener('submit', event => event.preventDefault())
 $('#save-draft').addEventListener('click', () => {
  const data = snapshot()
  try { localStorage.setItem(KEY, JSON.stringify(data)) } catch { /* storage unavailable */ }
  describeDraft(data)
 })
 for (const button of document.querySelectorAll('[data-tab]')) button.addEventListener('click', () => show(button.dataset.tab))
 $('#connect-folio').addEventListener('click', () => { $('#connect-help').hidden = false; $('#close-help').focus() })
 $('#close-help').addEventListener('click', () => { $('#connect-help').hidden = true; $('#connect-folio').focus() })
 restore()
 count()
})()
