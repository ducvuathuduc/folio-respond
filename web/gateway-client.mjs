// Browser client for the same-origin LLM gateway (/api/llm/*).
// It never holds a key, never calls at import time and always resolves to a usable
// result: when the cloud tiers are off or fail, the caller keeps its on-device plan.

export const TIERS = {
 groq: { short: 'Groq', label: 'Groq Free · gpt-oss-120b' },
 'workers-ai': { short: 'Workers AI', label: 'Cloudflare Workers AI · gpt-oss-120b' },
 local: { short: 'On-device', label: 'On-device · MiniLM + rules' },
}
const FALLBACKS = new Set(['quota', 'rate_limited', 'timeout', 'unavailable', 'error', 'disabled'])
const CLOUD_KEY = 'folio.agent.cloud'
const CLIENT_KEY = 'folio.agent.client'
const PLAN_MS = 8000
const DRAFT_MS = 12000
const STATUS_MS = 60000
const CACHE_MAX = 100

const listeners = new Set()
const cache = new Map()
let memo = null
let totals = fresh()

function fresh() {
 return { calls: 0, cached: 0, tiers: { groq: 0, 'workers-ai': 0, local: 0 }, input: 0, output: 0, neurons: 0, cachedInput: 0, cachedOutput: 0 }
}
function storage() {
 try { return globalThis.localStorage ?? null } catch { return null }
}
function read(key) {
 try { return storage()?.getItem(key) ?? null } catch { return null }
}
function write(key, value) {
 try { storage()?.setItem(key, value) } catch { /* private mode: keep defaults */ }
}
function escapeHtml(value) {
 return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}
function knownTier(tier) {
 return Object.hasOwn(TIERS, tier) ? tier : 'local'
}
function knownFallback(fallback) {
 return FALLBACKS.has(fallback) ? fallback : null
}
function now() {
 return globalThis.performance?.now?.() ?? Date.now()
}
function canonical(value) {
 if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
 if (value && typeof value === 'object') {
  return '{' + Object.keys(value).filter(k => value[k] !== undefined).sort()
   .map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}'
 }
 return JSON.stringify(value ?? null)
}
// Neurons for the Workers AI gpt-oss-120b price list (31,818 in / 68,182 out per M tokens).
function neuronsFor(input, output) {
 return Math.ceil((input * 31818 + output * 68182) / 1e6)
}

export function tierLabel(tier) {
 return TIERS[knownTier(tier)].label
}

export function tierBadge(tier, { fallback = null } = {}) {
 const key = knownTier(tier)
 const reason = knownFallback(fallback)
 const title = TIERS[key].label + (reason && reason !== 'disabled' ? ' · cloud ' + reason.replace('_', ' ') : '')
 return `<span class="tier-badge" data-tier="${escapeHtml(key)}"${reason ? ` data-fallback="${escapeHtml(reason)}"` : ''} title="${escapeHtml(title)}">${escapeHtml(TIERS[key].short)}</span>`
}

export function cloudEnabled() {
 return read(CLOUD_KEY) !== 'off'
}

export function setCloudEnabled(on) {
 write(CLOUD_KEY, on ? 'on' : 'off')
}

export function clientId() {
 let id = read(CLIENT_KEY)
 if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
  id = globalThis.crypto?.randomUUID?.() ??
   'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16))
  write(CLIENT_KEY, id)
 }
 return id
}

export function onTier(listener) {
 listeners.add(listener)
 return () => listeners.delete(listener)
}

export function clearCache() {
 cache.clear()
 memo = null
}

export function usageTotals() {
 return structuredClone(totals)
}

function emit(result, kind) {
 const at = Date.now()
 for (const listener of listeners) {
  try { listener({ tier: result.tier, fallback: result.fallback, at }) } catch { /* listener bugs stay local */ }
 }
 const target = globalThis.window ?? globalThis
 ;(target.folioMetrics ??= []).push({ name: 'llm', kind, tier: result.tier, ms: result.ms, cached: result.cached, fallback: result.fallback, at })
}

function count(result) {
 totals.calls++
 totals.tiers[knownTier(result.tier)]++
 // Cache hits cost nothing; their original usage is kept apart so a run's uncached cost can be reported.
 if (result.cached) {
  totals.cached++
  totals.cachedInput += result.usage?.input || 0
  totals.cachedOutput += result.usage?.output || 0
  return
 }
 if (result.usage) {
  totals.input += result.usage.input || 0
  totals.output += result.usage.output || 0
  if (result.tier === 'workers-ai') totals.neurons += neuronsFor(result.usage.input || 0, result.usage.output || 0)
 }
}

function linked(signal, ms) {
 const controller = new AbortController()
 const timer = setTimeout(() => controller.abort(new DOMException('Gateway timeout', 'TimeoutError')), ms)
 const forward = () => controller.abort(signal.reason ?? new DOMException('Aborted', 'AbortError'))
 if (signal?.aborted) forward()
 else signal?.addEventListener('abort', forward, { once: true })
 return { signal: controller.signal, done() { clearTimeout(timer); signal?.removeEventListener('abort', forward) } }
}

function abortError() {
 return new DOMException('The operation was aborted.', 'AbortError')
}

async function call(path, body, { signal, ms, field, kind }) {
 const empty = field === 'plan' ? null : []
 const local = fallback => ({ tier: 'local', model: null, cached: false, ms: 0, [field]: empty, usage: null, fallback })
 if (signal?.aborted) throw abortError()
 if (!cloudEnabled()) {
  const result = local('disabled')
  emit(result, kind)
  return result
 }
 const key = path + canonical(body)
 const hit = cache.get(key)
 if (hit) {
  const result = { ...structuredClone(hit), cached: true, ms: 0 }
  count(result)
  emit(result, kind)
  return result
 }
 const started = now()
 const timer = linked(signal, ms)
 let result
 try {
  const response = await globalThis.fetch(path, {
   method: 'POST',
   headers: { 'content-type': 'application/json' },
   body: JSON.stringify({ ...body, client: clientId() }),
   signal: timer.signal,
   credentials: 'same-origin',
  })
  let data = null
  try { data = await response.json() } catch { data = null }
  const elapsed = Math.round(now() - started)
  if (!data || typeof data !== 'object') result = { ...local('unavailable'), ms: elapsed }
  else if (!response.ok || data.error) {
   result = { ...local(knownFallback(data.fallback) ?? 'error'), ms: elapsed, retryAfter: Number(data.retryAfter) || null }
  } else {
   result = {
    tier: knownTier(data.tier), model: typeof data.model === 'string' ? data.model : null,
    cached: Boolean(data.cached), ms: elapsed, serverMs: Number(data.ms) || null,
    [field]: data[field] ?? empty,
    usage: data.usage && typeof data.usage === 'object' ? { input: Number(data.usage.input) || 0, output: Number(data.usage.output) || 0 } : null,
    fallback: null, fake: Boolean(data.fake),
   }
   if (result[field] && (field !== 'plan' || typeof result.plan === 'object')) {
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value)
    cache.set(key, result)
   }
  }
 } catch (err) {
  if (signal?.aborted) throw abortError()
  const elapsed = Math.round(now() - started)
  result = { ...local(timer.signal.aborted ? 'timeout' : 'unavailable'), ms: elapsed }
  void err
 } finally {
  timer.done()
 }
 count(result)
 emit(result, kind)
 return result
}

export async function plan({ text, context = {}, signal } = {}) {
 return call('/api/llm/plan', { v: 1, text: String(text ?? '').slice(0, 400), context }, { signal, ms: PLAN_MS, field: 'plan', kind: 'plan' })
}

export async function refineDrafts({ company = '', items = [], signal } = {}) {
 return call('/api/llm/draft', { v: 1, company: String(company).slice(0, 100), items }, { signal, ms: DRAFT_MS, field: 'drafts', kind: 'draft' })
}

export async function status({ signal } = {}) {
 if (memo && Date.now() - memo.at < STATUS_MS) return memo.value
 try {
  const response = await globalThis.fetch('/api/llm/status', { method: 'GET', signal, credentials: 'same-origin' })
  const value = response.ok ? await response.json() : null
  memo = { at: Date.now(), value: value && typeof value === 'object' ? value : null }
  return memo.value
 } catch (err) {
  if (err?.name === 'AbortError') throw err
  return null
 }
}

// Test hook: reset counters between node tests.
export function _resetForTests() {
 clearCache()
 listeners.clear()
 totals = fresh()
}
