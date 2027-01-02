"""Assemble the exact source pair, checking every changed path before exporting."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile


BASE = "bbd672b6775a13dfaae777f925923378faef9e1b"
BEFORE = "6e4337e19e5a5f1d94f3f9a13153dd7109fd70ba"
AFTER = "e895e586a26655f98530e49aafb0357d6ffb6e9b"
MAIN = "ffce5af22f1422e205ca1027818a445e82e51c8a"
HANDOFF = "a3bd65b38fbb57d49ea4cb00c51a16a0e550e1f5"
PINS = {'backend/src/main/java/com/noncore/assessment/controller/NotificationController.java': ('d0a84a6789836df94a648434a0ceedaee1877cae',
                                                                                         '4f03a824b39fd6cabf4ceb9d55bbe7dc583cf1ed'),
 'backend/src/main/java/com/noncore/assessment/mapper/NotificationMapper.java': ('1071ed673a49ba687297748275489a02488671a5',
                                                                                 'c6d800ea1a9adfadb1c9f8756f8307d5006400ec'),
 'backend/src/main/java/com/noncore/assessment/service/NotificationService.java': ('7e1de8232004b0878384ae6e3bf15fb08e8a9826',
                                                                                   'ac1915f179272f547ae0642f65a8209002154129'),
 'backend/src/main/java/com/noncore/assessment/service/impl/NotificationServiceImpl.java': ('b8dd6bb6b8abd63942eb6a70afb9268424362ed0',
                                                                                            'b071d2a4dcbc391b7a9950d3c83fb9a1a7e7da80'),
 'backend/src/main/resources/mapper/NotificationMapper.xml': ('076e1d1afb367e17bd8120ebf173d172abc1f670',
                                                              'c70a72d2a6754a95aebcb865a2a24e39af4b1fe5'),
 'backend/src/test/java/com/noncore/assessment/service/NotificationListFilterTest.java': (None,
                                                                                          '7b46a827eb92f49ddb43f95db47328d73f4305f4'),
 'backend/src/test/java/com/noncore/assessment/service/NotificationListPageTest.java': ('5bfb87929ca80c04d17c437932b448a8550df6ad',
                                                                                        '7ee2d9fcb39f201685baca50abab1f292b6960ad')}


def assemble(repo, out):
    if not __debug__:
        raise RuntimeError("Run without -O")
    with tempfile.TemporaryDirectory(prefix="notification-git-index-", dir=out) as scratch:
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
        git("apply", "--cached", str(Path(__file__).resolve().with_name("post_pr8_notification_filters.patch")))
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
