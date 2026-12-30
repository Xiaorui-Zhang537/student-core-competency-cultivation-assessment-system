"""Assemble the exact source pair, checking every changed path before exporting."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile


BASE = "2e898748468c18804d69f00bd48f17b6c7069c7b"
BEFORE = "7381429721b94fd5181c3d6e039f67db37e5eaf0"
AFTER = "d2bb2b4636c8c24b39eac87941d40c8c3d98b8d8"
MAIN = "ffce5af22f1422e205ca1027818a445e82e51c8a"
HANDOFF = "a3bd65b38fbb57d49ea4cb00c51a16a0e550e1f5"
PINS = {'backend/src/main/java/com/noncore/assessment/mapper/HelpMapper.java': ('86f6f34c4292fcf74b84afac465ebf639b45ca47',
                                                                         '45b20166d13b2ead51b175ba785fc804c460be98'),
 'backend/src/main/java/com/noncore/assessment/service/impl/HelpServiceImpl.java': ('40858ec4cb3f428f36125390137d27e0656e0733',
                                                                                    '144927cd27e9ab30dfb2a5d2d4db029817ee0819'),
 'backend/src/main/resources/mapper/HelpMapper.xml': ('6eab55b312acb65f10fcbb283587dfe7ca78848d',
                                                      '7d4f067a74985fc6c8bb0b2ce65af95d4c73e161'),
 'backend/src/test/java/com/noncore/assessment/service/HelpArticleFeedbackTest.java': ('3d3c508988a134ad94bde41c7aa2426a909831f3',
                                                                                       '3b47bd29b1e55e0cf5b93839e4f24d1a469f3135')}

def assemble(repo, out):
    if not __debug__:
        raise RuntimeError("Run without -O")
    with tempfile.TemporaryDirectory(prefix="help-article-git-index-", dir=out) as scratch:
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
        git("apply", "--cached", str(Path(__file__).resolve().with_name("post_pr8_help_article_existence.patch")))
        candidate = git("write-tree").decode().strip()
        assert candidate == AFTER and names(BEFORE, candidate) == touched
        assert len(names(MAIN, candidate)) == 126 and not names(MAIN, candidate) & protected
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
