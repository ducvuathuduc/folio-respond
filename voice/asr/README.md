# Browser speech recognition

From the project root, run the ASR build.

    uv run python voice/asr/build.py

The build downloads and verifies pinned public files and writes the static
assets to artifacts/asr/. Mount that directory as /asr/ on the application's
origin.

Import transcribe from /asr/index.mjs. It accepts a Blob containing PCM WAV with
16-bit signed samples, one channel and a 16 kHz sample rate. Recordings can be up
to two minutes. The optional language is en. Pass an AbortSignal to cancel and
an onProgress callback to receive status strings. The first request loads the
model and starts a dedicated worker. Later requests reuse that worker.

The worker processes audio in the browser and fetches its static assets from
the same origin. The page and worker CSP allow same-origin workers and the
wasm-unsafe-eval script source expression.

The shipped checkpoint is [ONNX Community Whisper tiny.en](https://huggingface.co/onnx-community/whisper-tiny.en/tree/794207fec2761281fe63a23a94b7e9f53a4efbc1).
The bundle uses [Transformers.js 3.8.1](https://github.com/huggingface/transformers.js/tree/3.8.1)
and its pinned ONNX Runtime Web WASM dependency. License texts ship in vendor/.

The browser test uses a Windows SAPI English voice and Playwright Chromium.

    uv run pytest -q -s voice/asr/test_browser.py
