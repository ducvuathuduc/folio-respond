"""Exercise real Web Audio processing with a synthesized Chromium microphone."""
import math
import os
import struct
import wave
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright


BASE = os.getenv("FOLIO_URL", "http://127.0.0.1:8765").rstrip("/")


def make_wave(path, *, seconds, volume, channels=1):
    rate = 48000
    samples = (
        struct.pack("<h", round(volume * math.sin(2 * math.pi * 440 * i / rate))) * channels
        for i in range(int(seconds * rate))
    )
    with wave.open(str(path), "wb") as file:
        file.setparams((channels, 2, rate, 0, "NONE", "not compressed"))
        file.writeframes(b"".join(samples))


def run(p, directory, tone, silence=False):
    browser = p.chromium.launch(args=[
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
        f"--use-file-for-fake-audio-capture={tone}",
    ])
    tab = browser.new_page()
    headers = tab.request.get(f"{BASE}/mic.mjs").headers
    csp = headers.get("content-security-policy", "script-src 'self'; worker-src 'self' blob:")
    tab.route(f"{BASE}/mic-gesture-test.mjs", lambda route: route.fulfill(
        content_type="text/javascript",
        body="""import {capture} from '/mic.mjs';
        window.withoutGesture = capture({maxSeconds:.2}).catch(error => error.message);""",
    ))
    tab.route(f"{BASE}/mic-test", lambda route: route.fulfill(
        content_type="text/html",
        headers={"content-security-policy": csp},
        body='<!doctype html><button id="start">Start</button><input id="upload" type="file">'
             '<script type="module" src="/mic-gesture-test.mjs"></script>',
    ))
    tab.goto(f"{BASE}/mic-test")
    assert "microphone button" in tab.evaluate("window.withoutGesture")
    tab.evaluate("""async (silence) => {
        window.mic = await import('/mic.mjs');
        window.result = new Promise(resolve => {
          document.querySelector('#start').addEventListener('click', async () => {
            const levels = [];
            try {
              let ready = false;
              const wav = await mic.capture({
                maxSeconds: silence ? .45 : .85,
                onReady: stop => { ready = true; if (!silence) setTimeout(stop, 320); },
                onLevel: rms => levels.push(rms)
              });
              const view = new DataView(await wav.arrayBuffer());
              resolve({type:wav.type, length:view.getUint32(40,true), rate:view.getUint32(24,true),
                       channels:view.getUint16(22,true), levels, ready});
            } catch (error) { resolve({message:error.message, levels}); }
          });
        });
    }""", silence)
    tab.get_by_role("button", name="Start").click()
    result = tab.evaluate("window.result")
    if silence:
        assert "No audible sound" in result["message"], result
        assert max(result["levels"], default=0) < .003, result
        browser.close()
        return

    assert "message" not in result, result
    assert result["ready"] and result["type"] == "audio/wav", result
    assert result["rate"] == 16000 and result["channels"] == 1, result
    assert 2000 < result["length"] < 16000, result
    assert .01 < max(result["levels"]) <= 1, result
    result = tab.evaluate("""async () => {
        const wav = await mic.capture({maxSeconds:.35});
        return new DataView(await wav.arrayBuffer()).getUint32(40,true);
    }""")
    assert 6000 < result <= 11200, result
    result = tab.evaluate("""async () => {
        const pending = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        let releasePermission;
        const gate = new Promise(resolve => { releasePermission = resolve; });
        let finishPermission;
        window.late = new Promise(resolve => { finishPermission = resolve; });
        let ready = false;
        navigator.mediaDevices.getUserMedia = async (...args) => {
          await gate;
          const stream = await pending(...args);
          const [track] = stream.getTracks();
          setTimeout(() => finishPermission({state:track.readyState, ready}), 0);
          return stream;
        };
        const controller = new AbortController();
        const recording = mic.capture({
          signal:controller.signal,
          onReady:() => { ready = true; }
        }).catch(error => error.name);
        controller.abort();
        const rejection = await Promise.race([recording, new Promise(resolve => setTimeout(() => resolve('timeout'),300))]);
        releasePermission();
        return rejection;
    }""")
    assert result == "AbortError", result
    result = tab.evaluate("Promise.race([window.late, new Promise(resolve => setTimeout(() => resolve('timeout'),1500))])")
    assert result == {"state": "ended", "ready": False}, result

    stereo = directory / "stereo.wav"
    make_wave(stereo, seconds=.25, volume=8000, channels=2)
    tab.locator("#upload").set_input_files(stereo)
    result = tab.evaluate("""async () => {
        const wav = await mic.normalizeAudio(document.querySelector('#upload').files[0]);
        const view = new DataView(await wav.arrayBuffer());
        return {length:view.getUint32(40,true), rate:view.getUint32(24,true), channels:view.getUint16(22,true),
                peak:Math.max(...new Int16Array(view.buffer.slice(44)))};
    }""")
    assert result["length"] == 8000 and result["rate"] == 16000 and result["channels"] == 1, result
    assert 7500 < result["peak"] < 8500, result
    long = directory / "long.wav"
    make_wave(long, seconds=30.1, volume=0)
    tab.locator("#upload").set_input_files(long)
    result = tab.evaluate("""async () => {
        try { await mic.normalizeAudio(document.querySelector('#upload').files[0]); }
        catch (error) { return error.message; }
    }""")
    assert "no longer than 30 seconds" in result, result
    browser.close()


with TemporaryDirectory() as temp, sync_playwright() as p:
    directory = Path(temp)
    tone = directory / "tone.wav"
    silence = directory / "silence.wav"
    make_wave(tone, seconds=2, volume=12000)
    make_wave(silence, seconds=1, volume=0)
    run(p, directory, tone)
    run(p, directory, silence, silence=True)
    print("Passed gesture gating, synthetic microphone stop and timeout, RMS, late permission disposal, silence, stereo normalization and duration cap")
