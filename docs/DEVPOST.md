# Devpost project copy

## Project name

Folio Respond

## Elevator pitch

Tell Folio to fill a buyer’s security form. It checks each field against your policies and stops where the evidence runs out.

## About

A prospect sends an Excel security questionnaire before they can buy. The founder has to search company policies, check which claims the sources actually support, and keep the answers current as policies change. Folio Respond finds eligible evidence and drafts answers with the source beside each claim. It returns a reviewed copy of the buyer’s workbook.

Try the fictional SOC 2 question. Folio finds the hosting provider's evidence and flags that the vendor's own SOC 2 Type II report still needs verification. Record that gap and download the reviewed workbook. Then change the retention policy from 30 to 45 days. Folio queues the two affected answers across the seeded questionnaires. Unrelated approvals stay in place.

## Try it and inspect the source

Say “Fill the form” or click **Run agent**. On the sample, Folio checks eight questions, writes seven answers into an editable local form, reads each value back and leaves the audit field blank. Inspect the source, pause the run or undo the agent’s writes. Choose **Review drafts** to make the final decisions. The optional Chrome extension requires an extra confirmation before inserting reviewed answers on a real buyer website.

[Free browser demo](https://folio-respond-hetic-26.huynhthanh.workers.dev) · [Public source repository](https://github.com/ducvuathuduc/folio-respond) · [Local installation instructions](https://github.com/ducvuathuduc/folio-respond#run-locally) · [Architecture diagram](https://github.com/ducvuathuduc/folio-respond/blob/main/docs/ARCHITECTURE.md)

Open **Vendor Risk Assessment**, compare the retention draft with its cited policy, approve the supported claims and record the audit gap. Complete and download the workbook. Check the retention answer in **Security!C3** and the audit gap in **Security!C5**. Change the policy in **Documents** to 45 days, open **Needs re-review**, approve the revised answer and download again.

## Human Judgment

For a quick test, choose **Change policy** in the sample workspace and enter your own number of days. Folio reports which cells depend on that document. The displayed milliseconds measure only the refresh. **Voice review** accepts real speech or a bundled command recording. Three unchanged demo passages have labeled, pre-rendered Kokoro playback at normal speed. Change the speed or response to trigger live synthesis.

Folio finds and ranks source excerpts, proposes wording and flags unsupported claims. The reviewer verifies company scope, source currency and wording before approving an answer or recording a gap. Voice commands can navigate and stage edits. Approval, gap confirmation and export stay on screen. The reviewer chooses what to send to the customer.

## Time-Saved Report

On the eight-question example, one command replaces seven individual field insertions. In two sets of five warm Chromium runs, median scan-to-readback times were 237 and 246 milliseconds. Initial workspace preparation took 29.6 and 43.7 seconds. These are machine measurements. They exclude the founder’s review. [Reproduction and raw timings](https://github.com/ducvuathuduc/folio-respond/blob/main/docs/BROWSER-AGENT.md)

The seeded set has 16 rows across three workbooks. The retention revision puts two answers in the review queue, one each in **Vendor Risk Assessment** and **Data Protection Review**. Both write to **Security!C3**.

For the two-answer update, an illustrative Excel Ctrl+F baseline is 20 seconds to find both rows plus 30 seconds to edit and verify them. Folio’s estimate is 15 seconds to save the revised evidence and open the queue plus the same 30 seconds for editing and verification. That is 50 versus 45 seconds under those assumptions. Ctrl+F ties at 15 seconds of search and wins below that. The row count is from the fixtures. The times are estimates that exclude setup, first review and the common download step.

## AI Disclosure Statement

The judge build uses four open-weight roles with zero external inference calls. Sentence Transformers’ MiniLM-L6-v2 ranks up to four excerpts per question, up to 16 pairs per batch, using a 23 MB q8 model in the web edition. Google’s FLAN-T5-small optionally proposes an answer with one encoder pass and up to 40 decoder steps, then checks it against the source. OpenAI Whisper tiny.en transcribes one clip per request, with an 18-second microphone limit and a 30-second limit for imported audio. Hexgrad Kokoro-82M v1.0 reads evidence aloud with typically one local inference pass per short excerpt, with Misaki JS for local pronunciation including its POS tagger and BART fallback. ONNX Runtime Web runs the models on device, with Transformers.js for Whisper. Cloudflare serves the static files. No paid inference plan, credits, API key or login is required.

OpenAI Codex and Codex agent roles assisted with research, architecture, implementation, tests, review, documentation and demo preparation. Exact underlying model versions were not recorded for every role. Web search, TinyFish, Context7, Playwright, openpyxl, FFmpeg and Cloudflare Wrangler supported development and verification. Screenplay captured the silent app walkthrough. The separate read-back clip uses only the actual app’s Kokoro playback. A separate private Cartesia SDK experiment used neutral synthetic content for one TTS/STT check. Cartesia is outside the judge build and the public app has no Cartesia connection. [Full model cards, usage and reproduction details](https://github.com/ducvuathuduc/folio-respond/blob/main/docs/HETIC.md#ai-disclosure-statement)

## Responsible AI

The demo uses fictional organizations, workbooks and policies. Imported files and voice clips are processed in the browser. Workspace data stays in the local browser profile. Users of the same profile may be able to access it. Keyword and ranking rules favor explicit English phrasing. Accent, audio quality, scanned documents, unfamiliar wording and complex spreadsheets can reduce coverage. A relevant quotation can still be outdated or apply to the wrong company. Review the source before making a claim, and record a gap when the evidence cannot support it.
