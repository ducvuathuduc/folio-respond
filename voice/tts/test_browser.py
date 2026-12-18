"""Run Kokoro and playback in Chromium, retaining PCM proof next to this test."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import argparse
import json
from pathlib import Path
import threading
import time
import wave

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
ASSETS = ROOT / "artifacts" / "tts"


class Preview(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".mjs": "text/javascript"}

    def do_GET(self):
        if self.path == "/":
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.end_headers()
            self.wfile.write(b'<button id="voice">Read</button>')
            return
        super().do_GET()

    def log_message(self, *_args):
        pass

    def copyfile(self, source, outputfile):
        try:
            super().copyfile(source, outputfile)
        except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError):
            pass

    def end_headers(self):
        self.send_header(
            "Content-Security-Policy",
            "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; worker-src 'self'",
        )
        super().end_headers()


def test(benchmark=False):
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(Preview, directory=ASSETS)) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch()
                page = browser.new_page()
                requests = []
                errors = []
                page.on("request", lambda request: requests.append(request.url))
                page.on("pageerror", lambda error: errors.append(str(error)))
                host = f"http://127.0.0.1:{server.server_port}"
                page.goto(host)
                page.evaluate("""async benchmark => {
                  const { speak } = await import('/index.mjs');
                  const create = AudioContext.prototype.createBufferSource;
                  window.played = [];
                  window.posted = [];
                  window.progress = [];
                  window.done = false;
                  const postMessage = Worker.prototype.postMessage;
                  Worker.prototype.postMessage = function (message, ...args) {
                    if (message.text) window.posted.push(message.text);
                    return postMessage.call(this, message, ...args);
                  };
                  AudioContext.prototype.createBufferSource = function () {
                    const source = create.call(this);
                    const start = source.start;
                    source.start = function (...args) {
                      window.played.push({
                        started: performance.now(),
                        rate: this.buffer.sampleRate,
                        samples: Array.from(this.buffer.getChannelData(0)),
                      });
                      return start.apply(this, args);
                    };
                    return source;
                  };
                  document.querySelector('button').onclick = async () => {
                    const abort = new AbortController();
                    try {
                      const started = performance.now();
                      if (benchmark) {
                        await speak("How long is customer data retained after account closure? Draft response. Customer data is deleted within 30 days of account closure.", {
                          rate: 1, onProgress: step => window.progress.push(step),
                        });
                        window.benchmark = {
                          elapsed: performance.now() - started,
                          starts: window.played.map(value => value.started - started),
                          audioDuration: window.played.map(value => value.samples.length / value.rate),
                        };
                        return;
                      }
                      await speak('Customer data is deleted within fourteen days.', {
                        rate: 1, onProgress: step => window.progress.push(step),
                      });
                      window.completed = true;
                      await speak('This sentence is interrupted during audio playback. The buffered sentence should never play.', {
                        rate: 1.25, signal: abort.signal,
                        onProgress: step => {
                          if (step.startsWith('Playing')) setTimeout(() => abort.abort(), 90);
                        },
                      });
                    } catch (error) {
                      window.failure = [error.name, error.message];
                    } finally { window.done = true; }
                  };
                }""", benchmark)
                page.get_by_role("button").click()
                deadline = time.monotonic() + 90
                while not page.evaluate("window.done"):
                    assert time.monotonic() < deadline, (page.evaluate("window.progress"), errors)
                    page.wait_for_timeout(200)
                if benchmark:
                    metrics = page.evaluate("window.benchmark")
                    assert metrics and len(metrics["starts"]) == 3, (metrics, page.evaluate("window.failure"))
                    assert all(url.startswith(host + "/") for url in requests), requests
                    assert not errors, errors
                    print(json.dumps(metrics))
                    return
                proof = page.evaluate("""() => ({
                  completed: window.completed, failure: window.failure,
                  progress: window.progress, played: window.played, posted: window.posted,
                })""")
                assert proof.get("completed"), proof.get("failure")
                assert proof["failure"][0] == "AbortError", proof["failure"]
                assert proof["posted"][-1] == "The buffered sentence should never play.", proof["posted"]
                assert len(proof["played"]) == 2, len(proof["played"])
                capture = proof["played"][0]
                samples = capture["samples"]
                rms = (sum(value * value for value in samples) / len(samples))**0.5
                duration = len(samples) / capture["rate"]
                assert 1 < duration < 8
                assert rms > 0.01
                assert all(url.startswith(host + "/") for url in requests), requests
                assert not errors, errors
                # Keep evidence outside the deployable TTS assets.
                evidence = Path(__file__).parent
                with wave.open(str(evidence / "chromium-kokoro.wav"), "wb") as wav:
                    wav.setparams((1, 2, capture["rate"], 0, "NONE", "not compressed"))
                    wav.writeframes(b"".join(
                        int(max(-32768, min(32767, value * 32768))).to_bytes(2, "little", signed=True)
                        for value in samples
                    ))
                print(json.dumps({"duration": duration, "rms": rms, "sample_rate": capture["rate"],
                                  "progress": proof["progress"], "requests": len(requests),
                                  "aborted": proof["failure"][0]}))
                browser.close()
        finally:
            server.shutdown()
            thread.join()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--benchmark", action="store_true")
    test(parser.parse_args().benchmark)
