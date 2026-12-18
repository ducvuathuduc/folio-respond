// Floating command bar (clean-room, Skydive-style behaviour). Markup per plan §3.4; agent.css styles it.
// Ctrl+Space or Ctrl+K (Cmd on macOS) opens it, Ctrl+Shift+Space switches between voice and typing.
import { tierBadge, onTier, TIERS } from './gateway-client.mjs'

const DOCK_KEY = 'folio.agent.dock'
const DOCKS = ['left', 'center', 'right']
const NOTICE = {
 quota: 'Cloud model limit reached. Folio continues on this device.',
 rate_limited: 'Cloud model is busy. Folio continues on this device.',
 takeover: 'You took over. Folio continues when you stop.',
}
const SVG = {
 grip: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="9" cy="6" r="1.4"/><circle cx="15" cy="6" r="1.4"/><circle cx="9" cy="12" r="1.4"/><circle cx="15" cy="12" r="1.4"/><circle cx="9" cy="18" r="1.4"/><circle cx="15" cy="18" r="1.4"/></svg>',
 mic: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v5"/></svg>',
 gear: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
}
const mac = () => /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '')

function readDock() {
 try { const value = localStorage.getItem(DOCK_KEY); return DOCKS.includes(value) ? value : 'center' } catch { return 'center' }
}
function writeDock(value) {
 try { localStorage.setItem(DOCK_KEY, value) } catch { /* ignore */ }
}

export function createBar(opts = {}) {
 const { onCommand = () => {}, onMic = () => {}, onWave = () => {}, onStop = () => {}, onMode = () => {}, onSettings = () => {} } = opts
 const bar = document.createElement('div')
 bar.id = 'cb'
 bar.className = 'cb'
 bar.setAttribute('role', 'region')
 bar.setAttribute('aria-label', 'Folio agent')
 Object.assign(bar.dataset, { agentState: 'idle', dock: readDock(), input: 'text', expanded: 'false' })
 const key = mac() ? '⌘' : 'Ctrl'
 bar.innerHTML = `<button type="button" class="cb-grip" data-bot="drag" aria-label="Move command bar" title="Drag to a corner. Arrow keys also move it.">${SVG.grip}</button>
  <form id="cb-form" class="cb-form" autocomplete="off">
   <label for="cb-input" class="sr-only">Ask Folio</label>
   <input id="cb-input" maxlength="400" placeholder="Ask Folio to fill, scan or show you…" aria-keyshortcuts="Control+Space Control+K">
   <canvas class="cb-wave" width="96" height="24" hidden role="button" tabindex="0" aria-label="Stop listening"></canvas>
   <button type="button" class="cb-mic" data-bot="cb-mic" aria-pressed="false" aria-label="Speak" title="Speak (${key}+Shift+Space)">${SVG.mic}</button>
   <button type="button" class="cb-mode" data-bot="mode" aria-pressed="false" title="Switch between doing it for you and showing you where">Do it</button>
   <button type="button" class="cb-stop" data-bot="stop" hidden>Stop</button>
   <button type="button" class="cb-settings" data-bot="settings" aria-label="Agent settings" title="Agent settings">${SVG.gear}</button>
  </form>
  <span class="cb-status" aria-live="polite"></span>
  ${tierBadge('local')}
  <div class="cb-notice" data-kind="" hidden></div>`
 document.body.append(bar)
 const $ = sel => bar.querySelector(sel)
 const input = $('#cb-input'), wave = $('.cb-wave'), mic = $('.cb-mic'), modeBtn = $('.cb-mode'), stopBtn = $('.cb-stop')
 let mode = 'do'

 function setOpen(value) {
  bar.dataset.expanded = String(Boolean(value))
 }
 function open({ focus = true } = {}) {
  setOpen(true)
  if (focus) input.focus({ preventScroll: true })
 }
 function close() {
  setOpen(false)
  if (bar.contains(document.activeElement)) document.activeElement.blur()
 }
 function toggle() {
  if (bar.dataset.expanded === 'true' && document.activeElement === input) close()
  else open()
 }
 function setState(state, { phase = null } = {}) {
  bar.dataset.agentState = state
  if (phase) bar.dataset.phase = phase
  else delete bar.dataset.phase
  stopBtn.hidden = !['running', 'paused', 'takeover', 'warming', 'listening'].includes(state)
 }
 function setFallback(fallback) {
  if (fallback === 'quota' || fallback === 'rate_limited') bar.dataset.fallback = fallback
  else delete bar.dataset.fallback
 }
 function setStatus(text) {
  $('.cb-status').textContent = String(text ?? '').slice(0, 140)
 }
 function setTier(tier, fallback = null) {
  const current = $('.tier-badge')
  const holder = document.createElement('span')
  holder.innerHTML = tierBadge(Object.hasOwn(TIERS, tier) ? tier : 'local', { fallback })
  current.replaceWith(holder.firstElementChild)
 }
 function notice(kind, text) {
  const el = $('.cb-notice')
  if (!kind) { el.hidden = true; el.dataset.kind = ''; el.textContent = ''; return }
  el.dataset.kind = kind
  el.textContent = text || NOTICE[kind] || ''
  el.hidden = !el.textContent
 }
 function setInput(kind) {
  bar.dataset.input = kind === 'voice' ? 'voice' : 'text'
 }
 function setListening(on) {
  mic.setAttribute('aria-pressed', String(Boolean(on)))
  mic.setAttribute('aria-label', on ? 'Finish speaking' : 'Speak')
  wave.hidden = !on
  setInput(on ? 'voice' : 'text')
 }
 function setMode(value) {
  mode = value === 'show' ? 'show' : 'do'
  modeBtn.setAttribute('aria-pressed', String(mode === 'show'))
  modeBtn.textContent = mode === 'show' ? 'Show me' : 'Do it'
 }
 function dock(value) {
  if (!DOCKS.includes(value)) return
  bar.dataset.dock = value
  writeDock(value)
 }

 const offTier = onTier(({ tier, fallback }) => {
  setTier(tier, fallback)
  setFallback(fallback)
  if (fallback === 'quota' || fallback === 'rate_limited') notice(fallback)
  else if (bar.querySelector('.cb-notice').dataset.kind === 'quota' || bar.querySelector('.cb-notice').dataset.kind === 'rate_limited') notice(null)
 })

 $('#cb-form').addEventListener('submit', event => {
  event.preventDefault()
  const text = input.value.trim()
  if (text) onCommand(text, { input: bar.dataset.input === 'voice' ? 'voice' : 'typed' })
 })
 input.addEventListener('input', event => { if (event.isTrusted && mic.getAttribute('aria-pressed') !== 'true') setInput('text') })
 mic.addEventListener('click', () => onMic())
 wave.addEventListener('click', () => onWave())
 wave.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onWave() } })
 stopBtn.addEventListener('click', () => onStop())
 modeBtn.addEventListener('click', () => { setMode(mode === 'do' ? 'show' : 'do'); onMode(mode) })
 $('.cb-settings').addEventListener('click', event => onSettings(event.currentTarget))

 // Drag horizontally, snap to left, center or right on release.
 const grip = $('.cb-grip')
 let drag = null
 grip.addEventListener('pointerdown', event => {
  if (event.button !== 0) return
  drag = { x: event.clientX, id: event.pointerId }
  grip.setPointerCapture?.(event.pointerId)
  bar.dataset.dragging = 'true'
 })
 grip.addEventListener('pointermove', event => {
  if (!drag || event.pointerId !== drag.id) return
  bar.style.setProperty('--cb-drag-x', Math.round(event.clientX - drag.x) + 'px')
 })
 const release = event => {
  if (!drag || event.pointerId !== drag.id) return
  drag = null
  delete bar.dataset.dragging
  bar.style.removeProperty('--cb-drag-x')
  const third = innerWidth / 3
  dock(event.clientX < third ? 'left' : event.clientX > 2 * third ? 'right' : 'center')
 }
 grip.addEventListener('pointerup', release)
 grip.addEventListener('pointercancel', release)
 grip.addEventListener('keydown', event => {
  const at = DOCKS.indexOf(bar.dataset.dock)
  if (event.key === 'ArrowLeft') { event.preventDefault(); dock(DOCKS[Math.max(0, at - 1)]) }
  if (event.key === 'ArrowRight') { event.preventDefault(); dock(DOCKS[Math.min(2, at + 1)]) }
 })

 function onKey(event) {
  const primary = mac() ? event.metaKey : event.ctrlKey
  if (!primary || event.altKey) return
  if (event.code === 'Space' && event.shiftKey) {
   event.preventDefault()
   open({ focus: false })
   onMic()
   return
  }
  if ((event.code === 'Space' || event.code === 'KeyK') && !event.shiftKey) {
   if (document.querySelector('dialog[open]:modal')) return
   event.preventDefault()
   toggle()
  }
 }
 document.addEventListener('keydown', onKey)

 return {
  el: bar, input, wave, open, close, toggle, setState, setFallback, setStatus, setTier, notice, setInput, setListening, setMode, dock,
  get mode() { return mode }, get isOpen() { return bar.dataset.expanded === 'true' },
  destroy() { offTier(); document.removeEventListener('keydown', onKey); bar.remove() },
 }
}
