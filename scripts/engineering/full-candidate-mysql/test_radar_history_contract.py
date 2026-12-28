import unittest

from report_radar_history import FRESH_WEIGHTS_SERVICE, verify_selects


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
