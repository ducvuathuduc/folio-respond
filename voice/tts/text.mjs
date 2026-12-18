export function splitWords(text, limit) {
  const parts = [];
  let part = "";
  for (const word of text.split(/\s+/u)) {
    if (word.length > limit) {
      if (part) parts.push(part);
      const letters = Array.from(word);
      for (let start = 0; start < letters.length; start += limit) {
        parts.push(letters.slice(start, start + limit).join(""));
      }
      part = "";
    } else if (part && part.length + 1 + word.length > limit) {
      parts.push(part);
      part = word;
    } else {
      part = part ? `${part} ${word}` : word;
    }
  }
  if (part) parts.push(part);
  return parts;
}

export function chunks(text) {
  const sentences = new Intl.Segmenter("en-US", { granularity: "sentence" });
  return Array.from(sentences.segment(text), ({ segment }) => segment.trim())
    .filter(Boolean).flatMap(sentence => splitWords(sentence, 220));
}
