import csv
import io
import unittest

import profile_large_teacher_radar_csv as large


class FixtureLog:
    def __init__(self):
        self.sql_calls = []

    def sql(self, statement):
        self.sql_calls.append(statement.decode())


class RadarLargeProfileTest(unittest.TestCase):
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
