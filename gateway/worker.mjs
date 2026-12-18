// Folio LLM gateway: same-origin /api/llm/* in front of Groq Free and Workers AI (both gpt-oss-120b).
// Order per request: cache, Groq, Workers AI, then 503 so the browser continues on-device.
// Static assets are served by the assets binding; the Worker runs first only for /api/*.
import { GatewayBudget, budgetClient, reserveNeurons } from './budget.mjs'
import { callGroq, callWorkersAI, GROQ_MODEL, WAI_MODEL } from './upstream.mjs'
import { PROMPT_VERSION, planMessages, draftMessages, parsePlan, parseDrafts, promptChars } from './prompts.mjs'
import { fakePlanText, fakeDraftText, fakeUsage } from './fake.mjs'

export { GatewayBudget }

const MAX_BODY = 16 * 1024
const ROUTES = {
  '/api/llm/plan': { method: 'POST', kind: 'plan', maxTokens: 300 },
  '/api/llm/draft': { method: 'POST', kind: 'draft', maxTokens: 400 },
  '/api/llm/status': { method: 'GET', kind: 'status' },
}
const PAGES = ['home', 'review', 'agent']
const TEST_OUTCOMES = ['groq-429', 'groq-timeout', 'wai-cap', 'all-down']
const CACHE_HOST = 'https://folio-llm-cache.invalid/'
const LRU_SIZE = 200
const lru = new Map()

export function clearMemoryCache() { lru.clear() }

function json(status, body, { tier = 'local', headers = {} } = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'",
      'x-folio-tier': tier,
      ...headers,
    },
  })
}

const fail = (status, error, fallback, extra = {}, headers = {}) =>
  json(status, { v: 1, error, tier: 'local', fallback, retryAfter: extra.retryAfter ?? null, ...extra }, { headers })

class BadRequest extends Error {}
const need = (ok, message) => { if (!ok) throw new BadRequest(message) }
const str = (value, min, max) => typeof value === 'string' && value.trim().length >= min && value.length <= max
const keyOf = value => (typeof value === 'string' || Number.isInteger(value)) && String(value).length > 0 && String(value).length <= 40
const optStr = (value, max) => value == null || (typeof value === 'string' && value.length <= max)

// Validate and rebuild the body from known fields only, so unknown fields never reach the model or the cache key.
export function cleanBody(kind, raw) {
  need(raw && typeof raw === 'object' && !Array.isArray(raw) && raw.v === 1, 'v')
  need(optStr(raw.client, 100), 'client')
  const out = { v: 1 }
  if (raw.prefer != null) { need(raw.prefer === 'workers-ai' || raw.prefer === 'groq', 'prefer'); out.prefer = raw.prefer }
  if (kind === 'plan') {
    need(str(raw.text, 1, 400), 'text')
    out.text = raw.text
    const ctx = raw.context ?? {}
    need(ctx && typeof ctx === 'object' && !Array.isArray(ctx), 'context')
    const context = {}
    if (ctx.page != null) { need(PAGES.includes(ctx.page), 'page'); context.page = ctx.page }
    if (ctx.running != null) { need(typeof ctx.running === 'boolean', 'running'); context.running = ctx.running }
    if (ctx.localPlan != null) {
      need(typeof ctx.localPlan === 'object' && !Array.isArray(ctx.localPlan), 'localPlan')
      need(optStr(ctx.localPlan.action, 20) && optStr(ctx.localPlan.scope, 20), 'localPlan')
      context.localPlan = { action: ctx.localPlan.action ?? null, scope: ctx.localPlan.scope ?? null }
    }
    if (ctx.questions != null) {
      need(Array.isArray(ctx.questions) && ctx.questions.length <= 20, 'questions')
      context.questions = ctx.questions.map(q => {
        need(q && keyOf(q.key) && str(q.question, 1, 300), 'question')
        return { key: String(q.key), question: q.question }
      })
    }
    if (ctx.instructions != null && ctx.instructions !== '') { need(optStr(ctx.instructions, 500), 'instructions'); context.instructions = ctx.instructions }
    out.context = context
  } else {
    need(optStr(raw.company, 100), 'company')
    out.company = raw.company || ''
    need(Array.isArray(raw.items) && raw.items.length >= 1 && raw.items.length <= 8, 'items')
    out.items = raw.items.map(item => {
      need(item && keyOf(item.key) && str(item.question, 1, 300) && str(item.quote, 1, 600) && optStr(item.sourceId, 100), 'item')
      return { key: String(item.key), question: item.question, sourceId: item.sourceId ?? null, quote: item.quote }
    })
  }
  return out
}

function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value && typeof value === 'object')
    return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}'
  return JSON.stringify(value)
}

async function cacheKey(path, body, testOutcome) {
  const text = PROMPT_VERSION + path + canonical(body) + (testOutcome ? '|test:' + testOutcome : '')
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('')
}

async function cacheGet(hash) {
  if (lru.has(hash)) {
    const value = lru.get(hash)
    lru.delete(hash); lru.set(hash, value)
    return value
  }
  const edge = globalThis.caches?.default
  if (!edge) return null
  try {
    const hit = await edge.match(new Request(CACHE_HOST + hash))
    if (!hit) return null
    const value = await hit.json()
    lruSet(hash, value)
    return value
  } catch { return null }
}

function lruSet(hash, value) {
  lru.delete(hash)
  lru.set(hash, value)
  while (lru.size > LRU_SIZE) lru.delete(lru.keys().next().value)
}

async function cachePut(hash, value) {
  lruSet(hash, value)
  const edge = globalThis.caches?.default
  if (!edge) return
  try {
    await edge.put(new Request(CACHE_HOST + hash), new Response(JSON.stringify(value), {
      headers: { 'content-type': 'application/json', 'cache-control': 'max-age=86400' },
    }))
  } catch {}
}

const log = (tier, status, ms) => console.log(JSON.stringify({ gateway: 'llm', tier, status, ms }))

// Fake upstreams for GATEWAY_FAKE=1. They honour x-folio-test outcomes and never touch the network.
function fakeCall(tier, kind, body, messages, outcome) {
  if (tier === 'groq') {
    if (outcome === 'groq-429') return { ok: false, kind: 'rate_limited', status: 429, retryAfter: 5, remaining: 50 }
    if (outcome === 'groq-timeout') return { ok: false, kind: 'timeout', status: 0, retryAfter: null, remaining: null }
    if (outcome === 'all-down') return { ok: false, kind: 'error', status: 500, retryAfter: null, remaining: null }
  } else if (outcome === 'all-down') {
    return { ok: false, kind: 'error', status: 0 }
  }
  const text = kind === 'plan' ? fakePlanText(body) : fakeDraftText(body)
  return { ok: true, text, usage: fakeUsage(messages, text), status: 200, remaining: null, retryAfter: null }
}

function fallbackFor(reasons) {
  const g = reasons.groq, w = reasons['workers-ai']
  if (g === 'disabled' && w === 'disabled') return 'disabled'
  if ((g === 'quota' || g === 'disabled') && w === 'cap') return 'quota'
  if (g === 'cooldown' && (w === 'cap' || w === 'disabled')) return 'rate_limited'
  if (g === 'timeout' || w === 'timeout') return 'timeout'
  if (g === 'quota' && w === 'disabled') return 'quota'
  return 'error'
}

async function handleLlm(request, env, ctx, route, url, started) {
  const length = Number(request.headers.get('content-length') || 0)
  if (length > MAX_BODY) return fail(413, 'too_large', 'error')
  const type = (request.headers.get('content-type') || '').toLowerCase()
  if (!type.startsWith('application/json')) return fail(415, 'unsupported_media_type', 'error')
  const bytes = await request.arrayBuffer()
  if (bytes.byteLength > MAX_BODY) return fail(413, 'too_large', 'error')
  let body
  try { body = cleanBody(route.kind, JSON.parse(new TextDecoder().decode(bytes))) } catch { return fail(400, 'bad_request', 'error') }

  const fake = env.GATEWAY_FAKE === '1'
  const header = request.headers.get('x-folio-test')
  const outcome = fake && TEST_OUTCOMES.includes(header) ? header : null
  const hash = await cacheKey(url.pathname, body, outcome)
  const hit = await cacheGet(hash)
  if (hit) {
    const ms = Date.now() - started
    log(hit.tier, 200, ms)
    return json(200, { ...hit, cached: true, ms }, { tier: hit.tier })
  }

  const messages = route.kind === 'plan' ? planMessages(body) : draftMessages(body)
  const parse = route.kind === 'plan' ? text => parsePlan(text, body) : text => parseDrafts(text, body)
  const clientIp = request.headers.get('cf-connecting-ip') || 'local'
  const reasons = {}
  let budget = null
  try { if (env.BUDGET) budget = budgetClient(env.BUDGET) } catch {}
  const settle = payload => {
    const done = budget.settle(payload).catch(() => log('budget', 500, Date.now() - started))
    ctx?.waitUntil ? ctx.waitUntil(done) : done
  }

  const attempt = async (tier, neurons) => {
    let reserved
    try { reserved = await budget.reserve({ tier, clientIp, neurons }) } catch { return { refused: 'error' } }
    if (!reserved.ok) return { refused: reserved.reason, retryAfter: reserved.retryAfter }
    const res = fake
      ? fakeCall(tier, route.kind, body, messages, outcome)
      : tier === 'groq'
        ? await callGroq(env, messages, route.maxTokens)
        : await callWorkersAI(env, messages, route.maxTokens)
    if (tier === 'groq') settle({ id: reserved.id, tier, usage: res.usage, groqRemaining: res.remaining, retryAfter: res.retryAfter, status: res.status })
    else settle({ id: reserved.id, tier, usage: res.usage, neurons: res.neurons, cap: res.kind === 'cap' })
    return { res }
  }

  const tiers = [
    ['groq', () => {
      if (!budget) return 'disabled'
      if (!fake && !env.GROQ_API_KEY) return 'disabled'
      if (body.prefer === 'workers-ai' && env.GATEWAY_ALLOW_PREFER === '1') return 'disabled'
      if (outcome === 'wai-cap') return 'quota'
      return null
    }],
    ['workers-ai', () => {
      if (!budget) return 'disabled'
      if (!fake && !(env.AI && typeof env.AI.run === 'function')) return 'disabled'
      if (outcome === 'wai-cap') return 'cap'
      return null
    }],
  ]

  for (const [tier, skip] of tiers) {
    const skipped = skip()
    if (skipped) { reasons[tier] = skipped; continue }
    const neurons = tier === 'workers-ai' ? reserveNeurons(promptChars(messages), route.maxTokens) : 0
    const { refused, retryAfter, res } = await attempt(tier, neurons)
    if (refused === 'client_rate_limited') {
      log('local', 429, Date.now() - started)
      return fail(429, 'client_rate_limited', 'rate_limited', { retryAfter }, { 'retry-after': String(retryAfter) })
    }
    if (refused) { reasons[tier] = tier === 'workers-ai' && refused === 'quota' ? 'cap' : refused; continue }
    if (!res.ok) {
      reasons[tier] = tier === 'groq'
        ? ({ rate_limited: 'cooldown', quota: 'quota', timeout: 'timeout', disabled: 'disabled' }[res.kind] || 'error')
        : ({ cap: 'cap', timeout: 'timeout', disabled: 'disabled' }[res.kind] || 'error')
      continue
    }
    const parsed = parse(res.text)
    if (!parsed) { reasons[tier] = 'error'; continue }
    const ms = Date.now() - started
    const result = {
      v: 1, tier, model: tier === 'groq' ? GROQ_MODEL : WAI_MODEL, cached: false, fake, ms,
      usage: res.usage || null, ...(route.kind === 'plan' ? { plan: parsed } : { drafts: parsed }),
    }
    const stored = cachePut(hash, { ...result })
    ctx?.waitUntil ? ctx.waitUntil(stored) : await stored
    log(tier, 200, ms)
    return json(200, result, { tier })
  }

  log('local', 503, Date.now() - started)
  return fail(503, 'all_tiers_unavailable', fallbackFor(reasons), { reasons })
}

async function handleStatus(env, started) {
  const fake = env.GATEWAY_FAKE === '1'
  let s = null
  try { if (env.BUDGET) s = await budgetClient(env.BUDGET).status() } catch {}
  const groqOn = !!s && (fake || !!env.GROQ_API_KEY)
  const waiOn = !!s && (fake || !!(env.AI && typeof env.AI.run === 'function'))
  const tiers = {
    groq: { available: groqOn && s.groq.available, remaining: s ? s.groq.remaining : 0 },
    'workers-ai': { available: waiOn && s['workers-ai'].available, neuronsLeft: s ? s['workers-ai'].neuronsLeft : 0 },
  }
  log('local', 200, Date.now() - started)
  return json(200, {
    v: 1, day: s ? s.day : new Date().toISOString().slice(0, 10), tiers,
    cloud: tiers.groq.available || tiers['workers-ai'].available, ...(fake ? { fake: true } : {}),
  })
}

export default {
  async fetch(request, env, ctx) {
    const started = Date.now()
    const url = new URL(request.url)
    if (!url.pathname.startsWith('/api/')) {
      if (env.ASSETS) return env.ASSETS.fetch(request)
      return fail(404, 'not_found', 'unavailable')
    }
    const route = ROUTES[url.pathname]
    if (!route) return fail(404, 'not_found', 'unavailable')
    const origin = request.headers.get('origin')
    if (origin && origin !== url.origin) return fail(403, 'forbidden_origin', 'unavailable')
    if (request.method !== route.method) return fail(405, 'method_not_allowed', 'unavailable', {}, { allow: route.method })
    try {
      if (route.kind === 'status') return await handleStatus(env, started)
      return await handleLlm(request, env, ctx, route, url, started)
    } catch {
      log('local', 500, Date.now() - started)
      return fail(503, 'all_tiers_unavailable', 'error', { reasons: {} })
    }
  },
}
