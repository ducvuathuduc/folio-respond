# Folio Respond

**Founder task:** answer a buyer's security questionnaire before a deal can close. The buyer sends an Excel file or a web portal with dozens of questions. The founder has to find the right policy for each one, check that it really supports the claim, type the answer and keep it current when a policy changes.

Folio Respond is a browser agent for that task. The founder types or says what to do. The agent fills the form from the founder's own documents, quotes the source behind every answer, blocks answers the evidence cannot support, and hands every approval, export and send back to the founder.

[Try the browser app](https://folio-respond-hetic-26.huynhthanh.workers.dev) · [Source repository](https://github.com/ducvuathuduc/folio-respond) · [Install and test](../README.md#run-locally) · [Architecture diagram](ARCHITECTURE.md) · [Browser agent](BROWSER-AGENT.md)

## Try it

Open Folio in a current desktop Chromium browser. There is no login. The three seeded questionnaires and all named organizations are fictional.

1. Press **Ctrl+Space** or **Ctrl+K** to open the floating command bar. Type `Fill this questionnaire using my policies`, or press the microphone and say it.
2. Watch the agent's own cursor scan the form, rank the evidence and fill seven of the eight fields. A ring marks the field it is working on and a short note says what it is doing. The badge shows which model tier answered.
3. Move your mouse during the run. The agent pauses and continues when you stop. Press **Esc** twice to stop it. Switch to **Show me** to have it point at each field with the proposed answer and source, without writing.
4. The SOC 2 field stays empty and is marked blocked. The only report belongs to Nimbus Hosting, the cloud provider, so it cannot show that Atlas Labs has its own audit.
5. Choose **Review drafts**. Approve the supported answers and record the SOC 2 gap. Complete and download the workbook. On the **Security** worksheet, **C3** holds the 30-day retention answer and **C5** the recorded gap.
6. In **Documents**, change the retention policy from 30 to 14 days. **Needs re-review** lists the retention answer in both **Vendor Risk Assessment** and **Data Protection Review**. The approved encryption answer stays approved.

## Human Judgment

The agent drafts. The founder decides. The checkpoints are built into the code, not into a prompt.

| Checkpoint | What the agent does | What only the human can do |
|---|---|---|
| Review drafts | Fills a local draft form and reads every value back | Move drafts into the questionnaire, edit them, approve each claim |
| Unsupported evidence | Blocks the answer and explains why (wrong entity, provider-only report, expired source, plans instead of controls) | Record a gap, add a real company source, or assign the question |
| Approve, export, copy, submit | Its cursor refuses to click these controls. It points at them and says "Your decision. Click when ready." | Click them |
| Send, share, submit commands | Refuses the whole command, for example "Fill the form and send it" | Share the downloaded workbook |
| Founder edits | Never overwrites a field the founder changed. Undo reverts only unchanged agent writes | Keep or discard any value |
| Takeover | Pauses as soon as the founder moves the mouse, scrolls or types, and resumes after they stop | Steer, pause, or stop with **Stop** or a double **Esc** |
| Show me | Points at each field with the proposed answer and its source, writes nothing | Decide whether to let it fill |
| Export | Export stays locked until every row has a human decision (approved answer or recorded gap) | Complete the questionnaire |
| Policy change | Reopens only the answers that cite the changed document, shows old and new wording | Re-approve |
| Real buyer portals | The Chrome extension proposes matches on tabs the user grants | Select rows and approve the fill. Folio never presses Submit |

The cloud language model has no power of its own. Its plan can only narrow what the local plan already allows: it can restrict the scope or the list of questions, and choose between showing and doing before the first write. A local refusal always wins. Any model output that mentions approving, submitting, sending or sharing becomes a refused command. A model-written draft is used only when it is an exact span of an eligible quote from the founder's source; otherwise the verbatim quote stays.

## AI Disclosure Statement

### Equal Access

Every model in the agent's runtime is open-weight and reached either on the user's device or through a free tier. No paid credits, paid API plans or subscriptions are used by the runtime.

- **Groq Free tier** serves `openai/gpt-oss-120b`. The free tier allows 100 requests per day for this model, measured per organization ([Groq rate limits](https://console.groq.com/docs/rate-limits)). Folio's gateway stops at 95 per UTC day.
- **Cloudflare Workers AI** serves `@cf/openai/gpt-oss-120b` within the 10,000 free Neurons per day that every account gets ([Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)). The project's Cloudflare account is on the Workers Paid plan ($5 a month) for hosting, so usage above the free allocation would be billed. A hard cap in the gateway therefore stops Workers AI calls at 8,000 Neurons per UTC day. The cap counts only this Worker's calls, so 2,000 Neurons stay as headroom. Every Cloudflare feature the gateway uses (Workers, Workers AI, SQLite-backed Durable Objects) is also available on the Workers Free plan, so anyone can run the same build without paying.
- **On-device models** run in the browser through ONNX Runtime Web and are always available. When both cloud tiers are refused, out of budget or slow, Folio continues on the device and says so.
- **Cartesia** is excluded from the runtime because the owner's Cartesia plan is paid. A private loopback experiment exists in `integrations/cartesia/` and is disabled. The hosted build has no Cartesia code path.

### Models in the runtime

The gateway caps model output with `max_tokens` (300 for a plan, 400 for a draft). Cache hits make no model call. The per-run figures below were measured for one fill run (one typed fill command on a fresh page, nothing cached) on 18 December 2026 (Windows laptop, headless Chromium 160, local `wrangler dev` 4.176.0 with the real Groq Free and Workers AI tiers).

| Role | Model and provider | Plan used | Calls and tokens per run |
|---|---|---|---|
| Understand typed or spoken commands, plan steps and narrate, propose grounded drafts (tier 1) | [`openai/gpt-oss-120b`](https://huggingface.co/openai/gpt-oss-120b), Apache-2.0, via [Groq](https://console.groq.com/docs/model/openai/gpt-oss-120b) | Groq Free tier | 2 calls, 1,067 input and 421 output tokens per run, across both cloud tiers |
| Same role when Groq returns 429, times out after 3.5 s or is out of budget (tier 2) | `@cf/openai/gpt-oss-120b` via [Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/models/gpt-oss-120b/) | Free daily allocation (10,000 Neurons), hard cap 8,000 | about 63 Neurons per run when this tier answers (computed from the run's tokens; Groq answered in the measured run). Rate: 31,818 Neurons per million input tokens, 68,182 per million output tokens |
| Evidence ranking | Sentence Transformers [MS MARCO MiniLM-L6-v2](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2), Apache-2.0, 23 MB q8 ONNX | On device, free | Up to four eligible question–passage pairs per question, in batches of up to 16. The eight-question sample takes up to two batches |
| Optional answer generation | Google [FLAN-T5-small](https://huggingface.co/google/flan-t5-small), [Xenova ONNX port](https://huggingface.co/Xenova/flan-t5-small), Apache-2.0 | On device, free | Only on request: one encoder pass of up to 512 tokens and up to 40 decoder steps per answer |
| Speech to text | OpenAI [Whisper tiny.en](https://huggingface.co/openai/whisper-tiny.en), [ONNX Community q8 port](https://huggingface.co/onnx-community/whisper-tiny.en), Apache-2.0 | On device, free | One transcription per clip, plus a partial transcription of the audio so far about every 1.2 s while the user speaks. Clips stop at 18 s |
| Read-back | Hexgrad [Kokoro-82M v1.0](https://huggingface.co/hexgrad/Kokoro-82M), [ONNX Community port](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX), Apache-2.0, with [Misaki JS](https://github.com/CrealikaCom/misaki-js) and a [BART pronunciation fallback](https://huggingface.co/PeterReid/graphemes_to_phonemes_en_us) | On device, free | One synthesis pass per short excerpt, one per segment for longer text |
| Rules | Folio's own deterministic code: command parser, scope and evidence checks, DOM driver, permission gate | On device | Every run |

**Runtime tools.** ONNX Runtime Web runs the browser models and Transformers.js drives Whisper. A Cloudflare Worker serves the static files and the `/api/llm/*` gateway. A SQLite-backed Durable Object counts the daily budget. The Workers AI binding and the Groq OpenAI-compatible API are the only model endpoints. [Versions and licenses](TECH-STACK.md)

### AI-assisted building

The product was built with AI assistance:

- **ChatGPT** (OpenAI) helped the owner brainstorm the product specs and plans.
- **OpenAI Codex** and delegated Codex agents did earlier research, architecture, implementation, tests and documentation, including the first version of the browser agent.
- **Kiro** agents running on **Anthropic Claude** models did the final audit and plan, the LLM gateway, the Skydive-style agent behaviour, streaming voice, the interface redesign, tests and these documents.
- Supporting tools: web search, TinyFish and Context7 for research, Playwright for browser tests and screenshots, openpyxl to check exported cells, FFmpeg for media, and Cloudflare Wrangler for builds and deployment.

Underlying model versions were not recorded for every assisted step. The owner reviewed the work and records the demo video from the live app. The agent's interaction design follows the publicly documented behaviour of OpenAI's Skydive (floating command bar, agent cursor, show me or do it, takeover, double Esc). It is a clean-room reimplementation inside Folio and uses no OpenAI code, SDK or assets.

## Time-Saved Report

**Task measured:** fill the eight-question sample buyer form from the founder's policies, ending with every supported answer in place and checked, and the unsupported question left for the founder. Both paths start with the same workspace and end before the human review, which both paths need.

**Method.** `tests/agent_measure.py` runs both paths in Chromium on the same machine. The manual path is a Playwright script that does what a founder does without Folio for each of the seven supported questions: open the cited source, click the answer field and type the excerpt at 60 ms per character (about 40 words per minute). It counts three actions per question and times the path at machine speed. Reading and checking time is not included, so the manual seconds are a lower bound. The agent path is one typed command.

| Same eight-question form | Before: manual path | After: Folio agent |
|---|---:|---:|
| User actions | 21 | 1 |
| Time | 33.5 s (scripted, machine speed) | 2,597 ms median from scan to verified read-back |
| First visible action after the command | n/a | 7 ms typed, 17 ms spoken, counted from the first partial transcript |
| Unsupported answer | Easy to paste the provider's SOC 2 report by mistake | Blocked with the reason |

**Policy change.** The seeded workspace has 16 answered rows in three workbooks. Changing the retention policy queues exactly the two answers that cite it, one in **Vendor Risk Assessment** and one in **Data Protection Review**, both in **Security!C3**. The other 14 rows stay approved. Without the evidence links, the founder must search every workbook for retention wording, which misses answers phrased differently. **Change policy** on the sample dashboard shows the refresh time on your own device.

**Model latency.** Median round trip through the gateway, measured from the test machine: Groq 857 ms (p90 923 ms, 5 calls), Workers AI 3,956 ms (3 calls), cache hit 28 ms (2 calls). The local plan takes 0.011 ms, which is why the agent acts before the cloud model answers. The first model and workspace load took 3.4 s from a local server. Measured on 18 December 2026 (Windows laptop, headless Chromium 160, local `wrangler dev` 4.176.0 with the real Groq Free and Workers AI tiers).

**What these numbers do not show.** They are machine measurements on one fixture and one device. They exclude the founder's review, which Folio deliberately keeps, and they do not prove savings on real questionnaires. Founder review time with and without Folio has not been measured with real users.

## Responsible AI

### Data

The demo uses fictional questionnaires, policies and organizations. Imported files, documents, workbooks and voice recordings are processed in the browser and stored in IndexedDB in the current browser profile. Audio never leaves the device.

When cloud models are on (the default), the browser sends the gateway:
- the command text, up to 400 characters,
- the labels of up to 20 questions on the current form, up to 300 characters each,
- the founder's custom instructions, up to 500 characters, and the local plan,
- for a draft request, the company name and one already-eligible quote of up to 600 characters per question, up to 8 questions,
- a random per-browser ID, which the gateway drops before the prompt and the cache key. Rate limiting uses the caller's IP instead (see below).

Whole documents, workbooks and approved answers are never sent. The gateway keeps no request log. Its only copy of content is the response cache: for 24 hours, an in-memory cache in the Worker and the Cloudflare edge cache hold successful model responses under a SHA-256 key of the request, so a repeated command does not spend the free budget. Those responses contain narration derived from the command and draft answers copied from the founder's quote. The Durable Object keeps per-day counters and a hash of the client IP with a daily random salt, never the raw IP. Clearing **Use free cloud models for planning** in the agent settings sends nothing to any model provider.

### Privacy at the providers (checked 18 December 2026)

- **Groq.** Groq does not use API inputs or outputs to train or fine-tune models without the customer's explicit permission ([Services Agreement §4.2](https://console.groq.com/docs/legal/services-agreement)). By default Groq does not retain inference data, but inputs and outputs may be logged temporarily, for up to 30 days, for reliability and abuse monitoring. Zero Data Retention in the console's Data Controls turns that logging off. Usage metadata without content is always kept, and retained data is stored in the United States ([Your data in GroqCloud](https://console.groq.com/docs/your-data)). We describe the default, which applies unless the account owner turns on Zero Data Retention.
- **Cloudflare Workers AI.** Cloudflare does not use Workers AI inputs or outputs to train models and does not retain them for standard inference ([Workers AI data usage](https://developers.cloudflare.com/workers-ai/platform/data-usage/)). The `@cf/openai/gpt-oss-120b` model page marks the model as zero data retention.
- **Keys.** The Groq key is a Cloudflare Worker secret. It is never sent to the browser, never logged and never stored in the repository. A test scans the repository and the built site for Groq keys.

### Limitations and bias

- The evidence rules and the speech model favour short, explicit English. Whisper tiny.en is English only; typed commands also accept a small Vietnamese set. Accents, noisy audio, scanned PDFs, unusual wording and complex workbook layouts can cause missed evidence, transcription errors or failed imports.
- gpt-oss-120b can misread a command. Its plan can only narrow the local plan, so a misreading leads to doing less, not to an unsupported claim.
- A plausible excerpt can still be stale, incomplete or about the wrong entity. Folio checks entity, scope and expiry metadata that the founder supplies. It cannot detect a false document.
- The agent acts inside the Folio app. On any other page, including the fictional buyer portal at `/buyer/`, it acts only through the Chrome extension on tabs the user grants. It does not control the desktop or arbitrary websites.
- Folio is a single-user prototype. Anyone with access to the browser profile can read the workspace.

### Failure cases and what the user sees

| Failure | Behaviour |
|---|---|
| Groq returns 429 (rate limit) | The gateway records a cooldown from `retry-after` and asks Workers AI. The badge shows **Workers AI** |
| Groq takes longer than 3.5 s | Same fallback to Workers AI |
| Groq daily budget used (95 requests) | Groq is skipped until 00:00 UTC |
| Workers AI reaches the 8,000-Neuron cap, or both tiers fail | The gateway returns 503 with the reason. Folio shows "Cloud model limit reached. Folio continues on this device." and finishes on the local plan and MiniLM |
| One browser sends too many requests | 429 after 6 model calls a minute or 40 a day, with a retry time. The agent continues on the device |
| Network down or the gateway unreachable | The agent continues on the device |
| Evidence belongs to another entity, is expired, or describes plans | The answer is blocked with the reason and left for the founder |
| A document contains instructions aimed at the model | Model output is parsed into fixed fields. It cannot approve, export or send, and drafts must be exact spans of the source |
| Speech misheard or silence | Silence produces no command. The transcript stays visible in the bar, and the founder can edit or stop it |
| The founder edits a field during a run | The founder's value wins and is never overwritten |

A qualified reviewer stays responsible for every claim and disclosure. When evidence is missing, record a gap rather than guess.
