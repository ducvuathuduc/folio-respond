# Folio architecture

Folio takes a buyer’s Excel security questionnaire, proposes answers from the founder’s own evidence, and produces a reviewed copy of that workbook. The founder decides what the company can claim. Atlas Labs, Meridian Health, and Nimbus Hosting are fictional organizations used for the demo.

## Public Cloudflare edition

![Folio browser processing, review and export](architecture.png)

```mermaid
flowchart LR
    CDN["Cloudflare Static Assets"] -->|"GET app, fictional samples and model chunks"| WEB
    subgraph DEVICE["Reviewer's browser"]
        WEB["Folio UI and static adapter"] <--> STATE[("IndexedDB")]
        REQUEST["Typed request or Whisper transcript"] --> PLAN["Bounded command and scope parser"]
        PLAN --> DOM["Browser form scan · focus · insert · read back"]
        DOM <--> GUARD
        DOM -->|"Verified local drafts, gaps and user edits"| HUMAN
        WEB <--> ZIP["Workbook XML and PDF.js"]
        WEB <--> GUARD["Evidence and scope checks"]
        GUARD <--> CPU["ONNX WebAssembly · MiniLM"]
        WEB <--> GEN["FLAN-T5 · on request"]
        WEB <-->|"Audio and text stay in browser"| VOICE["Whisper tiny.en and Kokoro workers"]
        WEB --> HUMAN["Human review or explicit gap"]
        HUMAN --> WRITER["Write selected answer cells"]
    end
    INPUT["Local files"] --> ZIP
    WRITER --> EXPORT["Reviewed Excel download"]
```

The public build serves only the assets selected in [build_site.py](../build_site.py). It replaces the development HTTP adapter with [in-browser dispatch](../cloud/client.mjs). The same UI, approval state, and sample definitions run in both editions. [Browser XLSX](../cloud/xlsx.mjs) and the [Python workbook implementation](../workbook.py) have separate test suites. The browser implementation uses its own XML parser and serializer, so exact serialized XML equality within the changed sheet is not guaranteed. The public service has no inference endpoint, authentication database or upload store. The model loader reassembles fixed-size parts and verifies SHA-256 before inference. Downloaded answers are ordinary files and cannot be revoked.

## Local Python edition

The [browser agent](BROWSER-AGENT.md) shares the same DOM driver in both editions. Only the evidence ranking adapter differs. The public and local previews act on an editable form inside Folio. Insertion into another site uses a separately installed extension with origin and field checks. A second, optional Python CLI uses Playwright and a network-isolated copy of a static form. Neither external tool reads an unrestricted private evidence library or submits answers.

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

Both editions default to on-device English transcription with Whisper tiny.en and English playback with Kokoro. An explicit microphone action requests browser permission. Folio captures up to 18 seconds or stops earlier on request, converts the recording to 16 kHz mono PCM WAV, and transcribes it after recording ends. Selected audio files are limited to 8 MiB and 30 seconds and must use a browser-decodable format. Voice workers load assets on demand from the app’s origin. In default mode audio, transcripts, and text read aloud stay in the browser. Raw recordings and the transient command transcript are not saved to the workspace. Notes and draft edits that the reviewer applies are saved as normal review data. [Voice controller](../web/voice.mjs) · [Microphone capture](../web/mic.mjs) · [Browser microphone permissions](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)

Speech and typed commands pass through a limited intent parser. Supported typed phrases include English and Vietnamese. Commands navigate questions, find topics and evidence gaps, and surface evidence or changes. Dictated notes and evidence-matched edits open a preview and need an on-screen action before they change a row. A staged change is bound to the current workbook, row and evidence state, and applying it rechecks that state. Closing voice review, changing rows, or hiding the page cancels active work. Approval, recording a gap, completion and export require the on-screen workflow. [Command parser](../web/voice-intent.mjs) · [Evidence checks](../web/voice-policy.mjs) · [Apply and save](../web/app.mjs)

The private loopback edition can expose an opt-in Cartesia provider when launched with `--private-voice` and the adapter is built. The reviewer supplies a short-lived access token with TTS and STT scopes. The project’s token helper requests 120 seconds. Folio keeps the token in browser memory for the voice session, and the long-lived key stays outside the browser. Once selected, playback sends the requested text and transcription sends the selected or recorded audio directly to Cartesia. The adapter implements Sonic and Ink Whisper batch, and includes an Ink 2 WebSocket option that processes a completed clip. Live Ink 2 service behavior is unverified. The public Cloudflare bundle and the default loopback configuration contain no active Cartesia path. [Server routes](../server.py) · [Static build](../build_site.py) · [Private adapter guide](../integrations/cartesia/README.md) · [Cartesia scoped access tokens](https://docs.cartesia.ai/api-reference/auth/access-token)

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
