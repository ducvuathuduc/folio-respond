# Folio Respond

A founder with a buyer's security questionnaire can find company evidence, check every proposed answer and export a reviewed copy of the original Excel file. When a policy changes, Folio shows which responses need another look.

[Try the live app](https://folio-respond-hetic-26.huynhthanh.workers.dev) · [Architecture](docs/ARCHITECTURE.md) · [Stack and model versions](docs/TECH-STACK.md) · [Submission notes](docs/HETIC.md)

**First visit** — Select **Run agent** or use the microphone and say “Fill the form.” Watch the agent inspect an editable local buyer form, fill supported answers and read them back. Seven of the eight sample questions have supporting evidence. Choose **Inspect gap** to find out why a vendor cannot cite its cloud provider's audit as its own. **Review drafts** hands control back to the founder.

**Try a change** — Select **Change policy** and enter a different retention period. Folio identifies the specific rows that cite the policy across three example workbooks. Open one to compare the original and new evidence.

[Browser agent commands and timings](docs/BROWSER-AGENT.md) · [Chrome extension for actual portals](extension/README.md) · [Playwright for offline staging](automation/README.md)

![Folio reopens the two affected rows across fictional buyer questionnaires](docs/impact.png)

**Try voice without a microphone** — Choose **Voice review**, then **Try audio sample**. Whisper transcribes the selected WAV in your browser. “Next question” opens the retention question. “Next gap” finds a claim without sufficient evidence. Choose **Read aloud** to hear the current item with Kokoro. Three exact, unedited example passages at normal speed have labeled, pre-rendered Kokoro audio. Change the answer, choose another speed or read a source to run live synthesis. All judgment and file delivery remain manual. Voice assets download on first use.

## Try the changed-input demo

Use a current desktop Chromium browser. There is no login. Allow time for the first model download. The sample workbooks and company names are fictional.

1. Open **Vendor Risk Assessment**. Check the source next to the encryption answer. Select the retention question to see the 30-day policy.
2. Open **Generate answer** in the right panel and choose **Generate from evidence**. Compare the output against the cited text and choose whether to use it. Approval is a separate action.
3. Review the rows, then use the selection controls to approve the supported answers. The hosting provider's SOC 2 report cannot establish that Atlas Labs has its own audit. Record a gap on that row or add a suitable company source.
4. Choose **Complete questionnaire** and **Download and mark as complete**. Check cells C3 and C5 in the Security worksheet.
5. In **Documents**, open the data retention policy, change 30 days to 14 days and save. Open **Needs re-review**. Inspect both the earlier and revised wording. Confirm the encryption approval is still present, approve the changed answer and download again.
6. Change a different input. In the audit example, add a company document under Atlas Labs containing “Atlas Labs has a current SOC 2 Type II report.” This is synthetic evidence for testing the workflow only. Real claims require a qualified reviewer.

**For your own questionnaire**, create a separate local workspace in Settings after exporting anything you need. Replacing a workspace deletes its current local records. Add company evidence in Documents, then import a regular .xlsx under New questionnaire. Verify the worksheet, question column, answer column and start row. Select up to ten worksheets to review together. A simple Word table, CSV or pasted portal questions can also become a new XLSX. The sample company never supplies answers for the new company.

Use **Review tasks** to exchange review files with a colleague. A returned proposal is a suggestion, not an approval. The [optional portal extension](extension/README.md) can read selected approved knowledge exported from the library. The public demo requires no installation.

## Run locally

Install [uv](https://docs.astral.sh/uv/) and Node.js 22 with npm. Use Python 3.12. No key, subscription, or GPU is required. Open a terminal in this folder. On Windows run `./Start-Folio.ps1` from PowerShell for the full setup. The commands below are the equivalent POSIX steps.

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

Open [localhost](http://127.0.0.1:8765). Setup downloads dependencies, roughly 189 MB of text model assets and separate voice resources. The default loopback server needs no network access during inference. Do not expose that server to the internet. The [private SDK experiment](integrations/cartesia/README.md) is outside the hosted app and is disabled by default.

## Static build and tests

The public version runs all four model roles and file processing in the browser. Node.js 22.23.5 was used for the build tools and JS tests. Start in a clean checkout with uv, Python and npm installed. The following commands work in PowerShell.

```powershell
uv sync --locked --python 3.12
New-Item -ItemType Directory -Force artifacts/cloud-assets
Copy-Item cloud/package*.json artifacts/cloud-assets/
npm.cmd ci --prefix artifacts/cloud-assets --ignore-scripts --no-audit --no-fund
uv run --locked python voice/asr/build.py
uv run --locked python voice/tts/build.py
uv run --locked python build_site.py
uv run --locked playwright install chromium --only-shell
uv run --locked pytest -q
uv run --locked pytest -q tests/cloud_xlsx.py tests/rank_browser.py
node --test tests/*.test.mjs extension/tests/*.test.mjs voice/tts/*.test.mjs
uv run --locked python tests/static_preview.py judge_path tasks browser flows storage_browser guards ancillary library_browser intake_browser multisheet_browser handoff_browser docmanager_browser review_tools voice_ui voice_examples voice_audio
```

The static preview test starts an ephemeral HTTP server on loopback. To test an actual HTTPS deployment, set FOLIO_URL to its origin, then run `uv run --locked python tests/published.py`. The standalone scripts use clean browser contexts and fictional data. Screenshots and exported workbooks go to artifacts. The public build includes the allowlisted contents of artifacts/site only.

## Handling data

The public app downloads static files and open weights. It processes documents inside the browser, with no model API or account. Local mode sends documents to your own loopback Python process. Both versions store a workspace in IndexedDB in the current browser profile. Clearing the site data removes it. Anyone with access to that profile may read it. The app is a single-user prototype and has no tenant isolation or encrypted team vault. Use synthetic or appropriately de-identified evidence for the demo.

Exports and generated text need human verification. The grammar and scope rules are conservative English heuristics. Confirm recipient, business entity, applicable date and every factual claim. Read the [feature inventory and limits](docs/FEATURES.md) before trying a real deployment.
