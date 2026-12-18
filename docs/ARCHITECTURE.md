# Folio architecture

Folio takes a buyer’s Excel security questionnaire, proposes answers from the founder’s own evidence, and produces a reviewed copy of that workbook. The founder decides what the company can claim. Atlas Labs, Meridian Health, and Nimbus Hosting are fictional organizations used for the demo.

## Public Cloudflare edition

![Folio architecture: browser agent, Cloudflare gateway, free-tier models and human gates](architecture.png)

The diagram source is [architecture.svg](architecture.svg); `uv run --locked python docs/render_diagram.py` renders it to the PNG.

```mermaid
flowchart LR
    subgraph DEVICE["Founder's browser"]
        BAR["Command bar<br/>typed or spoken command"] --> LOCAL["Local plan<br/>command parser and scope rules"]
        MIC["Microphone"] --> ASR["Whisper tiny.en<br/>on-device transcript"] --> BAR
        LOCAL -->|"acts at once"| AGENT["Agent loop<br/>scan · rank · fill · read back"]
        GWC["Gateway client<br/>tier badge · usage totals"] -->|"refine: narrow scope, keys, mode"| AGENT
        AGENT <--> CURSOR["Agent cursor and overlay<br/>point · ring · callout"]
        AGENT <--> GUARD["Evidence checks<br/>entity · scope · expiry · source span"]
        GUARD <--> RANK["MiniLM ranking · FLAN-T5 on request"]
        AGENT --> FORM["Local draft form"]
        FORM --> HUMAN{{"Human gates<br/>Review drafts · approve · gap · export"}}
        HUMAN --> XLSX["Reviewed Excel download"]
        STATE[("IndexedDB workspace")] <--> AGENT
    end
    subgraph EDGE["Cloudflare Worker folio-respond-hetic-26"]
        ASSETS["Static assets<br/>app, samples, model chunks"]
        GW["/api/llm/plan · /api/llm/draft · /api/llm/status<br/>validate · cache · tier order"]
        CACHE[("Edge cache 24 h<br/>SHA-256 key")]
        DO[("Durable Object GatewayBudget<br/>SQLite counters")]
        GW <--> CACHE
        GW <-->|"reserve · settle"| DO
    end
    BAR -.->|"command, question labels"| GWC
    GWC <-->|"same-origin POST JSON"| GW
    GW -->|"tier 1"| GROQ["Groq Free<br/>openai/gpt-oss-120b"]
    GW -->|"tier 2 on 429 or timeout"| WAI["Workers AI<br/>@cf/openai/gpt-oss-120b<br/>cap 8,000 Neurons/day"]
    ASSETS -->|"GET"| DEVICE
```

The Worker runs first for `/api/*` and serves everything else from the static build. The public build contains only the assets selected in [build_site.py](../build_site.py). It replaces the development HTTP adapter with [in-browser dispatch](../cloud/client.mjs). The same UI, approval state and sample definitions run in both editions. [Browser XLSX](../cloud/xlsx.mjs) and the [Python workbook implementation](../workbook.py) have separate test suites. The browser implementation uses its own XML parser and serializer, so exact serialized XML equality within the changed sheet is not guaranteed. The public service has no authentication database or upload store, and its only inference endpoint is the LLM gateway below. The model loader reassembles fixed-size parts and verifies SHA-256 before on-device inference. Downloaded answers are ordinary files and cannot be revoked.

### How a command runs

1. The founder opens the bar (Ctrl+Space or Ctrl+K) and types or speaks a command. While the founder speaks, Whisper transcribes the audio so far about every 1.2 s, and the first partial transcript that plans a fill or scan starts the read-only steps: open the agent sheet, scan the form, rank evidence and move the cursor. Field writes start only from a final command.
2. The deterministic parser in [agent-command.mjs](../web/agent-command.mjs) produces the local plan, and the agent acts on it immediately. Commands that ask to submit, send or share are refused here.
3. In parallel, [gateway-client.mjs](../web/gateway-client.mjs) posts the command, the question labels and the local plan to `/api/llm/plan`. The answer can only narrow the local plan: restrict the scope or the question keys, or switch between showing and doing before the first write. A local refusal always wins, and a model navigation runs only when the local plan did not understand the command.
4. The agent scans the form, ranks eligible evidence with MiniLM, fills the supported fields and reads every value back. For unblocked rows it may ask `/api/llm/draft` for a shorter answer; the answer is used only if it is an exact span of the eligible quote ([groundedSpan](../cloud/generate.mjs)).
5. The founder can take over at any time. A real mouse move of 8 px or more, a wheel, a click or a key outside the bar pauses the agent, which resumes after 1.5 s of quiet unless the founder pressed Pause. **Stop** or Esc twice within one second stops it. Completed writes stay and can be undone.
6. **Review drafts** moves the drafts into the questionnaire review, where only the founder approves, records gaps and exports.

## LLM gateway

[gateway/worker.mjs](../gateway/worker.mjs) runs on the same Worker that serves the app, so the browser calls it same-origin under the existing `connect-src 'self'` policy. The Groq key is a Worker secret. It never reaches the browser and is never logged. [gateway/README.md](../gateway/README.md) has the run and test instructions.

| Method and path | Request | Response |
|---|---|---|
| `POST /api/llm/plan` | `{v, client, text ≤400, context:{page, running, localPlan, questions ≤20 × ≤300 chars, instructions ≤500}}` | `{v, tier, model, cached, ms, usage:{input, output}, plan:{action, scope, mode, target, keys, narration ≤140, reason ≤200}}` |
| `POST /api/llm/draft` | `{v, client, company ≤100, items ≤8 × {key, question ≤300, sourceId, quote ≤600}}` | `{v, tier, model, cached, ms, usage, drafts:[{key, answer ≤400, reason}]}`. `answer` is empty unless it is a substring of the quote |
| `GET /api/llm/status` | none | Remaining Groq requests and Workers AI Neurons for the UTC day. Makes no model call |

Requests must be JSON under 16 KB, and a present `Origin` must match the site (otherwise 400, 413, 415 or 403). The gateway parses the model's JSON into fixed enums: `action` is one of run, inspect, navigate, stop, pause, resume, undo, blocked or unknown, and any mention of approve, submit, send or share turns the plan into `blocked`. Upstream error text is never forwarded. Every response carries `x-folio-tier` and `cache-control: no-store`.

**Tier order:** cache, then Groq, then Workers AI, then a 503 that tells the browser to continue on the device.

| Tier | Call | Timeout | Budget |
|---|---|---|---|
| Cache | In-isolate LRU of 200 entries, then the Cloudflare cache for 24 h. Only successful model answers are cached. A hit calls no model and spends no budget | none | free |
| Groq | `POST https://api.groq.com/openai/v1/chat/completions`, model `openai/gpt-oss-120b`, temperature 0.2, reasoning effort low, JSON output, `max_completion_tokens` 300 (plan) or 400 (draft) | 3.5 s | 95 requests per UTC day, synced down from `x-ratelimit-remaining-requests`. A 429 starts a cooldown for `retry-after` seconds |
| Workers AI | `env.AI.run("@cf/openai/gpt-oss-120b")` with the same messages and `max_tokens` | 6 s | 8,000 Neurons per UTC day |
| Device | The browser keeps the local plan and on-device models | none | unlimited |

**Workers AI cap.** Cloudflare gives every account 10,000 free Neurons per day and bills above that on Workers Paid. gpt-oss-120b costs 31,818 Neurons per million input tokens and 68,182 per million output tokens ([pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)). Before each call the Worker reserves `ceil((estimatedInput × 31,818 + maxTokens × 68,182) / 1,000,000)` Neurons, where `estimatedInput = ceil(promptChars / 3) + 64`. Because `max_tokens` bounds the output, a call cannot cost more output than it reserved. After the call the reservation is settled to the reported usage. Without a usage report, or when the call failed after it was sent, the full reservation stays charged, and an unsettled reservation expires after 120 s still charged. A call is allowed only while `used + reserved + new ≤ 8,000`. The cap sees only this Worker's usage, which is why it leaves 2,000 Neurons of headroom.

**Why a Durable Object.** Workers KV is eventually consistent and has no atomic increment, so two concurrent calls in different locations could both read an old total and overspend ([how KV works](https://developers.cloudflare.com/kv/concepts/how-kv-works/)). One SQLite-backed Durable Object, `GatewayBudget`, processes reservations one at a time, so reserve-then-call cannot overspend. It costs about two small RPCs per model call, inside the free Durable Object allocation ([pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)). The same object enforces the per-client limits of 6 model calls a minute and 40 a UTC day. It stores a hash of the client IP with a random daily salt, never the raw IP, and deletes the previous day's rows on the first write of a new day.

**Failure mapping.** A per-client limit returns 429 with `Retry-After`. When both cloud tiers are refused or fail, the gateway returns 503 `all_tiers_unavailable` with a `fallback` of `quota`, `rate_limited`, `timeout` or `error` and the reason per tier. The browser maps timeouts, network errors and these responses to the **On-device** tier and shows "Cloud model limit reached. Folio continues on this device." when the reason is a quota.

**Fake mode.** With `GATEWAY_FAKE=1` the Worker derives plans from keywords and makes no upstream call, while the Durable Object is still exercised. Tests use the `x-folio-test` header in fake mode to force a Groq 429, a Groq timeout, the Workers AI cap, or both tiers down.

## Data boundaries and trust model

| Data | Where it goes |
|---|---|
| Workbooks, documents, evidence library, reviews, approvals | Browser only (IndexedDB). Never sent to the gateway |
| Audio | Browser only. Whisper runs in a worker |
| Command text, question labels, custom instructions, local plan | Gateway, then Groq or Workers AI, when cloud models are on |
| Model responses (may contain text derived from the command and quotes) | In-memory Worker cache and edge cache for 24 h under a SHA-256 key of the request |
| Client IP | Hashed with a daily salt inside the Durable Object for rate limiting |
| Groq API key | Worker secret only |
| Company name and one eligible quote per question | Gateway, then Groq or Workers AI, for an explicit draft request |

Trust model. The browser, the founder's documents and the buyer's form are untrusted inputs to the model, and model output is untrusted input to the agent. The model can only return fixed enums, question keys that were in the request, and short narration. It cannot approve, export, send or click: the cursor's deny-list (`[data-act=export]`, `finish`, `approve`, `bulk-approve`, `confirm-gap`, `multi-export`, `copy-answers`, submit buttons and **Review drafts**) turns those clicks into a pointer with "Your decision. Click when ready." Clearing **Use free cloud models for planning** in the agent settings removes the gateway from the path entirely.

## Local Python edition

The [browser agent](BROWSER-AGENT.md) shares the same DOM driver in both editions. The evidence ranking adapter differs, and the loopback edition has no LLM gateway, so the agent there runs on its local plan and on-device models only. The public and local previews act on an editable form inside Folio. Insertion into another site uses a separately installed extension with origin and field checks. A second, optional Python CLI uses Playwright and a network-isolated copy of a static form. Neither external tool reads an unrestricted private evidence library or submits answers.

```mermaid
flowchart LR
    IN["Untrusted inputs<br/>Buyer XLSX and company evidence"]
    OUT["User-selected downloads<br/>Reviewed XLSX and evidence log"]
    subgraph MACHINE["Single workstation"]
        subgraph BROWSER["Browser profile · Folio origin"]
            UI["Import and map<br/>Review citations and decide"]
            DB[("IndexedDB<br/>Original bytes, evidence, reviews, history")]
            UI <-->|"Versioned workspace"| DB
        end
        subgraph SERVER["Python process · IPv4 loopback"]
            GATE["Local request checks<br/>Host, peer, origin, body"]
            API["FastAPI and Pydantic<br/>Validate request and row coverage"]
            FILE["XLSX and PDF processing"]
            RULES["Evidence eligibility and lexical shortlist"]
            MODEL[("Local ONNX model<br/>Relevance ranking")]
            GATE --> API
            API <--> FILE
            API <--> RULES
            RULES <-->|"Eligible question and excerpt pairs"| MODEL
        end
        UI <-->|"Same-origin HTTP · 127.0.0.1:8765 by default"| GATE
    end
    IN --> UI
    UI --> OUT
```

The browser owns the durable workspace. IndexedDB database `FolioReview`, version 2, stores a `workspace` record in the `local` object store. A second store atomically consumes a revision number at save time to reject stale writes from another browser tab. If another tab holds an outstanding database lock, wait for the save to finish before closing. That record holds the original workbook data, mappings, evidence and revisions, review state, reusable answers and recent activity. Folio’s server receives the inputs it needs for each operation and processes them in memory. There is no server-side workspace database. IndexedDB is scoped by scheme, hostname and port. A different browser profile or origin has a separate store, and browser storage policies can evict data. [Storage implementation](../web/store.mjs) · [MDN IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API/Basic_Terminology) · [MDN storage quotas and eviction](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)

## Voice review and data boundaries

Both editions default to on-device English transcription with Whisper tiny.en and English playback with Kokoro. An explicit microphone action requests browser permission. Folio captures up to 18 seconds or stops earlier on request, converts the recording to 16 kHz mono PCM WAV, and transcribes it on the device. For agent commands and the voice review microphone, [voice-stream.mjs](../web/voice-stream.mjs) also transcribes the audio captured so far: the first partial comes after about 0.4 s of speech, then one about every 1.2 s while the recognizer is free, plus one when end-of-speech silence begins (that one is usually reused as the final transcript). Capture stops on its own after 1.5 s of silence that follows at least 0.6 s of speech, or at 18 s. Voice review shows the partials as "Hearing · …" and runs only the final text as a command. Silence alone never produces a command. Selected audio files are limited to 8 MiB and 30 seconds and must use a browser-decodable format. Voice workers load assets on demand from the app’s origin. In default mode audio and text read aloud stay in the browser. The transcript of an agent command is sent to the LLM gateway like a typed command when cloud models are on; voice review commands stay in the browser. Raw recordings and the transient command transcript are not saved to the workspace. Notes and draft edits that the reviewer applies are saved as normal review data. [Voice controller](../web/voice.mjs) · [Microphone capture](../web/mic.mjs) · [Browser microphone permissions](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)

Speech and typed commands pass through a limited intent parser. Supported typed phrases include English and Vietnamese. Commands navigate questions, find topics and evidence gaps, and surface evidence or changes. Dictated notes and evidence-matched edits open a preview and need an on-screen action before they change a row. A staged change is bound to the current workbook, row and evidence state, and applying it rechecks that state. Closing voice review, changing rows, or hiding the page cancels active work. Approval, recording a gap, completion and export require the on-screen workflow. [Command parser](../web/voice-intent.mjs) · [Evidence checks](../web/voice-policy.mjs) · [Apply and save](../web/app.mjs)

The private loopback edition can expose an opt-in Cartesia provider when launched with `--private-voice` and the adapter is built. Cartesia is excluded from the hosted runtime because the owner's Cartesia plan is paid. The reviewer supplies a short-lived access token with TTS and STT scopes. The project’s token helper requests 120 seconds. Folio keeps the token in browser memory for the voice session, and the long-lived key stays outside the browser. Once selected, playback sends the requested text and transcription sends the selected or recorded audio directly to Cartesia. The adapter implements Sonic and Ink Whisper batch, and includes an Ink 2 WebSocket option that processes a completed clip. Live Ink 2 service behavior is unverified. The public Cloudflare bundle and the default loopback configuration contain no active Cartesia path. [Server routes](../server.py) · [Static build](../build_site.py) · [Private adapter guide](../integrations/cartesia/README.md) · [Cartesia scoped access tokens](https://docs.cartesia.ai/api-reference/auth/access-token)

## From workbook to reviewed export

1. **Import and map.** Pick a worksheet, question column, answer column and one-based first data row. Folio suggests a mapping from common English headers, skips blank questions and preserves row numbers and existing answers. Existing text enters review without approval. The sample maker produces styled two-sheet workbooks with fictional evidence. [Workbook processing](../workbook.py) · [Sample fixtures](../sample.py)
2. **Draft from current evidence.** The service keeps the latest supplied revision for each source ID and breaks text into passages. It excludes passages that fail the source or claim checks, then keeps up to four eligible passages per question using lexical overlap. MiniLM ranks that shortlist on CPU when its local files load. If the files are missing or inference fails, the response labels the lexical fallback. The result is a verbatim quote or a blocked draft with a reason. [Drafting implementation](../drafting.py) · [MiniLM model card](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2)
3. **Review and revise.** Approval requires a nonempty answer and an unblocked quote that still occurs in a current source. A human can edit the answer or record a gap. Editing reopens a decision. Changing a source reopens linked rows, retains the previous quote for comparison and clears linked reusable answers. Adding or revising evidence can also reopen unresolved drafts and gaps for reconsideration. Reuse matches normalized question text, source ID and revision, and product segment. A reused answer still needs review in the new workbook. [Review state](../web/state.mjs)
4. **Export a copy.** The browser checks for fresh decisions. The server derives the target rows again from the supplied workbook and mapping, then requires exactly one reviewed answer or gap per row. It changes the answer cells in one worksheet XML part and copies the other ZIP members with byte-identical contents. The input file is never overwritten. Excel receives new answers as inline strings, so text beginning with an equals sign remains text. Existing cell style references and unrelated formula nodes remain in place. [Export validation](../server.py) · [Worksheet patch](../workbook.py) · [SpreadsheetML cell types](https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.spreadsheet.cell)

Source metadata and excerpt wording drive the evidence checks. For a question about the company’s own SOC 2 report, provider scope, a different entity, expired evidence, the wrong report type, or language describing plans can block a draft. The shortlist and guards can miss valid evidence or accept a misleading excerpt. MiniLM scores relevance and the reviewer remains responsible for scope, currency and the final wording. Source documents and their metadata are supplied by the user. [Eligibility rules](../drafting.py)

The browser can download the original file and a JSON review history containing row decisions, citation excerpts and recent events. Settings can replace the demo with a blank workspace for a real company. Optional profile, trust-page HTML, and data-room text exports are local views and downloads. Room expiry controls export from Folio and cannot revoke copies already downloaded. [Workspace actions](../web/app.mjs) · [Local pages and exports](../web/extras.mjs)

## Local API contract

All POST endpoints expect `application/json`. `File` is `{data: string}` containing strict base64 file bytes. `Mapping` is `File` plus `sheet`, `question_col`, `answer_col` and integer `start_row`. Columns use Excel letters and the two chosen columns must differ. All successful POST responses are JSON except the XLSX attachment. [API implementation](../server.py)

| Method and path | Request | Response |
| --- | --- | --- |
| `GET /api/sample` | Optional integer `variant` from 0 to 2, default 0 | `{data, sources, title, customer, company}` |
| `POST /api/inspect` | `File` | Array of `{name, preview, question_col, answer_col, start_row}`. `preview` is an array of string rows. |
| `POST /api/rows` | `Mapping` | Array of `{row, question, answer}` in worksheet order |
| `POST /api/draft` | `{company, questions: string[], sources: Source[]}` | `{engine, calls, drafts}`. Each draft is `{answer, sourceId, quote, reason, blocked}`, in question order. `calls` counts attempted ONNX batches. |
| `POST /api/pdf` | `File` | `{text}` extracted from selectable PDF content |
| `POST /api/export` | `Mapping` plus `reviews: [{row, answer, status}]`, where `status` is `approved` or `gap` | An XLSX response with an attachment filename of `Folio-reviewed.xlsx` |

`Source` has string `id`, `entity`, `text`, and `scope` set to `company` or `provider`. `title` and `expires` default to empty strings. Use an ISO date for `expires` when set. Integer `revision` defaults to 1. The service returns JSON `{detail: string}` with HTTP 400 for invalid API inputs and HTTP 403 for requests that fail the local boundary. [API models](../server.py) · [FastAPI request body validation](https://fastapi.tiangolo.com/tutorial/body/)

The optional `POST /api/generate` experiment accepts `{question, quote}` and returns `{text, engine}` when the generated answer passes the local excerpt check. Its output enters the same review workflow and needs separate approval. Default autofill continues to use `/api/draft`. [Generation route](../server.py) · [Local generation](../generation.py)

## Security and limits

| Boundary | Enforced behavior |
| --- | --- |
| Local HTTP | The entry point binds to `127.0.0.1`, disables proxy headers and access logging, and validates the peer, Host, Origin when present, and cross-site request metadata. Responses carry restrictive content security policy, same-origin resource policy, and `Cache-Control: no-store`. The app assumes a trusted workstation and browser profile. |
| Draft vs. review | The browser manages citation freshness, approvals and reuse. The server enforces row coverage and nonblank dispositions. The API trusts the submitted disposition for each row and cannot attest that a human signed it. Browser history is editable local state. |
| Workbook parsing | Standard transitional `.xlsx`, up to 5 MiB compressed, 64 MiB expanded and 4,096 members. The parser rejects encrypted or unsafe ZIP entries and XML document type declarations. It disables XML entity resolution and network access. It rejects known active package content, including macros, embedded objects and external workbook connections. Ordinary HTTP, HTTPS and mailto hyperlink relationships can remain. |
| Workbook mapping | One worksheet per review, up to 200 nonblank questions. Formula cells, formula ranges and merged answer cells cannot be written. Protected worksheets are excluded from review/export. Formula values come from stored workbook data. Folio does not calculate formulas. |
| Evidence and PDFs | Pasted text, plain text, Markdown and PDFs carrying extractable text. PDF uploads are capped at 5 MiB and 100 pages. Encrypted PDFs and image-only scans are rejected. Drafting accepts up to 100 sources, 200,000 combined characters and 1,500 split passages. |
| Data ownership | Local exports leave the application at the user’s request. Browser storage is neither an encrypted vault nor a backup. Data already downloaded remains on disk after the workspace is reset. |

Workbook safeguards narrow the supported formats and protect the patch operation. They do not certify the safety of every formula or piece of content already present in a buyer’s workbook. The model-loading directory is part of the trusted installation. [Local middleware](../server.py) · [Workbook package checks](../workbook.py) · [lxml parser options](https://lxml.de/parsing.html) · [pypdf text extraction](https://github.com/py-pdf/pypdf/blob/main/docs/user/extract-text.md)

## Verification and tradeoffs

- The workbook tests independently reopen exports with openpyxl and compare ZIP part contents. They check worksheet order, formula and style preservation, literal formula-like answers, protected targets, and invalid or unsafe inputs. The API tests exercise mapping, PDF extraction, provider-only audit abstention and rejection of incomplete, duplicated or extra row dispositions. [Workbook tests](../tests/test_workbook.py) · [API tests](../tests/test_api.py) · [Drafting tests](../tests/test_drafting.py)
- The state tests exercise the 30-day to 14-day revision, retaining the old quote, reopening linked reviews and keeping unrelated approvals. The browser smoke script exercises the same change through a running app and checks both exported workbook versions. Native Excel rendering and a representative buyer corpus still require validation. [State tests](../tests/state.test.mjs) · [Browser smoke script](../tests/browser.py)
- A local server allows bounded workbook processing and CPU inference on the same machine. The tradeoff is a Python environment and model files at setup. Browser-local state makes reset and offline review straightforward, with one workstation and browser profile as the intended operating scope. The English rules favor abstention over proposing loosely supported claims and require further validation on unseen questionnaires.
