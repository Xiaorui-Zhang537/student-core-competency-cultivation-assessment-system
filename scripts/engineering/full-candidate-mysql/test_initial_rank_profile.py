import contextlib
import io
import json
import unittest
from unittest.mock import patch

import profile_teacher_initial_rank as profile


class InitialRankProfileTest(unittest.TestCase):
    def test_counter_probe_is_observed_once_per_bracket(self):
        items = [{"studentId": i} for i in range(2001, 2021)]
        sql = 0

        def count(_db):
            nonlocal sql
            sql += 1
            return sql

        def read(route, token):
            nonlocal sql
            self.assertEqual(token, "fixture-only")
            size = 10 if "&size=10&" in route else 1000
            sql += 1017
            return 200, json.dumps({"code": 200, "data": {
                "total": 20, "items": items[:size],
                "averageProgress": 0, "averageGrade": 0, "activeStudents": 0, "passRate": 0
            }}).encode()

        log = io.StringIO()
        with patch.object(profile.journey, "login", return_value="fixture-only"), \
                patch.object(profile.journey, "call", side_effect=read), \
                patch.object(profile.journey, "BASE", None), \
                patch.object(profile.report_scale, "select_count", side_effect=count), contextlib.redirect_stdout(log):
            profile.measure(12345, object(), 20)
        summary = json.loads(log.getvalue().splitlines()[0].split("=", 1)[1])
        self.assertEqual(summary["empty_bracket_selects"], 1)
        self.assertEqual(summary["individual_selects"], {"size10": 1018, "size1000": 1018})
        self.assertEqual(summary["median"]["before"]["selects"], 2035)
        self.assertEqual(summary["median"]["after"]["selects"], 1018)
        self.assertEqual(len(summary["samples"]["after"]), 8)


if __name__ == "__main__":
    unittest.main()
