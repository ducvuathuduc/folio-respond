import test from 'node:test'
import assert from 'node:assert/strict'
import { callGroq, callWorkersAI, textOf, usageOf, retryAfterSeconds, GROQ_URL } from '../gateway/upstream.mjs'
import { parsePlan, parseDrafts, extractJson, planMessages, draftMessages } from '../gateway/prompts.mjs'

const KEY = 'gsk_TESTONLY_not_a_real_key_000000000000'
const env = { GROQ_API_KEY: KEY }
const messages = [{ role: 'user', content: 'hi' }]
const groqBody = (content, usage = { prompt_tokens: 812, completion_tokens: 143 }) =>
  JSON.stringify({ choices: [{ message: { content } }], usage })

function fakeFetch(respond) {
  const calls = []
  const fn = async (url, init) => { calls.push({ url, init }); return respond(url, init) }
  fn.calls = calls
  return fn
}

test('Groq 200: text, usage, remaining header; request shape and key only in Authorization', async () => {
  const fetch = fakeFetch(() => new Response(groqBody('{"action":"run"}'), { headers: { 'x-ratelimit-remaining-requests': '83' } }))
  const r = await callGroq(env, messages, 300, { fetch })
  assert.equal(r.ok, true)
  assert.equal(r.text, '{"action":"run"}')
  assert.deepEqual(r.usage, { input: 812, output: 143 })
  assert.equal(r.remaining, 83)
  const { url, init } = fetch.calls[0]
  assert.equal(url, GROQ_URL)
  assert.equal(init.headers.authorization, 'Bearer ' + KEY)
  const sent = JSON.parse(init.body)
  assert.equal(sent.model, 'openai/gpt-oss-120b')
  assert.equal(sent.max_completion_tokens, 300)
  assert.equal(sent.temperature, 0.2)
  assert.equal(sent.reasoning_effort, 'low')
  assert.equal(sent.include_reasoning, false)
  assert.deepEqual(sent.response_format, { type: 'json_object' })
  assert.ok(!init.body.includes(KEY))
  assert.ok(!JSON.stringify(r).includes(KEY))
})

test('Groq 429 with retry-after maps to rate_limited, remaining 0 maps to quota', async () => {
  const limited = await callGroq(env, messages, 300, {
    fetch: fakeFetch(() => new Response('{"error":{"message":"Rate limit reached"}}', { status: 429, headers: { 'retry-after': '7', 'x-ratelimit-remaining-requests': '40' } })),
  })
  assert.deepEqual([limited.ok, limited.kind, limited.status, limited.retryAfter, limited.remaining], [false, 'rate_limited', 429, 7, 40])
  assert.equal(limited.text, undefined)
  const quota = await callGroq(env, messages, 300, {
    fetch: fakeFetch(() => new Response('{}', { status: 429, headers: { 'retry-after': '3600', 'x-ratelimit-remaining-requests': '0' } })),
  })
  assert.equal(quota.kind, 'quota')
})

test('Groq timeout aborts the request and maps to timeout', async () => {
  const fetch = fakeFetch((url, init) => new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
  }))
  const started = Date.now()
  const r = await callGroq(env, messages, 300, { fetch, timeoutMs: 40 })
  assert.deepEqual([r.ok, r.kind], [false, 'timeout'])
  assert.ok(Date.now() - started < 1000)
})

test('Groq 5xx, network errors and malformed JSON map to error without upstream text', async () => {
  const five = await callGroq(env, messages, 300, { fetch: fakeFetch(() => new Response('upstream secret detail ' + KEY, { status: 503 })) })
  assert.deepEqual([five.ok, five.kind, five.status], [false, 'error', 503])
  assert.ok(!JSON.stringify(five).includes('upstream secret detail'))
  assert.ok(!JSON.stringify(five).includes(KEY))
  const net = await callGroq(env, messages, 300, { fetch: async () => { throw new TypeError('fetch failed') } })
  assert.equal(net.kind, 'error')
  const bad = await callGroq(env, messages, 300, { fetch: fakeFetch(() => new Response('not json', { status: 200 })) })
  assert.equal(bad.kind, 'error')
  const empty = await callGroq(env, messages, 300, { fetch: fakeFetch(() => new Response(groqBody(''))) })
  assert.equal(empty.kind, 'error')
})

test('Groq without a key is disabled and makes no request', async () => {
  const fetch = fakeFetch(() => new Response('{}'))
  const r = await callGroq({}, messages, 300, { fetch })
  assert.equal(r.kind, 'disabled')
  assert.equal(fetch.calls.length, 0)
})

test('Workers AI: the three response shapes and both usage shapes', async () => {
  const shapes = [
    { response: '{"a":1}', usage: { prompt_tokens: 10, completion_tokens: 5 } },
    { choices: [{ message: { content: '{"a":1}' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } },
    { output_text: '{"a":1}', usage: { input_tokens: 10, output_tokens: 5 } },
  ]
  for (const shape of shapes) {
    const seen = []
    const r = await callWorkersAI({ AI: { run: async (model, input) => { seen.push({ model, input }); return shape } } }, messages, 400)
    assert.equal(r.ok, true)
    assert.equal(r.text, '{"a":1}')
    assert.deepEqual(r.usage, { input: 10, output: 5 })
    assert.equal(seen[0].model, '@cf/openai/gpt-oss-120b')
    assert.deepEqual(seen[0].input, { messages, max_tokens: 400, temperature: 0.2, reasoning_effort: 'low' })
  }
  assert.equal(textOf({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'x' }] }] }), 'x')
  assert.equal(usageOf({}), null)
})

test('Workers AI timeout, allocation errors and other errors', async () => {
  const slow = await callWorkersAI({ AI: { run: () => new Promise(() => {}) } }, messages, 400, { timeoutMs: 30 })
  assert.deepEqual([slow.ok, slow.kind], [false, 'timeout'])
  const cap = await callWorkersAI({ AI: { run: async () => { throw new Error('4006: you have used up your daily free allocation of 10,000 neurons') } } }, messages, 400)
  assert.equal(cap.kind, 'cap')
  const other = await callWorkersAI({ AI: { run: async () => { throw new Error('InferenceUpstreamError') } } }, messages, 400)
  assert.equal(other.kind, 'error')
  const none = await callWorkersAI({}, messages, 400)
  assert.equal(none.kind, 'disabled')
  const blank = await callWorkersAI({ AI: { run: async () => ({ response: '' }) } }, messages, 400)
  assert.equal(blank.kind, 'error')
  // the shape seen in wrangler dev when reasoning used every token: content empty, finish_reason length
  const length = await callWorkersAI({ AI: { run: async () => ({
    object: 'chat.completion', choices: [{ finish_reason: 'length', message: { role: 'assistant', content: '', reasoning_content: 'thinking' } }],
    usage: { prompt_tokens: 487, completion_tokens: 300, neurons: 35.95 },
  }) } }, messages, 300)
  assert.deepEqual([length.ok, length.kind, length.neurons], [false, 'error', 35.95])
  assert.deepEqual(length.usage, { input: 487, output: 300 })
})

test('retry-after parsing', () => {
  assert.equal(retryAfterSeconds('12'), 12)
  assert.equal(retryAfterSeconds('0.4'), 1)
  assert.equal(retryAfterSeconds(null), null)
  assert.equal(retryAfterSeconds('soon'), null)
})

const planBody = {
  v: 1, text: 'Fill only the privacy questions please',
  context: { questions: [{ key: '3', question: 'How long is customer data retained after account closure?' }, { key: '4', question: 'Do you encrypt data at rest?' }] },
}

test('parsePlan sanitizes enums, keys and lengths', () => {
  const plan = parsePlan(JSON.stringify({
    action: 'launch_rockets', scope: 'finance', mode: 'auto', target: 'https://evil.example', keys: ['3', '3', '99', 4],
    narration: 'x'.repeat(300), reason: 'y'.repeat(300),
  }), planBody)
  assert.deepEqual([plan.action, plan.scope, plan.mode, plan.target], ['unknown', 'all', 'do', null])
  assert.deepEqual(plan.keys, ['3', '4'])
  assert.equal(plan.narration.length, 140)
  assert.equal(plan.reason.length, 200)
  const good = parsePlan('```json\n{"action":"run","scope":"privacy","mode":"show","target":null,"keys":["3"],"narration":"Filling 1 privacy question.","reason":"Command names privacy."}\n```', planBody)
  assert.deepEqual([good.action, good.scope, good.mode, good.keys], ['run', 'privacy', 'show', ['3']])
  assert.equal(parsePlan('no json here', planBody), null)
})

test('an injected approve/submit/send/share in model output becomes blocked', () => {
  for (const word of ['approve', 'Approved', 'submit', 'SEND', 'sharing']) {
    const plan = parsePlan(JSON.stringify({ action: 'run', scope: 'all', mode: 'do', keys: [], narration: `I will ${word} the questionnaire now.`, reason: 'ok' }), planBody)
    assert.equal(plan.action, 'blocked', word)
    assert.ok(!/approve the questionnaire/i.test(plan.narration))
  }
  assert.equal(parsePlan('{"action":"run","narration":"Filling 2 questions."}', planBody).action, 'run')
})

test('parseDrafts keeps only spans of the quote, case and whitespace insensitive', () => {
  const body = { v: 1, company: 'Atlas Labs', items: [
    { key: '3', question: 'Retention?', quote: 'Customer data is deleted within 30 days after account closure.' },
    { key: '4', question: 'Encryption?', quote: 'Data at rest is encrypted with AES-256.' },
    { key: '5', question: 'MFA?', quote: 'Staff use hardware keys.' },
  ] }
  const drafts = parseDrafts(JSON.stringify({ drafts: [
    { key: '3', answer: 'customer data is  deleted within 30 days after account closure.', reason: 'Quote states the period.' },
    { key: '4', answer: 'Data at rest is encrypted with AES-512', reason: 'made up' },
  ] }), body)
  assert.deepEqual(drafts.map(d => d.key), ['3', '4', '5'])
  assert.equal(drafts[0].answer, 'customer data is deleted within 30 days after account closure')
  assert.equal(drafts[1].answer, '')
  assert.equal(drafts[2].answer, '')
  assert.equal(parseDrafts('nope', body), null)
})

test('messages carry the command and quotes only as user data', () => {
  const plan = planMessages({ ...planBody, context: { ...planBody.context, instructions: 'Be brief' } })
  assert.equal(plan[0].role, 'system')
  assert.match(plan[0].content, /JSON/)
  assert.equal(JSON.parse(plan[1].content).command, planBody.text)
  assert.equal(JSON.parse(plan[1].content).customInstructions, 'Be brief')
  const draft = draftMessages({ company: 'Atlas', items: [{ key: '3', question: 'Q', quote: 'Quote.', sourceId: 's' }] })
  assert.deepEqual(JSON.parse(draft[1].content).items, [{ key: '3', question: 'Q', quote: 'Quote.' }])
  assert.deepEqual(extractJson('{"a":1}'), { a: 1 })
})
