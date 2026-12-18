# Devpost project copy

## Project name

Folio Respond

## Elevator pitch

Tell Folio to fill a buyer's security questionnaire. Its agent fills each field from your own policies, quotes the source, stops where the evidence runs out and leaves every approval to you.

## The founder task

Before a deal closes, a buyer sends a security questionnaire as an Excel file or a web portal. The founder searches company policies for each question, checks that the source really supports the claim, types the answer and has to keep it current when a policy changes. It is repetitive work where one wrong claim, such as citing a cloud provider's SOC 2 report as your own, can cost the deal.

## What Folio does

Press **Ctrl+Space** (or **Ctrl+K**) and a command bar appears at the top of the page. Type or say "Fill this questionnaire using my policies". Folio acts on a local plan at once while a cloud model refines it. Its own cursor scans the form, ranks the evidence and fills seven of the eight sample fields, with a ring on the active field and a short note on what it is doing. The eighth, a SOC 2 question, stays blocked: the only report belongs to the hosting provider, not to the company.

Move your mouse and the agent pauses, then resumes when you stop. **Stop** or **Esc** twice ends the task. **Show me** points at each field with the proposed answer and source without writing anything. **Review drafts** hands the result to the founder, who approves each claim, records the gap and downloads a reviewed copy of the buyer's workbook. Change the retention policy from 30 to 14 days in **Documents**, and Folio reopens exactly the two answers that cite it across two questionnaires.

[Free browser demo, no login](https://folio-respond-hetic-26.huynhthanh.workers.dev) · [Public source repository](https://github.com/ducvuathuduc/folio-respond) · [Install and test instructions](https://github.com/ducvuathuduc/folio-respond/tree/feat/skydive-agent#run-locally) · [Architecture diagram](https://github.com/ducvuathuduc/folio-respond/blob/feat/skydive-agent/docs/ARCHITECTURE.md)

## Human Judgment

The agent drafts and the founder decides, and the code enforces it. The agent's cursor refuses to click approve, export, copy or submit; it points at those buttons and says "Your decision". Commands that ask it to send, share or submit are refused. Export stays locked until every row has a human decision. The founder's own edits are never overwritten, and Undo reverts only the agent's unchanged writes. The cloud model can only narrow what the local plan allows, and any model output about approving or sending becomes a refusal. On real buyer portals, the Chrome extension needs an explicit approval before it fills anything, and Folio never presses Submit.

## Time-Saved Report

Measured in Chromium on the eight-question sample (`tests/agent_measure.py`, 18 December 2026 (Windows laptop, headless Chromium 160, local `wrangler dev` 4.176.0 with the real Groq Free and Workers AI tiers)):

| | Before: manual path | After: Folio agent |
|---|---:|---:|
| User actions | 21 | 1 |
| Time | 33.5 s, scripted at machine speed (a person is slower) | 2,597 ms median, scan to verified read-back |
| First visible action | n/a | 7 ms typed, 17 ms spoken, counted from the first partial transcript |

A policy change sends exactly 2 of the 16 seeded answers back to review; the other 14 stay approved. These are machine measurements on one fixture. They exclude the founder's review, which Folio keeps on purpose, and founder time with real users has not been measured. [Method and details](https://github.com/ducvuathuduc/folio-respond/blob/feat/skydive-agent/docs/HETIC.md#time-saved-report)

## AI Disclosure Statement

The agent runs only on open-weight models and free tiers. No paid credits, paid API plan or subscription is used at runtime.

- **openai/gpt-oss-120b** (Apache-2.0) on the **Groq Free tier** understands commands, plans and narrates steps and proposes grounded drafts. Folio stops at 95 of the 100 free requests per day.
- The same model on **Cloudflare Workers AI** answers when Groq is rate limited, slow or out of budget, inside the free 10,000 Neurons per day. Because the project's Cloudflare account is on Workers Paid ($5 a month) for hosting, a hard cap stops Workers AI at 8,000 Neurons per day so the free allocation is never exceeded. Every feature used also exists on Workers Free.
- **On device**: MiniLM-L6-v2 ranks evidence, FLAN-T5-small optionally drafts, Whisper tiny.en transcribes speech and Kokoro-82M reads evidence aloud, all through ONNX Runtime Web. If both cloud tiers are unavailable, Folio continues on the device and the badge says **On-device**.
- Per fill run (one typed command, nothing cached): 2 model calls, 1,067 input and 421 output tokens, about 63 Workers AI Neurons when that tier answers (computed from the tokens). Groq round trip 857 ms median, Workers AI 3,956 ms.
- **Cartesia** is not used at runtime because the owner's Cartesia plan is paid. A disabled private experiment stays outside the judge build.

**AI-assisted building.** ChatGPT helped brainstorm the specs. OpenAI Codex agents built the first version. Kiro agents on Anthropic Claude models did the final audit, the LLM gateway, the agent behaviour, streaming voice, the redesign, tests and documentation. Web search, TinyFish, Context7, Playwright, openpyxl, FFmpeg and Cloudflare Wrangler supported development. The interaction model follows the public description of OpenAI's Skydive and is a clean-room reimplementation with no OpenAI code or assets. [Full disclosure table](https://github.com/ducvuathuduc/folio-respond/blob/feat/skydive-agent/docs/HETIC.md#ai-disclosure-statement)

## Responsible AI

Documents, workbooks and audio stay in the browser. With cloud models on, Folio sends only the command (up to 400 characters), the question labels and custom instructions, and for drafts one already-eligible quote per question. It never sends whole files. Groq does not train on API data; without Zero Data Retention it may log inputs and outputs for up to 30 days for reliability and abuse monitoring, in the US. Workers AI keeps no inference data and does not train on it. Folio caches model responses at the edge for 24 hours. Clearing **Use free cloud models for planning** in the agent settings turns cloud models off. The API key is a server secret and never reaches the browser.

Limitations: the evidence rules and speech model favour explicit English. Accents, scans and complex workbooks reduce coverage. A relevant quote can still be stale or about the wrong company. On a 429, a timeout or the daily cap, Folio falls back to the next tier and finally to the device, and says so on screen. A qualified reviewer stays responsible for every claim. [Data handling, failure cases and sources](https://github.com/ducvuathuduc/folio-respond/blob/feat/skydive-agent/docs/HETIC.md#responsible-ai)
