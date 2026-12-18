// Upstream calls for the two cloud tiers. They return plain result objects and never throw,
// never include upstream error text, and never touch the API key except in the Authorization header.
export const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions'
export const GROQ_MODEL = 'openai/gpt-oss-120b'
export const WAI_MODEL = '@cf/openai/gpt-oss-120b'
export const GROQ_TIMEOUT_MS = 3500
export const WAI_TIMEOUT_MS = 6000

const int = value => {
  const n = Number.parseInt(value, 10)
  return Number.isFinite(n) ? n : null
}

// retry-after is seconds (Groq) but may be an HTTP date.
export function retryAfterSeconds(value) {
  if (value == null || value === '') return null
  const n = Number(value)
  if (Number.isFinite(n)) return Math.max(1, Math.ceil(n))
  const at = Date.parse(value)
  return Number.isFinite(at) ? Math.max(1, Math.ceil((at - Date.now()) / 1000)) : null
}

export function usageOf(response) {
  const u = response?.usage
  if (!u || typeof u !== 'object') return null
  const input = u.prompt_tokens ?? u.input_tokens
  const output = u.completion_tokens ?? u.output_tokens
  if (!Number.isFinite(input) && !Number.isFinite(output)) return null
  return { input: Number.isFinite(input) ? input : 0, output: Number.isFinite(output) ? output : 0 }
}

export function textOf(response) {
  if (typeof response === 'string') return response
  if (!response || typeof response !== 'object') return null
  if (typeof response.response === 'string') return response.response
  if (response.response && typeof response.response === 'object') return JSON.stringify(response.response)
  const choice = response.choices?.[0]?.message?.content
  if (typeof choice === 'string') return choice
  if (typeof response.output_text === 'string') return response.output_text
  if (Array.isArray(response.output)) {
    for (const item of response.output) {
      for (const part of item?.content || []) if (typeof part?.text === 'string' && part.type !== 'reasoning_text') return part.text
    }
  }
  return null
}

export async function callGroq(env, messages, maxTokens, { signal, fetch: fetchImpl = globalThis.fetch, timeoutMs = GROQ_TIMEOUT_MS } = {}) {
  if (!env.GROQ_API_KEY) return { ok: false, kind: 'disabled', status: 0, retryAfter: null, remaining: null }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  const started = Date.now()
  try {
    const res = await fetchImpl(GROQ_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: { authorization: 'Bearer ' + env.GROQ_API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: GROQ_MODEL, messages, temperature: 0.2, max_completion_tokens: maxTokens,
        reasoning_effort: 'low', include_reasoning: false, response_format: { type: 'json_object' },
      }),
    })
    const remaining = int(res.headers.get('x-ratelimit-remaining-requests'))
    const retryAfter = retryAfterSeconds(res.headers.get('retry-after'))
    const base = { status: res.status, remaining, retryAfter, ms: Date.now() - started }
    if (res.status === 429) {
      await res.body?.cancel?.().catch?.(() => {})
      return { ok: false, kind: remaining === 0 ? 'quota' : 'rate_limited', ...base }
    }
    if (!res.ok) {
      await res.body?.cancel?.().catch?.(() => {})
      return { ok: false, kind: 'error', ...base }
    }
    let data
    try { data = await res.json() } catch { return { ok: false, kind: 'error', ...base } }
    const text = textOf(data)
    if (typeof text !== 'string' || !text.trim()) return { ok: false, kind: 'error', ...base, usage: usageOf(data) }
    return { ok: true, text, usage: usageOf(data), ...base, ms: Date.now() - started }
  } catch (err) {
    const kind = controller.signal.aborted ? 'timeout' : 'error'
    return { ok: false, kind, status: 0, retryAfter: null, remaining: null, ms: Date.now() - started }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

const LIMIT_TEXT = /limit|allocation|quota|neuron/i

export async function callWorkersAI(env, messages, maxTokens, { timeoutMs = WAI_TIMEOUT_MS } = {}) {
  if (!env.AI || typeof env.AI.run !== 'function') return { ok: false, kind: 'disabled', status: 0 }
  const started = Date.now()
  let timer
  const timeout = new Promise(resolve => { timer = setTimeout(() => resolve({ timedOut: true }), timeoutMs) })
  try {
    const result = await Promise.race([
      // reasoning_effort low: at the default (medium) the model spent all 300 tokens reasoning
      // and returned finish_reason "length" with no answer (observed 2026-12-18 in wrangler dev).
      env.AI.run(WAI_MODEL, { messages, max_tokens: maxTokens, temperature: 0.2, reasoning_effort: 'low' }).then(value => ({ value })),
      timeout,
    ])
    if (result.timedOut) return { ok: false, kind: 'timeout', status: 0, ms: Date.now() - started }
    const text = textOf(result.value)
    const usage = usageOf(result.value)
    const neurons = Number(result.value?.usage?.neurons)
    const extra = Number.isFinite(neurons) ? { neurons } : {}
    if (typeof text !== 'string' || !text.trim()) return { ok: false, kind: 'error', status: 200, usage, ...extra, ms: Date.now() - started }
    return { ok: true, text, usage, ...extra, status: 200, ms: Date.now() - started }
  } catch (err) {
    const kind = LIMIT_TEXT.test(String(err?.message || err)) ? 'cap' : 'error'
    return { ok: false, kind, status: 0, ms: Date.now() - started }
  } finally {
    clearTimeout(timer)
  }
}
