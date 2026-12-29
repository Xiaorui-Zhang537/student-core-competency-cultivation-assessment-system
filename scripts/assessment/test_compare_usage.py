import unittest

from compare_usage import compare_usage


def sample(case="A", thinking=True):
    return {"case": case, "usage": {
        "snapshot": "test", "thinkingRequested": thinking,
        "priceVersion": "v1", "promptVersion": "v1",
        "complete": True, "estimatedCny": 0.06,
        "runs": [{"index": 1, "estimatedCny": 0.02, "status": "ESTIMATED"},
                 {"index": 2, "estimatedCny": 0.04, "status": "ESTIMATED"}]}}


class UsageTest(unittest.TestCase):
    def test_all_rounds_count(self):
        rows = compare_usage([sample(), sample(thinking=False)])
        self.assertEqual([r["per_1000_cny"] for r in rows], ["60.00", "60.00"])
        self.assertEqual(rows[0]["runs"], 2)

    def test_no_free_missing_measurements(self):
        row = sample()
        row["usage"]["complete"] = False
        self.assertIsNone(compare_usage([row])[0]["per_1000_cny"])

    def test_reject_unmatched_cases_and_duplicates(self):
        for rows in [[sample(), sample()], [sample(), sample("B", False)]]:
            with self.assertRaises(ValueError):
                compare_usage(rows)

    def test_reject_changed_prompt_and_partial_totals(self):
        other = sample("B")
        other["usage"]["promptVersion"] = "v2"
        with self.assertRaises(ValueError):
            compare_usage([sample(), other])
        other["usage"]["estimatedCny"] = 0.02
        with self.assertRaises(ValueError):
            compare_usage([other])
