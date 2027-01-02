"""Assemble the exact source pair, checking every changed path before exporting."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile


BASE = "5bfc0593f1b6d5642c3ea23fd8256cd57f2f861f"
BEFORE = "18d1a0cb830dc8b94992ef117e3d629cd13844ec"
AFTER = "1f947b6559c9bc6d925b91c2dcda0c4c185fbf43"
MAIN = "ffce5af22f1422e205ca1027818a445e82e51c8a"
HANDOFF = "a3bd65b38fbb57d49ea4cb00c51a16a0e550e1f5"
PINS = {'backend/src/main/java/com/noncore/assessment/mapper/CourseNotificationRecipientMapper.java': (None,
                                                                                                '961001cda99d74c1d07fe2016440c55d7eb7fd94'),
 'backend/src/main/java/com/noncore/assessment/service/impl/NotificationServiceImpl.java': ('6fd876a92c1f27d9871c1f745cb636b4821ffcdc',
                                                                                            'b8dd6bb6b8abd63942eb6a70afb9268424362ed0'),
 'backend/src/test/java/com/noncore/assessment/service/CourseNotificationRecipientsTest.java': (None,
                                                                                                'a5fa4430235e26db1c7672ddb22da263830b4653'),
 'backend/src/test/java/com/noncore/assessment/service/NotificationBatchCommitTest.java': ('17f5ef9ddec425044a900bb9be424d95df0496a8',
                                                                                           '41968c121029893e1a51cd6a7881a64d7bc53a34'),
 'backend/src/test/java/com/noncore/assessment/service/NotificationListPageTest.java': ('71f7f2d74fbbb70a8b372baf1061e7a11662cd73',
                                                                                        '5bfb87929ca80c04d17c437932b448a8550df6ad'),
 'backend/src/test/java/com/noncore/assessment/service/NotificationStatsQueryTest.java': ('60a6e651de5bf4eb0760650592e24eae05fa34ca',
                                                                                          '670c93843f71802ce0a46d23626afb10280baf9d')}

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
        git("apply", "--cached", str(Path(__file__).resolve().with_name("post_pr8_notification_recipients.patch")))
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
