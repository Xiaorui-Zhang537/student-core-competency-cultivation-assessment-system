"""Assemble the exact source pair, checking every changed path before exporting."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile


BASE = "0e66561d957b3f00f9fd3e0f6071cc141bf8d4e5"
BEFORE = "2d20237105bd74975102846b040fc94bf262ae38"
AFTER = "8040b38360635d218dfc4f1c0cac8ca38160156b"
MAIN = "ffce5af22f1422e205ca1027818a445e82e51c8a"
HANDOFF = "a3bd65b38fbb57d49ea4cb00c51a16a0e550e1f5"
PINS = {'backend/src/main/java/com/noncore/assessment/mapper/AdminPeopleMapper.java': ('671616737fe6467fa7385f79867d12502a6add6f',
                                                                                '1e96100671c8fe1969e83499b89373cf7ed2b7e5'),
 'backend/src/main/java/com/noncore/assessment/service/admin/impl/AdminPeopleServiceImpl.java': ('5acf2f51d13dfb14b403a31ce0a7b5651041d5a6',
                                                                                                 '5239c3c069b8f54fa62c0ddc06c763f719163748'),
 'backend/src/main/resources/mapper/AdminPeopleMapper.xml': ('c78ec0be0a01fb7fefdcf820eaf2d2e69163dd16',
                                                             '5920227dc5d3b464a3d35b969cbbeeeeb6671e1f'),
 'backend/src/test/java/com/noncore/assessment/mapper/AdminStudentDetailMetricsTest.java': (None,
                                                                                            '14556c47867c73177b61af1a85e6f15134582483')}

def assemble(repo, out):
    if not __debug__:
        raise RuntimeError("Run without -O")
    with tempfile.TemporaryDirectory(prefix="metrics-git-index-", dir=out) as scratch:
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
        git("apply", "--cached", str(Path(__file__).resolve().with_name("post_pr8_student_detail_metrics.patch")))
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
