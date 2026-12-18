import { env, pipeline } from "./vendor/transformers.web.min.js";
import { splitModel } from "./split-model.mjs";

const base = new URL("./", import.meta.url);
const modelPath = new URL("models/", base).href;
const nativeFetch = globalThis.fetch.bind(globalThis);
const decoderUrl = new URL("whisper-tiny.en/onnx/decoder_model_merged_quantized.onnx", modelPath).href;

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = modelPath;
env.useBrowserCache = false;
env.backends.onnx.wasm.numThreads = 1;
env.backends.onnx.wasm.proxy = false;
env.backends.onnx.wasm.wasmPaths = new URL("vendor/", base).href;

// Only this worker uses the asset shim. The public site serves decoder chunks
// below its per-file size cap. Clip data stays in the worker and is never fetched.
async function localFetch(resource, options) {
  const url = new URL(resource instanceof Request ? resource.url : resource, base);
  const method = options?.method ?? (resource instanceof Request ? resource.method : "GET");
  if (!url.href.startsWith(base.href) || method !== "GET") {
    throw new Error("Speech assets must be served from this site.");
  }
  return nativeFetch(resource, {...options, redirect: "error"});
}

globalThis.fetch = async (resource, options) => {
  const url = new URL(resource instanceof Request ? resource.url : resource, base);
  if (url.href !== decoderUrl) return localFetch(resource, options);
  const bytes = new Uint8Array(splitModel.size);
  let offset = 0;
  for (const name of splitModel.parts) {
    const response = await localFetch(new URL(name, decoderUrl));
    if (!response.ok) return new Response(null, {status: response.status});
    const chunk = new Uint8Array(await response.arrayBuffer());
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  if (offset !== splitModel.size) throw new Error("The local speech decoder is incomplete.");
  if (globalThis.crypto?.subtle) {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    if (Array.from(digest, value => value.toString(16).padStart(2, "0")).join("") !== splitModel.sha256) {
      throw new Error("The local speech decoder failed its integrity check.");
    }
  }
  return new Response(bytes, {headers: {
    "Content-Type": "application/octet-stream", "Content-Length": String(bytes.length),
  }});
};

const progress = message => postMessage({type: "progress", message});
let transcriber;
let loading;
const load = () => transcriber ? Promise.resolve(transcriber) : (loading ??= (async () => {
  progress("Loading the local Whisper model…");
  try {
    transcriber = await pipeline("automatic-speech-recognition", "whisper-tiny.en", {
      dtype: "q8", device: "wasm", local_files_only: true,
    });
    return transcriber;
  } finally {
    loading = undefined;
  }
})());
self.onmessage = async ({data: samples}) => {
  if (samples?.type === "load") {
    // Preload only. A failure here is reported by the next transcription, which retries the load.
    try { await load(); } catch (error) { console.error("Local speech preload error", error); }
    return;
  }
  try {
    await load();
    progress("Transcribing on this device…");
    const {text} = await transcriber(samples, {
      chunk_length_s: 25, stride_length_s: 4, return_timestamps: false,
    });
    postMessage({type: "text", text: text.trim()});
  } catch (error) {
    postMessage({type: "error", message: "Local speech transcription failed. Try a shorter recording or reload."});
    console.error("Local speech worker error", error);
  }
};
