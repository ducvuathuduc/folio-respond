# Folio for Portals

Use Folio's approved answer library while filling out a web questionnaire. The extension reads local JSON exports and works offline. It requires Chrome 106 or later.

## Load in Chrome

1. Open `chrome://extensions`.
2. Enable **Developer mode** and select **Load unpacked**.
3. Select this `extension` directory. Pin **Folio for Portals** from Chrome's Extensions menu if you want it on the toolbar.

[Chrome's guide to loading an unpacked extension](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)

## Answer a portal question

1. In Folio, export the approved answers as JSON. Open **Folio for Portals** and select **Import JSON**. Import the latest export when approvals change. Each successful import replaces the prior library. A failed import keeps the prior library.
2. In the portal, set the caret in the intended field. Select any existing text you want to replace. Open **Folio for Portals** directly from the toolbar while the field is focused.
3. Search for keywords or filter by segment. Select an answer and review its source and revision. Edit the preview as needed for this questionnaire. Preview edits apply to this copy or insertion only.
4. Select **Insert answer** to insert at the caret or replace the page selection. You can also select **Copy answer** and paste manually. Review your questionnaire and submit it in the portal.

Expired entries remain visible for reference and have their copy and insert controls disabled. Date-only expiries run through the end of the stated day in UTC. An entry with a blank expiry displays **No expiry recorded**. The extension uses the last imported snapshot, so changes and revocations in Folio take effect after the next import.

Insertion works on standard text inputs, textareas, and editable text regions on the main HTTP or HTTPS page. Use manual paste for framed or custom widgets and protected browser pages. The extension declines password fields, fields associated with a password form, and fields whose labels or autocomplete hints identify credentials or payment details. If the page moves the focus or navigates, refocus the intended field and reopen Folio.

## Fill multiple answers

1. Open Folio from the toolbar on a questionnaire page. Select a segment if the questionnaire is scoped to one, then select **Fill supported answers**.
2. Review the portal origin, each field label, the answer, and its source and revision. Uncheck any rows you want to skip. Folio proposes matches for blank standard text fields with a complete matching question and a single current approved answer. Framed fields, custom editors, sign-in and payment forms, and ambiguous matches are skipped.
3. Select **Approve fill** when ready. Folio checks each field again before writing and reports which edits it could verify on the page. Use **Stop filling** to stop before the next edit. Review and submit the questionnaire on the portal.

Portals may autosave as fields change. While the review is open, **Undo this fill** can clear unchanged values that Folio inserted on the same page, within five minutes of the scan. Check the portal for any updates it already saved.

## Data and permissions

The approved library stays in the current Chrome profile's extension storage. **Clear library** removes it. Extension removal also clears this storage. Imports, entries, and portal data are never sent to a Folio server by the extension. Only the reviewed text you explicitly insert goes into the portal page, where that page can read and handle it. The **Copy answer** button sends the preview to the system clipboard.

The extension uses `activeTab` for temporary access granted when you invoke it, `scripting` to inspect eligible fields and insert reviewed answers, and `storage` for the local library. It requests zero persistent host grants. You retain control of login and submission. [Chrome activeTab documentation](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) · [Chrome scripting documentation](https://developer.chrome.com/docs/extensions/reference/api/scripting) · [Chrome storage documentation](https://developer.chrome.com/docs/extensions/reference/api/storage)

## Checks

From the Folio root, run `node --test extension/tests/library.test.mjs` with Node.js 22. For the browser fixture, run `python extension/tests/portal.browser.py` with Playwright and its Chromium installed. Set `FOLIO_TEST_CHROMIUM` to an existing compatible Chromium executable when you need to override Playwright's default. The script creates a temporary profile, loads the extension from source, and serves a fixture only on loopback.

Set `FOLIO_TEST_TOOLBAR=1` with a Chromium build that supports `Extensions.triggerAction` to also exercise the real toolbar permission grant, approval, verification, and undo through Chrome's scripting API. The fixture drives the popup module from an extension page after the grant. [Chrome DevTools Protocol Extensions domain](https://chromedevtools.github.io/devtools-protocol/tot/Extensions/)
