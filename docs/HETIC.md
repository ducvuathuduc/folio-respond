# Folio Respond

A buyer sends an Excel security questionnaire before signing. Folio Respond finds answers in the founder’s own policies, shows the source behind each proposed claim, and exports the reviewed answers in a copy of the buyer’s workbook. When a policy changes, Folio reopens the answers that cited it, including answers in previously completed questionnaires.

[Try the browser app](https://folio-respond-hetic-26.huynhthanh.workers.dev) · [Source repository](https://github.com/ducvuathuduc/folio-respond) · [Local setup](../README.md#run-locally) · [Architecture diagram](ARCHITECTURE.md)

## Try the human checkpoint

Choose **Run agent** on the starting page. Folio turns the selected questionnaire into a local, editable form. It scans the controls, reranks the evidence, fills seven supported responses on the default sample and verifies the values. The eighth needs the founder. **Review drafts** takes you to the original worksheet review. For actual websites, the optional [extension](../extension/README.md) uses a separate confirmation before inserting any reviewed answers. [What the agent can and cannot control](BROWSER-AGENT.md)

Open Folio in a current desktop Chromium browser. The first model download can take a moment. The three seeded questionnaires and all named organizations are fictional.

1. Open **Vendor Risk Assessment**. Compare the retention draft to its source. Approve supported claims after review, and record a gap on the SOC 2 question. The available report belongs to Nimbus Hosting. It cannot establish that Atlas Labs has a current report of its own.
2. Complete and download the workbook. On the **Security** worksheet, check **C3** for the 30-day retention answer and **C5** for the recorded audit gap.
3. In **Documents**, change the retention policy from 30 to 45 days. In **Needs re-review**, look for the retention answer in both **Vendor Risk Assessment** and **Data Protection Review**. Compare the old and current evidence. The approved encryption answer stays approved. Review the updated retention answer and download again to check **C3**.

Voice review is optional. Play a question or its evidence aloud, or use the microphone for an English review command. The entire workflow is available by keyboard and mouse. Three synthetic example commands are transcribed live. To reduce the initial download, three exact sample passages have labeled Kokoro recordings at 1×. Choose 1.15× or change the wording for live speech synthesis. The demo video contains a separate replay of the app's own audio and shortened waits. It is not a latency benchmark.

## Human Judgment

Folio ranks eligible excerpts, proposes answers and flags gaps. The reviewer checks who the source applies to, which version is current and whether the documented control supports the proposed wording. Only the reviewer can approve a claim or record a gap. A policy change reopens decisions that relied on it. The reviewer decides whether to share the downloaded workbook. Voice can navigate, read evidence and stage edits for confirmation. Approval and export require the on-screen controls.

## AI Disclosure Statement

The judge build runs inference on the user’s device using open weights. Cloudflare serves static assets. The app requires no account, credentials, paid credits, premium subscription or paid inference API. A workbook run has zero external inference calls. Optional actions use the models listed below only when invoked.

| Role | Open weights and provider | Estimated local inference per action |
| --- | --- | --- |
| Evidence ranking | Sentence Transformers [MS MARCO MiniLM-L6-v2](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2), Apache-2.0. The web edition uses the 23 MB q8 ONNX file. | Up to four eligible question–passage pairs per row, scored in batches of up to 16. An eight-row workbook takes up to two batches. |
| Optional answer generation | Google [FLAN-T5-small](https://huggingface.co/google/flan-t5-small), [Xenova quantized ONNX port](https://huggingface.co/Xenova/flan-t5-small), Apache-2.0. | One encoder call with up to 512 input tokens and up to 40 decoder steps per requested answer. The text must pass source-span and qualifier checks before it can enter review. |
| Optional speech transcription | OpenAI [Whisper tiny.en](https://huggingface.co/openai/whisper-tiny.en), [ONNX Community q8 port](https://huggingface.co/onnx-community/whisper-tiny.en), Apache-2.0. | One local transcription invocation per clip. The encoder/decoder work varies with audio length. Microphone clips are capped at 18 seconds and selected clips at 30 seconds. |
| Optional speech read-back | Hexgrad [Kokoro-82M v1.0](https://huggingface.co/hexgrad/Kokoro-82M), [ONNX Community quantized port](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX), Apache-2.0. | Typically one local synthesis pass per short excerpt. Longer text uses one pass per segment. Crealika’s [Misaki JS](https://github.com/CrealikaCom/misaki-js) prepares pronunciation locally, with one POS tagging pass per segment and a [Peter Reid BART pronunciation fallback](https://huggingface.co/PeterReid/graphemes_to_phonemes_en_us) for words that need it. Both use bundled Apache-2.0 weights. |

**Runtime tools.** Microsoft ONNX Runtime Web runs the browser models. Hugging Face Transformers.js drives Whisper. The local Python edition uses ONNX Runtime CPU for text inference. Ranking can fall back to labeled keyword matching. [Model assets, tools and licenses](TECH-STACK.md)

**Build and demo tools.** OpenAI Codex and delegated Codex agents assisted with research, architecture, implementation, testing, review, documentation and demo preparation. Underlying model versions were not recorded for every role. Web search, TinyFish and Context7 supported research, Playwright drove browser checks, openpyxl checked exported cells, and Cloudflare Wrangler handled static deployment. Screenplay captured the silent app walkthrough. The separate read-back clip uses audio from the app’s own Kokoro feature. FFmpeg handled media processing.

**Separate private experiment.** The Cartesia SDK was tried once with neutral synthetic content for a TTS/STT check. That experiment is outside the judge build. The public app makes no Cartesia connection, and neither demo recording uses Cartesia audio.

## Time-Saved Report

**First draft.** The sample would require seven separate answer insertions using a one-field-at-a-time library. One command filled and verified all seven in the local form, leaving the unsupported eighth question empty. Across two groups of five warm browser runs the median processing times were 237 ms and 246 ms. Initial model and workspace preparation took 29.6 s and 43.7 s. This is an action count and a machine benchmark, separate from the human time estimate below. [Reproduction and raw data](BROWSER-AGENT.md)

The task is to identify, update and review affected answers after a policy revision. The start is an existing set of imported questionnaires with reviewed answers and linked sources. The end is updated, reviewed answers. Both paths have the same download step. Initial setup, model download and first review are outside this comparison.

To inspect the computational step yourself, select **Change policy** on the sample dashboard. The result shows the actual elapsed milliseconds on your device from submitting the new value through local saved-state refresh and identifying the affected rows. This excludes the human review and cannot be used as a measure of total time saved.

The seeded set has 16 rows. **Vendor Risk Assessment** has eight, **Data Protection Review** has five, and **Identity and Assurance Review** has three. Revising the retention source queues the two linked answers, both in **Security!C3**. The remaining 14 rows have no retention dependency. This is a count of the rows sent to re-review, with elapsed human time still unmeasured. [Fixture source](../sample.py)

| Same two-answer update | Illustrative time |
| --- | ---: |
| Excel Ctrl+F across the three workbooks, assuming 20 seconds to locate both answers, plus 15 seconds per answer to edit and verify | 50 seconds |
| Folio, assuming 15 seconds to save the replacement evidence and open the review queue, plus the same 15 seconds per answer | 45 seconds |

The illustrative saving is **5 seconds** against a keyword search that finds both answers. Ctrl+F ties if it takes 15 seconds to locate both and wins if it takes less. Folio’s testable advantage is finding affected rows from their evidence link when the question or answer wording differs. The fixture covers one policy revision and cannot establish customer savings. [Browser test and workbook assertions](../tests/published.py)

## Responsible AI

Fictional questionnaires, policies and organizations are supplied with the demo. The hosted build processes imported files and voice clips inside the browser. The workspace is stored in the current browser profile, where other people with access to that profile may read it. Use fictional or de-identified data on shared devices.

The evidence rules favor short, explicit English controls and the speech model is English-only. Unfamiliar wording, accents, scans and complex workbook layouts can cause missed evidence, transcription errors or failed imports. A plausible excerpt can still be stale, incomplete or for the wrong entity. When evidence is unavailable, use the gap workflow. Folio supports answering a questionnaire. A qualified reviewer remains responsible for every claim and disclosure.
