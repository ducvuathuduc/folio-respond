import assert from "node:assert/strict";
import test from "node:test";
import { draft } from "../cloud/rank.mjs";

const company = "Atlas Labs";
export const scenarios = [
  ["How is customer data encrypted at rest?", "Customer data is encrypted at rest using AES-256."],
  ["How long is customer data retained after account closure?", "Customer data is deleted within 30 days after account closure."],
  ["Is multi-factor authentication required for employees?", "Multi-factor authentication (MFA) is required for all employees."],
  ["Do you have a current SOC 2 Type II report?", "Nimbus Hosting maintains a SOC 2 Type II report for its cloud infrastructure."],
  ["How often do you review employee access?", "Employee access rights are reviewed quarterly by the security team."],
  ["What encryption protects data in transit?", "Data in transit is encrypted using TLS 1.3."],
  ["How often are backups performed?", "Encrypted backups are performed daily and stored in a separate region."],
  ["When are customers notified of a security incident?", "Customers are notified within 72 hours of a confirmed security incident."],
];
const evidence = (text, fields = {}) => ({
  id: "policy", title: "Policy", text, scope: "company", entity: company, expires: "", revision: 1,
  ...fields,
});

test("all eight demo questions retain aligned, verbatim evidence", async () => {
  const questions = scenarios.map(([question]) => question);
  const sources = scenarios.map(([, quote], index) => evidence(quote, { id: String(index) }));
  Object.assign(sources[3], { scope: "provider", entity: "Nimbus Hosting" });
  const result = await draft({ company, questions, sources });
  assert.match(result.engine, /fallback/i);
  assert.equal(result.calls, 0);
  assert.deepEqual(result.drafts.map(({ answer }) => answer), scenarios.map(([, quote], i) => i === 3 ? "" : quote));
  assert.equal(result.drafts[3].blocked, true);
  assert.equal(result.drafts[3].sourceId, "3");
});

test("a newer revision replaces the earlier deletion timeline", async () => {
  const [question, quote] = scenarios[1];
  const changed = quote.replace("30", "14");
  const result = await draft({
    company, questions: [question], sources: [evidence(quote), evidence(changed, { revision: 2 })],
  });
  assert.deepEqual(result.drafts.map(({ answer, quote }) => ({ answer, quote })), [
    { answer: changed, quote: changed },
  ]);
});

test("audit claims require dated scope and explicit company ownership", async () => {
  const audit = "Atlas Labs has a current SOC 2 Type II report.";
  const questions = [scenarios[3][0]];
  const unusable = [
    evidence("DigitalOcean completed a SOC 2 Type II audit and has issued its report."),
    evidence("We plan to obtain a SOC 2 Type II report."),
    evidence(audit.replace("Type II", "Type I")),
    evidence(audit, { expires: "2000-01-01" }),
    evidence(audit, { expires: "2029-02-30" }),
    evidence(audit, { entity: "Another Company" }),
  ];
  for (const source of unusable) {
    const { drafts } = await draft({ company, questions, sources: [source] });
    assert.equal(drafts[0].blocked, true, source.text);
    assert.equal(drafts[0].answer, "");
  }
  const { drafts } = await draft({ company, questions, sources: [evidence(audit)] });
  assert.equal(drafts[0].answer, audit);
});

test("unrelated clauses and adjacent controls do not complete a claim", async () => {
  const questions = ["How soon do you delete customer data?", "Is data encrypted in transit?"];
  const sources = [
    evidence("Customer data is retained for 14 days, while we delete internal logs."),
    evidence(scenarios[0][1], { id: "encryption" }),
  ];
  const { drafts } = await draft({ company, questions, sources });
  assert.deepEqual(drafts.map(({ blocked }) => blocked), [true, true]);
});
