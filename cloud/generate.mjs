const ENGINE = "FLAN-T5 small (ONNX WASM)";
const QUALIFIER = /\b(?:not|never|no|only|except|unless|subject to|provided that|some|may|might)\b/iu;
const NUMBER = /(?<![\p{L}\p{N}_])\p{Nd}+(?:\.\p{Nd}+)*(?![\p{L}\p{N}_])/gu;
const NUMERIC_BOUND = /\b(?:within|up to|at least|at most|less than|more than|about|approximately)\s+$/iu;
const START_TOKEN = 0;
const EOS_TOKEN = 1;
let modelPromise;

export function groundedSpan(generated, quote) {
  const candidate = generated.replace(/\s+/gu, " ").trim()
    .replace(/^["“”]+|["“”]+$/gu, "").replace(/\.+$/u, "");
  if (!candidate || /^(?:yes|no)\b/iu.test(candidate)) return "";

  const words = candidate.split(/\s+/u).map(word => word.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"));
  const pattern = new RegExp(
    String.raw`(?<![\p{L}\p{N}_.,])${words.join(String.raw`\s+`)}(?![\p{L}\p{N}_]|[.,]\p{Nd})`,
    "iu",
  );
  const match = pattern.exec(quote);
  if (!match) return "";
  const stripPeriod = text => text.trim().replace(/\.+$/u, "");
  if (QUALIFIER.test(quote) && stripPeriod(quote) !== stripPeriod(match[0])) return "";

  const generatedNumbers = candidate.match(NUMBER);
  if (generatedNumbers) {
    const quoteNumbers = quote.match(NUMBER) ?? [];
    if (generatedNumbers.length !== quoteNumbers.length ||
        generatedNumbers.some((number, index) => number !== quoteNumbers[index])) return "";
    const bound = NUMERIC_BOUND.exec(quote.slice(0, match.index));
    if (/^\p{Nd}/u.test(match[0]) && bound) {
      return quote.slice(bound.index, match.index + match[0].length);
    }
  }
  return match[0];
}

async function loadModel(ort) {
  const [{ Tokenizer }, { weights }] = await Promise.all([
    import("./tokenizers.mjs"),
    import("./weights.mjs"),
  ]);
  const tokenizerBytes = await weights("flan-tokenizer");
  const tokenizer = new Tokenizer(JSON.parse(new TextDecoder().decode(tokenizerBytes)), {});
  const options = { executionProviders: ["wasm"] };
  const encoder = await ort.InferenceSession.create(await weights("encoder"), options);
  try {
    const decoder = await ort.InferenceSession.create(await weights("decoder"), options);
    return { encoder, decoder, tokenizer };
  } catch (error) {
    await encoder.release();
    throw error;
  }
}

async function localModel(ort) {
  modelPromise ??= loadModel(ort).catch(error => {
    modelPromise = undefined;
    throw new Error("The optional local generation model is unavailable.", { cause: error });
  });
  return modelPromise;
}

function int64(ort, values) {
  return new ort.Tensor("int64", BigInt64Array.from(values, BigInt), [1, values.length]);
}

async function infer(ort, model, question, quote) {
  const prompt = `Answer the question using the context.\nQuestion: ${question}\nContext: ${quote}`;
  const { encoder, decoder, tokenizer } = model;
  const { ids, attention_mask: attentionMask } = tokenizer.encode(prompt);
  if (ids.length > 512) throw new Error("The question and evidence exceed the local model's input limit.");

  const input = int64(ort, ids);
  const mask = int64(ort, attentionMask);
  let hidden;
  try {
    ({ last_hidden_state: hidden } = await encoder.run({ input_ids: input, attention_mask: mask }));
    const tokens = [START_TOKEN];
    for (let step = 0; step < 40; step++) {
      const output = int64(ort, tokens);
      let logits;
      try {
        ({ logits } = await decoder.run({
          input_ids: output,
          encoder_attention_mask: mask,
          encoder_hidden_states: hidden,
        }));
        const vocabularySize = logits.dims[2];
        const last = logits.data.length - vocabularySize;
        const scores = logits.data;
        let next = 0;
        for (let index = 1; index < vocabularySize; index++) {
          if (scores[last + index] > scores[last + next]) next = index;
        }
        if (next === EOS_TOKEN) {
          return tokens.length > 1
            ? tokenizer.decode(tokens.slice(1), { skip_special_tokens: true }).trim() : "";
        }
        tokens.push(next);
      } finally {
        logits?.dispose();
        output.dispose();
      }
    }
  } finally {
    hidden?.dispose();
    mask.dispose();
    input.dispose();
  }
  throw new Error("The local model did not finish its answer within the output limit.");
}

export async function generate({ question, quote } = {}) {
  if (typeof question !== "string" || typeof quote !== "string" || !question.trim() || !quote.trim()) {
    throw new Error("A question and its evidence excerpt are required.");
  }
  if (question.length > 2000 || quote.length > 1200) {
    throw new Error("The question and evidence exceed the local model's input limit.");
  }
  const ort = globalThis.ort;
  if (!ort?.InferenceSession) throw new Error("The optional local generation runtime is unavailable.");
  const model = await localModel(ort);
  const excerpt = quote.trim();
  const text = groundedSpan(await infer(ort, model, question.trim(), excerpt), excerpt);
  if (!text) throw new Error("The model did not produce an answer grounded in the evidence excerpt.");
  return { text, engine: ENGINE };
}
