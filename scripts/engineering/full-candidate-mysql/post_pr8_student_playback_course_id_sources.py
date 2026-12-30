"""Assemble the exact source pair, checking every changed path before exporting."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile


BASE = "b8346e8b445cd8f2e75ddf04493b79e87e4d5273"
BEFORE = "36e6063a4ae887fc258b14ba63138df7834f2260"
AFTER = "e6db895aedec0050ddb0155d263fa8f43740fe9f"
MAIN = "ffce5af22f1422e205ca1027818a445e82e51c8a"
HANDOFF = "a3bd65b38fbb57d49ea4cb00c51a16a0e550e1f5"
PINS = {'backend/src/main/java/com/noncore/assessment/mapper/LessonMapper.java': ('079e3ad61cd13c858c5d79964e1ab26258d2994b',
                                                                           'ce8216c896431c9ba3e925b50c50de0bec7d56c8'),
 'backend/src/main/java/com/noncore/assessment/service/impl/LessonServiceImpl.java': ('cfc075744e53e045e6610927c8e9f01d332d9c7f',
                                                                                      'a9a99292a120b9cc402cba06146fd777e5c970a2'),
 'backend/src/main/resources/mapper/LessonMapper.xml': ('551cad4d06b9719b4e6f9b11ce8fc7ab5ed29dc8',
                                                        'e5ecc590670c3fa462728b4f56b8f97fcbfed01c'),
 'backend/src/test/java/com/noncore/assessment/service/LessonCompletionResetTest.java': ('5c0ccac99698175ec6dd683cf414335e3a5190ad',
                                                                                         '07cb5755b52ea1faea26baf525b1b4a1036f0453')}

def assemble(repo, out):
    if not __debug__:
        raise RuntimeError("Run without -O")
    with tempfile.TemporaryDirectory(prefix="student-playback-git-index-", dir=out) as scratch:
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
        git("apply", "--cached", str(Path(__file__).resolve().with_name("post_pr8_student_playback_course_id.patch")))
        candidate = git("write-tree").decode().strip()
        assert candidate == AFTER and names(BEFORE, candidate) == touched
        assert len(names(MAIN, candidate)) == 128 and not names(MAIN, candidate) & protected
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
