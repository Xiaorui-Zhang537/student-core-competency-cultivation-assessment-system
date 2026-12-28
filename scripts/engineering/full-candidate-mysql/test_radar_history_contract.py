import unittest

from report_radar_history import FRESH_WEIGHTS_SERVICE, MERGED_GRADE_SERVICE, verify_selects, verify_merged_grade_digest


class RadarHistoryContractTest(unittest.TestCase):
    def test_historical_cache_requires_positive_reduction(self):
        for role in ("teacher", "admin"):
            verify_selects(role, 73, 53, None)
            for pair in ((73, 73), (73, 0), (73, 74)):
                with self.subTest(role=role, pair=pair), self.assertRaises(AssertionError):
                    verify_selects(role, *pair, None)

    def test_fresh_service_requires_exact_fixture_budget(self):
        for role in ("teacher", "admin"):
            verify_selects(role, 73, 73, FRESH_WEIGHTS_SERVICE)
            for pair in ((73, 53), (72, 72), (74, 74)):
                with self.subTest(role=role, pair=pair), self.assertRaises(AssertionError):
                    verify_selects(role, *pair, FRESH_WEIGHTS_SERVICE)
        with self.assertRaises(AssertionError):
            verify_selects("teacher", 73, 73, "unverified")

    def test_merged_grade_service_requires_predicted_fixture_budget(self):
        for role in ("teacher", "admin"):
            verify_selects(role, 72, 72, MERGED_GRADE_SERVICE)
            for pair in ((73, 73), (72, 53), (61, 61), (72, 71)):
                with self.subTest(role=role, pair=pair), self.assertRaises(AssertionError):
                    verify_selects(role, *pair, MERGED_GRADE_SERVICE)

    def test_merged_grade_digest_requires_one_per_roster_member(self):
        merged = "SELECT AVG(?) AS `classRatio`, AVG(?) AS `studentRatio` FROM `grades` `g` JOIN `assignments` `a`"
        legacy = "SELECT AVG(?) AS avgRatio FROM grades g JOIN assignments a"
        def row(sql, count):
            return sql, (count, 0, 0, 0)
        verify_merged_grade_digest({"g": row(merged, 11), "other": row("SELECT id FROM users", 1)})
        for sample in ({"g": row(merged, 10)}, {"g": row(merged, 12)},
                       {"g": row(merged, 11), "old": row(legacy, 1)}, {"g": row(legacy, 11)},
                       {"g": row(merged, 6), "duplicate": row(merged, 5)}):
            with self.subTest(sample=sample), self.assertRaises(AssertionError):
                verify_merged_grade_digest(sample)
