import unittest

from report_radar_history import (
    FRESH_WEIGHTS_SERVICE, MERGED_GRADE_SERVICE, PUBLISHED_REPORT_SERVICE, SOURCE_SCOPED_SERVICE, COMPARE_REUSE_SERVICE, SOURCE_SCOPED_DIGEST,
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

    def test_source_scoped_service_pins_measured_cold_and_warm(self):
        for service in (SOURCE_SCOPED_SERVICE, COMPARE_REUSE_SERVICE):
            for role in ("teacher", "admin"):
                verify_selects(role, 27, 27, service)
                for pair in ((26, 26), (28, 28), (27, 26), (26, 27), (38, 38), (0, 0)):
                    with self.subTest(service=service, role=role, pair=pair), self.assertRaises(AssertionError):
                        verify_selects(role, *pair, service)

    def test_source_scoped_digest_single_shared_shape(self):
        stmt = ("SELECT aa.id AS assessmentId FROM `ability_assessments` aa "
                "LEFT JOIN grades g ON aa.assessment_type = ? AND g.student_id=aa.student_id AND g.deleted=? AND g.status=? "
                "LEFT JOIN submissions s ON aa.assessment_type = ? AND s.student_id=aa.student_id AND s.submitted_at IS NOT NULL "
                "JOIN assignments a ON a.id = CASE `aa` . `assessment_type` "
                "WHEN ? THEN aa.related_id WHEN ? THEN g.assignment_id WHEN ? THEN s.assignment_id END")
        def row(sql, n=1):
            return sql, (n, 0, 0, 0)
        self.assertEqual(verify_source_scoped_digest({SOURCE_SCOPED_DIGEST: row(stmt), "unrelated": row("SELECT id FROM courses")}), SOURCE_SCOPED_DIGEST)
        for bad in ({"different digest": row(stmt)}, {}, {SOURCE_SCOPED_DIGEST:row(stmt, 2)}, {SOURCE_SCOPED_DIGEST:row(stmt), "b":row(stmt)},
                    {SOURCE_SCOPED_DIGEST:row(stmt.replace("assessmentId", "oldId"))},
                    {SOURCE_SCOPED_DIGEST:row(stmt.replace("CASE `aa` . `assessment_type`", "CASE +?"))},
                    {SOURCE_SCOPED_DIGEST:row(stmt.replace("JOIN submissions", "JOIN legacy"))},
                    {SOURCE_SCOPED_DIGEST:row(stmt + " WHERE aa . student_id=?")},
                    {SOURCE_SCOPED_DIGEST:row(stmt.replace("s.submitted_at", "s.created_at"))},
                    {SOURCE_SCOPED_DIGEST:row(stmt), "extra":row("SELECT score FROM ability_assessments WHERE student_id=?")}):
            with self.subTest(bad=bad), self.assertRaises(AssertionError):
                verify_source_scoped_digest(bad)
