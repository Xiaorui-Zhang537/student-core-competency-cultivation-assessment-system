"""Assemble the exact source pair, checking every changed path before exporting."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile


BASE = "dac778b47943e19f66c971af7775f463545d190f"
BEFORE = "d2bb2b4636c8c24b39eac87941d40c8c3d98b8d8"
AFTER = "36e6063a4ae887fc258b14ba63138df7834f2260"
MAIN = "ffce5af22f1422e205ca1027818a445e82e51c8a"
HANDOFF = "a3bd65b38fbb57d49ea4cb00c51a16a0e550e1f5"
PINS = {'backend/src/main/java/com/noncore/assessment/mapper/LessonProgressMapper.java': ('a95a451faba53411dc0bd4a38366d841f0e753a3',
                                                                                   '3dd5bf70e2a8a53629130d3fad49af0f3c8f0f9b'),
 'backend/src/main/java/com/noncore/assessment/service/impl/LessonServiceImpl.java': ('b9b4b90195d5afa93ecf72f5a8edea2b4d8caa2a',
                                                                                      'cfc075744e53e045e6610927c8e9f01d332d9c7f'),
 'backend/src/main/resources/mapper/LessonProgressMapper.xml': ('3573db6baabbd9382639800c04cfbda2b9dcd662',
                                                                '81953c5f4bf6fad079834571f666e936ab523b2c'),
 'backend/src/test/java/com/noncore/assessment/service/StudentLessonNotesReadTest.java': (None,
                                                                                          '3d6e1c175d0b3cd941333b02c7afa9cee3e5a64f')}

def assemble(repo, out):
    if not __debug__:
        raise RuntimeError("Run without -O")
    with tempfile.TemporaryDirectory(prefix="student-notes-git-index-", dir=out) as scratch:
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
        git("apply", "--cached", str(Path(__file__).resolve().with_name("post_pr8_student_lesson_notes.patch")))
        candidate = git("write-tree").decode().strip()
        assert candidate == AFTER and names(BEFORE, candidate) == touched
        assert len(names(MAIN, candidate)) == 127 and not names(MAIN, candidate) & protected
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
