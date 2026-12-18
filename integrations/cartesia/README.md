# Cartesia voice for private Folio

This optional integration is for Folio on localhost. Text passed to speech synthesis and audio passed to transcription go directly from the browser to Cartesia. Leave the integration disabled for public and competition builds. Cartesia describes its Free plan as personal and non-commercial, and its terms discuss vendor use of inputs and outputs. Use a neutral synthetic phrase and audio you have permission to send. [Pricing](https://www.cartesia.ai/pricing) · [Terms](https://www.cartesia.ai/legal/terms)

## Build and test

From this directory with Node.js 22 or later:

```powershell
npm.cmd ci --no-audit --no-fund
npm.cmd test
npm.cmd run build
$env:FOLIO_TEST_BUNDLE = '1'
npm.cmd test
Remove-Item Env:FOLIO_TEST_BUNDLE
```

The bundle is `dist/adapter.mjs`. Serve it as JavaScript from the same loopback origin as the private Folio page. The bundle includes the official SDK at `6.3.1` and uses its default API date `2026-08-14`. Only `localhost`, `127.0.0.1`, and `[::1]` can activate the adapter in browsers. Keep this bundle out of public deployment packaging even with that guard. [SDK source](https://github.com/cartesia-ai/cartesia-js) · [Pinned package](https://registry.npmjs.org/@cartesia/cartesia-js/6.3.1)

Tests intercept HTTP and WebSocket transport under Node. They exercise the actual SDK request construction, parsing, PCM conversion, state cleanup, and safe errors. They do not verify provider entitlement, browser CORS, real audio playback, quality, or round-trip latency.

## Access token

`mint.mjs` exports `mint(apiKey)` for a private loopback backend. It requests a 120-second token with only the TTS and STT grants. Never pass the long-lived API key to the browser. The loopback backend should bind to loopback, check the origin, keep the key out of access logs, and return the token with `Cache-Control: no-store`. Hold the token in JavaScript memory for the session and replace the adapter after issuing a fresh token. Do not persist it or log requests that carry it. Cartesia's SDK puts the token in the browser WebSocket query string. [Cartesia browser authentication](https://docs.cartesia.ai/get-started/authenticate-your-client-applications) · [Access token API](https://docs.cartesia.ai/api-reference/auth/access-token)

The CLI does nothing without `--stdout`. To use it, provide the API key to the local Node process in `CARTESIA_API_KEY` using your normal secret handling and pipe the scoped token directly to a trusted recipient. For example, PowerShell can pipe it to the clipboard for immediate paste with `node mint.mjs --stdout | Set-Clipboard`. The clipboard may be accessible to other software. Clear it after pasting. Do not run the command during a screen recording. Clearing or disconnecting the browser session stops local use and the token expires independently. We found no documented per-token revocation endpoint and have not verified whether rotating an API key invalidates already-issued tokens.

## Adapter contract

```javascript
const { connect } = await import('/integrations/cartesia/dist/adapter.mjs');
const voice = await connect({ token, language: 'en' });

// Invoke from a click or another user gesture so Web Audio can resume.
await voice.speak('This is a local audio check.', {
  rate: 1,
  signal,
  onWord: ({ word, start, end }) => highlight(word, start, end),
});

const batchText = await voice.transcribe(wavBlob, { language: 'en', signal });
const realtimeText = await voice.transcribeLive(wavBlob, {
  language: 'en',
  signal,
  onTranscript: ({ text, isFinal }) => showText(text, isFinal),
});
```

- `speak` uses Sonic 3.6 SSE with PCM16 output at 24 kHz and word timestamps in seconds. It gathers the response before playback, resolves when playback ends and reports word starts during playback. Rate is guided by Sonic and limited here to 0.85–1.30. The default voice is from the official example. A custom UUID may need a corresponding accessible voice on the Cartesia account.
- `transcribe` sends 16 kHz mono PCM16 WAV to the Ink Whisper batch endpoint. `transcribeLive` takes the same format, sends raw PCM to Ink 2 over WebSocket, and emits transcript updates. Despite its name, this method starts with a completed recording and caps that recording at 60 seconds. Languages offered in this adapter are English, French, Hindi, Japanese, and Spanish.
- Network and provider failures become a `CartesiaVoiceError` with a safe message. Aborts become `AbortError`. The adapter disables SDK automatic retries. Switch the UI back to text when audio is unavailable or permission is denied.

[Sonic 3.6](https://docs.cartesia.ai/build-with-cartesia/tts-models/latest) · [SSE with word timestamps](https://docs.cartesia.ai/examples/tts-sse-with-timestamps) · [Batch STT](https://docs.cartesia.ai/api-reference/stt/transcribe) · [Ink 2](https://docs.cartesia.ai/build-with-cartesia/stt/latest) · [Manual WebSocket transcription](https://docs.cartesia.ai/api-reference/stt/stt)

## First authorized live check

With an approved account, mint a fresh token and load Folio on loopback. Click to play “This is a local audio check.” Verify playback and synchronized word display. Record the same phrase and verify that both transcription paths produce it. Then retry with an expired token and check that the text workflow stays usable. Measure time from click to audible speech and time from recording completion to final transcript. Estimate usage from vendor units of one credit per input character and three credits per second of audio, plus any plan minimums. [Cartesia usage and plans](https://www.cartesia.ai/pricing)
