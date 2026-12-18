import test from 'node:test'
import assert from 'node:assert/strict'

// localStorage shim and fetch recorder installed before the module loads.
const store = new Map()
globalThis.localStorage = {
 getItem: k => (store.has(k) ? store.get(k) : null),
 setItem: (k, v) => store.set(k, String(v)),
 removeItem: k => store.delete(k),
 key: i => [...store.keys()][i] ?? null,
 get length() { return store.size },
}
const calls = []
let respond = () => { throw new Error('no fetch expected') }
globalThis.fetch = async (url, init = {}) => { calls.push({ url, init }); return respond(url, init) }
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

const client = await import('../web/gateway-client.mjs')
const reset = () => { calls.length = 0; store.clear(); client._resetForTests(); globalThis.folioMetrics = [] }

test('importing the client sends no request', () => {
 assert.equal(calls.length, 0)
})

test('cloud off returns local without any request', async () => {
 reset()
 client.setCloudEnabled(false)
 assert.equal(client.cloudEnabled(), false)
 const out = await client.plan({ text: 'Fill the form', context: {} })
 assert.equal(out.tier, 'local')
 assert.equal(out.fallback, 'disabled')
 assert.equal(out.plan, null)
 assert.equal(calls.length, 0)
 client.setCloudEnabled(true)
 assert.equal(client.cloudEnabled(), true)
})

test('200 maps tier, plan, usage and metrics; client id is sent', async () => {
 reset()
 const seen = []
 client.onTier(e => seen.push(e))
 respond = () => json(200, { v: 1, tier: 'groq', model: 'openai/gpt-oss-120b', cached: false, fake: true, ms: 40, usage: { input: 800, output: 140 }, plan: { action: 'run', scope: 'privacy', mode: 'do', target: null, keys: ['3'], narration: 'Filling privacy.', reason: 'x' } })
 const out = await client.plan({ text: 'Fill only privacy questions', context: { page: 'home' } })
 assert.equal(out.tier, 'groq')
 assert.equal(out.fallback, null)
 assert.equal(out.plan.scope, 'privacy')
 assert.deepEqual(out.usage, { input: 800, output: 140 })
 assert.equal(calls[0].url, '/api/llm/plan')
 assert.equal(calls[0].init.method, 'POST')
 const body = JSON.parse(calls[0].init.body)
 assert.match(body.client, /^[0-9a-f-]{36}$/)
 assert.equal(body.client, client.clientId())
 assert.equal(seen.at(-1).tier, 'groq')
 assert.equal(globalThis.folioMetrics.at(-1).name, 'llm')
 const totals = client.usageTotals()
 assert.equal(totals.calls, 1)
 assert.equal(totals.tiers.groq, 1)
 assert.equal(totals.input, 800)
 assert.equal(totals.output, 140)
})

test('identical request is answered from the client cache', async () => {
 reset()
 respond = () => json(200, { v: 1, tier: 'workers-ai', model: 'm', cached: false, ms: 900, usage: { input: 1000, output: 100 }, plan: { action: 'inspect', scope: 'all' } })
 const first = await client.plan({ text: 'Scan', context: { page: 'home' } })
 const second = await client.plan({ text: 'Scan', context: { page: 'home' } })
 assert.equal(calls.length, 1)
 assert.equal(first.cached, false)
 assert.equal(second.cached, true)
 assert.equal(second.tier, 'workers-ai')
 const totals = client.usageTotals()
 assert.equal(totals.cached, 1)
 assert.equal(totals.input, 1000)
 assert.equal(totals.neurons, Math.ceil((1000 * 31818 + 100 * 68182) / 1e6))
 client.clearCache()
 await client.plan({ text: 'Scan', context: { page: 'home' } })
 assert.equal(calls.length, 2)
})

test('error statuses map to local with the gateway fallback', async () => {
 for (const [status, body, fallback] of [
  [429, { v: 1, error: 'client_rate_limited', tier: 'local', fallback: 'rate_limited', retryAfter: 12 }, 'rate_limited'],
  [503, { v: 1, error: 'all_tiers_unavailable', tier: 'local', fallback: 'quota', retryAfter: null }, 'quota'],
  [404, { v: 1, error: 'not_found', tier: 'local', fallback: 'unavailable' }, 'unavailable'],
  [400, { v: 1, error: 'bad_request', tier: 'local', fallback: 'nonsense' }, 'error'],
 ]) {
  reset()
  respond = () => json(status, body)
  const out = await client.plan({ text: 'Fill the form', context: {} })
  assert.equal(out.tier, 'local', String(status))
  assert.equal(out.fallback, fallback, String(status))
  assert.equal(out.plan, null)
  if (status === 429) assert.equal(out.retryAfter, 12)
 }
 reset()
 respond = () => new Response('<html>501</html>', { status: 501 })
 assert.equal((await client.plan({ text: 'x', context: {} })).fallback, 'unavailable')
 reset()
 respond = () => { throw new TypeError('network down') }
 assert.equal((await client.plan({ text: 'x', context: {} })).fallback, 'unavailable')
})

test('a hung gateway resolves as timeout; a caller abort rejects with AbortError', async () => {
 reset()
 const realTimeout = globalThis.setTimeout
 globalThis.setTimeout = (fn, ms) => realTimeout(fn, Math.min(ms, 20))
 try {
  respond = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)))
  const out = await client.plan({ text: 'Fill', context: {} })
  assert.equal(out.fallback, 'timeout')
  assert.equal(out.tier, 'local')
  const caller = new AbortController()
  const pending = client.refineDrafts({ company: 'Atlas', items: [], signal: caller.signal })
  caller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
 } finally {
  globalThis.setTimeout = realTimeout
 }
})

test('refineDrafts maps drafts and posts to /api/llm/draft', async () => {
 reset()
 respond = () => json(200, { v: 1, tier: 'groq', model: 'm', cached: false, ms: 10, usage: { input: 1, output: 1 }, drafts: [{ key: '3', answer: 'Deleted within 30 days', reason: 'r' }] })
 const out = await client.refineDrafts({ company: 'Atlas Labs', items: [{ key: '3', question: 'q', sourceId: 's', quote: 'Deleted within 30 days.' }] })
 assert.equal(calls[0].url, '/api/llm/draft')
 assert.equal(out.drafts[0].answer, 'Deleted within 30 days')
})

test('status is memoized and returns null on failure', async () => {
 reset()
 respond = () => json(200, { v: 1, day: '2026-12-18', tiers: { groq: { available: true, remaining: 80 } }, cloud: true })
 const a = await client.status()
 const b = await client.status()
 assert.equal(a.tiers.groq.remaining, 80)
 assert.equal(b, a)
 assert.equal(calls.length, 1)
 assert.equal(calls[0].init.method, 'GET')
 reset()
 respond = () => { throw new TypeError('down') }
 assert.equal(await client.status(), null)
})

test('tier labels and badges are escaped and default to on-device', () => {
 assert.equal(client.tierLabel('groq'), 'Groq Free · gpt-oss-120b')
 assert.equal(client.tierLabel('<script>'), client.TIERS.local.label)
 const badge = client.tierBadge('"><img src=x onerror=alert(1)>', { fallback: '"><b>' })
 assert.match(badge, /data-tier="local"/)
 assert.doesNotMatch(badge, /<img|<b>|data-fallback/)
 const quota = client.tierBadge('local', { fallback: 'quota' })
 assert.match(quota, /data-fallback="quota"/)
 assert.match(quota, />On-device</)
 assert.doesNotMatch(quota, /fallback</)
})
