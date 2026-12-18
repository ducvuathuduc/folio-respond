# Folio tech stack

Folio is a single-user browser application. Its two central dependencies are SpreadsheetML, which lets Folio update the original buyer workbook, and a local MiniLM cross-encoder, which sorts short evidence excerpts for human review.

## Browser deployment

The [command parser](../web/agent-command.mjs) routes a deliberately small set of English and Vietnamese requests into a local plan. The [DOM driver](../web/agent-driver.mjs) checks field identity, detects edits, dispatches native input events and reads back results. The [agent](../web/agent.mjs) acts on the local plan, asks the LLM gateway to refine it, calls the ranking model, checks evidence and leaves the decision to the reviewer. The [command bar](../web/agent-bar.mjs), [agent cursor and overlay](../web/agent-cursor.mjs) and [settings](../web/agent-settings.mjs) are plain ES modules. The optional [Playwright runner](../automation/README.md) and [Manifest V3 extension](../extension/README.md) work from approved reference exports. No paid model, computer-use API or credits are in the runtime.

## LLM gateway

| Layer | Technology | Use in Folio |
| --- | --- | --- |
| Edge runtime | Cloudflare Workers, deployed and run locally with Wrangler 4.176.0 or newer (`npx --yes wrangler@4.176.0`; older 4.x runtimes reject the compatibility date 2026-12-01) | One Worker, `folio-respond-hetic-26`, serves the static build and runs first for `/api/*`. [Static assets with a Worker](https://developers.cloudflare.com/workers/static-assets/) · [Configuration](../wrangler.jsonc) |
| Tier 1 model | [Groq](https://console.groq.com/docs/model/openai/gpt-oss-120b) OpenAI-compatible Chat Completions API, Free tier, `openai/gpt-oss-120b` | Plans and narration, JSON output, 3.5 s timeout. The free tier allows 10 requests a minute, 100 a day, 8,000 tokens a minute and 200,000 a day for this model ([rate limits](https://console.groq.com/docs/rate-limits)) |
| Tier 2 model | [Workers AI](https://developers.cloudflare.com/workers-ai/models/gpt-oss-120b/) through an `ai` binding, `@cf/openai/gpt-oss-120b` | Same role when Groq is rate limited, slow or out of budget, 6 s timeout, capped at 8,000 of the 10,000 free Neurons a day ([pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)) |
| Budget counter | [Durable Objects](https://developers.cloudflare.com/durable-objects/) with the SQLite storage backend, class `GatewayBudget` | Strongly consistent daily counters for the Groq requests, Workers AI Neurons and per-client limits |
| Response cache | In-isolate LRU plus the [Cache API](https://developers.cloudflare.com/workers/runtime-apis/cache/) | 24 h cache of successful model answers keyed by SHA-256 of the request |
| Model | [gpt-oss-120b](https://huggingface.co/openai/gpt-oss-120b), open weights, Apache-2.0 | Mixture-of-experts model, 120B total parameters and 5.1B active per token |

The gateway code is in [gateway/](../gateway/README.md) and its node tests in `tests/gateway-*.test.mjs`. The browser side is [gateway-client.mjs](../web/gateway-client.mjs). The [architecture](ARCHITECTURE.md#llm-gateway) describes the API, the tier order and the cap arithmetic.

## On-device models
The Cloudflare version runs on the reviewer's device with ONNX Runtime Web 1.31.1, Hugging Face Tokenizers 0.2.0 for FLAN-T5, WordPiece encoding for MiniLM, fflate 0.8.4 and PDF.js 6.5.438. The [lockfile](../cloud/package-lock.json) pins the browser packages. [Static assets](https://developers.cloudflare.com/workers/static-assets/) are served over HTTPS. The [per-file limit](https://developers.cloudflare.com/workers/platform/limits/) is 25 MiB, so larger models ship in chunks of up to 20 MiB. The deployed MiniLM uses the [23,200,716 byte quantized checkpoint](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2/blob/233902d25c440f23af6f7d6e94d2946bac0bee0a/onnx/model_quint8_avx2.onnx). The full-size weight below belongs to the Python version. [WASM](https://onnxruntime.ai/docs/tutorials/web/env-flags-and-session-options.html) uses a single thread to avoid cross-origin isolation requirements. The model can take several seconds to load and large jobs may block the UI. [Static setup and checks](../README.md)

## Runtime and dependencies

Versions below are the project’s resolved Python dependencies in [uv.lock](../uv.lock). The supported Python range is 3.12 through 3.13, as declared in [pyproject.toml](../pyproject.toml). The development checks documented here ran on Python 3.12.16 and Node.js 22.23.5.

| Layer | Technology | Use in Folio |
| --- | --- | --- |
| Browser client | HTML, CSS, native JavaScript modules | Import and mapping, question review, evidence display, local download and workspace views. The JavaScript runs without a frontend build step. |
| Local persistence | IndexedDB | One origin-scoped workspace with source revisions, original file data, reviews, activity and reuse records. [IndexedDB documentation](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API) |
| HTTP and validation | FastAPI 0.168.2, Starlette 1.10.0, Uvicorn 0.58.0, Pydantic 2.14.4 | Deliver local static assets and validate JSON. ASGI middleware checks the local request boundary and bounds request bodies. [FastAPI request bodies](https://fastapi.tiangolo.com/tutorial/body/) · [Uvicorn settings](https://github.com/Kludex/uvicorn/blob/main/docs/settings.md) |
| Excel import and export | Python `zipfile`, lxml 6.2.1, openpyxl 3.1.5 | Read package relationships and worksheet XML, patch selected cells as inline strings, and preserve the rest of the package. openpyxl provides column conversions, creates the fictional samples and independently reopens exported workbooks in tests. `defusedxml` 0.7.1 is also declared, while the workbook patcher configures lxml directly. [SpreadsheetML cell reference](https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.spreadsheet.cell) · [lxml parsing](https://lxml.de/parsing.html) · [openpyxl tutorial](https://openpyxl.readthedocs.io/en/stable/tutorial.html) |
| PDF ingestion | pypdf 7.4.1 | Extract selectable text from an uploaded PDF under a file, page and text budget. [pypdf text extraction](https://github.com/py-pdf/pypdf/blob/main/docs/user/extract-text.md) |
| Evidence ranking | ONNX Runtime 1.32.0, Hugging Face Tokenizers 1.0.0, NumPy 2.5.5 | Tokenize question–passage pairs, pass integer tensors to the CPU execution provider and rank eligible excerpts. Each call processes up to 16 pairs with up to 512 tokens per pair. [ONNX Runtime Python API](https://onnxruntime.ai/docs/api/python/api_summary) · [Tokenizers documentation](https://huggingface.co/docs/tokenizers/index) |
| UI assets | Lucide and Inter | Locally bundled icons and font. License text is included alongside both assets. [Lucide license](https://lucide.dev/license) · [Inter project](https://rsms.me/inter/) |
| Environment and tests | uv, pytest 9.2.0, HTTPX 0.29.0, Node test runner, Playwright 1.66.0 | Lock Python dependencies, test API and workbook contracts, exercise review state, and run the Chromium smoke script. [uv locking and syncing](https://docs.astral.sh/uv/concepts/projects/sync/) · [Playwright for Python](https://playwright.dev/python/docs/intro) |

## Model and inference

The ranking model is `cross-encoder/ms-marco-MiniLM-L6-v2`, an English cross-encoder published under Apache-2.0. The model takes the question and passage together and produces a relevance score. Folio uses a rule-based eligibility filter and lexical shortlist before inference. This constrains model work to up to four passages per question and keeps a high relevance score from overriding an expiry or scope check. The draft answer is the selected excerpt. [Model card](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2) · [Implementation](../drafting.py)

The model pair is read from `.models/model.onnx` and `.models/tokenizer.json` at runtime. The ONNX file in the verified workspace is 91,011,230 bytes and matches the SHA-256 published by the model host. The local tokenizer digest below records the exact bytes used in the workspace. The server neither downloads these assets on startup nor performs a runtime digest check. [Upstream ONNX artifact and digest](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2/blob/main/onnx/model.onnx) · [Upstream tokenizer artifact](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2/blob/main/tokenizer.json)

| Local file | SHA-256 |
| --- | --- |
| `model.onnx` | `5d3e70fd0c9ff14b9b5169a51e957b7a9c74897afd0a35ce4bd318150c1d4d4a` |
| `tokenizer.json` | `d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66` |

Folio reports its drafting engine in each response. The lexical fallback runs locally if the model files are missing or an inference error occurs.

### Optional FLAN-T5 experiment

The separate answer-generation action uses quantized FLAN-T5-small encoder and decoder files on the same CPU runtime. Its installer pins the upstream revision and verifies the size and SHA-256 of each file before installation. The result must match a span in the supplied excerpt and still needs human review. A separate browser test exercises the generator against the retention excerpt and validates the downloaded response. [Pinned ONNX port](https://huggingface.co/Xenova/flan-t5-small/tree/311454e83bc784267fd7eef5940ee854144abbec) · [Model card](https://huggingface.co/google/flan-t5-small) · [Model installer](../fetch_generator.py) · [Generator implementation](../generation.py)

## Speech stack

| Component | Model or runtime | Integration |
| --- | --- | --- |
| Audio input | Browser MediaDevices and Web Audio AudioWorklet | Capture one user-initiated clip. Normalize microphone or file input to mono 16 kHz PCM16 WAV. [Microphone permissions](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia) · [Capture implementation](../web/mic.mjs) |
| On-device transcription | ONNX Community Whisper tiny.en, Transformers.js 3.8.1 and its bundled ONNX Runtime Web WASM | English ASR in a dedicated browser worker. The review UI limits recordings to 18 seconds and audio imports to 30 seconds and 8 MiB. Agent commands get rolling partial transcripts from [voice-stream.mjs](../web/voice-stream.mjs). [Pinned ASR files](https://huggingface.co/onnx-community/whisper-tiny.en/tree/794207fec2761281fe63a23a94b7e9f53a4efbc1) · [ASR setup and tests](../voice/asr/README.md) |
| On-device playback | Quantized Kokoro-82M v1.0 ONNX, Misaki, ONNX Runtime Web 1.31.1 | Dedicated worker and same-origin model and dictionary files. English uses the `af_heart` voice. The UI offers 0.85× to 1.30× playback speeds. The Kokoro path does not report word timestamps. [Kokoro model card](https://huggingface.co/hexgrad/Kokoro-82M) · [TTS setup and tests](../voice/tts/README.md) |
| Optional private provider | Cartesia JS 6.3.1 | Excluded from the hosted runtime because the owner's Cartesia plan is paid. Loopback-only configuration with a short-lived, TTS/STT-scoped token. The adapter tests use intercepted transport. Provider entitlement, live Ink 2 behavior and remote latency are unverified. [Private integration and checks](../integrations/cartesia/README.md) · [Cartesia client authentication](https://docs.cartesia.ai/get-started/authenticate-your-client-applications) |

Build the pinned speech assets with `uv run python voice/asr/build.py` and `uv run python voice/tts/build.py`. The Kokoro build expects the ONNX Runtime Web package staged by the browser dependency setup. These setup steps download public model and runtime assets. The resulting `artifacts/asr` and `artifacts/tts` directories are served on `/asr/` and `/tts/` by both editions. Runtime voice files load on demand, so first use has a model-loading step. The browser keeps the transcription and playback workloads local by default. [Static build](../build_site.py) · [Loopback mounts](../server.py) · [Kokoro build script](../voice/tts/build.py)

The voice boundary suite verifies default routes and CSP, same-origin worker delivery, and explicit private provider access. Local unit checks cover PCM encoding, command parsing, evidence matching, and row binding. [Boundary tests](../tests/test_voice_boundary.py) · [Command tests](../tests/voice-intent.test.mjs) · [Policy tests](../tests/voice-policy.test.mjs) · [Microphone tests](../tests/mic.test.mjs)

## Reproduce the checks

For a text-only service, sync the Python dependencies and run the commands below. Use [the full setup](../README.md#run-locally) to build the optional speech resources before startup.

```sh
uv sync --locked
uv run --locked python fetch_models.py
uv run --locked python server.py
```

Open `http://127.0.0.1:8765` in the same browser profile to resume the same workspace. Dependencies and browser binaries may require a network connection during setup. The app serves its own runtime assets and calls the local API for workbook processing and model inference.

```sh
uv run --locked pytest -q tests/test_api.py tests/test_drafting.py tests/test_workbook.py
node --test tests/state.test.mjs tests/extras.test.mjs
```

The live-model API test expects both ranking assets and asserts that the service made at least one ONNX batch call. For the browser scenario, install the Playwright Chromium binary if needed, keep Folio running and launch the browser script from a second terminal.

```sh
uv run --locked playwright install chromium
uv run --locked python tests/browser.py
```

The script independently reads the downloaded workbook and checks the first approved retention answer against the revised answer. Run the browser script against the build under review to establish the end-to-end result. The automated checks cover behavior and workbook contents. They do not measure founder time savings or establish general accuracy on buyer questionnaires. [Architecture and trust boundary](ARCHITECTURE.md) · [Browser verification source](../tests/browser.py)
