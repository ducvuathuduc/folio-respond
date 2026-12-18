# Folio portal CLI

Use the approved answers JSON from Folio to preview and stage text on a buyer questionnaire in a headed Chromium window. The CLI uses Playwright and runs locally. It requires Python 3.12 or 3.13, uv, and headed Chromium.

## Run

From the repository root, install the locked dependencies and Chromium once.

```powershell
uv sync --locked
uv run playwright install chromium
```

Scan a specific questionnaire URL and list labeled fields and their availability.

```powershell
uv run python -m automation.portal "Scan the form" --url https://buyer.example/vendor-questionnaire
```

Preview answers from the JSON file exported for the Folio Portal Helper.

```powershell
uv run python -m automation.portal "Fill this form with approved Folio answers" --url https://buyer.example/vendor-questionnaire --packet .\approved-answers.json
```

Replace the sample URL with the final public HTTPS questionnaire URL. The CLI accepts the two goal patterns above. Use `--segment "Enterprise"` to select answers with that segment or no segment. The terminal preview shows each matched question, response, evidence title, revision, and expiry. To stage those exact values, type the displayed approval phrase, such as `FILL buyer.example`. Enter by itself declines. Review the staged fields in the browser and press Enter in the terminal to close the session. The responses remain visible in that offline window until it closes. If you want to send the responses, use your regular browser to enter and submit them separately.

## Supported forms

The CLI makes one GET for the exact questionnaire URL. It shows the HTML in a fresh browser context with page JavaScript, external page resources, redirects, and subsequent network requests blocked. Use a final public page that serves its text fields in HTML. Portals that require sign-in, JavaScript to render the form, inline frames, custom editors, file inputs, or selectable options are outside the supported workflow. The window can render the page's inline styles. Browser settings and any session data are discarded when you close it. The terminal preview contains the proposed values, so use a private terminal when reviewing them.

The CLI matches visible native labels to Folio questions with case, whitespace, Unicode and trailing question or required-marker normalization. It skips ambiguous matches, occupied and inaccessible fields, credential-like fields, recognized credential values and expired answers. It rechecks the page URL and the original field, label, length and expiry just before each write. It verifies that each field retained the approved value. If a field changes during review or writing, the CLI stops the batch and reports how many previous writes verified.

The browser code uses [Playwright browser contexts](https://playwright.dev/python/docs/api/class-browsercontext), [request routing](https://playwright.dev/python/docs/api/class-route), and [DOM evaluation handles](https://playwright.dev/python/docs/api/class-jshandle).

## Verify locally

```powershell
uv run --locked --no-sync python -m pytest automation -q
```

The tests run Chromium headless against a temporary loopback HTTP fixture.
