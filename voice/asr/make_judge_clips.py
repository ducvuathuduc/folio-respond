"""Generate and verify two Kokoro fixtures using the running Folio server."""

from base64 import b64decode, b64encode
from pathlib import Path
import subprocess
import time
import wave

from playwright.sync_api import sync_playwright


HERE = Path(__file__).resolve().parent
ORIGIN = "http://127.0.0.1:8765"
EXAMPLES = [
    ("next-gap.wav", "Next gap.", {"kind": "gap"}),
    ("what-changed.wav", "What changed?", {"kind": "changes"}),
]


def synthesize(browser):
    page = browser.new_page()
    page.goto(ORIGIN)
    page.evaluate("""async examples => {
        const { speak } = await import('/tts/index.mjs');
        const button = document.createElement('button');
        button.textContent = 'Generate synthetic clips';
        document.body.replaceChildren(button);
        const create = AudioContext.prototype.createBufferSource;
        const outputs = [];
        AudioContext.prototype.createBufferSource = function () {
            const source = create.call(this);
            const start = source.start;
            source.start = function (...args) {
                const samples = this.buffer.getChannelData(0);
                const output = new Uint8Array(samples.length * 2);
                const pcm = new DataView(output.buffer);
                for (let index = 0; index < samples.length; index++) {
                    const int = Math.max(-32768, Math.min(32767, samples[index] * 32768));
                    pcm.setInt16(index * 2, int, true);
                }
                const pieces = [];
                for (let index = 0; index < output.length; index += 4096) {
                    pieces.push(String.fromCharCode(...output.subarray(index, index + 4096)));
                }
                outputs.push({rate: this.buffer.sampleRate, pcm: btoa(pieces.join(''))});
                return start.apply(this, args);
            };
            return source;
        };
        button.onclick = async () => {
            try {
                for (const [, command] of examples) await speak(command);
                window.outputs = outputs;
            } catch (error) { window.failure = error.message; }
        };
    }""", EXAMPLES)
    page.get_by_role("button", name="Generate synthetic clips").click()
    deadline = time.monotonic() + 90
    while not page.evaluate("window.outputs || window.failure"):
        assert time.monotonic() < deadline, "Kokoro synthesis timed out"
        page.wait_for_timeout(250)
    assert not (failure := page.evaluate("window.failure")), failure
    outputs = page.evaluate("window.outputs")
    assert len(outputs) == len(EXAMPLES)
    page.close()
    return outputs


def main():
    cache = HERE / "cache"
    cache.mkdir(exist_ok=True)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(args=["--mute-audio"])
        outputs = synthesize(browser)
        page = browser.new_page()
        page.goto(ORIGIN)
        verified = []
        for (name, _, expected), output in zip(EXAMPLES, outputs):
            native = cache / f"native-{name}"
            clip = cache / name
            with wave.open(str(native), "wb") as wav:
                wav.setparams((1, 2, output["rate"], 0, "NONE", "not compressed"))
                wav.writeframes(b64decode(output["pcm"]))
            subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                            "-i", str(native), "-ar", "16000", str(clip)], check=True)
            result = page.evaluate("""async encoded => {
                const { transcribe } = await import('/asr/index.mjs');
                const { parseIntent } = await import('/voice-intent.mjs');
                const wav = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
                const text = await transcribe(new Blob([wav], {type: 'audio/wav'}));
                return {text, intent: parseIntent(text)};
            }""", b64encode(clip.read_bytes()).decode("ascii"))
            print(name, result, flush=True)
            assert result["intent"] == expected, (name, result)
            verified.append((name, clip.read_bytes()))
        for name, data in verified:
            (HERE / name).write_bytes(data)
        browser.close()


if __name__ == "__main__":
    main()
