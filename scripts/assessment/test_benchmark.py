"""Synthetic contract tests. These cases do not measure model quality."""
import json
import unittest

from benchmark import compare, final_answer, quadratic_kappa


def completion(content, finish="stop", **extra):
    return {"choices": [{"finish_reason": finish,
                         "message": {"content": content, **extra}}]}


def record(arm="standard", case="a", **changes):
    row = dict(case=case, arm=arm, rubric="literacy-0-4",
               gold={"verification": 3, "revision": None},
               scores={"verification": 3, "revision": None},
               cost_cny=0.01, elapsed_ms=2000, review_seconds=12,
               citations=1, supported=1, complete=True, accepted=True, actionable=True)
    return {**row, **changes}


class AnswerContract(unittest.TestCase):
    def test_final_only(self):
        self.assertEqual(final_answer(completion('{"score": 3}', reasoning_content="ignored")), {"score": 3})

    def test_missing_final(self):
        with self.assertRaises(ValueError):
            final_answer(completion("", reasoning_content='{"score": 5}'))

    def test_length_limit(self):
        with self.assertRaises(ValueError):
            final_answer(completion('{"score": 5}', "length"))

    def test_bad_json(self):
        with self.assertRaises(json.JSONDecodeError):
            final_answer(completion("incomplete"))

    def test_refusal(self):
        with self.assertRaises(ValueError):
            final_answer(completion('{"score": 3}', refusal="blocked"))

    def test_multiple_answers(self):
        with self.assertRaises(ValueError):
            final_answer({"choices": completion('{"score": 2}')["choices"] * 2})

    def test_empty_report(self):
        with self.assertRaises(ValueError):
            final_answer(completion("{}"))


class Comparison(unittest.TestCase):
    def test_agreement(self):
        self.assertEqual(quadratic_kappa([(1, 1), (4, 4)]), 1)
        self.assertEqual(quadratic_kappa([(1, 4), (4, 1)]), -1)

    def test_constant_labels_not_perfect_evidence(self):
        self.assertIsNone(quadratic_kappa([(2, 2), (2, 2)]))

    def test_missing_vs_zero(self):
        metrics = compare([record(), record("thinking", scores={"verification": 0, "revision": 0})])
        items = metrics["thinking"]["items"]
        self.assertEqual(items["verification"]["mae"], 3)
        self.assertEqual(items["revision"]["false_scores"], 1)
        self.assertIsNone(items["revision"]["mae"])

    def test_failure_keeps_cost_and_denominator(self):
        failure = record("thinking", "b", complete=False, accepted=False, actionable=False,
                         scores={"verification": None, "revision": None}, citations=0, supported=0)
        m = compare([record(), record(case="b"), record("thinking"), failure])["thinking"]
        self.assertEqual(m["complete_rate"], 0.5)
        self.assertEqual(m["items"]["verification"]["score_coverage"], 0.5)
        self.assertEqual(m["cny_per_accepted_report"], 0.02)

    def test_unpaired(self):
        with self.assertRaises(ValueError):
            compare([record(), record("thinking", "b")])

    def test_duplicate(self):
        with self.assertRaises(ValueError):
            compare([record(), record(), record("thinking")])

    def test_wrong_label(self):
        with self.assertRaises(ValueError):
            compare([record(), record("thinking", gold={"verification": 4, "revision": None})])

    def test_different_rubrics(self):
        with self.assertRaises(ValueError):
            compare([record(), record("thinking", rubric="essay-1-5")])

    def test_out_of_range(self):
        with self.assertRaises(ValueError):
            compare([record(), record("thinking", scores={"verification": 5, "revision": None})])

    def test_nonfinite_charge(self):
        with self.assertRaises(ValueError):
            compare([record(), record("thinking", cost_cny=float("nan"))])

    def test_partial_result_not_accepted(self):
        with self.assertRaises(ValueError):
            compare([record(), record("thinking", complete=False)])

    def test_unsupported_score(self):
        with self.assertRaises(ValueError):
            compare([record(), record("thinking", supported=0)])

    def test_no_accepted_cost(self):
        m = compare([record(), record("thinking", accepted=False)])["thinking"]
        self.assertIsNone(m["cny_per_accepted_report"])


if __name__ == "__main__":
    unittest.main()
