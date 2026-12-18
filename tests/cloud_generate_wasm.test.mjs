import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { generate } from "../cloud/generate.mjs";

const assets = new URL("../artifacts/cloud-assets/node_modules/", import.meta.url);
const runtime = new URL("onnxruntime-web/dist/ort.wasm.min.mjs", assets);
const tokenizer = new URL("@huggingface/tokenizers/dist/tokenizers.min.mjs", assets);
const modelDir = new URL("../.models/generator/", import.meta.url);
const modelFiles = {
  encoder: new URL("encoder_model_quantized.onnx", modelDir).href,
  decoder: new URL("decoder_model_quantized.onnx", modelDir).href,
  "flan-tokenizer": new URL("tokenizer.json", modelDir).href,
};
const available = [runtime, tokenizer, ...Object.values(modelFiles).map(file => new URL(file))]
  .every(file => existsSync(file));

test("real FLAN-T5 WASM inference changes with the evidence", {
  skip: !available && "Optional local weights and WebAssembly assets are required",
}, async () => {
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (context.parentURL?.endsWith("/cloud/generate.mjs")) {
        if (specifier === "./tokenizers.mjs") return { url: tokenizer.href, shortCircuit: true };
        if (specifier === "./weights.mjs") {
          const source = `
            import { readFile } from "node:fs/promises";
            const files = ${JSON.stringify(modelFiles)};
            export async function weights(key) { return readFile(new URL(files[key])); }
          `;
          return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true };
        }
      }
      return nextResolve(specifier, context);
    },
  });
  try {
    globalThis.ort = await import(runtime);
    globalThis.ort.env.wasm.numThreads = 1;
    const cases = [
      ["How long is customer data retained after account closure?",
        "Customer data is deleted within 30 days after account closure.", "within 30 days"],
      ["How long is customer data retained after account closure?",
        "Customer data is deleted within 14 days after account closure.", "within 14 days"],
      ["What encryption protects data in transit?",
        "Data in transit is encrypted using TLS 1.3.", "TLS 1.3"],
    ];
    for (const [question, quote, expected] of cases) {
      const result = await generate({ question, quote });
      assert.deepEqual(result, { text: expected, engine: "FLAN-T5 small (ONNX WASM)" });
    }
  } finally {
    delete globalThis.ort;
    hooks.deregister();
  }
});
