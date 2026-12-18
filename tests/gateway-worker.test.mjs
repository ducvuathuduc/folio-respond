import test from 'node:test'
import assert from 'node:assert/strict'
import worker, { clearMemoryCache, GatewayBudget } from '../gateway/worker.mjs'
import { Budget, reserveNeurons } from '../gateway/budget.mjs'
import { planMessages, promptChars } from '../gateway/prompts.mjs'

const KEY = 'gsk_TESTONLY_not_a_real_key_000000000000'
const ORIGIN = 'https://folio.test'
const realFetch = globalThis.fetch
const seen = [] // every response body and header set, scanned for the key at the end

class MemoryStorage {
  map = new Map()
  async get(k) { return structuredClone(this.map.get(k)) }
  async put(k, v) { this.map.set(k, structuredClone(v)) }
  async delete(k) { return this.map.delete(k) }
  async list() { return new Map(this.map) }
}

const planJson = (extra = {}) => JSON.stringify({ action: 'run', scope: 'privacy', mode: 'do', target: null, keys: ['3'], narration: 'Filling the 1 privacy question from your retention policy.', reason: 'Command names privacy.', ...extra })
const groqOk = (content = planJson(), remaining = '83') => new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 812, completion_tokens: 143 } }), { headers: { 'x-ratelimit-remaining-requests': remaining } })

function setup({ groq, ai, key = KEY, fake, limits, prefer, now } = {}) {
  clearMemoryCache()
  const storage = new MemoryStorage()
  const object = new GatewayBudget({ storage }, {})
  object.budget = new Budget(storage, { limits, ...(now ? { now } : {}) })
  const budgetCalls = []
  const env = {
    BUDGET: {
      idFromName: name => name,
      get: () => ({ fetch: (url, init) => { budgetCalls.push(String(url)); return object.fetch(new Request(url, init)) } }),
    },
    ASSETS: { fetch: async request => new Response('asset ' + new URL(request.url).pathname) },
    GATEWAY_FAKE: fake ? '1' : '0',
    GATEWAY_ALLOW_PREFER: prefer ? '1' : '0',
  }
  if (key) env.GROQ_API_KEY = key
  const aiCalls = []
  if (ai !== null) env.AI = { run: async (model, input) => { aiCalls.push({ model, input }); return ai ? ai(model, input) : { response: planJson({ narration: 'Filling from Workers AI.' }), usage: { prompt_tokens: 700, completion_tokens: 90 } } } }
  const groqCalls = []
  globalThis.fetch = async (url, init) => { groqCalls.push({ url, init }); return groq ? groq(url, init) : groqOk() }
  const pending = []
  const ctx = { waitUntil: p => pending.push(p) }
  const call = async (path, { method = 'POST', body, headers = {}, raw } = {}) => {
    const init = { method, headers: { origin: ORIGIN, ...(method === 'POST' ? { 'content-type': 'application/json' } : {}), ...headers } }
    if (method === 'POST') init.body = raw ?? JSON.stringify(body)
    const res = await worker.fetch(new Request(ORIGIN + path, init), env, ctx)
    await Promise.all(pending.splice(0))
    const text = await res.text()
    seen.push(text, JSON.stringify([...res.headers]))
    let data = null
    try { data = JSON.parse(text) } catch {}
    return { res, data, text }
  }
  return { env, call, groqCalls, aiCalls, budgetCalls, storage }
}

const plan = (text = 'Fill only the privacy questions please', extra = {}) => ({
  v: 1, client: '6f1c2a5e-0000-4000-8000-000000000000', text,
  context: { page: 'review', running: false, localPlan: { action: 'run', scope: 'privacy' }, questions: [{ key: '3', question: 'How long is customer data retained after account closure?' }] },
  ...extra,
})

test.after(() => { globalThis.fetch = realFetch })

test('Groq answers first: tier groq, sanitized plan, security headers', async () => {
  const t = setup()
  const { res, data } = await t.call('/api/llm/plan', { body: plan() })
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('x-folio-tier'), 'groq')
  assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8')
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(res.headers.get('content-security-policy'), "default-src 'none'")
  assert.deepEqual([data.v, data.tier, data.model, data.cached, data.fake], [1, 'groq', 'openai/gpt-oss-120b', false, false])
  assert.deepEqual(data.usage, { input: 812, output: 143 })
  assert.deepEqual(data.plan, { action: 'run', scope: 'privacy', mode: 'do', target: null, keys: ['3'], narration: 'Filling the 1 privacy question from your retention policy.', reason: 'Command names privacy.' })
  assert.equal(typeof data.ms, 'number')
  assert.equal(t.groqCalls.length, 1)
  assert.equal(t.aiCalls.length, 0)
  // the model prompt never carries the client id or the caller's IP
  const sent = t.groqCalls[0].init.body
  assert.ok(!sent.includes('6f1c2a5e-0000-4000-8000-000000000000'))
  const viaIp = await t.call('/api/llm/plan', { body: plan('Fill security'), headers: { 'cf-connecting-ip': '203.0.113.50' } })
  assert.equal(viaIp.data.tier, 'groq')
  assert.ok(!t.groqCalls[1].init.body.includes('203.0.113.50'))
})

test('Groq 429 falls back to Workers AI and records a cooldown that skips Groq next time', async () => {
  const t = setup({ groq: () => new Response('{"error":"rate"}', { status: 429, headers: { 'retry-after': '20', 'x-ratelimit-remaining-requests': '50' } }) })
  const first = await t.call('/api/llm/plan', { body: plan('Fill the privacy questions') })
  assert.equal(first.res.status, 200)
  assert.equal(first.data.tier, 'workers-ai')
  assert.equal(first.data.model, '@cf/openai/gpt-oss-120b')
  assert.equal(first.res.headers.get('x-folio-tier'), 'workers-ai')
  assert.equal(t.groqCalls.length, 1)
  const second = await t.call('/api/llm/plan', { body: plan('Fill the security questions') })
  assert.equal(second.data.tier, 'workers-ai')
  assert.equal(t.groqCalls.length, 1, 'Groq is skipped while cooling down')
  const status = await t.call('/api/llm/status', { method: 'GET' })
  assert.equal(status.data.tiers.groq.available, false)
})

test('Groq timeout (3.5 s) falls back to Workers AI', async () => {
  const t = setup({ groq: (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')))) })
  const started = Date.now()
  const { data } = await t.call('/api/llm/plan', { body: plan() })
  assert.equal(data.tier, 'workers-ai')
  const ms = Date.now() - started
  assert.ok(ms >= 3400 && ms < 6000, 'timed out at the Groq deadline: ' + ms)
})

test('Groq malformed model output falls back to Workers AI', async () => {
  const t = setup({ groq: () => groqOk('this is not json') })
  const { data } = await t.call('/api/llm/plan', { body: plan() })
  assert.equal(data.tier, 'workers-ai')
})

test('Workers AI cap reached: second call refused, 503 quota without calling the model', async () => {
  const body = plan('Fill all my questions')
  const reservation = reserveNeurons(promptChars(planMessages({ text: body.text, context: { ...body.context } })), 300)
  const t = setup({ key: null, limits: { waiCap: reservation + Math.floor(reservation / 2) }, ai: () => ({ response: planJson() }) })
  const first = await t.call('/api/llm/plan', { body })
  assert.equal(first.data.tier, 'workers-ai')
  const second = await t.call('/api/llm/plan', { body: plan('Fill all my questions now') })
  assert.equal(second.res.status, 503)
  assert.deepEqual([second.data.error, second.data.tier, second.data.fallback], ['all_tiers_unavailable', 'local', 'quota'])
  assert.deepEqual(second.data.reasons, { groq: 'disabled', 'workers-ai': 'cap' })
  assert.equal(t.aiCalls.length, 1)
  const status = await t.call('/api/llm/status', { method: 'GET' })
  assert.ok(status.data.tiers['workers-ai'].neuronsLeft < reservation)
})

test('both budgets exhausted gives 503 quota; Groq cooling down with Workers AI capped gives rate_limited', async () => {
  const t = setup({ limits: { groqDaily: 0, waiCap: 0 } })
  const { res, data } = await t.call('/api/llm/plan', { body: plan() })
  assert.equal(res.status, 503)
  assert.equal(data.fallback, 'quota')
  assert.deepEqual(data.reasons, { groq: 'quota', 'workers-ai': 'cap' })
  assert.equal(t.groqCalls.length + t.aiCalls.length, 0)
  const u = setup({ limits: { waiCap: 0 }, groq: () => new Response('{}', { status: 429, headers: { 'retry-after': '30' } }) })
  const r = await u.call('/api/llm/plan', { body: plan() })
  assert.equal(r.data.fallback, 'rate_limited')
  assert.deepEqual(r.data.reasons, { groq: 'cooldown', 'workers-ai': 'cap' })
})

test('Workers AI allocation error marks the tier capped for the day', async () => {
  const t = setup({ key: null, ai: async () => { throw new Error('daily free allocation exceeded') } })
  const first = await t.call('/api/llm/plan', { body: plan() })
  assert.deepEqual([first.res.status, first.data.fallback], [503, 'quota'])
  const second = await t.call('/api/llm/plan', { body: plan('Fill everything') })
  assert.equal(second.data.reasons['workers-ai'], 'cap')
  assert.equal(t.aiCalls.length, 1)
})

test('both tiers down gives 503 error', async () => {
  const t = setup({ groq: () => new Response('boom', { status: 500 }), ai: async () => { throw new Error('InferenceUpstreamError') } })
  const { res, data } = await t.call('/api/llm/plan', { body: plan() })
  assert.equal(res.status, 503)
  assert.equal(res.headers.get('x-folio-tier'), 'local')
  assert.deepEqual([data.error, data.fallback, data.retryAfter], ['all_tiers_unavailable', 'error', null])
  assert.deepEqual(data.reasons, { groq: 'error', 'workers-ai': 'error' })
  assert.ok(!data.text?.includes('boom'))
})

test('per-client limit returns 429 with Retry-After after 6 upstream calls per minute', async () => {
  const t = setup()
  for (let i = 0; i < 6; i++) assert.equal((await t.call('/api/llm/plan', { body: plan('Fill question set ' + i), headers: { 'cf-connecting-ip': '198.51.100.1' } })).res.status, 200)
  const limited = await t.call('/api/llm/plan', { body: plan('Fill question set 7'), headers: { 'cf-connecting-ip': '198.51.100.1' } })
  assert.equal(limited.res.status, 429)
  assert.deepEqual([limited.data.error, limited.data.fallback, limited.data.tier], ['client_rate_limited', 'rate_limited', 'local'])
  assert.ok(limited.data.retryAfter >= 1 && limited.data.retryAfter <= 60)
  assert.equal(limited.res.headers.get('retry-after'), String(limited.data.retryAfter))
  const other = await t.call('/api/llm/plan', { body: plan('Fill question set 7'), headers: { 'cf-connecting-ip': '198.51.100.2' } })
  assert.equal(other.res.status, 200)
})

test('a cache hit returns the original tier and calls neither upstream nor the Durable Object', async () => {
  const t = setup()
  const first = await t.call('/api/llm/plan', { body: plan() })
  const groq = t.groqCalls.length, budget = t.budgetCalls.length
  const second = await t.call('/api/llm/plan', { body: { ...plan(), client: 'another-client' } })
  assert.equal(second.res.status, 200)
  assert.deepEqual([second.data.cached, second.data.tier], [true, 'groq'])
  assert.deepEqual(second.data.plan, first.data.plan)
  assert.equal(t.groqCalls.length, groq)
  assert.equal(t.budgetCalls.length, budget)
  const changed = await t.call('/api/llm/plan', { body: plan('Fill only the security questions') })
  assert.equal(changed.data.cached, false)
})

test('errors are never cached', async () => {
  const t = setup({ groq: () => new Response('x', { status: 500 }), ai: async () => { throw new Error('down') } })
  await t.call('/api/llm/plan', { body: plan() })
  globalThis.fetch = async () => groqOk()
  const again = await t.call('/api/llm/plan', { body: plan() })
  assert.deepEqual([again.res.status, again.data.cached, again.data.tier], [200, false, 'groq'])
})

test('request validation: 400, 403, 404, 405, 413, 415', async () => {
  const t = setup()
  const cases = [
    [{ raw: '{not json' }, 400, 'bad_request', 'error'],
    [{ body: plan('x'.repeat(401)) }, 400, 'bad_request', 'error'],
    [{ body: plan('') }, 400, 'bad_request', 'error'],
    [{ body: { ...plan(), v: 2 } }, 400, 'bad_request', 'error'],
    [{ body: { ...plan(), context: { questions: Array.from({ length: 21 }, (_, i) => ({ key: String(i), question: 'Q' })) } } }, 400, 'bad_request', 'error'],
    [{ body: { ...plan(), context: { questions: [{ key: '1', question: 'q'.repeat(301) }] } } }, 400, 'bad_request', 'error'],
    [{ body: { ...plan(), context: { instructions: 'i'.repeat(501) } } }, 400, 'bad_request', 'error'],
    [{ body: plan(), headers: { origin: 'https://evil.example' } }, 403, 'forbidden_origin', 'unavailable'],
    [{ body: plan(), method: 'GET' }, 405, 'method_not_allowed', 'unavailable'],
    [{ raw: JSON.stringify({ ...plan(), pad: 'p'.repeat(17000) }) }, 413, 'too_large', 'error'],
    [{ body: plan(), headers: { 'content-type': 'text/plain' } }, 415, 'unsupported_media_type', 'error'],
  ]
  for (const [opts, status, error, fallback] of cases) {
    const { res, data } = await t.call('/api/llm/plan', opts)
    assert.equal(res.status, status, error)
    assert.deepEqual([data.v, data.error, data.tier, data.fallback], [1, error, 'local', fallback])
    assert.equal(res.headers.get('x-folio-tier'), 'local')
  }
  const missing = await t.call('/api/other', { body: plan() })
  assert.deepEqual([missing.res.status, missing.data.error], [404, 'not_found'])
  const postStatus = await t.call('/api/llm/status', { body: {} })
  assert.equal(postStatus.res.status, 405)
  const draftLimit = await t.call('/api/llm/draft', { body: { v: 1, items: Array.from({ length: 9 }, (_, i) => ({ key: String(i), question: 'Q', quote: 'A.' })) } })
  assert.equal(draftLimit.res.status, 400)
  assert.equal(t.groqCalls.length, 0)
})

test('same-origin requests without an Origin header are accepted; assets serve everything else', async () => {
  const t = setup()
  const res = await worker.fetch(new Request(ORIGIN + '/api/llm/plan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(plan()) }), t.env, { waitUntil() {} })
  assert.equal(res.status, 200)
  const asset = await worker.fetch(new Request(ORIGIN + '/index.html'), t.env, {})
  assert.equal(await asset.text(), 'asset /index.html')
})

test('draft endpoint keeps only spans of the quote', async () => {
  const t = setup({ groq: () => groqOk(JSON.stringify({ drafts: [
    { key: '3', answer: 'Customer data is deleted within 30 days after account closure', reason: 'Quote states the period.' },
    { key: '4', answer: 'We encrypt everything with quantum keys', reason: 'invented' },
  ] })) })
  const { res, data } = await t.call('/api/llm/draft', { body: { v: 1, client: 'c', company: 'Atlas Labs', items: [
    { key: '3', question: 'How long is customer data retained after account closure?', sourceId: 'sample-2', quote: 'Customer data is deleted within 30 days after account closure.' },
    { key: '4', question: 'Do you encrypt data at rest?', sourceId: 'sample-1', quote: 'Data at rest is encrypted with AES-256.' },
  ] } })
  assert.equal(res.status, 200)
  assert.equal(data.tier, 'groq')
  assert.deepEqual(data.drafts, [
    { key: '3', answer: 'Customer data is deleted within 30 days after account closure', reason: 'Quote states the period.' },
    { key: '4', answer: '', reason: 'invented' },
  ])
  assert.equal(JSON.parse(t.groqCalls[0].init.body).max_completion_tokens, 400)
})

test('a model plan that mentions submit is returned as blocked', async () => {
  const t = setup({ groq: () => groqOk(planJson({ narration: 'Filling, then I will submit the form.' })) })
  const { data } = await t.call('/api/llm/plan', { body: plan('Fill it') })
  assert.equal(data.plan.action, 'blocked')
})

test('status shape, and no LLM call', async () => {
  const t = setup()
  const { res, data } = await t.call('/api/llm/status', { method: 'GET' })
  assert.equal(res.status, 200)
  assert.equal(data.v, 1)
  assert.match(data.day, /^\d{4}-\d{2}-\d{2}$/)
  assert.deepEqual(data.tiers, { groq: { available: true, remaining: 95 }, 'workers-ai': { available: true, neuronsLeft: 8000 } })
  assert.equal(data.cloud, true)
  assert.equal(t.groqCalls.length + t.aiCalls.length, 0)
  const off = setup({ key: null, ai: null })
  const s = await off.call('/api/llm/status', { method: 'GET' })
  assert.deepEqual([s.data.tiers.groq.available, s.data.tiers['workers-ai'].available, s.data.cloud], [false, false, false])
  const none = await off.call('/api/llm/plan', { body: plan() })
  assert.deepEqual([none.res.status, none.data.fallback], [503, 'disabled'])
})

test('without the BUDGET binding no cloud call is made', async () => {
  const t = setup()
  delete t.env.BUDGET
  const { res, data } = await t.call('/api/llm/plan', { body: plan() })
  assert.deepEqual([res.status, data.fallback], [503, 'disabled'])
  assert.equal(t.groqCalls.length + t.aiCalls.length, 0)
})

test('fake mode makes no upstream call and honours x-folio-test only in fake mode', async () => {
  const t = setup({ fake: true, key: null })
  const ok = await t.call('/api/llm/plan', { body: plan() })
  assert.deepEqual([ok.data.tier, ok.data.fake, ok.data.plan.action, ok.data.plan.scope, ok.data.plan.keys], ['groq', true, 'run', 'privacy', ['3']])
  const blocked = await t.call('/api/llm/plan', { body: plan('Fill and submit the portal') })
  assert.equal(blocked.data.plan.action, 'blocked')
  const show = await t.call('/api/llm/plan', { body: plan('Show me where the security answers go') })
  assert.equal(show.data.plan.mode, 'show')
  const g429 = await t.call('/api/llm/plan', { body: plan('Fill privacy'), headers: { 'x-folio-test': 'groq-429' } })
  assert.equal(g429.data.tier, 'workers-ai')
  const timeout = await t.call('/api/llm/plan', { body: plan('Fill privacy two'), headers: { 'x-folio-test': 'groq-timeout' } })
  assert.equal(timeout.data.tier, 'workers-ai')
  const cap = await t.call('/api/llm/plan', { body: plan(), headers: { 'x-folio-test': 'wai-cap' } })
  assert.deepEqual([cap.res.status, cap.data.fallback], [503, 'quota'])
  // a second client: the first one has used its 6 upstream calls this minute
  const down = await t.call('/api/llm/plan', { body: plan('Fill privacy three'), headers: { 'x-folio-test': 'all-down', 'cf-connecting-ip': '192.0.2.9' } })
  assert.deepEqual([down.res.status, down.data.fallback], [503, 'error'])
  const draft = await t.call('/api/llm/draft', { headers: { 'cf-connecting-ip': '192.0.2.10' }, body: { v: 1, items: [{ key: '3', question: 'Q', quote: 'Customer data is deleted within 30 days.' }] } })
  assert.deepEqual(draft.data.drafts, [{ key: '3', answer: 'Customer data is deleted within 30 days', reason: 'Deterministic test draft: the quote itself.' }])
  assert.equal(t.groqCalls.length + t.aiCalls.length, 0)
  assert.ok(t.budgetCalls.length > 0, 'the Durable Object is still exercised')
  const real = setup()
  const ignored = await real.call('/api/llm/plan', { body: plan(), headers: { 'x-folio-test': 'wai-cap' } })
  assert.equal(ignored.data.tier, 'groq')
})

test('prefer workers-ai skips Groq only when GATEWAY_ALLOW_PREFER is 1', async () => {
  const off = setup()
  assert.equal((await off.call('/api/llm/plan', { body: plan('Fill it', { prefer: 'workers-ai' }) })).data.tier, 'groq')
  const on = setup({ prefer: true })
  assert.equal((await on.call('/api/llm/plan', { body: plan('Fill it', { prefer: 'workers-ai' }) })).data.tier, 'workers-ai')
  assert.equal(on.groqCalls.length, 0)
})

test('the key never appears in any response, header or console output', async () => {
  const captured = []
  const saved = {}
  for (const name of ['log', 'info', 'warn', 'error', 'debug']) {
    saved[name] = console[name]
    console[name] = (...args) => captured.push(args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '))
  }
  try {
    const leaky = setup({ groq: (url, init) => new Response(JSON.stringify({ error: { message: 'Invalid API Key ' + init.headers.authorization } }), { status: 401 }), ai: async () => { throw new Error('auth ' + KEY) } })
    await leaky.call('/api/llm/plan', { body: plan() })
    await leaky.call('/api/llm/draft', { body: { v: 1, items: [{ key: '1', question: 'Q', quote: 'A.' }] } })
    await leaky.call('/api/llm/status', { method: 'GET' })
    const fine = setup()
    await fine.call('/api/llm/plan', { body: plan('Fill all') })
  } finally {
    Object.assign(console, saved)
  }
  assert.ok(captured.length > 0, 'logs were captured')
  for (const line of captured) {
    assert.ok(!line.includes(KEY) && !line.includes('gsk_'), 'log line leaks the key')
    assert.deepEqual(Object.keys(JSON.parse(line)).sort(), ['gateway', 'ms', 'status', 'tier'])
  }
  for (const text of seen) assert.ok(!text.includes(KEY) && !text.includes('gsk_'), 'response leaks the key')
})
