import test from 'node:test'
import assert from 'node:assert/strict'
import { Budget, GatewayBudget, budgetClient, neuronsFor, reserveNeurons, utcDay, LIMITS } from '../gateway/budget.mjs'

class MemoryStorage {
  map = new Map()
  async get(k) { return structuredClone(this.map.get(k)) }
  async put(k, v) { this.map.set(k, structuredClone(v)) }
  async delete(k) { return this.map.delete(k) }
  async list() { return new Map(this.map) }
}

const T0 = Date.UTC(2026, 11, 18, 10, 0, 0)
function make(limits = {}, start = T0) {
  const clock = { now: start }
  const storage = new MemoryStorage()
  let n = 0
  const budget = new Budget(storage, { now: () => clock.now, uuid: () => 'id-' + ++n, limits })
  return { budget, storage, clock }
}
const open = { clientPerMinute: 1e6, clientPerDay: 1e6 }

test('neuron math follows the published gpt-oss-120b rates', () => {
  assert.equal(neuronsFor(1e6, 0), 31818)
  assert.equal(neuronsFor(0, 1e6), 68182)
  assert.equal(neuronsFor(1000, 100), 39)
  // estIn = ceil(300/3)+64 = 164 tokens; ceil((164*31818 + 300*68182)/1e6) = 26
  assert.equal(reserveNeurons(300, 300), 26)
  assert.equal(LIMITS.waiCap, 8000)
  assert.equal(utcDay(T0), '2026-12-18')
})

test('Workers AI cap allows exactly up to 8,000 Neurons and refuses beyond', async () => {
  const { budget } = make(open)
  const big = await budget.reserve({ tier: 'workers-ai', clientIp: '1.1.1.1', neurons: 7999 })
  assert.equal(big.ok, true)
  await budget.settle({ id: big.id, tier: 'workers-ai' }) // no usage: the whole reservation stays charged
  const last = await budget.reserve({ tier: 'workers-ai', clientIp: '1.1.1.1', neurons: 1 })
  assert.equal(last.ok, true, '7,999 + 1 = 8,000 is allowed')
  const over = await budget.reserve({ tier: 'workers-ai', clientIp: '1.1.1.1', neurons: 1 })
  assert.deepEqual([over.ok, over.reason], [false, 'quota'])
  assert.ok(over.retryAfter > 0)
  assert.equal((await budget.status())['workers-ai'].neuronsLeft, 0)
})

test('open reservations count against the cap, so concurrent calls cannot overspend', async () => {
  const { budget } = make(open)
  const results = await Promise.all(Array.from({ length: 10 }, () => budget.reserve({ tier: 'workers-ai', clientIp: 'x', neurons: 1000 })))
  assert.equal(results.filter(r => r.ok).length, 8)
  assert.ok(results.filter(r => !r.ok).every(r => r.reason === 'quota'))
})

test('settle charges actual usage (at least 1) or the whole reservation without usage', async () => {
  const { budget } = make(open)
  const a = await budget.reserve({ tier: 'workers-ai', clientIp: 'x', neurons: 100 })
  assert.equal((await budget.settle({ id: a.id, tier: 'workers-ai', usage: { input: 1000, output: 100 } })).charged, 39)
  const b = await budget.reserve({ tier: 'workers-ai', clientIp: 'x', neurons: 100 })
  assert.equal((await budget.settle({ id: b.id, tier: 'workers-ai', usage: { input: 0, output: 0 } })).charged, 1)
  const c = await budget.reserve({ tier: 'workers-ai', clientIp: 'x', neurons: 100 })
  assert.equal((await budget.settle({ id: c.id, tier: 'workers-ai' })).charged, 100)
  const d = await budget.reserve({ tier: 'workers-ai', clientIp: 'x', neurons: 50 })
  // actual above the reservation is recorded as is
  assert.equal((await budget.settle({ id: d.id, tier: 'workers-ai', usage: { input: 10000, output: 1000 } })).charged, 387)
  assert.equal((await budget.status())['workers-ai'].neuronsLeft, 8000 - 39 - 1 - 100 - 387)
  // settling twice never double-charges
  assert.equal((await budget.settle({ id: d.id, tier: 'workers-ai' })).charged, 0)
  // Workers AI's own neuron count wins when reported (observed: usage.neurons 35.95 for 487 in / 300 out)
  const e = await budget.reserve({ tier: 'workers-ai', clientIp: 'x', neurons: 44 })
  assert.equal((await budget.settle({ id: e.id, tier: 'workers-ai', usage: { input: 487, output: 300 }, neurons: 35.9499 })).charged, 36)
  assert.equal(neuronsFor(487, 300), 36)
})

test('a reservation never settled expires after 120 s and stays charged', async () => {
  const { budget, clock } = make(open)
  const r = await budget.reserve({ tier: 'workers-ai', clientIp: 'x', neurons: 500 })
  assert.equal((await budget.status())['workers-ai'].neuronsLeft, 7500)
  clock.now += 121000
  assert.equal((await budget.status())['workers-ai'].neuronsLeft, 7500)
  assert.equal((await budget.settle({ id: r.id, tier: 'workers-ai', usage: { input: 1, output: 1 } })).charged, 0)
  assert.equal((await budget.status())['workers-ai'].neuronsLeft, 7500)
})

test('a new UTC day resets the counters and deletes older rows', async () => {
  const { budget, storage, clock } = make(open, Date.UTC(2026, 11, 18, 23, 59, 50))
  const r = await budget.reserve({ tier: 'workers-ai', clientIp: 'x', neurons: 7000 })
  await budget.settle({ id: r.id, tier: 'workers-ai' })
  await budget.reserve({ tier: 'groq', clientIp: 'x' })
  assert.equal((await budget.status())['workers-ai'].neuronsLeft, 1000)
  clock.now += 20000
  const s = await budget.status()
  assert.equal(s.day, '2026-12-19')
  assert.equal(s['workers-ai'].neuronsLeft, 8000)
  assert.equal(s.groq.remaining, 95)
  assert.ok([...storage.map.keys()].every(k => !k.includes('2026-12-18')))
})

test('per-client limit: 6 upstream calls per minute, other clients unaffected', async () => {
  const { budget, clock } = make()
  for (let i = 0; i < 6; i++) assert.equal((await budget.reserve({ tier: 'groq', clientIp: '9.9.9.9' })).ok, true)
  const limited = await budget.reserve({ tier: 'groq', clientIp: '9.9.9.9' })
  assert.deepEqual([limited.ok, limited.reason], [false, 'client_rate_limited'])
  assert.ok(limited.retryAfter >= 1 && limited.retryAfter <= 60)
  assert.equal((await budget.reserve({ tier: 'groq', clientIp: '8.8.8.8' })).ok, true)
  clock.now += 61000
  assert.equal((await budget.reserve({ tier: 'groq', clientIp: '9.9.9.9' })).ok, true)
})

test('per-client limit: 40 upstream calls per UTC day', async () => {
  const { budget, clock } = make({ clientPerMinute: 1e6 })
  for (let i = 0; i < 40; i++) {
    const tier = i % 2 ? 'groq' : 'workers-ai'
    assert.equal((await budget.reserve({ tier, clientIp: '7.7.7.7', neurons: 10 })).ok, true, 'call ' + i)
    clock.now += 1000
  }
  const limited = await budget.reserve({ tier: 'groq', clientIp: '7.7.7.7' })
  assert.equal(limited.reason, 'client_rate_limited')
  assert.ok(limited.retryAfter > 3600, 'retry after the next UTC midnight')
})

test('refused tier reservations do not count against the client', async () => {
  const { budget } = make({ groqDaily: 0 })
  for (let i = 0; i < 10; i++) assert.equal((await budget.reserve({ tier: 'groq', clientIp: 'c' })).reason, 'quota')
  assert.equal((await budget.reserve({ tier: 'workers-ai', clientIp: 'c', neurons: 5 })).ok, true)
})

test('Groq stops at 95 requests per UTC day', async () => {
  const { budget } = make(open)
  for (let i = 0; i < 95; i++) assert.equal((await budget.reserve({ tier: 'groq', clientIp: 'x' })).ok, true)
  const r = await budget.reserve({ tier: 'groq', clientIp: 'x' })
  assert.deepEqual([r.ok, r.reason], [false, 'quota'])
  assert.equal((await budget.status()).groq.available, false)
})

test('a Groq 429 sets a cooldown from retry-after, default 60 s', async () => {
  const { budget, clock } = make(open)
  const r = await budget.reserve({ tier: 'groq', clientIp: 'x' })
  await budget.settle({ id: r.id, tier: 'groq', status: 429, retryAfter: 30 })
  const cool = await budget.reserve({ tier: 'groq', clientIp: 'x' })
  assert.deepEqual([cool.ok, cool.reason, cool.retryAfter], [false, 'cooldown', 30])
  assert.equal((await budget.status()).groq.available, false)
  clock.now += 31000
  const again = await budget.reserve({ tier: 'groq', clientIp: 'x' })
  assert.equal(again.ok, true)
  await budget.settle({ id: again.id, tier: 'groq', status: 429 })
  assert.equal((await budget.reserve({ tier: 'groq', clientIp: 'x' })).retryAfter, 60)
})

test('Groq remaining syncs down from x-ratelimit-remaining-requests; 0 means quota for the day', async () => {
  const { budget } = make(open)
  const r = await budget.reserve({ tier: 'groq', clientIp: 'x' })
  await budget.settle({ id: r.id, tier: 'groq', status: 200, groqRemaining: 2 })
  assert.equal((await budget.status()).groq.remaining, 2)
  assert.equal((await budget.reserve({ tier: 'groq', clientIp: 'x' })).ok, true)
  assert.equal((await budget.reserve({ tier: 'groq', clientIp: 'x' })).ok, true)
  assert.equal((await budget.reserve({ tier: 'groq', clientIp: 'x' })).reason, 'quota')
  // a higher header value never raises the local count
  await budget.settle({ tier: 'groq', status: 200, groqRemaining: 80 })
  assert.equal((await budget.status()).groq.remaining, 0)
})

test('the raw client IP is never stored', async () => {
  const { budget, storage } = make()
  await budget.reserve({ tier: 'groq', clientIp: '203.0.113.77' })
  assert.ok(!JSON.stringify([...storage.map.entries()]).includes('203.0.113.77'))
})

test('GatewayBudget Durable Object serves reserve, settle and status over fetch', async () => {
  const object = new GatewayBudget({ storage: new MemoryStorage() }, {})
  const namespace = { idFromName: name => name, get: () => ({ fetch: (url, init) => object.fetch(new Request(url, init)) }) }
  const client = budgetClient(namespace)
  const r = await client.reserve({ tier: 'workers-ai', clientIp: 'x', neurons: 100 })
  assert.equal(r.ok, true)
  assert.equal((await client.settle({ id: r.id, tier: 'workers-ai', usage: { input: 1000, output: 100 } })).charged, 39)
  const s = await client.status()
  assert.equal(s['workers-ai'].neuronsLeft, 8000 - 39)
  assert.equal(s.groq.remaining, 95)
  assert.equal((await object.fetch(new Request('https://budget.internal/nope', { method: 'POST', body: '{}' }))).status, 404)
})
