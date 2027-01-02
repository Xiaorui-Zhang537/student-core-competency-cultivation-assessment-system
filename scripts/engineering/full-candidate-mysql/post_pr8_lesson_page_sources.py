"""Assemble a teacher lesson-page pair from immutable Git objects, without changing a ref."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile


BASE = "109fee195d7062e268718b0330f2055021b42504"
BEFORE = "cf08c776dfca762e7e1ad2263757ddb9b809bb15"
AFTER = "8a033a6cfcac824b16ef938e8c7848b86f3aa549"
HISTORY = "cfe76c23cbe80763c3f4cf6fc3b4bd03f5c1272e"
MAIN = "ffce5af22f1422e205ca1027818a445e82e51c8a"
HANDOFF = "a3bd65b38fbb57d49ea4cb00c51a16a0e550e1f5"
PINS = {
    "backend/src/main/java/com/noncore/assessment/mapper/LessonMapper.java":
        ("bd255468aa81c03c8673a2d85d93645a59221785", "079e3ad61cd13c858c5d79964e1ab26258d2994b"),
    "backend/src/main/java/com/noncore/assessment/service/impl/LessonServiceImpl.java":
        ("4f1cc3a0e850397ceab1df40f069cbcbbcf0455f", "b9b4b90195d5afa93ecf72f5a8edea2b4d8caa2a"),
    "backend/src/main/resources/mapper/LessonMapper.xml":
        ("fc5325ce66ec24af21823777db0614b7e18d4e4f", "551cad4d06b9719b4e6f9b11ce8fc7ab5ed29dc8"),
    "backend/src/test/java/com/noncore/assessment/service/CourseLessonPaginationTest.java":
        (None, "925042b2542f28ae0b272f3ebaf1749f42b76475"),
}


def assemble(repo, out):
    if not __debug__:
        raise RuntimeError("Run without -O")
    with tempfile.TemporaryDirectory(prefix="lesson-git-index-", dir=out) as scratch:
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
        assert names(HISTORY + "^", HISTORY) == touched
        git("read-tree", BASE)
        for path, (before, after) in PINS.items():
            assert entry(BASE, path) == entry(HISTORY + "^", path) == expected(path, before), path
            assert entry(HISTORY, path) == expected(path, after), path
            git("update-index", "--add", "--cacheinfo", f"100644,{after},{path}")
        candidate = git("write-tree").decode().strip()
        assert candidate == AFTER and names(BASE, candidate) == touched
        assert not names(MAIN, candidate) & protected
        # Export only the complete backend source of the two frozen trees. No checkout of user branches.
        for name, tree in (("old", BEFORE), ("app", AFTER)):
            dest = out / name
            dest.mkdir()
            tar = Path(scratch) / f"{name}.tar"
            git("archive", "--output=" + str(tar), tree, "backend")
            subprocess.run(["tar", "-xf", str(tar), "-C", str(dest)], check=True)
        print(f"PASS old tree {BEFORE}; candidate {AFTER}; exact four historical files; 176 protected paths disjoint")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--git", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    args = p.parse_args()
    assemble(args.git.resolve(strict=True), args.out.resolve(strict=True))
