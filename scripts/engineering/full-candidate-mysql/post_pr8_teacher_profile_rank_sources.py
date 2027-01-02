"""Assemble the exact source pair, checking every changed path before exporting."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile


BASE = "e5e2871be5cb6e2f6b74f2b66dc2aefbd691e8ac"
BEFORE = "d44b1643b9af4dbd0ae64892343ff833b2692cce"
AFTER = "fb82b4cf40a682ec4470b424ae361321496d6bf3"
MAIN = "ffce5af22f1422e205ca1027818a445e82e51c8a"
HANDOFF = "a3bd65b38fbb57d49ea4cb00c51a16a0e550e1f5"
PINS = {'backend/src/main/java/com/noncore/assessment/mapper/TeacherProfileRankMapper.java': (None, 'fa477ad2bd2c0f72363c20d8ee4fa29101ce66cd'),
 'backend/src/main/java/com/noncore/assessment/service/impl/TeacherStudentServiceImpl.java': ('ff6d80e71735867123cdece9dce8fe5a22d6189a',
                                                                                              '945cf135fededd522a51cdc6c09edcf0afa036e8'),
 'backend/src/test/java/com/noncore/assessment/service/StudyDurationMinutesTest.java': ('0cddbf6ab3ee07c6a43c53b42efbe43f2ad91a42',
                                                                                        'e524b2b82063c53e0646a16dcf66d88627c04209'),
 'backend/src/test/java/com/noncore/assessment/service/TeacherCourseRosterTest.java': ('45a92c9622aad5c0138d660fc6586e4b942ae8d8',
                                                                                       '3e42f6c61928a06ab62812f57c55143974619aa4'),
 'backend/src/test/java/com/noncore/assessment/service/TeacherProfileRankReadTest.java': (None, 'd9bdedf9bc1e0a1d137e51eb064e8db42cc55a35')}


def assemble(repo, out):
    if not __debug__:
        raise RuntimeError("Run without -O")
    with tempfile.TemporaryDirectory(prefix="rank-git-index-", dir=out) as scratch:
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
        git("apply", "--cached", str(Path(__file__).resolve().with_name("post_pr8_teacher_profile_rank.patch")))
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
        print(f"PASS old tree {BEFORE}; candidate {AFTER}; exact 5 files; 176 protected paths disjoint")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--git", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    args = p.parse_args()
    assemble(args.git.resolve(strict=True), args.out.resolve(strict=True))
