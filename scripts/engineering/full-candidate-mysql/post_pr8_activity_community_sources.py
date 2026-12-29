"""Assemble the exact source pair, checking every changed path before exporting."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile


BASE = "2e9bfc0765f11407a67dd68c349232c956d1a4aa"
BEFORE = "7b6eec85f2747c7dafb7fff3b603332948fda07a"
AFTER = "3b63efee8bfd3261ef469fa3557ac5a81587c68f"
MAIN = "ffce5af22f1422e205ca1027818a445e82e51c8a"
HANDOFF = "a3bd65b38fbb57d49ea4cb00c51a16a0e550e1f5"
PINS = {'backend/src/main/java/com/noncore/assessment/service/CommunityService.java': ('00759b78280bde02b5520317ae6ee4024b0b1560',
                                                                                'ab0ccb6d6a5b35228f9032a600d9c137f0abf16d'),
 'backend/src/main/java/com/noncore/assessment/service/impl/CommunityServiceImpl.java': ('09d7db43f3dbcb2e663f414d2647a34d46186e67',
                                                                                         '8b65fc2ba2dc2664cfb8e67e1781757625bd1075'),
 'backend/src/main/java/com/noncore/assessment/service/impl/TeacherStudentServiceImpl.java': ('16c349f39678bb3efc5d9ef41ca92daeadb5fa00',
                                                                                              '0191867d5a34b0f56d2a007d43085f162441cc46'),
 'backend/src/test/java/com/noncore/assessment/service/TeacherActivityCommunityTest.java': (None,
                                                                                            '9fb3a2863b11f05edb0f93a0510cd341a45adb1c')}

def assemble(repo, out):
    if not __debug__:
        raise RuntimeError("Run without -O")
    with tempfile.TemporaryDirectory(prefix="community-git-index-", dir=out) as scratch:
        env = {**os.environ, "GIT_INDEX_FILE": str(Path(scratch) / "index")}

        def git(*args):
            return subprocess.check_output(["git", "-C", str(repo), *args], env=env)

        def names(left, right):
            return set(git("diff", "--no-renames", "--name-only", "-z", left, right, "--").split(b"\0")) - {b""}

        def entry(rev, path):
            return git("ls-tree", "-z", rev, "--", path)

        def expected(path, blob):
            return f"100644 blob {blob}\t{path}\0".encode() if blob else b""

        assert git("rev-parse", BASE + "^{tree}").decode().strip() == "82685cbcb2c81cce5724147e1259f057409150a1"
        git("merge-base", "--is-ancestor", MAIN, BASE)
        protected = names(HANDOFF, MAIN)
        touched = {p.encode() for p in PINS}
        assert len(protected) == 176 and not touched & protected
        git("read-tree", BASE)
        rank = Path(__file__).resolve().with_name("post_pr8_teacher_membership.patch")
        assert git("hash-object", str(rank)).decode().strip() == "757f9394c75aab7820295733b8a40fb7b0eb7a99"
        git("apply", "--cached", str(rank))
        assert git("write-tree").decode().strip() == BEFORE
        git("apply", "--cached", str(Path(__file__).resolve().with_name("post_pr8_activity_community.patch")))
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
        print(f"PASS old tree {BEFORE}; candidate {AFTER}; exact 4 files; 176 protected paths disjoint")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--git", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    args = p.parse_args()
    assemble(args.git.resolve(strict=True), args.out.resolve(strict=True))
