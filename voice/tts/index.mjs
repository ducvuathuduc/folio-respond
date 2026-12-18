import { chunks } from "./text.mjs";

let worker;
let current;
let audioContext;

function withAbort(promise, signal, onAbort = () => {}) {
  return new Promise((resolve, reject) => {
    const cancel = () => {
      onAbort();
      reject(signal.reason);
    };
    const settle = callback => value => {
      signal.removeEventListener("abort", cancel);
      callback(value);
    };
    promise.then(settle(resolve), settle(reject));
    if (signal.aborted) {
      cancel();
      return;
    }
    signal.addEventListener("abort", cancel, { once: true });
  });
}

async function synthesize(text, rate, signal, progress) {
  signal.throwIfAborted();
  const instance = worker ??= new Worker(new URL("./worker.mjs", import.meta.url), { type: "module" });
  const clear = () => {
    instance.onmessage = null;
    instance.onerror = null;
  };
  const result = new Promise((resolve, reject) => {
    instance.onmessage = ({ data }) => {
      if (data.progress) {
        try {
          progress(data.progress);
        } catch (error) {
          clear();
          instance.terminate();
          worker = undefined;
          reject(error);
        }
        return;
      }
      clear();
      if (data.error) reject(new Error(data.error));
      else resolve(data);
    };
    instance.onerror = () => {
      clear();
      instance.terminate();
      worker = undefined;
      reject(new Error("The local voice worker could not start."));
    };
    instance.postMessage({ text, rate });
  });
  return withAbort(result, signal, () => {
    clear();
    instance.terminate();
    worker = undefined;
  });
}

function synthesizeAhead(text, rate, signal, progress) {
  let foreground = false;
  let pending = true;
  // Settle failures immediately even when playback is still consuming the previous buffer.
  const outcome = synthesize(text, rate, signal, value => {
    if (foreground) progress(value);
  }).then(
    wave => ({ wave }),
    error => ({ error }),
  ).finally(() => { pending = false; });
  return async () => {
    foreground = true;
    if (pending) progress("Waiting for the next speech segment…");
    const result = await outcome;
    signal.throwIfAborted();
    if ("error" in result) throw result.error;
    return result.wave;
  };
}

function play({ samples, sampleRate }, signal) {
  signal.throwIfAborted();
  const buffer = audioContext.createBuffer(1, samples.length, sampleRate);
  buffer.copyToChannel(samples, 0);
  const source = audioContext.createBufferSource();
  source.buffer = buffer;
  source.connect(audioContext.destination);
  const event = new Promise(resolve => { source.onended = resolve; });
  source.start();
  return withAbort(event, signal, () => source.stop()).finally(() => source.disconnect());
}

/** Speak English text locally. Invoke from a user gesture to enable browser audio. */
export async function speak(text, { rate = 1, signal, onProgress } = {}) {
  signal?.throwIfAborted();
  if (typeof text !== "string" || !text.trim()) return;
  if (!Number.isFinite(rate) || rate < 0.5 || rate > 2) {
    throw new RangeError("Voice rate must be between 0.5 and 2.");
  }
  const utterance = chunks(text);
  const Audio = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!Audio) throw new Error("This browser does not support local audio playback.");

  current?.abort();
  const playback = new AbortController();
  current = playback;
  const request = signal ? AbortSignal.any([signal, playback.signal]) : playback.signal;
  const progress = typeof onProgress === "function" ? onProgress : () => {};
  try {
    // Resume before the first await so the click's user activation reaches Web Audio.
    audioContext ??= new Audio();
    await withAbort(audioContext.resume(), request);
    let wave = await synthesize(utterance[0], rate, request, progress);
    for (const nextPart of [...utterance.slice(1), null]) {
      request.throwIfAborted();
      progress("Playing speech…");
      const playing = play(wave, request);
      const nextWave = nextPart && synthesizeAhead(nextPart, rate, request, progress);
      await playing;
      request.throwIfAborted();
      if (nextWave) wave = await nextWave();
    }
  } finally {
    playback.abort();
    if (current === playback) current = undefined;
  }
}
