"""Optional local text generation with an extractive evidence check."""

from functools import lru_cache
from pathlib import Path
import re

MODEL_DIR = Path(__file__).resolve().parent / ".models" / "generator"
ENCODER = "encoder_model_quantized.onnx"
DECODER = "decoder_model_quantized.onnx"
TOKENIZER = "tokenizer.json"
ENGINE = "FLAN-T5 small (ONNX CPU)"

QUALIFIER = re.compile(
    r"\b(?:not|never|no|only|except|unless|subject to|provided that|some|may|might)\b",
    re.IGNORECASE,
)
NUMBER = re.compile(r"\b\d+(?:\.\d+)*\b")
NUMERIC_BOUND = re.compile(
    r"\b(?:within|up to|at least|at most|less than|more than|about|approximately)\s+$",
    re.IGNORECASE,
)


@lru_cache(maxsize=1)
def _load_model(directory):
    import onnxruntime as ort
    from tokenizers import Tokenizer

    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    encoder = ort.InferenceSession(
        str(directory / ENCODER), options, providers=["CPUExecutionProvider"],
    )
    decoder = ort.InferenceSession(
        str(directory / DECODER), options, providers=["CPUExecutionProvider"],
    )
    tokenizer = Tokenizer.from_file(str(directory / TOKENIZER)).compile()
    return encoder, decoder, tokenizer


def _infer(question, quote):
    import numpy as np

    encoder, decoder, tokenizer = _load_model(MODEL_DIR)
    prompt = f"Answer the question using the context.\nQuestion: {question}\nContext: {quote}"
    encoded = tokenizer.encode(prompt)
    if len(encoded.ids) > 512:
        raise ValueError("The question and evidence exceed the local model's input limit.")
    mask = np.array([encoded.attention_mask], dtype=np.int64)
    [hidden] = encoder.run(["last_hidden_state"], {
        "input_ids": np.array([encoded.ids], dtype=np.int64),
        "attention_mask": mask,
    })
    # Decoder start and EOS IDs are pinned by this checkpoint's generation_config.
    tokens = [0]
    for _ in range(40):
        [logits] = decoder.run(["logits"], {
            "encoder_attention_mask": mask,
            "encoder_hidden_states": hidden,
            "input_ids": np.array([tokens], dtype=np.int64),
        })
        next_token = int(logits[0, -1].argmax())
        if next_token == 1:
            return tokenizer.decode(tokens[1:], skip_special_tokens=True).strip()
        tokens.append(next_token)
    raise ValueError("The local model did not finish its answer within the output limit.")


def _grounded_span(generated, quote):
    candidate = re.sub(r"\s+", " ", generated).strip().strip("\"“”").rstrip(".")
    if not candidate or re.match(r"^(?:yes|no)\b", candidate, re.IGNORECASE):
        return ""
    words = [re.escape(word) for word in candidate.split()]
    pattern = r"(?<![\w.,])" + r"\s+".join(words) + r"(?!\w|[.,]\d)"
    match = re.search(pattern, quote, re.IGNORECASE)
    if not match:
        return ""
    if QUALIFIER.search(quote) and quote.strip().rstrip(".") != match.group().strip().rstrip("."):
        return ""
    if numbers := NUMBER.findall(candidate):
        if numbers != NUMBER.findall(quote):
            return ""
        if match.group()[0].isdigit() and (bound := NUMERIC_BOUND.search(quote[:match.start()])):
            return quote[bound.start():match.end()]
    return match.group()


def generate(question: str, quote: str) -> dict:
    """Generate a concise, source-grounded candidate for review."""
    question, quote = question.strip(), quote.strip()
    if not question or not quote:
        raise ValueError("A question and its evidence excerpt are required.")
    if not all((MODEL_DIR / key).is_file() for key in (ENCODER, DECODER, TOKENIZER)):
        raise ValueError("The optional local generation model is missing. Run python fetch_generator.py.")
    try:
        generated = _infer(question, quote)
    except ValueError:
        raise
    except Exception:
        raise ValueError("The local generation model could not run.") from None
    excerpt = _grounded_span(generated, quote)
    if not excerpt:
        raise ValueError("The model did not produce an answer grounded in the evidence excerpt.")
    return {"text": excerpt, "engine": ENGINE}
