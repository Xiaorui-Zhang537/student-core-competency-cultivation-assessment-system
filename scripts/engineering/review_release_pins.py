"""Compare isolated acceptance workflow pins with independently recorded values, offline."""

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys

WORKFLOW = ".github/workflows/full-candidate-mysql.yml"
COMMIT_KEYS = (
    "reconstruction", "grading", "submission", "teacher_before", "frontend_before", "earlier"
)
KEYS = COMMIT_KEYS + (
    "expected_tree", "earlier_tree", "candidate_frontend_tree", "candidate_backend_tree"
)
OID = re.compile(r"[0-9a-f]{40}")


def oid(value):
    return isinstance(value, str) and OID.fullmatch(value) is not None


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate expected pin: {key}")
        result[key] = value
    return result


def read_expected(path):
    expected = json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=unique_object)
    if not isinstance(expected, dict) or expected.keys() != set(KEYS):
        raise ValueError("expected JSON must contain exactly: " + ", ".join(KEYS))
    for key, value in expected.items():
        if not oid(value):
            raise ValueError(f"{key}: expected a full lowercase Git object ID (40 hex)")
    return expected


def workflow_pins(source):
    # Read the current workflow's strict literal form. Never interpret YAML or shell.
    lines = [line.strip() for line in source.splitlines()]

    def literal(key, prefix, selector=None):
        candidates = [line for line in lines if (selector(line) if selector else line.startswith(prefix))]
        if len(candidates) != 1:
            raise ValueError(f"{key}: expected one workflow pin, found {len(candidates)}")
        line = candidates[0]
        value = line.removeprefix(prefix)
        if not line.startswith(prefix) or not oid(value):
            raise ValueError(f"{key}: malformed workflow pin")
        return value

    result = {}
    for key in COMMIT_KEYS + ("expected_tree", "earlier_tree"):
        assignment = re.compile(rf"(?:(?:export|readonly|local)\s+)?{key}\s*=")
        result[key] = literal(key, key + "=", assignment.match)
    for part in ("frontend", "backend"):
        key = f"candidate_{part}_tree"
        command = f'test "$(git -C "$root/git" rev-parse "$tree:{part}")"'
        result[key] = literal(key, command + " = ", lambda line: line.startswith(command))
    return result


def git_read(repo, *args):
    # Use only local objects in the requested repo, including in a partial clone.
    env = {name: value for name, value in os.environ.items() if not name.startswith("GIT_")}
    env.update(GIT_ALLOW_PROTOCOL="", GIT_NO_LAZY_FETCH="1", GIT_OPTIONAL_LOCKS="0", GIT_TERMINAL_PROMPT="0")
    result = subprocess.run(
        ["git", "--no-replace-objects", "-C", str(repo), "cat-file", *args],
        env=env, capture_output=True, encoding="utf-8", check=False, timeout=15,
    )
    if result.returncode:
        raise ValueError(f"local Git object unavailable: {args[-1]}")
    return result.stdout


def verify(repo, workflow_commit, expected):
    if not oid(workflow_commit):
        raise ValueError("--workflow-commit must be a full lowercase commit SHA (40 hex)")
    if git_read(repo, "-t", workflow_commit).strip() != "commit":
        raise ValueError("--workflow-commit is not a commit object")
    observed = workflow_pins(git_read(repo, "blob", f"{workflow_commit}:{WORKFLOW}"))
    mismatches = [
        f"{key}: expected {expected[key]}, workflow pins {observed[key]}"
        for key in KEYS if expected[key] != observed[key]
    ]
    if mismatches:
        raise ValueError("\n".join(mismatches))
    for key in COMMIT_KEYS:
        if git_read(repo, "-t", observed[key]).strip() != "commit":
            raise ValueError(f"{key}: pinned object is not a commit")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=Path("."), help="local checkout containing the commits")
    parser.add_argument("--workflow-commit", required=True, help="full SHA of the proposed or tested workflow commit")
    parser.add_argument("--expected", type=Path, required=True, help="independently recorded pins JSON")
    args = parser.parse_args(argv)
    try:
        verify(args.repo, args.workflow_commit, read_expected(args.expected))
    except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
        print(f"BLOCK release pin review: {exc}", file=sys.stderr)
        return 1
    print(f"OK {args.workflow_commit}: {len(KEYS)} pinned values match the independent record")
    print("Local pin check only; merge results, CI, recovery and release approval are not verified.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
