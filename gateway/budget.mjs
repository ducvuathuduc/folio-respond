// Daily budgets for the cloud LLM tiers. Pure accounting over an injected key-value storage,
// so node tests run it in memory and the Durable Object runs it over ctx.storage.
export const NEURONS_PER_M = { input: 31818, output: 68182 }
export const LIMITS = {
  waiCap: 8000,          // Workers AI Neurons per UTC day; the free allocation is 10,000
  groqDaily: 95,         // Groq Free allows 100 requests per day per organization
  clientPerMinute: 6,    // upstream calls per client per minute
  clientPerDay: 40,      // upstream calls per client per UTC day
  reserveTtlMs: 120000,  // unsettled reservations stay charged after this
  groqCooldownMs: 60000, // default cooldown after a Groq 429 without retry-after
}

export const neuronsFor = (input, output) =>
  Math.ceil(((input || 0) * NEURONS_PER_M.input + (output || 0) * NEURONS_PER_M.output) / 1e6)
export const estimateTokens = promptChars => Math.ceil(promptChars / 3) + 64
export const reserveNeurons = (promptChars, maxTokens) => neuronsFor(estimateTokens(promptChars), maxTokens)
export const utcDay = now => new Date(now).toISOString().slice(0, 10)
export const nextUtcMidnight = now => {
  const d = new Date(now)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)
}
const secondsUntil = (now, at) => Math.max(1, Math.ceil((at - now) / 1000))

async function sha256Hex(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('')
}

const freshDay = () => ({ groq: { used: 0, remaining: null }, wai: { used: 0, cap: false, held: {} } })

export class Budget {
  #lock = Promise.resolve()
  constructor(storage, { now = () => Date.now(), uuid = () => crypto.randomUUID(), limits = LIMITS } = {}) {
    this.storage = storage
    this.now = now
    this.uuid = uuid
    this.limits = { ...LIMITS, ...limits }
  }

  // One operation at a time: reserve-then-call can never overspend, even when storage calls yield.
  #serial(fn) {
    const run = this.#lock.then(fn, fn)
    this.#lock = run.catch(() => {})
    return run
  }

  async #load(now) {
    const day = utcDay(now)
    if (await this.storage.get('day') !== day) {
      const rows = await this.storage.list()
      for (const key of rows.keys()) if (key !== 'cooldown' && !key.includes(day)) await this.storage.delete(key)
      await this.storage.put('day', day)
    }
    const state = (await this.storage.get('d:' + day)) || freshDay()
    for (const [id, row] of Object.entries(state.wai.held)) {
      if (row.at + this.limits.reserveTtlMs < now) { state.wai.used += row.n; delete state.wai.held[id] }
    }
    return { day, state }
  }

  #waiLeft(state) {
    const held = Object.values(state.wai.held).reduce((sum, row) => sum + row.n, 0)
    return Math.max(0, this.limits.waiCap - state.wai.used - held)
  }

  #groqLeft(state) {
    const local = this.limits.groqDaily - state.groq.used
    return Math.max(0, state.groq.remaining == null ? local : Math.min(local, state.groq.remaining))
  }

  async #client(day, clientIp) {
    let salt = await this.storage.get('salt:' + day)
    if (!salt) { salt = this.uuid(); await this.storage.put('salt:' + day, salt) }
    const key = `c:${day}:${(await sha256Hex(salt + '|' + (clientIp || 'unknown'))).slice(0, 32)}`
    return { key, row: (await this.storage.get(key)) || { n: 0, recent: [] } }
  }

  reserve({ tier, clientIp, neurons = 0 } = {}) {
    return this.#serial(async () => {
      const now = this.now()
      const { day, state } = await this.#load(now)
      const client = await this.#client(day, clientIp)
      client.row.recent = client.row.recent.filter(at => at > now - 60000)
      if (client.row.n >= this.limits.clientPerDay)
        return { ok: false, reason: 'client_rate_limited', retryAfter: secondsUntil(now, nextUtcMidnight(now)) }
      if (client.row.recent.length >= this.limits.clientPerMinute)
        return { ok: false, reason: 'client_rate_limited', retryAfter: secondsUntil(now, client.row.recent[0] + 60000) }
      const id = this.uuid()
      if (tier === 'groq') {
        const cooldown = (await this.storage.get('cooldown')) || 0
        if (cooldown > now) return { ok: false, reason: 'cooldown', retryAfter: secondsUntil(now, cooldown) }
        if (this.#groqLeft(state) <= 0) return { ok: false, reason: 'quota', retryAfter: secondsUntil(now, nextUtcMidnight(now)) }
        state.groq.used += 1
        if (state.groq.remaining != null) state.groq.remaining = Math.max(0, state.groq.remaining - 1)
      } else if (tier === 'workers-ai') {
        const n = Math.max(1, Math.ceil(neurons))
        if (state.wai.cap || state.wai.used + Object.values(state.wai.held).reduce((s, r) => s + r.n, 0) + n > this.limits.waiCap)
          return { ok: false, reason: 'quota', retryAfter: secondsUntil(now, nextUtcMidnight(now)) }
        state.wai.held[id] = { n, at: now }
      } else {
        return { ok: false, reason: 'quota', retryAfter: null }
      }
      client.row.n += 1
      client.row.recent.push(now)
      await this.storage.put(client.key, client.row)
      await this.storage.put('d:' + day, state)
      return { ok: true, id }
    })
  }

  // usage: {input, output} tokens when the upstream reported them; neurons: Workers AI's own count when reported.
  settle({ id, tier, usage, neurons, groqRemaining, retryAfter, status, cap } = {}) {
    return this.#serial(async () => {
      const now = this.now()
      const { day, state } = await this.#load(now)
      let charged = 0
      if (tier === 'groq') {
        if (Number.isFinite(groqRemaining))
          state.groq.remaining = Math.max(0, state.groq.remaining == null ? groqRemaining : Math.min(state.groq.remaining, groqRemaining))
        if (status === 429) {
          const seconds = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : this.limits.groqCooldownMs / 1000
          await this.storage.put('cooldown', now + seconds * 1000)
        }
      } else if (tier === 'workers-ai') {
        const row = state.wai.held[id]
        if (row) {
          delete state.wai.held[id]
          const actual = usage && (Number.isFinite(usage.input) || Number.isFinite(usage.output))
          charged = Number.isFinite(neurons) ? Math.max(1, Math.ceil(neurons))
            : actual ? Math.max(1, neuronsFor(usage.input, usage.output)) : row.n
          state.wai.used += charged
        }
        if (cap) state.wai.cap = true
      }
      await this.storage.put('d:' + day, state)
      return { ok: true, charged }
    })
  }

  status() {
    return this.#serial(async () => {
      const now = this.now()
      const { day, state } = await this.#load(now)
      const cooldown = (await this.storage.get('cooldown')) || 0
      const remaining = this.#groqLeft(state)
      const neuronsLeft = state.wai.cap ? 0 : this.#waiLeft(state)
      return {
        day,
        groq: { available: remaining > 0 && cooldown <= now, remaining, cooldownUntil: cooldown > now ? cooldown : null },
        'workers-ai': { available: neuronsLeft > 0, neuronsLeft },
      }
    })
  }
}

// SQLite-backed Durable Object, one instance (idFromName('budget-v1')). It is called over fetch
// (POST /reserve|/settle|/status with a JSON body) so this module needs no cloudflare:workers import
// and node tests can load it unchanged.
export class GatewayBudget {
  constructor(ctx, env) {
    this.budget = new Budget(ctx.storage)
  }
  async fetch(request) {
    const op = new URL(request.url).pathname.slice(1)
    if (!['reserve', 'settle', 'status'].includes(op)) return Response.json({ error: 'not_found' }, { status: 404 })
    const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {}
    return Response.json(await this.budget[op](body))
  }
}

// Worker-side client over the Durable Object namespace binding.
export function budgetClient(namespace) {
  const stub = namespace.get(namespace.idFromName('budget-v1'))
  const call = async (op, payload) => {
    const res = await stub.fetch('https://budget.internal/' + op, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload || {}),
    })
    if (!res.ok) throw new Error('budget ' + res.status)
    return res.json()
  }
  return { reserve: p => call('reserve', p), settle: p => call('settle', p), status: () => call('status') }
}
