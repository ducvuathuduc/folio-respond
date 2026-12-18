from pathlib import Path
import unittest
from unittest.mock import patch


class GenerationTests(unittest.TestCase):
    def module(self):
        try:
            import generation
        except ModuleNotFoundError as error:
            if error.name != "generation":
                raise
            self.fail("The local generation module is missing.")
        return generation

    def test_missing_model_is_an_explicit_error(self):
        generation = self.module()
        with patch.object(generation, "MODEL_DIR", Path("missing-generator-fixture-dir")):
            with self.assertRaisesRegex(ValueError, "model"):
                generation.generate(
                    "How long do you retain customer data?",
                    "We delete customer data after 30 days.",
                )

    def test_rejects_unsupported_generated_text(self):
        generation = self.module()
        evidence = "Customer data is deleted within 30 days after account closure."
        for generated in ("Yes, within 30 days.", "14 days", "0 days"):
            with self.subTest(generated=generated):
                with patch.object(generation, "_infer", return_value=generated):
                    with self.assertRaisesRegex(ValueError, "grounded"):
                        generation.generate("How soon is customer data deleted?", evidence)

    def test_cpu_inference_extracts_sample_retention_and_protocol(self):
        generation = self.module()
        if not (generation.MODEL_DIR / "encoder_model_quantized.onnx").is_file():
            self.skipTest("Optional generator weights are not installed.")
        for question, quote, expected in (
            ("How long is customer data retained after account closure?",
             "Customer data is deleted within 30 days after account closure.", "within 30 days"),
            ("How long is customer data retained after account closure?",
             "Customer data is deleted within 14 days after account closure.", "within 14 days"),
            ("What encryption protects data in transit?",
             "Data in transit is encrypted using TLS 1.3.", "TLS 1.3"),
        ):
            with self.subTest(question=question):
                reply = generation.generate(question, quote)
                self.assertIn(expected, reply["text"])
                self.assertLess(len(reply["text"]), len(quote))
                self.assertIn("ONNX CPU", reply["engine"])


if __name__ == "__main__":
    unittest.main()
