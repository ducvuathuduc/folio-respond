"""Rank local evidence and draft verbatim excerpts for human review."""

from datetime import date
from functools import lru_cache
from pathlib import Path
import re

MODEL_DIR = Path(__file__).resolve().parent / ".models"
MODEL_ENGINE = "MiniLM cross-encoder (ONNX CPU)"
BATCH_SIZE = 16
PASSAGES_PER_QUESTION = 4

AUDIT = r"\bsoc[\s-]*2\b"
TYPE_II = r"\btype\s*(?:ii|2)\b"
TYPE_I = r"\btype\s*(?:i|1)\b"
AUDIT_REPORT = r"\b(?:report|audit|examination|attestation)\b"
AUDIT_COMPLETED = (
    r"\b(?:issued|received|completed|obtained|available|dated)\b|"
    r"\b(?:has|holds?|have|maintains?)\s+(?:an?\s+|the\s+|our\s+)?(?:current\s+)?soc[\s-]*2\b"
)
AUDIT_OWNER_VERB = (
    r"(?:(?:has|have)\s+)?(?:has|have|holds?|maintains?|completed|obtained|received)"
)
THIRD_PARTY_AUDIT = (
    r"\b(?:providers?|vendors?|subprocessors?|third[ -]party|aws|azure|google cloud|"
    r"data cent(?:er|re)s?)\b"
)
UNSUPPORTED = re.compile(
    r"\b(?:planned|plans?|planning|roadmap|intend(?:s|ed)?|target(?:ed|ing)?|"
    r"expected|expect(?:s|ing)?|pending|scheduled|will|unknown|unavailable|"
    r"not(?!\s+later\s+than)|never|without|no longer|in progress|"
    r"not yet|yet to|working (?:on|toward)|underway|requires? verification|"
    r"don't|doesn't|hasn't|haven't|cannot|can't)\b",
    re.IGNORECASE,
)

# Each topic pairs a question cue with the minimum patterns required in a quote.
DELETION = r"\b(?:delet\w*|eras\w*|purg\w*|retain\w*|retention)\b"
TOPICS = (
    (r"\bat rest\b", (r"\bat rest\b", r"\b(?:encrypt\w*|aes[\s-]*256)\b")),
    (r"\b(?:in transit|tls|https)\b",
     (r"\b(?:tls|https|encrypt\w*\s+in transit|in transit\s+.{0,20}encrypt\w*)\b",)),
    (DELETION, (r"\b(?:delet\w*|eras\w*|purg\w*)\b", r"\b(?:data|records?|information)\b")),
    (r"\b(?:incidents?|breach(?:es)?)\b",
     (r"\b(?:incidents?|breach(?:es)?)\b", r"\b(?:notif\w*|inform\w*|alert\w*)\b")),
    (r"\b(?:mfa|multi[\s-]*factor|2fa|two[\s-]*factor)\b",
     (r"\b(?:mfa|multi[\s-]*factor|2fa|two[\s-]*factor)\b",
      r"\b(?:requir\w*|enforc\w*|enabl\w*|mandatory|us(?:e|es|ing))\b")),
    (r"\b(?:backups?|back(?:ed)?\s+up)\b",
     (r"\b(?:backups?|back(?:ed)?\s+up|backing up)\b",)),
    (r"\b(?:access.{0,24}review\w*|review\w*.{0,24}access|recertif\w*)\b",
     (r"\baccess\b", r"\b(?:review\w*|recertif\w*)\b")),
)
CUSTOMER_DATA = r"customer\s+(?:data|records?|information)"
CUSTOMER_DELETION = (
    rf"\b(?:delet(?:e|es|ed|ing)|eras(?:e|es|ed|ing)|purg(?:e|es|ed|ing))\s+"
    rf"(?:all\s+|the\s+)?{CUSTOMER_DATA}\b|"
    rf"\b{CUSTOMER_DATA}\s+(?:is|are|gets?|must be)\s+"
    r"(?:(?:securely|permanently|automatically)\s+)*(?:deleted|erased|purged)\b"
)
ASKS_TIMING = (
    r"\b(?:how (?:many|long|soon|quickly|often|frequently)|time(?:frame|line)?|"
    r"period|frequency|schedule|cadence|when|within)\b"
)
TIMING = (
    r"\b(?:(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|thirty|ninety)"
    r"[ -]+(?:minutes?|hours?|days?|weeks?|months?|years?)|"
    r"hourly|daily|weekly|monthly|quarterly|annually|yearly|"
    r"every (?:day|week|month|quarter|year)|immediately)\b"
)
CLAIM = (
    r"\b(?:is|are|has|have|must|shall|do|does|we|our|encrypted|delet\w*|"
    r"notif\w*|require\w*|enforc\w*|review\w*|perform\w*|schedul\w*)\b"
)
SPLIT_PASSAGES = re.compile(r"\r?\n+|(?<=[.!?])\s+(?=[A-Z0-9#*-])")
NUMBER = re.compile(r"\b\d+(?:\.\d+)?\b")
GENERIC_WORDS = set(
    "about all and any are can could current currently describe does explain have how is "
    "more most often only our please provide some state that the their this what when "
    "where which who will within would you your".split()
)


def _matches(pattern, text):
    return re.search(pattern, text, re.IGNORECASE) is not None


@lru_cache(maxsize=2)
def _load_model(directory):
    import onnxruntime as ort
    from tokenizers import Tokenizer, Truncation

    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    session = ort.InferenceSession(
        str(directory / "model.onnx"), sess_options=options,
        providers=["CPUExecutionProvider"],
    )
    tokenizer = Tokenizer.from_file(str(directory / "tokenizer.json"))
    tokenizer.truncation = Truncation(max_length=512)
    return session, tokenizer.compile()


def _scores(session, tokenizer, pairs):
    import numpy as np

    encodings = tokenizer.encode_batch(pairs)
    width = max(len(encoding.ids) for encoding in encodings)
    if width > 512:
        raise ValueError("Inference pair exceeds the model context.")
    columns = {
        "input_ids": "ids",
        "attention_mask": "attention_mask",
        "token_type_ids": "type_ids",
    }
    inputs = {}
    for name, attribute in columns.items():
        batch = np.zeros((len(pairs), width), dtype=np.int64)
        for row, encoding in enumerate(encodings):
            values = getattr(encoding, attribute)
            batch[row, :len(values)] = values
        inputs[name] = batch
    scores = session.run(None, inputs)[0].reshape(-1)
    if len(scores) != len(pairs) or not np.isfinite(scores).all():
        raise ValueError("Unexpected model scores.")
    return scores.tolist()


def _source_reason(source, company, today, audit):
    if source["scope"] == "provider":
        return (
            "A provider's audit cannot substantiate the company's own audit."
            if audit else "This passage describes a provider's controls."
        )
    if source["scope"] != "company" or source["entity"].strip().casefold() != company:
        return "The evidence belongs to a different company or has an invalid scope."
    if source["expires"]:
        try:
            expiry = date.fromisoformat(source["expires"])
        except ValueError:
            return "The evidence has an invalid expiry date."
        if expiry < today:
            return "The source has expired."
    return ""


def _passage_reason(quote, audit, requirements, question, company):
    if quote.endswith("?") or UNSUPPORTED.search(quote):
        return "The passage does not establish a current control."
    if audit:
        if _matches(r"\b(?:no|missing|lacks?|requested|draft|expired|lapsed)\b", quote):
            return "The passage indicates missing, incomplete, or expired audit evidence."
        if _matches(THIRD_PARTY_AUDIT, quote):
            return "The passage refers to another entity's audit."
        named_owner = re.escape(company)
        ownership = (
            rf"^\s*(?:our\s+|{named_owner}['’]s\s+|"
            rf"(?:we|{named_owner})\s+{AUDIT_OWNER_VERB}\s+(?:(?:a|an|the|our)\s+)?)"
            rf"(?:(?:current|latest)\s+)?{AUDIT}"
        )
        if not _matches(ownership, quote.lstrip("-*# ")):
            return "The passage does not identify this company as the subject of the audit."
        for requested, other in ((TYPE_II, TYPE_I), (TYPE_I, TYPE_II)):
            if _matches(requested, question) and (
                not _matches(requested, quote) or _matches(other, quote)
            ):
                return "The passage does not establish the requested SOC 2 report type."
        if not (_matches(AUDIT_REPORT, quote) and _matches(AUDIT_COMPLETED, quote)):
            return "The passage does not identify a completed audit or an issued report."
        return ""
    if not all(_matches(pattern, quote) for pattern in requirements):
        return "The passage mentions the topic but omits a detail from the question."
    if _matches(DELETION, question) and _matches(rf"\b{CUSTOMER_DATA}\b", question):
        clauses = re.split(r"[,;]|\b(?:while|whereas|but)\b", quote, flags=re.IGNORECASE)
        timing_needed = _matches(ASKS_TIMING, question)
        if not any(
            _matches(CUSTOMER_DELETION, clause)
            and (not timing_needed or _matches(TIMING, clause))
            for clause in clauses
        ):
            return "The passage does not establish the requested deletion of customer data."
    for scope in (r"\bcustomers?\b", r"\bemployees?\b", r"\badmin(?:s|istrators?|istrative)?\b"):
        if _matches(scope, question) and not _matches(scope, quote):
            return "The passage does not specify the requested group."
    if _matches(ASKS_TIMING, question) and not _matches(TIMING, quote):
        return "The passage provides no explicit timeline or frequency."
    if not set(NUMBER.findall(question)) <= set(NUMBER.findall(quote)):
        return "The passage does not specify the requested value."
    if not (_matches(CLAIM, quote) or _matches(TIMING, quote)):
        return "The passage does not state a control."
    return ""


def _candidates(question, passages, company, today):
    audit = _matches(AUDIT, question)
    cues = [cue for cue, patterns in TOPICS if _matches(cue, question)]
    requirements = [
        pattern for cue, patterns in TOPICS if cue in cues for pattern in patterns
    ]
    if audit:
        cues = [AUDIT]
    words = set(re.findall(r"\b[a-z0-9]{3,}\b", question.lower()))
    generic_anchors = words - GENERIC_WORDS
    if not cues and len(generic_anchors) < 2:
        return [], None
    relevant = []
    for source, quote in passages:
        quote_words = set(re.findall(r"\b[a-z0-9]{3,}\b", quote.lower()))
        if cues:
            if not any(_matches(cue, quote) for cue in cues) and (
                audit or not all(_matches(pattern, quote) for pattern in requirements)
            ):
                continue
        elif not generic_anchors <= quote_words:
            continue
        reason = _source_reason(source, company, today, audit) or _passage_reason(
            quote, audit, requirements, question, company
        )
        overlap = len(words & quote_words)
        relevant.append((overlap, source["id"], quote, reason))
    relevant.sort(key=lambda item: item[0], reverse=True)
    eligible = [item for item in relevant if not item[3]][:PASSAGES_PER_QUESTION]
    return eligible, relevant[0] if relevant else None


def suggest(questions: list[str], sources: list[dict], company: str) -> dict:
    """Return one draft per question in input order and count model invocations."""
    current = {}
    for source in sources:
        if source["id"] not in current or source["revision"] >= current[source["id"]]["revision"]:
            current[source["id"]] = source
    passages = [
        (source, quote)
        for source in current.values()
        for part in SPLIT_PASSAGES.split(source["text"])
        if (quote := part.strip()) and len(quote) <= 1200
    ]
    today = date.today()
    normalized_company = company.strip().casefold()
    matches = [_candidates(question, passages, normalized_company, today) for question in questions]
    pairs = [
        (question, item[2])
        for question, (eligible, _) in zip(questions, matches)
        for item in eligible
    ]
    calls = 0
    model_scores = []
    engine = MODEL_ENGINE
    if not all((MODEL_DIR / name).is_file() for name in ("model.onnx", "tokenizer.json")):
        engine = "Lexical fallback (local model files missing)"
    elif pairs:
        try:
            session, tokenizer = _load_model(MODEL_DIR)
            for start in range(0, len(pairs), BATCH_SIZE):
                calls += 1
                model_scores.extend(_scores(session, tokenizer, pairs[start:start + BATCH_SIZE]))
        except Exception:
            engine = "Lexical fallback (local model error)"
            model_scores = []

    drafts = []
    offset = 0
    for eligible, closest in matches:
        if eligible:
            index = 0
            if model_scores:
                index = max(range(len(eligible)), key=lambda value: model_scores[offset + value])
            offset += len(eligible)
            _, source_id, quote, _ = eligible[index]
            drafts.append({"answer": quote, "sourceId": source_id, "quote": quote,
                           "reason": "Verbatim excerpt from current company evidence.",
                           "blocked": False})
        else:
            _, source_id, quote, reason = closest or (0, "", "", "No supporting passage found.")
            drafts.append({"answer": "", "sourceId": source_id, "quote": quote,
                           "reason": reason, "blocked": True})
    return {"engine": engine, "calls": calls, "drafts": drafts}
