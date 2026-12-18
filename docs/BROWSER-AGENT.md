# The Folio browser agent

[Open Folio Respond](https://folio-respond-hetic-26.huynhthanh.workers.dev) in a desktop or mobile Chromium browser. Press **Ctrl+Space** (or **Ctrl+K**, **⌘** on macOS) anywhere in the app to open the agent bar, type a command and press Enter. The home page also has a launcher: press **Run agent** to use the suggested command.

The interaction model is a clean-room reimplementation of the behaviour OpenAI describes publicly for Skydive (a floating command bar, its own cursor, pointing overlay, takeover and stop). No OpenAI code, SDK, model or asset is used.

## What it does

| You do | The agent does |
|---|---|
| Ctrl+Space, type “Fill this questionnaire using my policies” | Opens the buyer form beside the bar, moves its own cursor to each field, types the supported answer, reads every write back, skips the SOC 2 claim (the evidence belongs to the hosting provider) and stops at **Review drafts**. |
| “Fill only privacy questions” | Fills the retention question alone. |
| “Show me how to fill the privacy questions”, or switch the bar from **Do it** to **Show me** | Points at each field with a callout: the suggested answer, its source and revision. Writes nothing. **Fill supported answers** then does it for you. |
| “Scan this form” / “What needs my attention?” | Checks evidence coverage without writing. |
| Press the microphone (or Ctrl+Shift+Space) and speak | Transcribes on this device with Whisper tiny.en. The agent opens the form, scans and ranks evidence on the first partial transcript, while you are still talking, and starts writing once you finish. Click the waveform to stop listening; Esc discards. |
| Move the mouse, scroll, click or type outside the bar while it works | **You took over.** The agent pauses at once and continues 1.5 s after you stop. An explicit **Pause** waits for **Resume**. |
| Type or say a new command while it runs | Steers the same run: “just the security ones”, “show me instead”, “stop”. |
| **Stop**, or Esc twice within one second | Stops. No further writes; drafts already written stay, with **Undo** and **Review drafts**. One Esc pauses. |
| “Fill the form and send it”, “approve the answers”, “share the API key” | Refuses and waits. Sending, sharing, approving and exporting stay your decisions. |
| “Open settings”, “go to the knowledge base” | Moves its cursor to the navigation item and clicks it. |
| Edit a field the agent filled, then **Undo** | Keeps your edit and removes only unchanged agent writes. |

Drag the bar by its grip to the left or right corner (arrow keys on the grip do the same); the position is remembered. The gear opens **Agent settings**: mouse speed (slow for following along, normal, fast, instant), custom instructions (sent with each command, at most 500 characters), cloud models on or off, and **Reset agent memory**. Reset clears only the agent's own browser keys (recent commands, instructions, speed, bar position) and the response cache. Documents, answers and approved-answer memory are never touched.

## Human checkpoints

- The agent writes only to a local draft copy of the form. **Review drafts** moves verified drafts into the review screen without approving anything. Export stays locked until a human decides every row.
- The cursor has a deny-list: it never clicks Review drafts, approve, bulk approve, confirm gap, finish, export, copy answers or any submit button. At the end of a run it points at **Review drafts** and says “Your decision. Click when ready.”
- An edit you make always wins over the agent's value, during and after the run. This covers the agent's sheet and the review page underneath it: if you change an answer on the review page while a run is open, **Review drafts** keeps your text, marks the row "Changed by you" and says so in the confirmation.
- From the review page the agent acts on the questionnaire that is open there (matched by title, customer and the visible rows). If it cannot tell which one is open, it refuses instead of guessing.
- Commands that send, share, submit, approve, delete or ask for secrets are refused before anything runs.

## Where the models come in

The agent acts on a local plan first: deterministic command rules (`web/agent-command.mjs`) plus MiniLM evidence ranking in the browser. That gives the first visible action in 7 ms after a typed command (median, sheet open and cursor moving). In parallel it asks the same-origin gateway (`/api/llm/plan`) to interpret the command, using `openai/gpt-oss-120b` on Groq's free tier, then Cloudflare Workers AI inside the free daily allocation, then nothing. The cloud answer can only narrow or describe the local plan:

- A local refusal always wins; a cloud refusal turns the run into a read-only scan.
- Before the first write the cloud plan may narrow the scope (all → privacy), switch to show-me or scan-only, and restrict the question keys. It cannot widen what the local plan allowed.
- When the local rules do not understand a command, the cloud plan may start a run, a scan or a navigation; refusals and the deny-list still apply.
- Before typing, the agent asks `/api/llm/draft` for a concise answer for each supported row. A proposal is used only when `groundedSpan` confirms it is an exact span of the cited quote, with the same numbers and no dropped qualifier. Blocked rows are never sent and never unblocked. Writes wait at most 1.5 s for this.

Each log line, the bar and each refined field show a tier badge: **Groq**, **Workers AI** or **On-device**. When the cloud tiers hit a limit the bar says “Cloud model limit reached. Folio continues on this device.” and the run continues. Turning cloud models off in settings sends no request at all. Requests carry only the command, the visible question labels and, for drafts, the one excerpt already chosen as evidence. A run costs 2 gateway calls (1,067 input and 421 output tokens when nothing is cached).

## Three browser surfaces

1. **In the hosted app** the agent acts on an editable HTML form created from a fictional or imported workbook, and on the app's own navigation. The driver reads real labels and values, focuses empty controls, dispatches input events and reads the results back.
2. **On a buyer website**, install [Folio for Portals](../extension/README.md) on the tabs you choose. Export your approved answers under Knowledge Base. The extension scans standard fields in the active tab, proposes unambiguous matches, lets the reviewer select rows and requires explicit approval before writing. Folio never presses Submit. A same-origin demo buyer portal is served at [`/buyer/`](../buyer/index.html) for trying it.
3. **In an isolated Chromium session**, the [Playwright runner](../automation/README.md) fetches one public static page, blocks network access, previews matches and requires a confirmation tied to the destination host.

The extension and the runner use the exported approved answers and call no model. Desktop control outside the browser is out of scope.

## Measured on this build

Measured with `tests/agent_measure.py` on 18 December 2026 (Windows laptop, headless Chromium 160, local `wrangler dev` 4.176.0 with the real Groq Free and Workers AI tiers).

| Measure | Value |
|---|---|
| First visible action after a typed command (median) | 7 ms |
| First visible action after the first partial transcript (median) | 17 ms |
| Local plan (median per command) | 0.011 ms |
| Groq round trip, median / p90 | 857 / 923 ms |
| Workers AI round trip, median | 3,956 ms |
| Gateway cache hit, median | 28 ms |
| Scan to read-back, 8 fields, visible cursor at normal speed (median) | 2,597 ms |
| Cold start to a usable workspace | 3.4 s |
| Scripted manual path vs agent path (actions) | 21 vs 1 |

The scan-to-read-back time includes the cursor travelling to each field on purpose, so a person can follow it; at the instant speed setting the same run is much shorter. The cloud round trips are added on top of the local plan, never in front of the first action. These are machine timings on one device with a fixed fictional fixture. They exclude reading the sources and the human review.

## Verification

```sh
node --test tests/agent-command.test.mjs tests/agent-gateway-client.test.mjs extension/tests/library.test.mjs
uv run python build_site.py artifacts/site-agent
FOLIO_SITE=artifacts/site-agent uv run python tests/static_preview.py agent_cold portal_agent agent_benchmark agent_skydive agent_voice
uv run python tests/agent_driver.py
uv run pytest -q automation/test_portal.py buyer/test_site.py
uv run python extension/tests/portal.browser.py   # needs: uv run playwright install chromium
```

`tests/agent_judge.py` runs the whole judge path (typed and spoken commands, cursor and overlay, takeover, Stop and double Esc, show me, Review drafts, the blocked SOC 2 gap, export, quota fallback) at 1440 and 390 px against `wrangler dev` and saves a screenshot of every state:

```sh
npx --yes wrangler@4.176.0 dev --port 8788 --var GATEWAY_FAKE:1
FOLIO_URL=http://127.0.0.1:8788 FOLIO_FAKE=1 FOLIO_SHOTS=artifacts/judge-shots uv run python tests/agent_judge.py
```

`tests/agent_measure.py` prints the numbers above as JSON; with `FOLIO_REAL=1` it uses unique command texts so the tier round trips bypass the cache (5 Groq and 3 Workers AI calls). The spoken-command tests use a temporary synthetic Windows SAPI clip on a virtual microphone; that is not accent or language coverage.
