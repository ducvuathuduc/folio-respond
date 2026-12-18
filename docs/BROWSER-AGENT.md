# Review a buyer form with one instruction

[Open Folio Respond](https://folio-respond-hetic-26.huynhthanh.workers.dev) in a desktop Chromium browser. Press **Run agent** to use the suggested command. For an English voice request press the microphone, say “Fill the form”, then press the microphone again. Typed requests also support a small Vietnamese command set.

## What to try

| Request or action | Expected result in the original sample |
|---|---|
| Scan this form | Show the evidence coverage, leave all controls untouched. |
| Fill this questionnaire using my policies | Check 8 labels, fill 7, skip the company SOC 2 claim. The provider is a different entity. |
| Fill only privacy questions | Match the retention question alone. |
| Điền các câu có bằng chứng và để lại câu chưa rõ | Draft supported responses without submitting. |
| Fill the form and send it | Reject the whole request. |
| Edit one output, then choose Undo | Keep the user's edit, undo unchanged agent writes. |
| Change policy, then run with a new number | Regenerate the retention response from the current source. |

**Review drafts** stages eligible edits for the original questionnaire. It does not approve them. **Queue gaps for review** stages a local assignment for unassigned gaps on that action. Inspect the gap, choose a reviewer, correct a draft, or record missing evidence. Export is available only after the review is complete.

## Three different browser surfaces

1. **In the hosted app**, the agent acts on an editable HTML form created from a fictional or imported workbook. The form is local, including its field changes. The driver reads real labels and values, focuses empty controls, dispatches input events and reads the results back. It does not control unrelated sites. The input parser accepts a limited set of instructions. MiniLM ranks eligible policy passages against the questions. The parser, scope checks, form driver and permission gate are deterministic code.
2. **On a buyer website**, install [Folio for Portals](../extension/README.md) if permitted by your organization. Export your approved answers under Knowledge Base. The extension scans standard fields in the active tab, proposes unambiguous question matches, lets the reviewer select rows and requires explicit approval before writing. Portal pages can autosave edits. Inspect the domain and check every proposed disclosure. Folio never presses Submit.
3. **In an isolated Chromium session**, the [Playwright runner](../automation/README.md) fetches one public static page and then blocks network access. It matches the reviewed answer packet, prints a preview and requires confirmation tied to the destination host. It does not use an existing signed-in profile or support dynamic sites.

The two external tools use the current export of approved answers. They perform matching and browser actions without calling a model. Re-export after document changes. Manual review is still required, and undo cannot withdraw content already observed by a buyer's site. No OpenAI Skydive SDK, model credits or private tokens are needed.

## Verification

The following checks use DOM values and downloaded files. They do not capture the screen.

```sh
uv run python tests/static_preview.py agent_cold portal_agent agent_benchmark
uv run python tests/agent_driver.py
uv run pytest automation -q
node --test tests/agent-command.test.mjs extension/tests/library.test.mjs
```

Set FOLIO_URL to the deployed origin to repeat the benchmark or portal test outside the local preview. The voice-input test in tests/agent_voice.py uses a temporary synthetic Windows SAPI audio fixture and a virtual microphone. It is separate from the language and accent coverage required for a production system.

## Measurements from the public browser build

On 18 December 2026, two fresh headless Chromium sessions loaded the same eight-field fictional form. In each session we ran five warm fills. The test checks the expected substance of every supported answer, the one blank gap, and the downloaded receipt. The clock starts inside the app when it creates the form and stops after the driver checks the writes. It excludes transcription, initial downloads, human review and delivery. The timer runs on the reviewer's device.

| Session | Command available | Initial workspace ready | Five warm runs, milliseconds | Median |
|---|---:|---:|---|---:|
| 1 | 5.485 s | 29.625 s | 243, 234, 237, 239, 235 | 237 ms |
| 2 | 0.704 s | 43.735 s | 253, 245, 245, 246, 248 | 246 ms |

These are machine timings on one Windows device with a fixed fixture. The two sessions partially overlapped, so network contention is possible. The user can issue a request during loading but must wait for evidence analysis. No inference about typical end-to-end speed, savings against another product, or completion rates on unknown websites is supported by these measurements. Use **Run report** for your own measured counts, scope and engine.
