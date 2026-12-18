import assert from "node:assert/strict";
import test from "node:test";
import { chunks, splitWords } from "./text.mjs";

test("sentence chunks preserve utterance and version numbers", () => {
  assert.deepEqual(chunks("Data uses TLS 1.3. Backups run daily."), [
    "Data uses TLS 1.3.", "Backups run daily.",
  ]);
  assert.equal(chunks(" \n  ").length, 0);
  const text = "Evidence is checked regularly. ".repeat(30).trim();
  assert.equal(chunks(text).join(" "), text);
});

test("oversized sentences split without discarding text", () => {
  const text = "This sentence contains many words ".repeat(15).trim();
  const parts = splitWords(text, 180);
  assert.equal(parts.join(" "), text);
  assert.ok(parts.every(part => part.length <= 180));
});
