"""Assemble the exact source pair, checking every changed path before exporting."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile


BASE = "08c54d7eb8a1e19b6b5a9637f12562c178dd8731"
BEFORE = "329d0b5172a997a9a2c5813ee14b682c7ac56e72"
AFTER = "f68ff6939dcbdfcbc0b08b75b2182a7c4ce56a42"
MAIN = "ffce5af22f1422e205ca1027818a445e82e51c8a"
HANDOFF = "a3bd65b38fbb57d49ea4cb00c51a16a0e550e1f5"
PINS = {'backend/src/main/java/com/noncore/assessment/mapper/CourseMapper.java': ('833a9610e87c6f057d303638d5f68761a8dca5fd',
                                                                           'b5f189a7a4d79e83167f6c609839883840d8d744'),
 'backend/src/main/java/com/noncore/assessment/service/impl/CourseServiceImpl.java': ('906ad57e93a686708cc5f19a23f7bc1e9c60ee5a',
                                                                                      'a0e89f7198b6fb678bb70555a289dfaaee41555e'),
 'backend/src/main/resources/mapper/CourseMapper.xml': ('da41fd19d32ede01896d3d045b4eb1bfbea35309',
                                                        'ee3039721d617db7bb063bb9fc836ab9e38b03e0'),
 'backend/src/test/java/com/noncore/assessment/mapper/CourseEditBaselineTest.java': (None,
                                                                                     'a8bd970ee182a860186d914733cf3033ed15a8e2')}

def assemble(repo, out):
    if not __debug__:
        raise RuntimeError("Run without -O")
    with tempfile.TemporaryDirectory(prefix="course-edit-baseline-git-index-", dir=out) as scratch:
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
        git("apply", "--cached", str(Path(__file__).resolve().with_name("post_pr8_course_edit_baseline.patch")))
        candidate = git("write-tree").decode().strip()
        assert candidate == AFTER and names(BEFORE, candidate) == touched
        assert len(names(MAIN, candidate)) == 136 and not names(MAIN, candidate) & protected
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
