"""Assemble the exact source pair, checking every changed path before exporting."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile


BASE = "1b171827d1097056061354f823db9a0ff749d850"
BEFORE = "c3394e5ff694fbef7e389ae98c6b6cd9842a37c6"
AFTER = "f9e72dfacb47023ffafa0e44d3e9ff895656cd36"
MAIN = "ffce5af22f1422e205ca1027818a445e82e51c8a"
HANDOFF = "a3bd65b38fbb57d49ea4cb00c51a16a0e550e1f5"
PINS = {'backend/src/main/java/com/noncore/assessment/mapper/TeacherProfileRankMapper.java': ('fa477ad2bd2c0f72363c20d8ee4fa29101ce66cd', '226b21e3553c0411f507ec09638249ed8f8cc901'), 'backend/src/main/java/com/noncore/assessment/mapper/projection/TeacherProfileRankCounts.java': (None, 'fa220b39b2b7f162632e0a29e16a89dad1e413a8'), 'backend/src/main/java/com/noncore/assessment/service/impl/TeacherStudentServiceImpl.java': ('8c15ee2b8ed1fe30cf78d4045ee5663c23f4761d', 'e0afb13776d1530f171cf15b88f4122452005f3c'), 'backend/src/test/java/com/noncore/assessment/service/TeacherProfileRankReadTest.java': ('27a94887f688c22b6fdc378366d250e263daf9d4', '15218b5f2a8d16357303f23cd33bc801d798ab11')}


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
        git("apply", "--cached", str(Path(__file__).resolve().with_name("post_pr8_rank_counts.patch")))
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
        print(f"PASS old tree {BEFORE}; candidate {AFTER}; exact 4 files; 176 protected paths disjoint")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--git", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    args = p.parse_args()
    assemble(args.git.resolve(strict=True), args.out.resolve(strict=True))
