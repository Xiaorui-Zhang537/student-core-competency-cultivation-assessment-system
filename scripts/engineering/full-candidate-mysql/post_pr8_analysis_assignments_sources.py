"""Assemble the exact source pair, checking every changed path before exporting."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile


BASE = "e5e2871be5cb6e2f6b74f2b66dc2aefbd691e8ac"
BEFORE = "d44b1643b9af4dbd0ae64892343ff833b2692cce"
AFTER = "7c45ac162ec7d3b9023de3e39fe55da42af15d51"
MAIN = "ffce5af22f1422e205ca1027818a445e82e51c8a"
HANDOFF = "a3bd65b38fbb57d49ea4cb00c51a16a0e550e1f5"
PINS = {
    "backend/src/main/java/com/noncore/assessment/mapper/StudentAnalysisAssignmentMapper.java":
        (None, "6e96bc28822b0b130e080fe7eae27bc693a7bfb5"),
    "backend/src/main/java/com/noncore/assessment/service/impl/StudentAnalysisServiceImpl.java":
        ("0805be9ae65b8d1a154ff02cb15b121bf46c8499", "a32db73cf31d944616e3353ef58dcbd502766495"),
    "backend/src/test/java/com/noncore/assessment/service/StudentAnalysisAssignmentReadTest.java":
        (None, "a956078ee41559dbcfe2c4872bb3bca8f4d4eac7"),
}


def assemble(repo, out):
    if not __debug__:
        raise RuntimeError("Run without -O")
    with tempfile.TemporaryDirectory(prefix="analysis-git-index-", dir=out) as scratch:
        env = {**os.environ, "GIT_INDEX_FILE": str(Path(scratch) / "index")}

        def git(*args):
            return subprocess.check_output(["git", "-C", str(repo), *args], env=env)

        def names(left, right):
            return set(git("diff", "--no-renames", "--name-only", "-z", left, right, "--").split(b"\0")) - {b""}

        def entry(rev, path):
            return git("ls-tree", "-z", rev, "--", path)

        def expected(path, blob):
            return f"100644 blob {blob}\t{path}\0".encode() if blob else b""

        assert git("rev-parse", BASE + "^{tree}").decode().strip() == BEFORE
        git("merge-base", "--is-ancestor", MAIN, BASE)
        protected = names(HANDOFF, MAIN)
        touched = {p.encode() for p in PINS}
        assert len(protected) == 176 and not touched & protected
        git("read-tree", BASE)
        git("apply", "--cached", str(Path(__file__).resolve().with_name("post_pr8_analysis_assignments.patch")))
        candidate = git("write-tree").decode().strip()
        assert candidate == AFTER and names(BASE, candidate) == touched
        assert not names(MAIN, candidate) & protected
        for path, (before, after) in PINS.items():
            assert entry(BASE, path) == expected(path, before) and entry(candidate, path) == expected(path, after)
        for name, tree in (("old", BEFORE), ("app", AFTER)):
            dest = out / name
            dest.mkdir()
            tar = Path(scratch) / f"{name}.tar"
            git("archive", "--output=" + str(tar), tree, "backend")
            subprocess.run(["tar", "-xf", str(tar), "-C", str(dest)], check=True)
        print(f"PASS old tree {BEFORE}; candidate {AFTER}; exact 3 files; 176 protected paths disjoint")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--git", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    args = p.parse_args()
    assemble(args.git.resolve(strict=True), args.out.resolve(strict=True))
