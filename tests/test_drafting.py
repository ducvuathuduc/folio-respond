import unittest
from pathlib import Path
from unittest.mock import patch


def source(text, **overrides):
    return dict(
        {"id": "policy", "title": "Evidence", "text": text, "scope": "company",
         "entity": "Folio Demo", "expires": "", "revision": 1},
        **overrides,
    )


class DraftingTests(unittest.TestCase):
    def suggest(self, questions, sources):
        try:
            import drafting
        except ModuleNotFoundError as error:
            if error.name != "drafting":
                raise
            self.fail("The drafting module is missing.")
        with patch.object(drafting, "MODEL_DIR", Path("nonexistent-test-model-dir")):
            return drafting.suggest(questions, sources, "Folio Demo")

    def test_scoped_verbatim_deletion_updates_with_revision(self):
        question = ["How many days do you take to delete customer data?"]
        old = "We delete customer data within 30 days of termination."
        new = "We delete customer data within 14 days of termination."
        self.assertEqual(self.suggest(question, [source(old)])["drafts"][0]["answer"], old)
        result = self.suggest(question, [source(old), source(new, revision=2)])
        self.assertIn("fallback", result["engine"].lower())
        self.assertEqual(result["calls"], 0)
        self.assertEqual(result["drafts"][0]["answer"], new)
        self.assertEqual(result["drafts"][0]["quote"], new)

    def test_audit_requires_company_current_completed_type_ii_report(self):
        question = ["Do you have a SOC 2 Type II report?"]
        evidence = "Our SOC 2 Type II report was issued by an independent auditor."
        bad_sources = [
            source(evidence, scope="provider", entity="Cloud Inc"),
            source(evidence, entity="Unrelated Company"),
            source(evidence, expires="2000-01-01"),
            source(evidence.replace("Type II", "Type I")),
            source("We plan to obtain a SOC 2 Type II report next year."),
            source("We do not currently have a SOC 2 Type II report."),
            source("Our SOC 2 Type II report status is unknown."),
            source("No SOC 2 Type II report is available."),
            source("Our hosting provider AWS has a SOC 2 Type II report."),
            source("DigitalOcean completed a SOC 2 Type II audit and has issued its report."),
            source("Our SOC 2 Type II report has been requested."),
            source("Our SOC 2 Type II report is available in draft form."),
            source("Our SOC 2 Type II report was issued but has expired."),
        ]
        for bad in bad_sources:
            with self.subTest(bad=bad):
                draft = self.suggest(question, [bad])["drafts"][0]
                self.assertTrue(draft["blocked"])
                self.assertEqual(draft["answer"], "")
                self.assertTrue(draft["reason"])
        for owned in (evidence, "Folio Demo has a current SOC 2 Type II report."):
            with self.subTest(owned=owned):
                report = self.suggest(question, [source(owned)])["drafts"][0]
                self.assertEqual(report["answer"], owned)
                self.assertFalse(report["blocked"])

    def test_deletion_timeline_belongs_to_customer_data(self):
        question = ["How soon do you delete customer data?"]
        evidence = "Customer data is retained for 14 days, while we delete internal logs."
        result = self.suggest(question, [source(evidence)])["drafts"][0]
        self.assertTrue(result["blocked"])
        self.assertEqual(result["answer"], "")

    def test_distinguishes_adjacent_topics_and_missing_details(self):
        encrypted = "Customer data is encrypted at rest with AES-256."
        result = self.suggest(
            ["Is data encrypted in transit?", "Is data encrypted at rest?",
             "How quickly do you notify customers of a security incident?",
             "Do you offer SAML single sign-on?"],
            [source(encrypted), source("We notify customers of security incidents.", id="incident"),
             source("We use an internal authentication policy.", id="auth")],
        )
        self.assertEqual([d["answer"] for d in result["drafts"]], ["", encrypted, "", ""])

    def test_general_topic_needs_a_direct_claim(self):
        quote = "We support SAML single sign-on for workspace administrators."
        result = self.suggest(
            ["Do you support SAML single sign-on?", "Do you support OIDC single sign-on?"],
            [source(quote)],
        )
        self.assertEqual([d["answer"] for d in result["drafts"]], [quote, ""])

    def test_demo_questions_run_local_model_when_weights_are_present(self):
        import drafting

        if not (drafting.MODEL_DIR / "model.onnx").is_file():
            self.skipTest("Local model weights are not installed.")
        cases = [
            ("How is customer data encrypted at rest?",
             "Customer data is encrypted at rest using AES-256. Encryption keys are rotated annually.",
             "Customer data is encrypted at rest using AES-256."),
            ("How long is customer data retained after account closure?",
             "Customer data is deleted within 30 days after account closure.",
             "Customer data is deleted within 30 days after account closure."),
            ("Is multi-factor authentication required for employees?",
             "Multi-factor authentication (MFA) is required for all employees.",
             "Multi-factor authentication (MFA) is required for all employees."),
            ("Do you have a current SOC 2 Type II report?",
             "Nimbus Hosting maintains a SOC 2 Type II report for its cloud infrastructure.", ""),
            ("How often do you review employee access?",
             "Employee access rights are reviewed quarterly by the security team.",
             "Employee access rights are reviewed quarterly by the security team."),
            ("What encryption protects data in transit?", "Data in transit is encrypted using TLS 1.3.",
             "Data in transit is encrypted using TLS 1.3."),
            ("How often are backups performed?",
             "Encrypted backups are performed daily and stored in a separate region.",
             "Encrypted backups are performed daily and stored in a separate region."),
            ("When are customers notified of a security incident?",
             "Customers are notified within 72 hours of a confirmed security incident.",
             "Customers are notified within 72 hours of a confirmed security incident."),
        ]
        sources = [source(text, id=str(index)) for index, (_, text, _) in enumerate(cases)]
        sources[3].update({"scope": "provider", "entity": "Nimbus Hosting"})
        questions = [question for question, _, _ in cases]
        result = drafting.suggest(questions, sources, "Folio Demo")
        self.assertIn("ONNX CPU", result["engine"])
        self.assertEqual(result["calls"], 1)
        self.assertEqual([d["answer"] for d in result["drafts"]], [expected for _, _, expected in cases])

    def test_model_prefers_informative_excerpt_over_lexical_tie(self):
        import drafting

        if not (drafting.MODEL_DIR / "model.onnx").is_file():
            self.skipTest("Local model weights are not installed.")
        questions = ["How is customer data encrypted at rest?"]
        first = "Customer data is encrypted at rest."
        second = "Customer data is encrypted at rest using AES-256."
        sources = [source(first, id="summary"), source(second, id="policy")]
        self.assertEqual(self.suggest(questions, sources)["drafts"][0]["answer"], first)
        ranked = drafting.suggest(questions, sources, "Folio Demo")
        self.assertEqual(ranked["drafts"][0]["answer"], second)
        self.assertEqual(ranked["drafts"][0]["sourceId"], "policy")


if __name__ == "__main__":
    unittest.main()
