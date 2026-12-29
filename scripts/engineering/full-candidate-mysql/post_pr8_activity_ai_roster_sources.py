"""Assemble the exact source pair, checking every changed path before exporting."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile


BASE = "8adafd8a8a9c4589061ad277cfe015a3fbe97fc7"
BEFORE = "2e3df7bd86146c8c09bc6a6b07f7117ebb593580"
AFTER = "a2d3dcd235a9877b03371e8ddc9d88237fe51eb3"
MAIN = "ffce5af22f1422e205ca1027818a445e82e51c8a"
HANDOFF = "a3bd65b38fbb57d49ea4cb00c51a16a0e550e1f5"
PINS = {'backend/src/main/java/com/noncore/assessment/service/AiConversationService.java': ('01ff410c7de91c03bc14bb57401311bc91bf7f49',
                                                                                     '5b6ed1024f8d544a26c86f1f6fd180c535b5e0b9'),
 'backend/src/main/java/com/noncore/assessment/service/impl/AiConversationServiceImpl.java': ('751822428ec0ca9ff8c5a024fb6719b4e0360e61',
                                                                                              'cf3ce6d7d2613af9c308f086da09641cc5c394c7'),
 'backend/src/main/java/com/noncore/assessment/service/impl/TeacherStudentServiceImpl.java': ('0191867d5a34b0f56d2a007d43085f162441cc46',
                                                                                              'a600b40ef29b70f030c38a96d391b0e45d739d9b'),
 'backend/src/test/java/com/noncore/assessment/service/TeacherActivityAiTest.java': (None,
                                                                                     'ca967545930efe9c2b5f60034f24ae31549c00b6'),
 'backend/src/test/java/com/noncore/assessment/service/TeacherCourseRosterTest.java': ('2a03e9b66e0497376a1d33e1c0ea6606e3390efe',
                                                                                       'c9f4eeafb0b4468b97fba417842e16e416fd7e51')}

def assemble(repo, out):
    if not __debug__:
        raise RuntimeError("Run without -O")
    with tempfile.TemporaryDirectory(prefix="teacher-git-index-", dir=out) as scratch:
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
        assert git("write-tree").decode().strip() == BEFORE
        git("apply", "--cached", str(Path(__file__).resolve().with_name("post_pr8_activity_ai_roster.patch")))
        candidate = git("write-tree").decode().strip()
        assert candidate == AFTER and names(BEFORE, candidate) == touched
        assert not names(MAIN, candidate) & protected
        for path, (before, after) in PINS.items():
            assert entry(BEFORE, path) == expected(path, before) and entry(candidate, path) == expected(path, after)
        for name, tree in (("old", BEFORE), ("app", AFTER)):
            dest = out / name
            dest.mkdir()
            tar = Path(scratch) / f"{name}.tar"
            git("archive", "--output=" + str(tar), tree, "backend")
            subprocess.run(["tar", "-xf", str(tar), "-C", str(dest)], check=True)
        print(f"PASS old tree {BEFORE}; candidate {AFTER}; exact {len(PINS)} files; 176 protected paths disjoint")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--git", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    args = p.parse_args()
    assemble(args.git.resolve(strict=True), args.out.resolve(strict=True))
