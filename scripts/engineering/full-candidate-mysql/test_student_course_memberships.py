import unittest

from student_course_memberships import FULL, NARROW, membership_read


class StudentCourseMembershipsTest(unittest.TestCase):
    def row(self, fields, n=1, sent=1, scope="WHERE e.student_id = ? AND c.deleted = FALSE ORDER BY e.enrolled_at DESC"):
        return (f"SELECT {fields} FROM `courses` `c` JOIN `enrollments` `e` ON `c` . `id` = `e` . `course_id` {scope}",
                (n, 10, 20, sent))

    def test_accepts_counterpart_and_narrow_once(self):
        thin = self.row("`c` . `id`, `c` . `teacher_id` AS `teacherId`")
        self.assertEqual(membership_read({"thin": thin, "other": ("SELECT unrelated",(4,20,10,0))}, NARROW), "thin")
        self.assertEqual(membership_read({"wide": self.row("c . *")}, FULL), "wide")

    def test_rejects_widened_duplicate_missing_and_wrong_scope(self):
        for changes in ({}, {"a": self.row(FULL)}, {"a": self.row(NARROW, 2)},
                        {"a": self.row(NARROW, 1, 2)}, {"a": self.row(NARROW), "b": self.row(FULL)},
                        {"a": self.row(NARROW, scope="WHERE c.deleted = FALSE ORDER BY e.enrolled_at DESC")},
                        {"a": self.row(NARROW, scope="WHERE e.student_id = ? ORDER BY e.enrolled_at DESC")},
                        {"a": self.row(NARROW, scope="WHERE e.student_id = ? AND c.deleted = FALSE")}):
            with self.subTest(changes=changes), self.assertRaises(AssertionError):
                membership_read(changes, NARROW)
