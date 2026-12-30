"""Assemble the exact source pair, checking every changed path before exporting."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile


BASE = "04d0ee31a9d7c322d5514bdbc4282ba99f930d9d"
BEFORE = "333712911a7e6f5a146af4a9353db311b0b19588"
AFTER = "8d9cb735cb1341d5578ba94635684ae8f1e79c03"
MAIN = "ffce5af22f1422e205ca1027818a445e82e51c8a"
HANDOFF = "a3bd65b38fbb57d49ea4cb00c51a16a0e550e1f5"
PINS = {'backend/src/main/java/com/noncore/assessment/mapper/PostCommentMapper.java': ('3b485aa3da673fff8e4ead5f6240afa5b4d1eec4',
                                                                                '536d7207b33b78c2d13851ffe532b70abc9d3137'),
 'backend/src/main/java/com/noncore/assessment/mapper/PostMapper.java': ('42c155384363ede43ca0da3a4dc5a4eb79566011',
                                                                         'a63e49a77373fe086af458b87f97b13f777ca9b8'),
 'backend/src/main/java/com/noncore/assessment/mapper/projection/PostNotificationTarget.java': (None,
                                                                                                '28664fdb5c7ea44e3250d7c8c90559c8869bddf4'),
 'backend/src/main/java/com/noncore/assessment/service/impl/CommunityServiceImpl.java': ('8b65fc2ba2dc2664cfb8e67e1781757625bd1075',
                                                                                         'd039530e073dae8b9f80de9ffcd4a97a2f793777'),
 'backend/src/main/resources/mapper/PostCommentMapper.xml': ('84365b1361ff304958513c76e74281b241345307',
                                                             'ba44a2eb2e9076d31c30c31eed718a31940cf228'),
 'backend/src/main/resources/mapper/PostMapper.xml': ('e144c8282594a7ab03bf00c477336054e0830199',
                                                      'e87eab27b23d28c7efca631ef14e9ff009a39acf'),
 'backend/src/test/java/com/noncore/assessment/mapper/CommunityNotificationTargetTest.java': (None,
                                                                                              'e00fa88d6dcfa49aa76ba1cbde7b5f8e5e6b7169')}

def assemble(repo, out):
    if not __debug__:
        raise RuntimeError("Run without -O")
    with tempfile.TemporaryDirectory(prefix="comment-notice-targets-git-index-", dir=out) as scratch:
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
        git("apply", "--cached", str(Path(__file__).resolve().with_name("post_pr8_comment_notice_targets.patch")))
        candidate = git("write-tree").decode().strip()
        assert candidate == AFTER and names(BEFORE, candidate) == touched
        assert len(names(MAIN, candidate)) == 142 and not names(MAIN, candidate) & protected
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
