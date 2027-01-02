import contextlib
import csv
import io
import json
import unittest
from unittest.mock import patch

import profile_large_teacher_radar_csv as large


class FixtureLog:
    def __init__(self):
        self.sql_calls = []

    def sql(self, statement):
        self.sql_calls.append(statement.decode())


class RadarLargeProfileTest(unittest.TestCase):
    def test_one_export_sums_only_digest_deltas_and_redacts_content(self):
        shape = "SELECT aa.student_id FROM ability_assessments aa WHERE aa.course_id=?"
        old = {"a": (shape, (100, 700, 800, 900))}
        new = {"a": (shape, (102, 710, 820, 903)),
               "b": (shape + " AND aa.id=?", (3, 40, 50, 6)),
               "c": ("SELECT private_fixture_column FROM control", (1, 7, 8, 9))}
        output = io.StringIO()
        with patch.object(large.observer, "snapshot", side_effect=[old, new]), \
                patch.object(large.radar, "counters", side_effect=[(30, 200), (37, 650)]), \
                patch.object(large.radar, "download", return_value=b"private-csv") as download, \
                contextlib.redirect_stdout(output):
            self.assertEqual(large.observe_export(object(), "private-token", "fixture"), (b"private-csv", set()))
        download.assert_called_once_with("private-token", "all")
        raw = output.getvalue()
        for marker in ("private", "SELECT", "ability_assessments"):
            self.assertNotIn(marker, raw)
        stats = json.loads(raw.removeprefix("TEACHER_RADAR_PROFILE="))
        self.assertEqual((stats["com_select"], stats["schema_selects"], stats["raw_bytes_sent"]), (7, 6, 450))
        self.assertEqual(stats["families"], {"class_assessments": 5, "other": 1})
        self.assertEqual(stats["family_costs"], {
            "class_assessments": {"sum_timer_wait_ps": 50, "rows_examined": 70, "rows_sent": 9},
            "other": {"sum_timer_wait_ps": 7, "rows_examined": 8, "rows_sent": 9},
        })

    def test_grade_plan_counts_are_separate_from_estimates_and_redacted(self):
        rows = ("1\tSIMPLE\ta\tNULL\tref\tprivate\tidx_course_id\t8\tconst\t1\t100.00\tUsing index\n"
                "1\tSIMPLE\tg\tNULL\tALL\tprivate\tNULL\tNULL\tNULL\t108\t12.00\tprivate")
        shape = large.GRADE_AVG.decode()
        self.assertEqual(large.radar.family(shape), "class_grades")
        old = {"grade": (shape, (5, 100, 700, 5))}
        new = {"grade": (shape, (6, 140, 855, 6))}
        out = io.StringIO()
        with patch.object(large.observer, "snapshot", side_effect=[old, new]), \
                patch.object(FixtureLog, "sql", side_effect=["0.771234", rows, "153\t153\t154"]), \
                contextlib.redirect_stdout(out):
            self.assertEqual(large.grade_probe(FixtureLog(), 200, "grade", 0), "0.771234")
        raw = out.getvalue()
        for marker in ("SELECT", "private", "idx_course_id", "0.771234"):
            self.assertNotIn(marker, raw)
        stats = json.loads(raw.removeprefix("RADAR_GRADE_PLAN="))
        self.assertEqual((stats["contributing"], stats["replay_rows_examined"]), (153, 155))
        self.assertEqual(stats["explain"][1]["estimated_rows_per_scan"], 108)
        self.assertEqual(stats["explain"][0]["index_role"], "course")
        with patch.object(large.observer, "snapshot", side_effect=[old, new]), \
                self.assertRaisesRegex(AssertionError, "digest"):
            large.grade_probe(FixtureLog(), 200, "unrelated", 0)
        with self.assertRaises(AssertionError):
            large.grade_operators("private unrecognised plan")

    def test_fixture_crosses_chunk_boundary_without_duplicate_users(self):
        db = FixtureLog()
        large.extend_fixture(db, 501)
        inserts = [sql.split(";")[0] for sql in db.sql_calls if sql.startswith("INSERT INTO users")]
        self.assertEqual(len(inserts), 5)
        for sid in range(2012, 2502):
            self.assertEqual(sum(f"({sid}," in sql for sql in inserts), 1)
        self.assertNotIn("(2502,", "".join(inserts))
        self.assertIn("(7,2016,'completed')", db.sql_calls[0])
        self.assertTrue(db.sql_calls[-1].endswith("count=501 WHERE id=7;"))
        with self.assertRaises(AssertionError):
            large.extend_fixture(db, 502)

    def test_checks_ordered_identity_scores_and_class_average(self):
        dims = large.radar.CODES
        items = [{"studentId": sid, "studentName": f'合成, "{sid}"', "studentNo": str(sid),
                  "radarClassification": "D", "radarArea": 0.0,
                  "dimensionScores": dict.fromkeys(dims, 0)} for sid in (2001, 2002)]
        arr = [[i["studentId"], i["studentName"], i["studentNo"], 0, "D"] + [0, "D", 75] * len(dims) for i in items]
        def render(data):
            out = io.StringIO(newline="")
            writer = csv.writer(out)
            writer.writerow(["studentId", "studentName", "studentNo", "radarArea", "radarClassification"] + [
                f"{d}_{key}" for d in dims for key in ("score", "rating", "classAvg")
            ])
            writer.writerows(data)
            return out.getvalue().encode()
        rank = {"items": items, "total": 2}
        self.assertRegex(large.reconcile(rank, render(arr), 2), r"^[0-9a-f]{64}$")
        with self.assertRaises(AssertionError):
            large.reconcile(rank, render(arr[::-1]), 2)
        arr[1][-1] = 80
        with self.assertRaises(AssertionError):
            large.reconcile(rank, render(arr), 2)
