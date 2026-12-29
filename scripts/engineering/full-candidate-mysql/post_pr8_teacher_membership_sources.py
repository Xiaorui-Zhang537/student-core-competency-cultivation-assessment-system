"""Assemble the exact source pair, checking every changed path before exporting."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile


BASE = "283897ddd6fdb0f61b58c35aebfc93f02afd9b62"
BEFORE = "82685cbcb2c81cce5724147e1259f057409150a1"
AFTER = "7b6eec85f2747c7dafb7fff3b603332948fda07a"
MAIN = "ffce5af22f1422e205ca1027818a445e82e51c8a"
HANDOFF = "a3bd65b38fbb57d49ea4cb00c51a16a0e550e1f5"
PINS = {'backend/src/main/java/com/noncore/assessment/mapper/TeacherStudentMembershipMapper.java': (None, '4068c2db7ef5fa7ddbcc11a3a8b40a35392fe7d1'),
 'backend/src/main/java/com/noncore/assessment/mapper/projection/StudentCourseMembership.java': (None,
                                                                                                 '200859ba6240b0ebf92e5aea7359970aad8b797f'),
 'backend/src/main/java/com/noncore/assessment/service/impl/TeacherStudentServiceImpl.java': ('945cf135fededd522a51cdc6c09edcf0afa036e8',
                                                                                              '16c349f39678bb3efc5d9ef41ca92daeadb5fa00'),
 'backend/src/test/java/com/noncore/assessment/service/StudyDurationMinutesTest.java': ('e524b2b82063c53e0646a16dcf66d88627c04209',
                                                                                        '8fff288f979581cc99d2ba5c55ced4d8e4360c1c'),
 'backend/src/test/java/com/noncore/assessment/service/TeacherCourseRosterTest.java': ('3e42f6c61928a06ab62812f57c55143974619aa4',
                                                                                       '2a03e9b66e0497376a1d33e1c0ea6606e3390efe'),
 'backend/src/test/java/com/noncore/assessment/service/TeacherProfileRankReadTest.java': ('d9bdedf9bc1e0a1d137e51eb064e8db42cc55a35',
                                                                                          '27a94887f688c22b6fdc378366d250e263daf9d4'),
 'backend/src/test/java/com/noncore/assessment/service/TeacherStudentMembershipReadTest.java': (None,
                                                                                                '391e59bbebcff86acb553e936c5a0bdb32932e61')}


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

        assert git("rev-parse", BASE + "^{tree}").decode().strip() == "7c45ac162ec7d3b9023de3e39fe55da42af15d51"
        git("merge-base", "--is-ancestor", MAIN, BASE)
        protected = names(HANDOFF, MAIN)
        touched = {p.encode() for p in PINS}
        assert len(protected) == 176 and not touched & protected
        git("read-tree", BASE)
        rank = Path(__file__).resolve().with_name("post_pr8_teacher_profile_rank.patch")
        assert git("hash-object", str(rank)).decode().strip() == "680afff834bdf271b3300f780ab5cc790251a87e"
        git("apply", "--cached", str(rank))
        assert git("write-tree").decode().strip() == BEFORE
        git("apply", "--cached", str(Path(__file__).resolve().with_name("post_pr8_teacher_membership.patch")))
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
        print(f"PASS old tree {BEFORE}; candidate {AFTER}; exact 7 files; 176 protected paths disjoint")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--git", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    args = p.parse_args()
    assemble(args.git.resolve(strict=True), args.out.resolve(strict=True))
