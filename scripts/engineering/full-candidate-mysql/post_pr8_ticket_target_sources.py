"""Assemble the exact source pair, checking every changed path before exporting."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile


BASE = "d8494285dadda3c6c9a76c6b12cedac482098d52"
BEFORE = "8d9cb735cb1341d5578ba94635684ae8f1e79c03"
AFTER = "addb8ccdfa27b7e8792eab4f2d0fd654524a58dc"
MAIN = "ffce5af22f1422e205ca1027818a445e82e51c8a"
HANDOFF = "a3bd65b38fbb57d49ea4cb00c51a16a0e550e1f5"
PINS = {'backend/src/main/java/com/noncore/assessment/mapper/HelpMapper.java': ('45b20166d13b2ead51b175ba785fc804c460be98',
                                                                         'b8f0250eb25bdce9d68dbaad23427712904bb3d3'),
 'backend/src/main/java/com/noncore/assessment/service/impl/HelpServiceImpl.java': ('144927cd27e9ab30dfb2a5d2d4db029817ee0819',
                                                                                    '45cf27bec582f95c3bf0b857bb1cd9620597ca80'),
 'backend/src/main/resources/mapper/HelpMapper.xml': ('7d4f067a74985fc6c8bb0b2ce65af95d4c73e161',
                                                      '0a1c9c4eabdb8d81e3e0d9482bd58ab4494b47bf'),
 'backend/src/test/java/com/noncore/assessment/service/HelpTicketCreationTest.java': ('c497528d3e91255993525a181da387aba3f5d5a5',
                                                                                      '0cbe03b619a02ef0712d3d89d695985f3b0f4df8')}

def assemble(repo, out):
    if not __debug__:
        raise RuntimeError("Run without -O")
    with tempfile.TemporaryDirectory(prefix="ticket-target-git-index-", dir=out) as scratch:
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
        git("apply", "--cached", str(Path(__file__).resolve().with_name("post_pr8_ticket_target.patch")))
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
