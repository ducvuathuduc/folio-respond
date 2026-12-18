# Folio LLM gateway

A Cloudflare Worker (`gateway/worker.mjs`) that serves `/api/llm/*` on the same origin as the static app. Everything else goes to the assets binding. The browser never sees an API key and never calls a model provider directly.

Model: `openai/gpt-oss-120b` (open weights, Apache-2.0). Tier order for every request:

1. **Cache.** SHA-256 of the prompt version, path and request body (without `client`). An in-isolate LRU of 200 entries, then `caches.default` for 24 h. A hit calls neither a model nor the Durable Object and counts against no limit.
2. **Groq Free** (`api.groq.com`, 3.5 s timeout). Skipped when the key is missing, the day's budget is used, or Groq is cooling down after a 429.
3. **Cloudflare Workers AI** (`@cf/openai/gpt-oss-120b` through the `AI` binding, 6 s timeout). Skipped once the daily Neuron cap is reached.
4. **503 `all_tiers_unavailable`** with a `fallback` reason. The browser then continues on-device (MiniLM ranking, FLAN-T5-small, Whisper tiny.en, Kokoro and deterministic rules).

Every response names its tier in the body (`tier`) and in the `x-folio-tier` header.

## Endpoints

| Route | Method | Purpose |
|---|---|---|
| `/api/llm/plan` | POST | Turn a typed or spoken command into a sanitized plan (`action`, `scope`, `mode`, `target`, `keys`, `narration`, `reason`). |
| `/api/llm/draft` | POST | Propose a short answer for each item from its one quoted excerpt. An answer that is not a span of the quote comes back as `""`. |
| `/api/llm/status` | GET | Remaining Groq requests and Workers AI Neurons today. Makes no model call. |

Request bodies are JSON, at most 16 KB. A foreign `Origin` gets 403. Limits: command ≤400 chars, ≤20 questions of ≤300 chars, custom instructions ≤500, ≤8 draft items with quotes ≤600. The request and response contract is enforced in `worker.mjs` and covered by `tests/gateway-*.test.mjs`.

Model output is untrusted. Enums are checked, `keys` are limited to keys present in the request, narration is cut to 140 chars, and any mention of approve, submit, send or share turns the plan into `blocked`. The browser applies a plan only to narrow its own local plan, and a draft only after `groundedSpan` and the existing source, qualifier and expiry checks pass.

## Budgets (Durable Object `GatewayBudget`)

One SQLite-backed Durable Object (`idFromName("budget-v1")`) serializes every reservation, so concurrent requests cannot overspend. KV was rejected because it is eventually consistent and has no atomic increment.

| Limit | Value |
|---|---|
| Groq requests per UTC day | 95 (Groq Free allows 100 per organization), lowered further by `x-ratelimit-remaining-requests` |
| Groq after a 429 | cooldown for `retry-after` seconds (60 s by default) |
| Workers AI Neurons per UTC day | 8,000 (the free allocation is 10,000; 2,000 headroom for other use of the account) |
| Upstream calls per client | 6 per minute and 40 per UTC day; the IP is hashed with a daily random salt and never stored |

Cap math: a Workers AI call reserves `ceil((estIn × 31,818 + maxTokens × 68,182) / 1e6)` Neurons before it starts, with `estIn = ceil(promptChars / 3) + 64` and `maxTokens` 300 for plans and 400 for drafts (sent as `max_tokens`, so output cannot exceed it). The call is refused when `used + open reservations + this reservation > 8,000`. After the call the reservation is replaced by the actual charge: Workers AI's reported `usage.neurons` when present, otherwise the token usage at the published rates, at least 1. A failed call without usage, or a reservation never settled within 120 s, stays fully charged. A Workers AI error that mentions a limit or allocation marks the tier capped until 00:00 UTC.

The cap only sees this Worker's own usage. Other Workers AI use on the same Cloudflare account is invisible to it, which is why the cap leaves 2,000 Neurons of headroom.

The Durable Object is called over `fetch` (`/reserve`, `/settle`, `/status`), so the module needs no `cloudflare:workers` import and node tests load it unchanged.

## Run locally

```powershell
uv run --locked python build_site.py                      # assets for the Worker
npx --yes wrangler@4.176.0 dev --var GATEWAY_FAKE:1       # fake mode: no model calls
npx --yes wrangler@4.176.0 dev                            # real tiers, GROQ_API_KEY from .dev.vars
```

`.dev.vars` is gitignored and holds `GROQ_API_KEY` for local dev. In production the key is the Worker secret `GROQ_API_KEY`. Never print it, commit it or put it in client code.

Use wrangler 4.176.0 or newer. Older cached 4.x builds (4.156.0 here) ship a runtime that refuses `compatibility_date` 2026-12-01. The `AI` binding is always remote in `wrangler dev`, so real Workers AI calls during dev use the account's daily allocation, while the local Durable Object keeps its own separate count.

Fake mode (`GATEWAY_FAKE=1`) answers deterministically from keywords, still runs the sanitizers, cache and Durable Object, and reports `fake: true`. The request header `x-folio-test` works only in fake mode: `groq-429` and `groq-timeout` make Workers AI answer, `wai-cap` returns 503 `quota`, `all-down` returns 503 `error`. With `GATEWAY_ALLOW_PREFER=1`, a body field `"prefer":"workers-ai"` skips Groq, for latency measurement only.

## Tests

```powershell
node --test tests/gateway-budget.test.mjs tests/gateway-upstream.test.mjs tests/gateway-worker.test.mjs
uv run --locked pytest -q tests/test_secrets.py
```

The node tests use a fake `fetch`, a fake `AI` binding, an in-memory Durable Object storage and the fake key `gsk_TESTONLY_not_a_real_key_000000000000`. They cover tier fallback, the cap boundary, 429 cooldown, timeouts, the per-client limit, the cache, validation errors, fake mode, and that the key appears in no response, header or log line. `tests/test_secrets.py` scans the repository and a fresh build for `gsk_` keys and checks that no gateway module or `.dev.vars` reaches the built site.
