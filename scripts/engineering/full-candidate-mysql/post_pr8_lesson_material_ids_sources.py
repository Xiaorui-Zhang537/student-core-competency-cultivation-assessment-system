"""Assemble the exact source pair, checking every changed path before exporting."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile


BASE = "f15bfbf54491c09917544c3228e4a2f6d9027082"
BEFORE = "85fc1666fb76872496590bc28022ab2ab3c8a1e4"
AFTER = "329d0b5172a997a9a2c5813ee14b682c7ac56e72"
MAIN = "ffce5af22f1422e205ca1027818a445e82e51c8a"
HANDOFF = "a3bd65b38fbb57d49ea4cb00c51a16a0e550e1f5"
PINS = {'backend/src/main/java/com/noncore/assessment/mapper/FileRecordMapper.java': ('110e08fdad95bd57ed4a96e46c6d7d6686e4d35a',
                                                                               '857037f7b8ec368e20474550a873756329c4b8f6'),
 'backend/src/main/java/com/noncore/assessment/service/impl/LessonServiceImpl.java': ('acd99baa63f4be4eddcd7c6ae9c0b0df2a5adcfc',
                                                                                      'f18783e47649e299f6442021ccd7f5a8cb83ecd0'),
 'backend/src/main/resources/mapper/FileRecordMapper.xml': ('0e7db24dec3eb84087eb2adf18b4e209372d02fd',
                                                            '545cbd664318f4c85a83be1d7be22d5b7bc441a6'),
 'backend/src/test/java/com/noncore/assessment/service/LessonMaterialSelectionTest.java': (None,
                                                                                           '2c4df79ac7355d1c2c6463b2e7093db23b7e0031')}

def assemble(repo, out):
    if not __debug__:
        raise RuntimeError("Run without -O")
    with tempfile.TemporaryDirectory(prefix="lesson-material-ids-git-index-", dir=out) as scratch:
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
        git("apply", "--cached", str(Path(__file__).resolve().with_name("post_pr8_lesson_material_ids.patch")))
        candidate = git("write-tree").decode().strip()
        assert candidate == AFTER and names(BEFORE, candidate) == touched
        assert len(names(MAIN, candidate)) == 132 and not names(MAIN, candidate) & protected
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
