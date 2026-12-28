import unittest

from report_radar_history import (
    FRESH_WEIGHTS_SERVICE, MERGED_GRADE_SERVICE, PUBLISHED_REPORT_SERVICE, SOURCE_SCOPED_SERVICE,
    verify_merged_grade_digest, verify_published_report_digest, verify_selects, verify_source_scoped_digest,
)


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

    def test_published_report_gate(self):
        stmt = "SELECT r.id, r.student_id, r.dimension_scores FROM `ability_reports` r WHERE r.is_published=?"
        row = lambda count: (stmt, (count, 0, 0, 0))
        verify_published_report_digest({"a":row(1)})
        for bad in ({}, {"a":row(11)}, {"a":row(1), "b":row(1)},
                    {"a":row(1), "c":("SELECT id FROM student_abilities WHERE student_id=?", (1,0,0,0))}):
            with self.assertRaises(AssertionError):
                verify_published_report_digest(bad)
        for role in ("teacher", "admin"):
            verify_selects(role, 38, 38, PUBLISHED_REPORT_SERVICE)
            for pair in ((37,37), (39,39), (38,37), (0,0), (72,72), (50,49)):
                with self.subTest(role=role, pair=pair), self.assertRaises(AssertionError):
                    verify_selects(role, *pair, PUBLISHED_REPORT_SERVICE)

    def test_source_scoped_service_requires_equal_and_reduced_until_ci_pin(self):
        for role in ("teacher", "admin"):
            verify_selects(role, 37, 37, SOURCE_SCOPED_SERVICE)  # allowed upper edge, not a measurement
            for pair in ((38, 38), (39, 39), (37, 36), (0, 0), (-1, -1)):
                with self.subTest(role=role, pair=pair), self.assertRaises(AssertionError):
                    verify_selects(role, *pair, SOURCE_SCOPED_SERVICE)

    def test_source_scoped_digest_single_shared_shape(self):
        stmt = ("SELECT aa.id AS assessmentId FROM `ability_assessments` aa "
                "LEFT JOIN grades g ON aa.assessment_type = ? AND g.student_id=aa.student_id AND g.deleted=? AND g.status=? "
                "LEFT JOIN submissions s ON aa.assessment_type = ? AND s.student_id=aa.student_id AND s.submitted_at IS NOT NULL "
                "JOIN assignments a ON a.id = CASE `aa` . `assessment_type` "
                "WHEN ? THEN aa.related_id WHEN ? THEN g.assignment_id WHEN ? THEN s.assignment_id END")
        def row(sql, n=1):
            return sql, (n, 0, 0, 0)
        self.assertEqual(verify_source_scoped_digest({"good": row(stmt), "unrelated": row("SELECT id FROM courses")}), "good")
        for bad in ({}, {"a":row(stmt, 2)}, {"a":row(stmt), "b":row(stmt)},
                    {"a":row(stmt.replace("assessmentId", "oldId"))},
                    {"a":row(stmt.replace("CASE `aa` . `assessment_type`", "CASE +?"))},
                    {"a":row(stmt.replace("JOIN submissions", "JOIN legacy"))},
                    {"a":row(stmt + " WHERE aa . student_id=?")},
                    {"a":row(stmt.replace("s.submitted_at", "s.created_at"))},
                    {"a":row(stmt), "extra":row("SELECT score FROM ability_assessments WHERE student_id=?")}):
            with self.subTest(bad=bad), self.assertRaises(AssertionError):
                verify_source_scoped_digest(bad)
