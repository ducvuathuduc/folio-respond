# Folio screen and feature inventory

The functional reference for the questionnaire workflow is [HyperComply Respond](https://support.securityscorecard.com/hc/en-us/categories/45954429633819-HyperComply). The public help center identifies major workflows, with screenshots at different product revisions. It does not expose every route, entitlement or interaction. This inventory counts Folio's own entry points, not the vendor's private routes.

## Browser agent

The agent is a clean-room reimplementation of the publicly documented behaviour of OpenAI's Skydive, built into Folio. It uses no OpenAI code, SDK or assets. [How it works and what to try](BROWSER-AGENT.md)

- **Command bar.** Ctrl+Space or Ctrl+K (Cmd on macOS) opens a floating bar at the top centre, which can be dragged to either top corner and remembers its place. Ctrl+Space alone can clash with input-method switching, so Ctrl+K is offered too.
- **Type or speak in one session.** The microphone button or Ctrl+Shift+Space switches to voice. A waveform shows the input level; clicking it stops listening. Read-only steps start while the founder is still speaking.
- **Acts at once, then refines.** A deterministic local plan starts the work immediately. gpt-oss-120b on Groq Free or Workers AI refines it and narrates. A badge shows the tier that answered: Groq, Workers AI or On-device.
- **Agent cursor and overlay.** The agent has its own cursor that moves, clicks and types. A ring marks the active control and a short callout says what it is doing, mirrored to a screen-reader live region.
- **Show me or do it.** Show me points at each field with the proposed answer and source and writes nothing. Do it fills and reads back.
- **Takeover.** Moving the mouse, scrolling, clicking or typing pauses the agent. It resumes 1.5 s after the founder stops, unless they pressed Pause.
- **Stop.** The Stop button, or Esc twice within one second, ends the task. One Esc pauses.
- **Settings.** Cursor speed (instant, slow, normal, fast), custom instructions of up to 500 characters, a switch that turns the free cloud models off so everything stays on the device, and a reset for agent memory that never touches reviewed answers.
- **Warns and waits.** It refuses commands to submit, send or share, and points at approve, export and copy controls instead of clicking them.
- **Navigation.** A command such as "open documents" moves the cursor to that part of the app and opens it. The same deny-list applies.

Scope: inside the Folio app, and on real sites through the Chrome extension on tabs the user grants. It does not control the desktop.

## Fourteen local views

The questionnaire register includes the browser agent. Scan, fill within a selected scope, verify actual field values, pause, resume, undo writes, inspect missing evidence and queue follow-up work. You can download a run report without the private text of questions or answers. On external portals, the optional Chrome extension offers reviewed batch insertion using the exported answers and a user-selected set of fields.

| View | Implemented actions |
| --- | --- |
| Questionnaires | Active, Completed, Needs re-review, collapsible groups, customer/segment search, progress, owner and submitter |
| Review | Evidence panel, answer edits, source check, refresh draft, local generation, owner, assignment, comments, notes, selection, bulk actions, history, filtering, explicit gap, correction, completion, download and Voice review |
| Knowledge Base | Import reviewed XLSX or CSV references, find topic clusters and conflicts, filter by segment or source expiry, export CSV or a portal reference file |
| Security Profile | Edit and retain company, controls, privacy and operations fields |
| Documents | Import text or PDF, set entity, scope, expiry, tags and folder, compare up to ten retained versions, inspect impacted rows, manage in-app reminders |
| Trust Pages | Build a local HTML page using selected profile fields, preview and download |
| Data Rooms | Create customer collections, preview, set expiry and export available evidence in a text pack |
| Analytics | Counts from current workbooks, per-status distribution, recent activity |
| Customers | Add and edit contacts, link to related questionnaires |
| Review tasks | Search assignments, jump to a row, exchange scoped review requests and response files, reject outdated suggestions and replay |
| Uploads | Filter the local activity log to source and workbook imports |
| Activity log | Search the latest 500 events |
| Settings | Inspect the latest engine, download review history, create a blank company, restore fictional examples |
| Help and support | Local walkthrough, safety and processing guidance |

Additional states include file selection, worksheet preview, field mapping, owner editing, missing evidence, generation review, old and new evidence comparison, completion and download. A resource can be reviewed directly through the right-side context panel.

## Voice review

- Read a question and its answer or evidence aloud, move through rows, jump to a supported topic, find the next evidence gap, or compare previous and current evidence.
- Start recording explicitly, finish early, or use an audio file or the bundled sample. English speech is transcribed on device by default. The microphone stops after 18 seconds, and file imports are limited to 30 seconds and 8 MiB. Type supported English or Vietnamese commands if the microphone is unavailable. [Voice controls](../web/voice.mjs) · [Audio limits](../web/mic.mjs)
- Review a dictated internal note or evidence-matched answer edit on screen before applying it. Applying an edit returns the answer to review. Approval, recording a gap, completion and download remain on-screen actions. [Review policy](../web/voice-policy.mjs) · [Apply and save](../web/app.mjs)
- The public build uses on-device Whisper tiny.en and Kokoro without Cartesia. The private loopback build can opt into Cartesia with a short-lived scoped token. In that mode, the selected speech text and audio are sent to Cartesia. Live Ink 2 behavior is unverified. [Voice privacy and architecture](ARCHITECTURE.md#voice-review-and-data-boundaries) · [Private provider guide](../integrations/cartesia/README.md)

## Reference coverage

- **Visual references for the redesign.** Public pages of HyperComply, Conveyor, Vanta's questionnaire automation, Responsive and OpenAI's Skydive announcement and help pages were captured at 1440 and 390 pixels wide as visual references for layout, density, type scale and spacing. The redesigned screens were then compared side by side with those references at both widths. Folio uses its own name, logo, copy, sample content and Lucide icons. No competitor logo, image, illustration or marketing text is used, the reference screenshots are not published, and Folio does not claim to be identical to any product.
- [Questionnaire register and review](https://support.securityscorecard.com/hc/en-us/articles/45956010377115-How-to-Review-a-Questionnaire-in-HyperComply) informed the grouped register, status bar, row review, source panel and completion dialog.
- [File intake](https://support.securityscorecard.com/hc/en-us/articles/45955728026139-How-to-Submit-a-New-HyperComply-Questionnaire-for-Autofill) informed the import flow. Folio accepts Excel, CSV, pasted portal questions and a plain Word table with a Question heading. It can link 2–10 worksheets for one reviewed workbook. The selected base64 workbook copies must fit within 20 MiB. A [local portal extension](../extension/README.md) offers explicit copy and insertion. Automated portal login, managed service guarantees and translation are outside this edition.
- [Knowledge management](https://support.securityscorecard.com/hc/en-us/articles/45956617480859-Updating-the-HyperComply-Knowledge-Base) informed document maintenance and reusable answers. Folio tracks direct citations, not every semantically related claim. Editing a document reopens all linked answers even if the change is wording only. New evidence also triggers reconsideration of unresolved gaps. Flat product segments govern exact reuse. Topics group common security themes with explicit keywords. Nested segment hierarchies are outside this edition.
- [Roles](https://support.securityscorecard.com/hc/en-us/articles/46503743243291-Manage-User-Roles-and-Permissions-in-HyperComply) illustrate the difference between this single-user version and a managed enterprise installation. Local assignments do not send messages or enforce roles. Room and attachment exports require explicit NDA confirmation for restricted content. There is no signature collection, remote account, SSO, shared team database or managed revocation of downloads.
- Other design discovery included [Dribbble risk tables](https://dribbble.com/search/risk-table), [Mobbin Linear](https://mobbin.com/explore/screens/6c3db6e0-7d6a-4d93-bd22-4fbaf0a539e3), [Pinterest](https://guide.pinterest.com/design/dashboard-with-tiles/) and [Ripple UI tables](https://www.ripple-ui.com/docs/components/table). The product screenshots were the primary visual reference. Public materials do not establish pixel identity with all application versions.

The navigation and records are local. No feature simulates a successful external share or submission.



## Review workflow

- Select **Change policy** on the sample dashboard to change one value. The impact report calculates direct dependencies from the real workbook rows and offers links back to every affected cell. **Check audit gap** opens the buyer's audit question.
- Select **Attach** on a row to include a shareable document revision in a separate evidence download. Removed, expired or superseded revisions and documents with attachment disabled are excluded. Changing the buyer clears attachment links. Review restricted documents and NDA coverage manually.
- Keyboard shortcuts in review use Alt plus Down or Up to move, F to find, V for voice, A to assign and C to comment. Esc closes voice review when no dialog is open.
- **Review tasks** exchanges readable JSON files. Verify the recipient and sender separately. The files do not authenticate either party and do not contain a complete private workbook. Applying a returned answer does not approve it.
- The portal extension has no normal access to tabs. Import reviewed references from **Knowledge Base → Portal extension** and verify the destination field yourself. Never distribute the reference file as a public data source.
