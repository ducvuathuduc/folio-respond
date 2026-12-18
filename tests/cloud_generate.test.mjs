import assert from "node:assert/strict";
import test from "node:test";
import { generate, groundedSpan } from "../cloud/generate.mjs";

test("preserves the exact contiguous source and its numeric bound", () => {
  const quote = "Customer data is deleted within\n14 days after account closure.";
  assert.equal(groundedSpan("14 days.", quote), "within\n14 days");
  assert.equal(groundedSpan("tls 1.3", "Data in transit is encrypted using TLS 1.3."), "TLS 1.3");
});

test("rejects dropped conditions, false claims, and partial numbers", () => {
  for (const [generated, quote] of [
    ["Yes, within 30 days.", "Customer data is deleted within 30 days."],
    ["14 days", "Customer data is deleted within 30 days."],
    ["0 days", "Customer data is deleted within 30 days."],
    ["TLS 1", "Data is encrypted using TLS 1.3."],
    ["14 days", "Customer data is deleted within 14 days unless an extension applies."],
    ["14 days", "Customer data is deleted within 14 days and backups within 30 days."],
    ["encrypted backups", "Backups are encrypted."],
    ["encrypted", "Customer data is not encrypted."],
  ]) {
    assert.equal(groundedSpan(generated, quote), "", generated);
  }
});

test("validates input before loading the runtime", async () => {
  await assert.rejects(generate({ question: "", quote: "a quote" }), /question and.*evidence/);
  await assert.rejects(generate({ question: "how?", quote: "a".repeat(1201) }), /input limit/);
  await assert.rejects(generate({ question: "how?", quote: "a quote" }), /unavailable/);
});
