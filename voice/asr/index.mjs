import { decodeWav, maxWavBytes } from "./wav.mjs";

let worker;
let busy = false;

export async function transcribe(blob, {language = "en", signal, onProgress} = {}) {
  signal?.throwIfAborted();
  if (language !== "en") throw new Error("The local speech model supports English.");
  if (!(blob instanceof Blob) || blob.size > maxWavBytes) {
    throw new Error("Choose a WAV recording of at most two minutes.");
  }
  if (busy) throw new Error("A local transcription is already running.");
  busy = true;
  try {
    const samples = decodeWav(await blob.arrayBuffer());
    signal?.throwIfAborted();
    worker ??= new Worker(new URL("./worker.mjs", import.meta.url), {
      type: "module", name: "folio-local-speech",
    });
    return await new Promise((resolve, reject) => {
      const active = worker;
      const settle = (result, failed = false, terminate = false) => {
        signal?.removeEventListener("abort", abort);
        active.onmessage = active.onerror = active.onmessageerror = null;
        if (terminate) {
          active.terminate();
          worker = undefined;
        }
        if (failed) reject(result);
        else resolve(result);
      };
      const abort = () => settle(signal.reason, true, true);
      signal?.addEventListener("abort", abort, {once: true});
      active.onmessage = ({data}) => {
        if (data.type === "progress") {
          try {
            onProgress?.(data.message);
          } catch (error) {
            settle(error, true, true);
          }
        } else if (data.type === "text") {
          settle(data.text);
        } else if (data.type === "error") {
          settle(new Error(data.message), true, true);
        }
      };
      active.onerror = active.onmessageerror = () => {
        settle(new Error("The local speech worker could not run."), true, true);
      };
      try {
        active.postMessage(samples, [samples.buffer]);
      } catch (error) {
        settle(error, true, true);
      }
    });
  } finally {
    busy = false;
  }
}
