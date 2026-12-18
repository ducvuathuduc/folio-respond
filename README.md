# Folio Respond

A founder with a buyer's security questionnaire tells Folio what to do, in words or by voice. Folio's agent fills the form from the founder's own policies, shows the source behind every answer, stops where the evidence runs out and hands every decision back to the founder. It exports a reviewed copy of the buyer's original Excel file. When a policy changes, Folio shows which answers need another look.

[Try the live app](https://folio-respond-hetic-26.huynhthanh.workers.dev) · [Architecture](docs/ARCHITECTURE.md) · [Stack and model versions](docs/TECH-STACK.md) · [Submission notes, AI disclosure and Responsible AI](docs/HETIC.md) · [Browser agent](docs/BROWSER-AGENT.md)

![Folio architecture: browser agent, Cloudflare gateway, free-tier models and human gates](docs/architecture.png)

## Judge path (about three minutes, no login)

Use a current desktop Chromium browser. The sample workbooks and company names are fictional. The first visit downloads the on-device models. From a local server on the test machine the workspace was usable after 3.4 s; over the internet it depends on the connection.

1. **Open the command bar.** Press **Ctrl+Space** or **Ctrl+K** (Cmd on macOS). The bar floats at the top centre of the page. Drag it by its grip to the left or right corner; it remembers the position.
2. **Type a command.** Enter `Fill this questionnaire using my policies`. The agent starts on a local plan at once, then a cloud model refines it. Its own cursor moves to each field, a ring marks the active control, and short replies appear on screen. The badge on the bar shows which model tier answered: **Groq**, **Workers AI** or **On-device**.
3. **Speak a command.** Press the microphone (or **Ctrl+Shift+Space**) and say "Fill only the privacy questions". Speech is transcribed in your browser by Whisper. The agent starts its read-only steps while you are still speaking. Click the waveform to stop listening.
4. **Ask it to show you instead.** Switch the bar from **Do it** to **Show me**. The agent points at each field with the proposed answer and its source, and writes nothing.
5. **Take over.** Move the mouse or type while it runs. The agent pauses ("You took over") and continues when you stop. **Stop**, or **Esc** twice within one second, ends the task. Completed writes stay and can be undone.
6. **Check the blocked answer.** Seven of the eight sample questions have evidence. The SOC 2 question is blocked: the only report belongs to the hosting provider, Nimbus Hosting, so it cannot prove that Atlas Labs has its own audit. Choose **Inspect gap**.
7. **Make the decisions.** Choose **Review drafts**. The agent never approves, exports or sends. It points at those buttons and says "Your decision". Approve the supported answers, record the SOC 2 gap, then **Complete questionnaire** and **Download and mark as complete**. Check cells C3 and C5 in the Security worksheet.
8. **Change a policy.** In **Documents**, open the data retention policy, change 30 days to 14 days and save. **Needs re-review** lists the two answers that cite it, across two questionnaires. Unrelated approvals stay in place.

Commands that ask Folio to submit, send or share are refused. The agent's settings (gear on the bar) set the cursor speed, custom instructions, a switch that turns the free cloud models off so everything stays on the device, and a reset for agent memory. The reset never deletes reviewed answers.

Other features: **Voice review** reads questions and evidence aloud with Kokoro and accepts spoken review commands. **Review tasks** exchanges review files with a colleague. The [Chrome extension](extension/README.md) inserts reviewed answers on real buyer portals after an explicit approval. [Playwright staging](automation/README.md) fills a network-isolated copy of a static form. The `/buyer/` page is a fictional buyer portal for trying the extension.

**For your own questionnaire**, create a separate local workspace in Settings after exporting anything you need. Replacing a workspace deletes its current local records. Add company evidence in Documents, then import a regular .xlsx under New questionnaire. Verify the worksheet, question column, answer column and start row. The sample company never supplies answers for the new company.

## Which models run, and what they cost

The agent runs only on open-weight models and free tiers. Nothing in the runtime needs paid credits, a paid API plan or a subscription.

| Tier | Model | Where | Limit enforced by Folio |
|---|---|---|---|
| 1 | `openai/gpt-oss-120b` (open weights, Apache-2.0) | Groq Free tier | Stops at 95 of the 100 free requests per UTC day |
| 2 | `@cf/openai/gpt-oss-120b` | Cloudflare Workers AI, free daily allocation | Hard cap at 8,000 of the 10,000 free Neurons per UTC day |
| 3 | MiniLM, FLAN-T5-small, Whisper tiny.en, Kokoro, plus rules | Your browser | Always available |

The cloud models only understand commands, plan and narrate steps, and propose short drafts. Every answer still has to quote the founder's own source and pass the source, scope and expiry checks. Clear **Use free cloud models for planning** in the agent settings and Folio sends nothing to a model provider. Details: [AI Disclosure](docs/HETIC.md#ai-disclosure-statement) and [Responsible AI](docs/HETIC.md#responsible-ai).

## Run locally

Install [uv](https://docs.astral.sh/uv/) and Node.js 22 with npm. Use Python 3.12. No GPU is required. On Windows, `./Start-Folio.ps1` runs the full setup of the loopback edition. The POSIX equivalent:

```sh
uv sync --locked --python 3.12
uv run --locked python fetch_models.py
mkdir -p artifacts/cloud-assets
cp cloud/package*.json artifacts/cloud-assets/
npm ci --prefix artifacts/cloud-assets --ignore-scripts --no-audit --no-fund
uv run --locked python voice/asr/build.py
uv run --locked python voice/tts/build.py
uv run --locked python server.py
```

Open [localhost](http://127.0.0.1:8765). Setup downloads dependencies, roughly 189 MB of text model assets and separate voice resources. This loopback edition has no LLM gateway: the agent uses its local plan and on-device models only. Do not expose the server to the internet. The [private Cartesia experiment](integrations/cartesia/README.md) is disabled by default and is not part of the hosted app.

### Hosted edition with the LLM gateway

The hosted app is a Cloudflare Worker (`gateway/worker.mjs`) that serves the static build and the `/api/llm/*` gateway. Build the site, then start Wrangler:

```powershell
uv run --locked python build_site.py
npx --yes wrangler@4.176.0 dev --port 8787 --var GATEWAY_FAKE:1
```

Wrangler 4.176.0 or newer is needed: older 4.x runtimes reject the Worker's compatibility date. `GATEWAY_FAKE:1` answers with deterministic fake plans and makes no model call, so it needs no key or account. To use the real tiers, create a free Groq key, put it in a gitignored `.dev.vars` file as `GROQ_API_KEY=<your key>`, run `npx --yes wrangler@4.176.0 login` (the Workers AI binding always runs remotely), and start Wrangler without the fake variable. For a deployment, store the key with `npx --yes wrangler@4.176.0 secret put GROQ_API_KEY`. Never commit a key. See [gateway/README.md](gateway/README.md) for limits and the cap arithmetic.

## Tests

The commands work in PowerShell from a clean checkout after the voice and browser asset steps above.

```powershell
uv sync --locked --python 3.12
New-Item -ItemType Directory -Force artifacts/cloud-assets
Copy-Item cloud/package*.json artifacts/cloud-assets/
npm.cmd ci --prefix artifacts/cloud-assets --ignore-scripts --no-audit --no-fund
uv run --locked python voice/asr/build.py
uv run --locked python voice/tts/build.py
uv run --locked python build_site.py
uv run --locked playwright install chromium
node --test tests/*.test.mjs extension/tests/*.test.mjs voice/tts/*.test.mjs
uv run --locked pytest -q
uv run --locked pytest -q automation/test_portal.py buyer/test_site.py
uv run --locked pytest -q tests/cloud_xlsx.py tests/rank_browser.py
uv run --locked python tests/agent_driver.py
uv run --locked python tests/static_preview.py judge_path tasks browser flows storage_browser guards ancillary library_browser intake_browser multisheet_browser handoff_browser docmanager_browser review_tools voice_ui voice_examples voice_audio voice_stream agent_cold portal_agent agent_benchmark agent_skydive agent_voice
uv run --locked python extension/tests/portal.browser.py
uv run --locked pytest -q voice/asr/test_browser.py
uv run --locked python voice/tts/test_browser.py
```

The full Chromium install is needed for the extension test; the headless shell is not enough. `tests/test_secrets.py` (part of `pytest -q`) scans the repository and the built site for Groq keys. The gateway node tests (`tests/gateway-*.test.mjs`) cover the tier fallback, the Workers AI cap, 429 and timeout handling, and check that no key appears in any response or log.

To run the judge path against Wrangler: start `npx --yes wrangler@4.176.0 dev --port 8788 --var GATEWAY_FAKE:1`, then set `FOLIO_URL=http://127.0.0.1:8788`, `FOLIO_FAKE=1` and `FOLIO_SHOTS` to a screenshot folder and run `uv run --locked python tests/agent_judge.py`. `tests/agent_measure.py` prints the latency and usage numbers reported in [docs/HETIC.md](docs/HETIC.md). To test a deployment, set FOLIO_URL to its origin and run `uv run --locked python tests/published.py`.

Last full run: 18 December 2026, on the committed tree: 147 of 147 node tests; 49 pytest tests and 21 subtests; 12 automation and buyer-site tests; 12 cloud XLSX and ranking tests; 5 Whisper browser tests; the Kokoro browser test; the agent driver; the extension browser test; all 24 static-preview browser suites; and the Wrangler judge path at 1440 and 390 px, all passing.

## Handling data

Documents and workbooks are processed in the browser and stored in IndexedDB in the current browser profile. Clearing the site data removes them. Anyone with access to that profile may read them. When cloud models are on, the gateway sends a command (up to 400 characters), the labels of up to 20 questions and your custom instructions to Groq or Workers AI. A draft request also sends the company name and one already-eligible quote per question. Whole documents and workbooks are never sent. The app is a single-user prototype with no tenant isolation or encrypted team vault. Use synthetic or de-identified evidence for the demo.

Exports and generated text need human verification. The evidence rules are conservative English heuristics. Confirm the recipient, business entity, applicable date and every factual claim. Read the [feature inventory and limits](docs/FEATURES.md) before a real deployment.

## Project layout

| Path | Contents |
|---|---|
| `web/` | The app: command bar, browser agent, review, voice and workbook export (plain ES modules) |
| `gateway/` | Cloudflare Worker: free-tier LLM gateway with Groq, Workers AI and daily budgets |
| `cloud/` | In-browser ONNX ranking, answer generation and XLSX handling |
| `voice/` | On-device Whisper transcription and Kokoro read-back |
| `extension/` | Chrome extension for filling buyer portals on tabs you grant |
| `automation/`, `buyer/` | Portal automation and a buyer-portal test site |
| `integrations/cartesia/` | Optional loopback-only voice adapter, disabled and outside the hosted app |
| `tests/` | Node, pytest and Playwright suites |
| `docs/` | Architecture, stack, features, browser agent and submission notes |

## License

Folio Respond is released under the [MIT License](LICENSE), © 2026 Vtech. Bundled models, fonts and libraries keep their own licenses; see the license and notice files next to each one and [docs/TECH-STACK.md](docs/TECH-STACK.md).