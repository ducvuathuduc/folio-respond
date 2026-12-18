// Agent settings: mouse speed, custom instructions, cloud models on or off, reset memory.
// Agent memory is only the folio.agent.* localStorage keys and the gateway client cache.
// The workspace (IndexedDB, db.memory approved answers) is never touched here.
import { cloudEnabled, setCloudEnabled, clearCache, status, tierLabel } from './gateway-client.mjs'

const PREFIX = 'folio.agent.'
const KEEP = new Set(['folio.agent.client'])
const SPEED = new Set(['instant', 'slow', 'normal', 'fast'])
const listeners = new Set()

function store() {
 try { return globalThis.localStorage ?? null } catch { return null }
}
function get(key) {
 try { return store()?.getItem(PREFIX + key) ?? null } catch { return null }
}
function set(key, value) {
 try { store()?.setItem(PREFIX + key, value) } catch { /* storage unavailable */ }
}
const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

export function getSettings() {
 const speed = get('speed')
 return {
  speed: SPEED.has(speed) ? speed : 'normal',
  instructions: (get('instructions') ?? '').slice(0, 500),
  cloud: cloudEnabled(),
 }
}

export function onSettings(listener) {
 listeners.add(listener)
 return () => listeners.delete(listener)
}
function changed() {
 const value = getSettings()
 for (const listener of listeners) listener(value)
}

export function recent() {
 try { return JSON.parse(get('recent') ?? '[]').filter(item => typeof item === 'string').slice(0, 10) } catch { return [] }
}
export function remember(command) {
 const text = String(command ?? '').trim().slice(0, 400)
 if (!text) return
 set('recent', JSON.stringify([text, ...recent().filter(item => item !== text)].slice(0, 10)))
}

export function resetMemory() {
 const s = store()
 if (s) {
  const keys = []
  for (let i = 0; i < s.length; i++) {
   const key = s.key(i)
   if (key?.startsWith(PREFIX) && !KEEP.has(key)) keys.push(key)
  }
  for (const key of keys) s.removeItem(key)
 }
 clearCache()
 changed()
}

export function closeSettings() {
 document.querySelector('#agent-settings')?.remove()
}

export function openSettings({ anchor } = {}) {
 if (document.querySelector('#agent-settings')) { closeSettings(); return null }
 const now = getSettings()
 const panel = document.createElement('div')
 panel.id = 'agent-settings'
 panel.className = 'agent-settings'
 panel.setAttribute('role', 'dialog')
 panel.setAttribute('aria-label', 'Agent settings')
 panel.innerHTML = `<div class="agent-settings-head"><h2>Agent settings</h2>
  <button type="button" class="text" data-bot="settings-close" aria-label="Close settings">Done</button></div>
  <label class="agent-field"><span>Mouse speed</span>
   <select name="agent-speed">
    ${[['slow', 'Slow, easy to follow'], ['normal', 'Normal'], ['fast', 'Fast'], ['instant', 'Instant (no movement)']]
     .map(([value, label]) => `<option value="${value}"${value === now.speed ? ' selected' : ''}>${label}</option>`).join('')}
   </select></label>
  <label class="agent-field"><span>Custom instructions</span>
   <textarea name="agent-instructions" maxlength="500" rows="3" placeholder="For example: keep answers short, use British spelling.">${escapeHtml(now.instructions)}</textarea>
   <small>Sent with each command to help planning. Answers still quote your sources.</small></label>
  <label class="agent-check"><input type="checkbox" name="agent-cloud"${now.cloud ? ' checked' : ''}>
   <span>Use free cloud models for planning<small>${escapeHtml(tierLabel('groq'))}, then ${escapeHtml(tierLabel('workers-ai'))}. Off keeps everything on this device.</small></span></label>
  <p class="agent-models" aria-live="polite">${escapeHtml(tierLabel('local'))} is always available.</p>
  <div class="agent-settings-foot"><button type="button" class="btn" data-bot="reset-memory">Reset agent memory</button>
  <small>Clears recent commands, instructions, speed and the bar position. Your documents and approved answers stay.</small></div>`
 document.body.append(panel)
 if (anchor?.getBoundingClientRect) {
  const r = anchor.getBoundingClientRect()
  const width = Math.min(360, innerWidth - 16)
  panel.style.position = 'fixed'
  panel.style.top = Math.round(Math.min(r.bottom + 8, innerHeight - 80)) + 'px'
  panel.style.left = Math.round(Math.max(8, Math.min(r.right - width, innerWidth - width - 8))) + 'px'
  panel.style.width = width + 'px'
  panel.style.maxHeight = (innerHeight - 16) + 'px'
  panel.style.overflowY = 'auto'
  const height = Math.min(panel.offsetHeight || 0, innerHeight - 16)
  const below = r.bottom + 8
  const top = below + height <= innerHeight - 8 ? below : Math.max(8, Math.min(r.top - 8 - height, innerHeight - 8 - height))
  panel.style.top = Math.round(top) + 'px'
 }
 panel.addEventListener('change', event => {
  const field = event.target
  if (field.name === 'agent-speed' && SPEED.has(field.value)) set('speed', field.value)
  if (field.name === 'agent-cloud') setCloudEnabled(field.checked)
  changed()
 })
 panel.addEventListener('input', event => {
  if (event.target.name === 'agent-instructions') { set('instructions', event.target.value.slice(0, 500)); changed() }
 })
 panel.addEventListener('click', event => {
  const button = event.target.closest('button[data-bot]')
  if (!button) return
  if (button.dataset.bot === 'settings-close') closeSettings()
  if (button.dataset.bot === 'reset-memory') {
   resetMemory()
   const fresh = getSettings()
   panel.querySelector('[name=agent-speed]').value = fresh.speed
   panel.querySelector('[name=agent-instructions]').value = fresh.instructions
   panel.querySelector('[name=agent-cloud]').checked = fresh.cloud
   panel.querySelector('.agent-models').textContent = 'Agent memory cleared. Documents and approved answers were not changed.'
  }
 })
 panel.addEventListener('keydown', event => {
  if (event.key === 'Escape') { event.stopPropagation(); closeSettings(); anchor?.focus?.() }
 })
 status().then(value => {
  const line = panel.querySelector('.agent-models')
  if (!value || !line?.isConnected) return
  const g = value.tiers?.groq, w = value.tiers?.['workers-ai']
  line.textContent = `Today: Groq ${g?.available ? (g.remaining ?? '?') + ' requests left' : 'unavailable'} · Workers AI ${w?.available ? (w.neuronsLeft ?? '?') + ' Neurons left' : 'unavailable'} · on-device always on.`
 }).catch(() => {})
 panel.querySelector('[name=agent-speed]').focus()
 return panel
}
