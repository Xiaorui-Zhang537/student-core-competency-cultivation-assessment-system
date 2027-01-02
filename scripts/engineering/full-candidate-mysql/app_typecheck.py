"""Check the Vue app against reviewed compiler debt, never the empty references project.

Run with the candidate frontend as the sole argument. Update the sibling JSON by
review when removing fixed diagnostics. Do not regenerate it to accept new debt.
"""
import json
import re
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path


HEADER = re.compile(r"^(src/.+?)\(\d+,\d+\): error (TS\d+: .+)$")


def read_report(output, root):
    """Keep multiplicity and full multiline messages. Only locations may move."""
    messages = []
    files = set()
    replacements = sorted({
        (str(root), "<frontend>"),
        (str((root / "node_modules").resolve()), "<frontend>/node_modules"),
    }, key=lambda pair: -len(pair[0]))
    for line in output.splitlines():
        if not line.strip():
            continue
        match = HEADER.fullmatch(line)
        if match:
            messages.append(match[1] + ": " + match[2])
        elif line.startswith("  ") and messages:
            messages[-1] += "\n" + line
        elif line.startswith("/") and Path(line).is_file():
            files.add(line)
        else:
            raise ValueError(f"Unexpected vue-tsc output: {line[:400]}")
    normalized = []
    for msg in messages:
        for source, target in replacements:
            msg = msg.replace(source + "/", target + "/")
        normalized.append(msg)
    return Counter(normalized), files


def verify(output, rc, root, baseline):
    found, files = read_report(output, root)
    for name in ("src/main.ts", "src/App.vue", "src/api/notification.api.ts"):
        if str(root / name) not in files:
            raise ValueError(f"Application file not checked: {name}")
    if rc != (2 if found else 0):
        raise ValueError(f"Unexpected compiler exit {rc} with {sum(found.values())} diagnostics")
    extra = found - Counter(baseline)
    if extra:
        raise ValueError("New application diagnostics:\n" + "\n".join(extra.elements()))
    return sum(found.values()), len(baseline) - sum(found.values())


def main():
    root = Path(sys.argv[1]).resolve()
    baseline = json.loads(Path(__file__).with_name("app-typecheck-baseline.json").read_text())
    with tempfile.TemporaryDirectory() as temp:
        run = subprocess.run([
            str(root / "node_modules/.bin/vue-tsc"), "-p", "tsconfig.app.json",
            "--noEmit", "--pretty", "false", "--listFiles", "--tsBuildInfoFile",
            str(Path(temp) / "app.tsbuildinfo"),
        ], cwd=root, capture_output=True, text=True, timeout=180)
    if run.stderr:
        raise SystemExit("Unexpected compiler stderr: " + run.stderr[:2000])
    debt, removed = verify(run.stdout, run.returncode, root, baseline)
    print(f"PASS explicit Vue app typecheck ratchet: {debt} known, {removed} resolved, 0 new")


if __name__ == "__main__":
    main()
