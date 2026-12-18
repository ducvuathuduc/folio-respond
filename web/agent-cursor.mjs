// The agent's own visible cursor and pointing overlay. JS sets only functional inline
// styles (position, size, transform, --agent-move-ms); everything visual is in agent.css.

// Human checkpoints: the agent points at these and never clicks them.
export const DENY = '[data-act=export],[data-act=finish],[data-act=approve],[data-act=bulk-approve],[data-act=confirm-gap],[data-act=multi-export],[data-act=copy-answers],[type=submit]:not(#cb-form *):not(#mission-form *),[data-bot=review]'
export const SPEEDS = { instant: 0, slow: 0.5, normal: 1, fast: 1.6 }
const POINTER = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M4 2.5 19.5 11l-6.6 1.9-3.2 6.6z"/></svg>'

export function denied(el) {
 return Boolean(el?.closest?.(DENY))
}

function reducedMotion() {
 return Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
}

export function moveMs(distance, speed) {
 const factor = typeof speed === 'number' ? speed : SPEEDS[speed] ?? 1
 if (!factor || reducedMotion()) return 0
 return Math.round(Math.min(700, Math.max(80, distance / (1.4 * factor))))
}

export function createCursor({ status = () => document.querySelector('#cb .cb-status') } = {}) {
 let speed = 'normal'
 let x = Math.round(innerWidth / 2), y = 64
 let ringTarget = null, calloutTarget = null
 const cursor = document.createElement('div')
 cursor.className = 'agent-cursor'
 cursor.dataset.state = 'hidden'
 cursor.setAttribute('aria-hidden', 'true')
 cursor.innerHTML = POINTER + '<span class="agent-cursor-label"></span>'
 const overlay = document.createElement('div')
 overlay.className = 'agent-overlay'
 overlay.setAttribute('aria-hidden', 'true')
 const ringEl = document.createElement('div')
 ringEl.className = 'agent-ring'
 ringEl.hidden = true
 const calloutEl = document.createElement('div')
 calloutEl.className = 'agent-callout'
 calloutEl.hidden = true
 overlay.append(ringEl, calloutEl)
 // Functional only: fixed layers that never take pointer events away from the page.
 const layer = 'position:fixed;left:0;top:0;pointer-events:none;'
 cursor.style.cssText = layer + 'z-index:2147483646;'
 overlay.style.cssText = layer + 'width:0;height:0;z-index:2147483645;'
 ringEl.style.cssText = 'position:fixed;pointer-events:none;'
 calloutEl.style.cssText = 'position:fixed;pointer-events:none;'
 document.body.append(overlay, cursor)
 place(0)

 function place(ms) {
  cursor.style.setProperty('--agent-move-ms', ms + 'ms')
  cursor.style.transform = `translate3d(${Math.round(x)}px,${Math.round(y)}px,0)`
 }
 function rect(el) {
  const r = el.getBoundingClientRect()
  return { left: r.left, top: r.top, width: r.width, height: r.height }
 }
 function reflow() {
  if (ringTarget?.isConnected) {
   const r = rect(ringTarget)
   Object.assign(ringEl.style, { left: r.left - 4 + 'px', top: r.top - 4 + 'px', width: r.width + 8 + 'px', height: r.height + 8 + 'px' })
  } else if (ringTarget) { ringTarget = null; ringEl.hidden = true }
  if (calloutTarget?.isConnected) {
   const r = rect(calloutTarget)
   const width = Math.min(320, innerWidth - 16)
   const left = Math.max(8, Math.min(r.left, innerWidth - width - 8))
   const below = r.top + r.height + 10
   const top = below + 80 > innerHeight ? Math.max(8, r.top - 10 - (calloutEl.offsetHeight || 48)) : below
   Object.assign(calloutEl.style, { left: left + 'px', top: top + 'px', maxWidth: width + 'px' })
  } else if (calloutTarget) { calloutTarget = null; calloutEl.hidden = true }
 }
 const onMove = () => requestAnimationFrame(reflow)
 addEventListener('scroll', onMove, true)
 addEventListener('resize', onMove)

 function visibleTarget(el) {
  if (!el?.isConnected) return false
  const r = el.getBoundingClientRect()
  if (r.bottom < 0 || r.top > innerHeight) el.scrollIntoView?.({ block: 'center', behavior: 'instant' })
  return true
 }
 async function moveTo(el, { label = '' } = {}) {
  if (!visibleTarget(el)) return false
  const r = rect(el)
  const tx = Math.min(innerWidth - 12, Math.max(4, r.left + Math.min(r.width / 2, 28)))
  const ty = Math.min(innerHeight - 12, Math.max(4, r.top + Math.min(r.height / 2, 18)))
  const ms = moveMs(Math.hypot(tx - x, ty - y), speed)
  x = tx; y = ty
  cursor.querySelector('.agent-cursor-label').textContent = label
  cursor.dataset.state = 'moving'
  place(ms)
  await wait(ms)
  if (cursor.dataset.state === 'moving') cursor.dataset.state = 'idle'
  return true
 }
 function ring(el, kind = 'focus') {
  ringTarget = el
  ringEl.dataset.kind = kind
  ringEl.hidden = !el
  reflow()
 }
 function callout(el, text, kind = 'info') {
  const short = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 140)
  calloutTarget = short ? el : null
  calloutEl.dataset.kind = kind
  calloutEl.textContent = short
  calloutEl.hidden = !short || !el
  const line = status()
  if (line && short) line.textContent = short
  reflow()
 }
 async function point(el, text, kind = 'point') {
  await moveTo(el)
  ring(el, kind === 'warn' ? 'warn' : 'point')
  callout(el, text, kind === 'warn' ? 'warn' : kind === 'done' ? 'done' : 'info')
 }
 async function click(el, { label = '' } = {}) {
  if (!el) return false
  if (denied(el)) {
   await point(el, 'Your decision. Click when ready.', 'warn')
   return false
  }
  await moveTo(el, { label })
  ring(el, 'focus')
  cursor.dataset.state = 'clicking'
  await wait(speed === 'instant' || reducedMotion() ? 0 : 120)
  el.click()
  cursor.dataset.state = 'idle'
  return true
 }
 async function typing(el, ms = 0) {
  await moveTo(el)
  ring(el, 'focus')
  cursor.dataset.state = 'typing'
  await wait(speed === 'instant' || reducedMotion() ? 0 : ms)
 }
 function hide() {
  cursor.dataset.state = 'hidden'
  ring(null)
  callout(null, '')
 }
 function setSpeed(value) {
  speed = typeof value === 'number' || Object.hasOwn(SPEEDS, value) ? value : 'normal'
 }
 function destroy() {
  removeEventListener('scroll', onMove, true)
  removeEventListener('resize', onMove)
  cursor.remove(); overlay.remove()
 }
 return {
  moveTo, click, point, ring, callout, typing, hide, setSpeed, destroy,
  get speed() { return speed }, get element() { return cursor },
 }
}

function wait(ms) {
 return ms > 0 ? new Promise(resolve => setTimeout(resolve, ms)) : new Promise(resolve => requestAnimationFrame(() => resolve()))
}
