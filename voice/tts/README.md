# Local English voice

Run `uv run python voice/tts/build.py` from the project root. The build uses
the pinned ONNX Runtime Web 1.31.1 from the existing cloud-assets installation
and verifies the downloaded Kokoro and Misaki inputs against SHA-256 pins.
The output is `artifacts/tts`. Copy that directory recursively to `/tts/`
in the static site or mount it in the local HTTP server.

Use `speak(text, { rate, signal, onProgress })` from `/tts/index.mjs` in a
user-initiated click. The returned promise resolves after playback and rejects
when synthesis or playback is aborted. The English renderer uses one Kokoro
voice, af_heart, and accepts rates from 0.5 to 2. Progress describes real loading,
synthesis and playback states. This model does not expose word timing, so the
optional `onWord` callback receives no events.

The worker uses same-origin model, dictionary and WASM files. It makes no
network requests with utterance text. Serve JavaScript modules with
`text/javascript`, WASM with `application/wasm`, and enable the app's CSP
`script-src 'self' 'wasm-unsafe-eval'`, `worker-src 'self'`, and
`connect-src 'self'` for this path.

Verify with `node --test voice/tts/text.test.mjs` and
`uv run python voice/tts/test_browser.py`. The Chromium test saves sample
audio under this source directory, outside the deployable assets.
