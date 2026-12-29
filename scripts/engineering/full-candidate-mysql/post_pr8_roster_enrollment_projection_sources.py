"""Assemble the exact source pair, checking every changed path before exporting."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile


BASE = "e42916089a9f91d78a5b3f6ac5b69cc061c6dab5"
BEFORE = "a4c9fd2c00f080e1dbd8469f5080a4af97ffb6c0"
AFTER = "5bff0b977e5ce0f3cb233221e083c7259b349dd9"
MAIN = "ffce5af22f1422e205ca1027818a445e82e51c8a"
HANDOFF = "a3bd65b38fbb57d49ea4cb00c51a16a0e550e1f5"
PINS = {'backend/src/main/java/com/noncore/assessment/mapper/EnrollmentMapper.java': ('345f4ea568eac2de84d505a64dc37a7a31f083e4',
                                                                               '02d6a3f07d06b646314c2ee22e5710f054e32573'),
 'backend/src/main/java/com/noncore/assessment/mapper/projection/CourseRosterEnrollment.java': (None,
                                                                                                '5075f2eb38febb1b6c1023f1e5a9fa1a96ac44b1'),
 'backend/src/main/java/com/noncore/assessment/service/impl/TeacherStudentServiceImpl.java': ('a600b40ef29b70f030c38a96d391b0e45d739d9b',
                                                                                              '8c15ee2b8ed1fe30cf78d4045ee5663c23f4761d'),
 'backend/src/main/resources/mapper/EnrollmentMapper.xml': ('92b34e90056883834a407c86f01b463a012608fa',
                                                            '47beb4746f3f4207979a75d631f7d456ddd8cbcd'),
 'backend/src/test/java/com/noncore/assessment/mapper/CourseRosterEnrollmentTest.java': (None,
                                                                                         '64c042133f3a3138153138d56fef0ebeb8abc09b'),
 'backend/src/test/java/com/noncore/assessment/service/TeacherCourseRosterTest.java': ('c9f4eeafb0b4468b97fba417842e16e416fd7e51',
                                                                                       'ecb7e062d3c32034497cff36c086d8d299450c02')}


def assemble(repo, out):
    if not __debug__:
        raise RuntimeError("Run without -O")
    with tempfile.TemporaryDirectory(prefix="notification-git-index-", dir=out) as scratch:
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
        git("apply", "--cached", str(Path(__file__).resolve().with_name("post_pr8_roster_enrollment_projection.patch")))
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
