"""Assemble the exact source pair, checking every changed path before exporting."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile


BASE = "8a16ef6d4ef24e8e7e731241fecc4b06c52a5838"
BEFORE = "6d2b9d26f05736acaddaee3f736b2b46f8733d28"
AFTER = "02dd0330ba61dd3b8ab94c3651e8d566715d58cc"
MAIN = "ffce5af22f1422e205ca1027818a445e82e51c8a"
HANDOFF = "a3bd65b38fbb57d49ea4cb00c51a16a0e550e1f5"
PINS = {'backend/src/main/java/com/noncore/assessment/mapper/TagMapper.java': ('96ed014c9d161422f7bcc67819f41e4bdb5ede36',
                                                                        '8c456e07bc63225a7e77342e597bd0f284f53b64'),
 'backend/src/main/java/com/noncore/assessment/service/impl/CommunityServiceImpl.java': ('d039530e073dae8b9f80de9ffcd4a97a2f793777',
                                                                                         '1183e55dd2d02c4657823212307fb22b87edebba'),
 'backend/src/main/resources/mapper/TagMapper.xml': ('5fc491973a683f27f2a95531a78b9a7547c1d80a',
                                                     '954915f25d38e74b8f178ef06388a5739e0a5621'),
 'backend/src/test/java/com/noncore/assessment/mapper/TagIdentityTest.java': (None,
                                                                              '72895360cc942b3a0fa0ed2edce06d7d3802874f')}

def assemble(repo, out):
    if not __debug__:
        raise RuntimeError("Run without -O")
    with tempfile.TemporaryDirectory(prefix="tag-identities-git-index-", dir=out) as scratch:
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
        git("apply", "--cached", str(Path(__file__).resolve().with_name("post_pr8_tag_identities.patch")))
        candidate = git("write-tree").decode().strip()
        assert candidate == AFTER and names(BEFORE, candidate) == touched
        assert len(names(MAIN, candidate)) == 146 and not names(MAIN, candidate) & protected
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
