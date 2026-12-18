"""Browser ASR checks using speech synthesized locally with Windows SAPI."""

from base64 import b64encode
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import os
import re
import subprocess
import time

import pytest
from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[2]


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".mjs": "text/javascript",
                      ".js": "text/javascript", ".wasm": "application/wasm"}

    def log_message(self, *args):
        pass

    def translate_path(self, path):
        if path == "/voice-intent.mjs":
            return str(ROOT / "web" / "voice-intent.mjs")
        return super().translate_path(path)

    def end_headers(self):
        self.send_header("Content-Security-Policy",
                         "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; "
                         "connect-src 'self'; worker-src 'self' blob:")
        super().end_headers()


@pytest.fixture(scope="module")
def page():
    bundle = ROOT / "artifacts" / "asr" / "index.mjs"
    assert bundle.is_file(), "Build the ASR bundle first."
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=ROOT / "artifacts"))
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch()
            page = browser.new_page()
            page.on("console", lambda message: print(f"browser [{message.type}] {message.text}")
                    if message.type in {"warning", "error"} else None)
            page.on("pageerror", lambda error: print(f"browser page error: {error}"))
            origin = f"http://127.0.0.1:{server.server_port}"
            external = []
            page.on("request", lambda request: external.append(request.url)
                    if not request.url.startswith(origin + "/") else None)
            page.goto(origin + "/asr/" + bundle.name)
            yield page
            assert not external
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


def sapi_fixture(folder, phrase):
    target = folder / "fixture.wav"
    script = """
$voice=New-Object -ComObject SAPI.SpVoice
$stream=New-Object -ComObject SAPI.SpFileStream
$audio=New-Object -ComObject SAPI.SpAudioFormat
$audio.Type=18
$stream.Format=$audio
$stream.Open($env:FOLIO_ASR_TEST_WAV,3,$false)
$voice.AudioOutputStream=$stream
[void]$voice.Speak($env:FOLIO_ASR_TEST_WORDS)
$stream.Close()
"""
    subprocess.run(["powershell.exe", "-NoProfile", "-Command", script], check=True, env={
        **os.environ, "FOLIO_ASR_TEST_WAV": str(target), "FOLIO_ASR_TEST_WORDS": phrase,
    })
    return b64encode(target.read_bytes()).decode("ascii")


def test_english_transcription_with_local_assets(page, tmp_path):
    for phrase, expected in [
        ("Customer data is deleted within thirty days.", r"customer data is deleted within (?:thirty|30) days"),
        ("Employees use multi factor authentication.", r"employees use multi[- ]factor authentication"),
    ]:
        data = sapi_fixture(tmp_path, phrase)
        started = time.monotonic()
        result = page.evaluate("""async data => {
            const { transcribe } = await import('/asr/index.mjs');
            const blob = new Blob([Uint8Array.from(atob(data), ch => ch.charCodeAt(0))], {type: 'audio/wav'});
            const progress = [];
            const text = await transcribe(blob, {onProgress: message => progress.push(message)});
            return {text, progress};
        }""", data)
        print(f"{time.monotonic() - started:.2f}s {result['text']!r}")
        assert re.search(expected, result["text"], re.IGNORECASE), result
        assert any("transcrib" in status.lower() for status in result["progress"])


def test_cancellation_and_invalid_audio(page):
    errors = page.evaluate("""async () => {
        const { transcribe } = await import('/asr/index.mjs');
        const controller = new AbortController();
        controller.abort();
        const errors = [];
        for (const options of [{signal: controller.signal}, {}, {language: 'vi'}]) {
            try { await transcribe(new Blob(['bad']), options); }
            catch (error) { errors.push([error.name, error.message]); }
        }
        return errors;
    }""")
    assert errors[0][0] == "AbortError"
    assert "WAV" in errors[1][1]
    assert "English" in errors[2][1]


def test_cancel_active_transcription_and_retry(page, tmp_path):
    audio = sapi_fixture(tmp_path, "Customer data is deleted within thirty days.")
    result = page.evaluate("""async data => {
        const { transcribe } = await import('/asr/index.mjs');
        const blob = new Blob([Uint8Array.from(atob(data), ch => ch.charCodeAt(0))], {type: 'audio/wav'});
        const controller = new AbortController();
        let cancellation;
        try {
            await transcribe(blob, {
                signal: controller.signal,
                onProgress: status => {
                    if (status.startsWith('Transcribing')) controller.abort();
                },
            });
        } catch (error) {
            cancellation = error.name;
        }
        return [cancellation, await transcribe(blob)];
    }""", audio)
    assert result[0] == "AbortError"
    assert re.search(r"within (?:30|thirty) days", result[1], re.IGNORECASE)


def test_judge_audio_opens_next_question_intent(page):
    result = page.evaluate("""async () => {
        const { transcribe } = await import('/asr/index.mjs');
        const { parseIntent } = await import('/voice-intent.mjs');
        const audio = await fetch('/asr/example.wav');
        if (!audio.ok) throw new Error('Missing judge voice example');
        const text = await transcribe(await audio.blob());
        return {text, intent: parseIntent(text)};
    }""")
    print(result)
    assert result["text"] == "Next question."
    assert result["intent"] == {"kind": "next"}
