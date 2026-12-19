import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import review_release_pins as review


NOW = {key: f"{i:040x}" for i, key in enumerate(review.KEYS, 1)}
OLD = NOW | {key: f"{i:040x}" for i, key in enumerate(
    ("submission", "expected_tree", "candidate_frontend_tree"), 100
)}
REF = "a" * 40


def fixture(pins):
    assignments = "\n".join(
        f"          {key}={pins[key]}"
        for key in review.COMMIT_KEYS + ("expected_tree", "earlier_tree")
    )
    return assignments + "\n" + "\n".join(
        f'          test "$(git -C "$root/git" rev-parse "$tree:{part}")" = {pins[f"candidate_{part}_tree"]}'
        for part in ("frontend", "backend")
    )


class ReleasePinsTest(unittest.TestCase):
    def verify(self, source, expected=NOW, other_type=None):
        def local_git(_repo, *args):
            if args == ("blob", f"{REF}:{review.WORKFLOW}"):
                return source
            if args[0] != "-t":
                raise AssertionError(f"unexpected Git call: {args}")
            if args[1] == other_type:
                return "tree\n"
            return "commit\n"
        with patch.object(review, "git_read", side_effect=local_git):
            review.verify(Path("."), REF, expected)

    def test_matching_pins(self):
        self.verify(fixture(NOW))

    def test_consistent_old_workflow_does_not_match_independent_record(self):
        self.verify(fixture(OLD), OLD)
        with self.assertRaisesRegex(ValueError, r"submission: expected [\s\S]*candidate_frontend_tree: expected"):
            self.verify(fixture(OLD))

    def test_rollback_mismatch(self):
        with self.assertRaisesRegex(ValueError, "earlier: expected"):
            self.verify(fixture(NOW | {"earlier": "f" * 40}))

    def test_malformed_pin(self):
        with self.assertRaisesRegex(ValueError, "submission: malformed"):
            self.verify(fixture(NOW | {"submission": "refs/heads/some-branch"}))

    def test_duplicate_pin(self):
        with self.assertRaisesRegex(ValueError, "submission: expected one workflow pin, found 2"):
            self.verify(fixture(NOW) + f'\n          export submission={NOW["submission"]}')

    def test_duplicate_tree_literal(self):
        lines = fixture(NOW).splitlines()
        with self.assertRaisesRegex(ValueError, "candidate_backend_tree: expected one workflow pin, found 2"):
            self.verify("\n".join(lines + [lines[-1]]))

    def test_missing_tree_literal(self):
        with self.assertRaisesRegex(ValueError, "candidate_backend_tree: expected one workflow pin, found 0"):
            self.verify("\n".join(fixture(NOW).splitlines()[:-1]))

    def test_commit_only(self):
        with self.assertRaisesRegex(ValueError, "--workflow-commit is not a commit"):
            self.verify(fixture(NOW), other_type=REF)
        with self.assertRaisesRegex(ValueError, "earlier: pinned object is not a commit"):
            self.verify(fixture(NOW), other_type=NOW["earlier"])

    def test_ref_must_be_independent_full_commit(self):
        with patch.object(review, "git_read") as git, self.assertRaisesRegex(ValueError, "40 hex"):
            review.verify(Path("."), "HEAD", NOW)
        git.assert_not_called()

    def test_expected_record_requires_all_pins(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "expected.json"
            path.write_text(json.dumps({"submission": NOW["submission"]}), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "contain exactly"):
                review.read_expected(path)

    def test_expected_record_cannot_override_duplicate(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "expected.json"
            path.write_text('{"submission":"x","submission":"y"}', encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "duplicate expected pin: submission"):
                review.read_expected(path)


if __name__ == "__main__":
    unittest.main()
