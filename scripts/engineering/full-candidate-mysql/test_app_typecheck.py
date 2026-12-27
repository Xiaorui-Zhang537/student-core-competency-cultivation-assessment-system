"""Ratchet controls: a green empty project or compensating error must not pass."""
from pathlib import Path
import tempfile
import unittest

from app_typecheck import verify


class AppTypecheck(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        files = []
        for name in ("src/main.ts", "src/App.vue", "src/api/notification.api.ts"):
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.touch()
            files.append(str(path))
        self.listing = "\n".join(files)
        self.message = "src/App.vue: TS2322: Wrong assignment\n  Details."
        self.report = "src/App.vue(9,7): error TS2322: Wrong assignment\n  Details.\n"

    def test_positions_may_move_and_fixed_errors_may_disappear(self):
        self.assertEqual(verify(self.report.replace("(9,7)", "(5,2)") + self.listing,
                                2, self.root, [self.message] * 2), (1, 1))
        self.assertEqual(verify(self.listing, 0, self.root, [self.message]), (0, 1))

    def test_duplicate_error_and_equal_count_substitution_are_new(self):
        for report in (self.report * 2, self.report.replace("Details.", "Other detail.")):
            with self.subTest(report=report), self.assertRaisesRegex(ValueError, "New application"):
                verify(report + self.listing, 2, self.root, [self.message])

    def test_empty_project_missing_source_and_broken_compiler_fail(self):
        for report, rc in (("", 0), (self.listing, 1), ("Compiler crashed", 2)):
            with self.subTest(report=report), self.assertRaises(ValueError):
                verify(report, rc, self.root, [])
