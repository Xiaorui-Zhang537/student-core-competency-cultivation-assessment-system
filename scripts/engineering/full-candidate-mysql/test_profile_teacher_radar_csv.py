"""Offline checks for digest accounting and CSV reconciliation, not DB evidence."""
import contextlib
import csv
from io import StringIO
import unittest
from unittest.mock import patch

import profile_teacher_radar_csv as profile


LATEST = ("SELECT r.id,r.achievements FROM ability_reports r "
          "WHERE r.student_id=? AND (r.course_id=? OR (r.course_id IS NULL AND ...")
REPORT = ("SELECT r.id, r.dimension_scores, r.trends_analysis FROM ability_reports r "
          "WHERE r.course_id = ? ")


class RadarProfileTests(unittest.TestCase):
    def test_class_join_and_projected_id_are_not_filters(self):
        for shape, alias, name in (
                ("SELECT aa.student_id FROM ability_assessments aa WHERE ? = ?", "aa", "assessments"),
                ("SELECT AVG(g.score) AS avgRatio FROM grades g WHERE a.course_id=?", "g", "grades"),
                ("SELECT sa.x FROM student_abilities sa JOIN enrollments e ON e.student_id=sa.student_id"
                 " WHERE sa.current_score>?", "sa", "snapshots"),
                (REPORT, "r", "reports")):
            self.assertEqual(profile.family(shape), "class_" + name)
            where = f" AND {alias} . `student_id` = ? "
            self.assertEqual(profile.family(shape + where), "student_" + name)
        self.assertEqual(profile.family(LATEST), "latest")
        with self.assertRaises(ValueError):
            profile.family("SELECT r.other FROM ability_reports r WHERE r.id=?")

    def test_deltas_only_and_no_statement_disclosure(self):
        old = {"a": (LATEST, (30, 1, 200, 10))}
        new = {"a": (LATEST, (41, 2, 221, 14)),
               "b": ("SELECT private_fixture_column FROM control", (1, 2, 3, 4))}
        out = StringIO()
        with patch.object(profile.observer, "snapshot", side_effect=[old, new]), \
                patch.object(profile.observer, "observe_sql",
                             side_effect=["Bytes_sent\t400\nCom_select\t50", "Com_select\t62\nBytes_sent\t900"]), \
                contextlib.redirect_stdout(out):
            value, stats = profile.observe(object(), "test", lambda: "body-not-to-log")
        self.assertEqual(value, "body-not-to-log")
        self.assertEqual(stats["families"], {"latest": 11, "other": 1})
        self.assertEqual((stats["latest_calls"], stats["latest_hits"], stats["raw_bytes_sent"]), (11, 4, 500))
        for marker in ("private_fixture_column", "body-not-to-log", "SELECT"):
            self.assertNotIn(marker, out.getvalue())

    def test_reject_bad_accounting(self):
        for calls, hits, total in ((0, 0, 0), (1, 2, 1), (1, 0, 3), (5, 1, 2)):
            with self.assertRaises(AssertionError):
                profile.summarize({"a": (LATEST, (calls, 1, 2, hits))}, total)

    def test_csv_header_width_and_quoted_name(self):
        output = StringIO()
        writer = csv.writer(output)
        writer.writerow(["studentId", "studentName", "studentNo", "radarArea", "radarClassification"]
                        + [f"{d}_{s}" for d in profile.CODES for s in ("score", "rating", "classAvg")])
        writer.writerow([2001, profile.course_report.NAME, "code", 0, "D"] + [0, "D", 0] * 5)
        self.assertEqual(profile.parse(output.getvalue().encode())[0]["studentName"], profile.course_report.NAME)
        writer.writerow(["incomplete"])
        with self.assertRaises(AssertionError):
            profile.parse(output.getvalue().encode())


if __name__ == "__main__":
    unittest.main()
