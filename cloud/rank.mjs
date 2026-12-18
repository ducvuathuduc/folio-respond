// Guard eligible evidence before allowing MiniLM to rank it. The matching
// rules mirror the loopback service in drafting.py.
const engineName = "MiniLM cross-encoder (ONNX WASM)";
const batchSize = 16;
const passagesPerQuestion = 4;
const audit = /\bsoc[\s-]*2\b/i;
const auditReport = /\b(?:report|audit|examination|attestation)\b/i;
const auditCompleted = /\b(?:issued|received|completed|obtained|available|dated)\b|\b(?:has|holds?|have|maintains?)\s+(?:an?\s+|the\s+|our\s+)?(?:current\s+)?soc[\s-]*2\b/i;
const thirdPartyAudit = /\b(?:providers?|vendors?|subprocessors?|third[ -]party|aws|azure|google cloud|data cent(?:er|re)s?)\b/i;
const auditTypes = [/\btype\s*(?:i|1)\b/i, /\btype\s*(?:ii|2)\b/i];
const unsupported = /\b(?:planned|plans?|planning|roadmap|intend(?:s|ed)?|target(?:ed|ing)?|expected|expect(?:s|ing)?|pending|scheduled|will|unknown|unavailable|not(?!\s+later\s+than)|never|without|no longer|in progress|not yet|yet to|working (?:on|toward)|underway|requires? verification|don't|doesn't|hasn't|haven't|cannot|can't)\b/i;
const deletion = /\b(?:delet\w*|eras\w*|purg\w*|retain\w*|retention)\b/i;
const customerData = /\bcustomer\s+(?:data|records?|information)\b/i;
const customerDeletion = /\b(?:delet(?:e|es|ed|ing)|eras(?:e|es|ed|ing)|purg(?:e|es|ed|ing))\s+(?:all\s+|the\s+)?customer\s+(?:data|records?|information)\b|\bcustomer\s+(?:data|records?|information)\s+(?:is|are|gets?|must be)\s+(?:(?:securely|permanently|automatically)\s+)*(?:deleted|erased|purged)\b/i;
const asksTiming = /\b(?:how (?:many|long|soon|quickly|often|frequently)|time(?:frame|line)?|period|frequency|schedule|cadence|when|within)\b/i;
const timing = /\b(?:(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|thirty|ninety)[ -]+(?:minutes?|hours?|days?|weeks?|months?|years?)|hourly|daily|weekly|monthly|quarterly|annually|yearly|every (?:day|week|month|quarter|year)|immediately)\b/i;
const claim = /\b(?:is|are|has|have|must|shall|do|does|we|our|encrypted|delet\w*|notif\w*|require\w*|enforc\w*|review\w*|perform\w*|schedul\w*)\b/i;
const scopes = [/\bcustomers?\b/i, /\bemployees?\b/i, /\badmin(?:s|istrators?|istrative)?\b/i];
const number = /\b\d+(?:\.\d+)?\b/g;
const genericWords = new Set((
  "about all and any are can could current currently describe does explain have how is " +
  "more most often only our please provide some state that the their this what when " +
  "where which who will within would you your"
).split(" "));
const topics = [
  [/\bat rest\b/i, /\bat rest\b/i, /\b(?:encrypt\w*|aes[\s-]*256)\b/i],
  [/\b(?:in transit|tls|https)\b/i, /\b(?:tls|https|encrypt\w*\s+in transit|in transit\s+.{0,20}encrypt\w*)\b/i],
  [deletion, /\b(?:delet\w*|eras\w*|purg\w*)\b/i, /\b(?:data|records?|information)\b/i],
  [/\b(?:incidents?|breach(?:es)?)\b/i, /\b(?:incidents?|breach(?:es)?)\b/i, /\b(?:notif\w*|inform\w*|alert\w*)\b/i],
  [/\b(?:mfa|multi[\s-]*factor|2fa|two[\s-]*factor)\b/i,
    /\b(?:mfa|multi[\s-]*factor|2fa|two[\s-]*factor)\b/i, /\b(?:requir\w*|enforc\w*|enabl\w*|mandatory|us(?:e|es|ing))\b/i],
  [/\b(?:backups?|back(?:ed)?\s+up)\b/i, /\b(?:backups?|back(?:ed)?\s+up|backing up)\b/i],
  [/\b(?:access.{0,24}review\w*|review\w*.{0,24}access|recertif\w*)\b/i, /\baccess\b/i, /\b(?:review\w*|recertif\w*)\b/i],
];

function localDate() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part, index) => String(part).padStart(index ? 2 : 4, "0")).join("-");
}

function sourceReason(source, company, today, auditAsked) {
  if (source.scope === "provider") {
    return auditAsked ? "A provider's audit cannot substantiate the company's own audit."
      : "This passage describes a provider's controls.";
  }
  if (source.scope !== "company" || source.entity.trim().toLowerCase() !== company) {
    return "The evidence belongs to a different company or has an invalid scope.";
  }
  if (source.expires) {
    const parsed = new Date(source.expires + "T00:00:00Z");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(source.expires) || !Number.isFinite(+parsed) ||
      !parsed.toISOString().startsWith(source.expires + "T")) {
      return "The evidence has an invalid expiry date.";
    }
    if (source.expires < today) return "The source has expired.";
  }
  return "";
}

function auditOwner(company) {
  const name = company.replace(/[.*+?^$\\\${}()|[\]\\]/g, "\\$&");
  const verb = "(?:(?:has|have)\\s+)?(?:has|have|holds?|maintains?|completed|obtained|received)";
  return new RegExp(
    "^\\s*(?:our\\s+|" + name + "['’]s\\s+|(?:we|" + name + ")\\s+" + verb +
      "\\s+(?:(?:a|an|the|our)\\s+)?)(?:(?:current|latest)\\s+)?" + audit.source,
    "i",
  );
}

function passageReason(quote, question, requirements, auditAsked, ownership) {
  if (quote.endsWith("?") || unsupported.test(quote)) {
    return "The passage does not establish a current control.";
  }
  if (auditAsked) {
    if (/\b(?:no|missing|lacks?|requested|draft|expired|lapsed)\b/i.test(quote)) {
      return "The passage indicates missing, incomplete, or expired audit evidence.";
    }
    if (thirdPartyAudit.test(quote)) return "The passage refers to another entity's audit.";
    if (!ownership.test(quote.replace(/^[-*# ]+/, ""))) {
      return "The passage does not identify this company as the subject of the audit.";
    }
    if (auditTypes.some((type, index) =>
      type.test(question) && (!type.test(quote) || auditTypes[1 - index].test(quote)))) {
      return "The passage does not establish the requested SOC 2 report type.";
    }
    if (!auditReport.test(quote) || !auditCompleted.test(quote)) {
      return "The passage does not identify a completed audit or an issued report.";
    }
    return "";
  }
  if (!requirements.every(pattern => pattern.test(quote))) {
    return "The passage mentions the topic but omits a detail from the question.";
  }
  const timingNeeded = asksTiming.test(question);
  if (deletion.test(question) && customerData.test(question)) {
    const clauses = quote.split(/[,;]|\b(?:while|whereas|but)\b/i);
    if (!clauses.some(clause => customerDeletion.test(clause) && (!timingNeeded || timing.test(clause)))) {
      return "The passage does not establish the requested deletion of customer data.";
    }
  }
  if (scopes.some(scope => scope.test(question) && !scope.test(quote))) {
    return "The passage does not specify the requested group.";
  }
  if (timingNeeded && !timing.test(quote)) return "The passage provides no explicit timeline or frequency.";
  const numericValues = new Set(quote.match(number) ?? []);
  if ((question.match(number) ?? []).some(value => !numericValues.has(value))) {
    return "The passage does not specify the requested value.";
  }
  if (!claim.test(quote) && !timing.test(quote)) return "The passage does not state a control.";
  return "";
}

function keywords(text) {
  return new Set(text.toLowerCase().match(/\b[a-z0-9]{3,}\b/g) ?? []);
}

function candidates(question, passages, company, today, ownership) {
  const auditAsked = audit.test(question);
  const questionTopics = topics.filter(([cue]) => cue.test(question));
  const cues = auditAsked ? [audit] : questionTopics.map(([cue]) => cue);
  const requirements = questionTopics.flatMap(([, ...patterns]) => patterns);
  const words = [...keywords(question)];
  const anchors = words.filter(word => !genericWords.has(word));
  const relevant = [];
  if (!cues.length && anchors.length < 2) return { eligible: [], closest: null };
  for (const { source, quote, words: quoteWords } of passages) {
    if (cues.length) {
      if (!cues.some(cue => cue.test(quote)) &&
        (auditAsked || !requirements.every(pattern => pattern.test(quote)))) continue;
    } else if (!anchors.every(word => quoteWords.has(word))) continue;
    const reason = sourceReason(source, company, today, auditAsked) ||
      passageReason(quote, question, requirements, auditAsked, ownership);
    const overlap = words.filter(word => quoteWords.has(word)).length;
    relevant.push({ overlap, sourceId: source.id, quote, reason });
  }
  relevant.sort((first, second) => second.overlap - first.overlap);
  return {
    eligible: relevant.filter(passage => !passage.reason).slice(0, passagesPerQuestion),
    closest: relevant[0] ?? null,
  };
}

// This checkpoint uses uncased BERT WordPiece with two input segments.
function pieces(text, vocab) {
  const ids = [];
  const sections = text.split(/(\[(?:PAD|UNK|CLS|SEP|MASK)\])/g);
  for (const [index, section] of sections.entries()) {
    if (index % 2) {
      ids.push(vocab[section]);
      continue;
    }
    const normalized = section.toLowerCase().normalize("NFD").replace(/\p{Mn}/gu, "")
      .replace(/[\t\n\r]/g, " ").replace(/[\p{Cc}\p{Cf}\uFFFD]/gu, "");
    const words = normalized.match(/[\p{Script=Han}\p{P}!-/:-@[-\x60{-~]|[^\s\p{Script=Han}\p{P}!-/:-@[-\x60{-~]+/gu) ?? [];
    for (const word of words) {
      const characters = Array.from(word);
      const wordIds = [];
      if (characters.length > 100) {
        ids.push(vocab["[UNK]"]);
        continue;
      }
      let start = 0;
      while (start < characters.length) {
        let end = characters.length;
        const prefix = start ? "##" : "";
        while (end > start) {
          const piece = prefix + characters.slice(start, end).join("");
          if (Object.hasOwn(vocab, piece)) {
            wordIds.push(vocab[piece]);
            break;
          }
          end--;
        }
        if (end === start) break;
        start = end;
      }
      ids.push(...(start === characters.length ? wordIds : [vocab["[UNK]"]]));
    }
  }
  return ids;
}

function encodePair(question, quote, vocab) {
  const first = pieces(question, vocab);
  const second = pieces(quote, vocab);
  while (first.length + second.length > 509) {
    (first.length >= second.length ? first : second).pop();
  }
  const separator = vocab["[SEP]"];
  return {
    ids: [vocab["[CLS]"], ...first, separator, ...second, separator],
    firstLength: first.length + 2,
  };
}

let modelPromise;
function loadModel() {
  if (!modelPromise) {
    modelPromise = (async () => {
      const { weights } = await import("./weights.mjs");
      const [model, tokenizer] = await Promise.all([weights("ranker"), weights("tokenizer")]);
      const { model: { vocab, type } } = JSON.parse(new TextDecoder().decode(tokenizer));
      if (type !== "WordPiece" || !["[CLS]", "[SEP]", "[PAD]", "[UNK]"].every(token =>
        Number.isInteger(vocab[token]))) throw new Error("Unexpected tokenizer.");
      const ort = globalThis.ort;
      const session = await ort.InferenceSession.create(model, { executionProviders: ["wasm"] });
      return { ort, session, vocab };
    })().catch(error => {
      modelPromise = null;
      throw error;
    });
  }
  return modelPromise;
}

async function scores({ ort, session, vocab }, pairs, onRun) {
  const items = pairs.map(([question, quote]) => encodePair(question, quote, vocab));
  const dims = [items.length, Math.max(...items.map(({ ids }) => ids.length))];
  const ids = new BigInt64Array(dims[0] * dims[1]).fill(BigInt(vocab["[PAD]"]));
  const mask = new BigInt64Array(ids.length);
  const types = new BigInt64Array(ids.length);
  for (const [row, item] of items.entries()) {
    const offset = row * dims[1];
    for (const [column, id] of item.ids.entries()) {
      ids[offset + column] = BigInt(id);
      mask[offset + column] = 1n;
      if (column >= item.firstLength) types[offset + column] = 1n;
    }
  }
  const feeds = {
    input_ids: new ort.Tensor("int64", ids, dims),
    attention_mask: new ort.Tensor("int64", mask, dims),
    token_type_ids: new ort.Tensor("int64", types, dims),
  };
  onRun();
  const output = await session.run(feeds);
  const values = output[session.outputNames[0]].data;
  if (values.length !== pairs.length || !values.every(Number.isFinite)) {
    throw new Error("Unexpected model scores.");
  }
  return values;
}

export async function draft({ questions, sources, company }) {
  const current = new Map();
  for (const source of sources) {
    if (!current.has(source.id) || source.revision >= current.get(source.id).revision) {
      current.set(source.id, source);
    }
  }
  const passages = [];
  for (const source of current.values()) {
    for (const part of source.text.split(/\r?\n+|(?<=[.!?])\s+(?=[A-Z0-9#*-])/)) {
      const quote = part.trim();
      if (quote && quote.length <= 1200) passages.push({ source, quote, words: keywords(quote) });
    }
  }
  const today = localDate();
  const normalizedCompany = company.trim().toLowerCase();
  const ownership = auditOwner(normalizedCompany);
  const matches = questions.map(question => candidates(question, passages, normalizedCompany, today, ownership));
  const pairs = matches.flatMap(({ eligible }, index) =>
    eligible.map(({ quote }) => [questions[index], quote]));
  let engine = engineName;
  let calls = 0;
  let modelScores = [];
  if (!globalThis.ort) {
    engine = "Lexical fallback (browser model runtime unavailable)";
  } else if (pairs.length) {
    try {
      const model = await loadModel();
      for (let start = 0; start < pairs.length; start += batchSize) {
        const batch = pairs.slice(start, start + batchSize);
        modelScores.push(...await scores(model, batch, () => { calls++; }));
      }
    } catch {
      engine = "Lexical fallback (browser model could not run)";
      modelScores = [];
    }
  }
  let offset = 0;
  const drafts = matches.map(({ eligible, closest }) => {
    if (!eligible.length) {
      return {
        answer: "", sourceId: closest?.sourceId ?? "", quote: closest?.quote ?? "",
        reason: closest?.reason || "No supporting passage found.", blocked: true,
      };
    }
    let best = 0;
    for (let index = 1; index < eligible.length && modelScores.length; index++) {
      if (modelScores[offset + index] > modelScores[offset + best]) best = index;
    }
    offset += eligible.length;
    const { sourceId, quote } = eligible[best];
    return { answer: quote, sourceId, quote, reason: "Verbatim excerpt from current company evidence.", blocked: false };
  });
  return { engine, calls, drafts };
}
