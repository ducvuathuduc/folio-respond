import * as ort from "./ort.wasm.min.mjs";
import { createEnglishG2P } from "./misaki/src/index.js";
import { splitWords } from "./text.mjs";

const here = new URL(".", import.meta.url);
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = here.href;
const SAMPLE_RATE = 24_000;
let model;

async function file(name) {
  const response = await fetch(new URL(name, here), { redirect: "error" });
  if (!response.ok) throw new Error("A local voice asset could not be loaded.");
  return response;
}

async function load() {
  const index = await (await file("model.json")).json();
  const bytes = new Uint8Array(index.size);
  await Promise.all(index.parts.map(async ({ name, offset, length }) => {
    const part = new Uint8Array(await (await file(name)).arrayBuffer());
    if (part.length !== length) throw new Error("A local voice asset was incomplete.");
    bytes.set(part, offset);
  }));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  if (Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("") !== index.sha256) {
    throw new Error("The voice model failed its integrity check.");
  }
  const g2p = createEnglishG2P({
    json: name => file(`misaki/data/${name}`).then(response => response.json()),
    binary: name => file(`misaki/data/${name}`).then(response => response.arrayBuffer()),
  });
  const [session, rows, tokenizer, phonemize] = await Promise.all([
    ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] }),
    file("af_heart.bin").then(response => response.arrayBuffer()).then(buffer => new Float32Array(buffer)),
    file("tokenizer.json").then(response => response.json()),
    g2p("us"),
  ]);
  return { session, rows, vocab: tokenizer.model.vocab, phonemize };
}

async function audio(text, rate, model) {
  const { session, rows, vocab, phonemize } = model;
  const symbols = Array.from(phonemize(text), char => vocab[char]).filter(Number.isInteger);
  if (symbols.length > 510) {
    const parts = splitWords(text, Math.max(1, Math.ceil(text.length / 2)));
    if (parts.length < 2) throw new Error("A phrase is too long for the local voice.");
    const buffers = [];
    for (const part of parts) buffers.push(await audio(part, rate, model));
    const output = new Float32Array(buffers.reduce((sum, samples) => sum + samples.length, 0));
    let offset = 0;
    for (const samples of buffers) {
      output.set(samples, offset);
      offset += samples.length;
    }
    return output;
  }
  if (!symbols.length) throw new Error("There were no speakable sounds in this text.");

  const offset = 256 * Math.min(symbols.length, 509);
  const feeds = {
    input_ids: new ort.Tensor("int64", BigInt64Array.from([0, ...symbols, 0], BigInt), [1, symbols.length + 2]),
    style: new ort.Tensor("float32", rows.slice(offset, offset + 256), [1, 256]),
    speed: new ort.Tensor("float32", Float32Array.of(rate), [1]),
  };
  let waveform;
  try {
    ({ waveform } = await session.run(feeds));
    const samples = Float32Array.from(waveform.data);
    if (!samples.length) throw new Error("The local voice returned no audio.");
    return samples;
  } finally {
    waveform?.dispose();
    for (const tensor of Object.values(feeds)) tensor.dispose();
  }
}

self.onmessage = async ({ data: { text, rate } }) => {
  try {
    if (!model) {
      self.postMessage({ progress: "Loading local voice…" });
      model = await load();
    }
    self.postMessage({ progress: "Synthesizing speech…" });
    const samples = await audio(text, rate, model);
    self.postMessage({ samples, sampleRate: SAMPLE_RATE }, [samples.buffer]);
  } catch (error) {
    self.postMessage({ error: error.message || "The local voice could not synthesize audio." });
  }
};
