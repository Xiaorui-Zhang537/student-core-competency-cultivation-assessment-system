"""A failed browser fixture must not hide its sibling's log or exit code."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


class BrowserFixturePairTest(unittest.TestCase):
    def test_pair_preserves_arguments_logs_and_first_failure(self):
        helper = Path(__file__).with_name("browser-fixture-pair.sh").resolve()
        shell = r"""
set -euo pipefail
source "$1"
run_browser_fixture() {
  printf '%s\n' "$BASHPID" >>"$PIDS"
  if [[ $1 == first ]]; then
    if [[ "$LEFT" == 0 ]]; then sleep 0.08; fi
    printf 'first args: %s\n' "$*"
    return "$LEFT"
  fi
  if [[ "$LEFT" != 0 ]]; then sleep 0.08; fi
  printf 'second args: %s\n' "$*" >&2
  return "$RIGHT"
}
run_browser_pair_after first second --recovery
"""
        for left, right in [(0, 0), (7, 0), (0, 9), (7, 9)]:
            with self.subTest(left=left, right=right), tempfile.TemporaryDirectory() as tmp:
                logs = Path(tmp, "logs")
                logs.mkdir()
                pids = Path(tmp, "pids")
                result = subprocess.run(
                    ["bash", "-c", shell, "fixture-pair-test", str(helper)],
                    env={**os.environ, "TMPDIR": str(logs), "PIDS": str(pids),
                         "LEFT": str(left), "RIGHT": str(right)},
                    capture_output=True, text=True, timeout=10,
                )
                self.assertEqual(result.returncode, left or right, result.stderr)
                self.assertEqual(result.stdout.splitlines()[:2],
                                 ["first args: first after", "second args: second after --recovery"])
                self.assertIn(f"exits {left}/{right})", result.stdout)
                self.assertFalse(list(logs.iterdir()))
                children = set(pids.read_text().splitlines())
                self.assertEqual(len(children), 2)
                for pid in children:
                    with self.assertRaises(ProcessLookupError):
                        os.kill(int(pid), 0)
