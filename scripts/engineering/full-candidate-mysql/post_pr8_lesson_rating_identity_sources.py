"""Assemble the exact source pair, checking every changed path before exporting."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile


BASE = "08ca12d9737fe093ef13556eaebbbdb269407175"
BEFORE = "1361805841297c6bf0b582a36d3a9131587e9925"
AFTER = "f5cd1d99467d6ba3d0699b623fa52d6e029d6791"
MAIN = "ffce5af22f1422e205ca1027818a445e82e51c8a"
HANDOFF = "a3bd65b38fbb57d49ea4cb00c51a16a0e550e1f5"
PINS = {'backend/src/main/java/com/noncore/assessment/mapper/LessonMapper.java': ('ce8216c896431c9ba3e925b50c50de0bec7d56c8',
                                                                           '11e4224d67a3cbf054529714733ef51b729df5b6'),
 'backend/src/main/java/com/noncore/assessment/service/impl/LessonServiceImpl.java': ('a9a99292a120b9cc402cba06146fd777e5c970a2',
                                                                                      '8ffc418273ffd34616c948674ddfddc5f56b4171'),
 'backend/src/main/resources/mapper/LessonMapper.xml': ('e5ecc590670c3fa462728b4f56b8f97fcbfed01c',
                                                        '1ac31853a541557306e7d9f138ffac190a07fef1'),
 'backend/src/test/java/com/noncore/assessment/mapper/LessonFeedbackIdentityTest.java': (None,
                                                                                         'f2b6801d5ee4b54edc0a2b5e3fa0612a506ad63b')}

def assemble(repo, out):
    if not __debug__:
        raise RuntimeError("Run without -O")
    with tempfile.TemporaryDirectory(prefix="lesson-rating-git-index-", dir=out) as scratch:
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
        git("apply", "--cached", str(Path(__file__).resolve().with_name("post_pr8_lesson_rating_identity.patch")))
        candidate = git("write-tree").decode().strip()
        assert candidate == AFTER and names(BEFORE, candidate) == touched
        assert len(names(MAIN, candidate)) == 129 and not names(MAIN, candidate) & protected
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
