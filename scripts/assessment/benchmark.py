"""Offline, paired evaluation of anonymized writing assessments (Python 3.9+)."""
import argparse
import json
import math
from collections import defaultdict
from pathlib import Path
from statistics import mean


def final_answer(response):
    """Extract only a completed OpenAI-compatible Chat Completions answer."""
    choices = response.get("choices")
    if not isinstance(choices, list) or len(choices) != 1:
        raise ValueError("expected exactly one choice")
    choice = choices[0]
    if not isinstance(choice, dict) or choice.get("finish_reason") != "stop":
        raise ValueError("generation incomplete")
    message = choice.get("message")
    if not isinstance(message, dict) or message.get("refusal") or message.get("tool_calls"):
        raise ValueError("not a final answer")
    content = message.get("content")
    if not isinstance(content, str) or not content.strip():
        raise ValueError("no final text")
    result = json.loads(content)
    if not isinstance(result, dict) or not result:
        raise ValueError("expected a non-empty report")
    return result


def quadratic_kappa(pairs):
    """Quadratic weighted kappa on integer levels. Degenerate samples return None."""
    if not pairs:
        return None
    observed = mean((x - y) ** 2 for x, y in pairs)
    x, y = zip(*pairs)
    expected = mean(t*t for t in x) + mean(t*t for t in y) - 2 * mean(x) * mean(y)
    return 1 - observed / expected if expected > 0 else None


def ratio(numerator, denominator):
    return numerator / denominator if denominator else None


def validate(row):
    for key in ("case", "arm", "rubric"):
        if not isinstance(row[key], str) or not row[key].strip():
            raise ValueError(f"invalid {key}")
    if not isinstance(row["gold"], dict) or not row["gold"]:
        raise ValueError("teacher reference required")
    if row["rubric"] not in ("essay-1-5", "literacy-0-4"):
        raise ValueError("unknown rubric")
    low = 1 if row["rubric"] == "essay-1-5" else 0
    for key in ("gold", "scores"):
        scores = row[key]
        if not isinstance(scores, dict) or scores.keys() != row["gold"].keys():
            raise ValueError("item keys must match, use null for unscored items")
        for value in scores.values():
            if value is not None and (type(value) is not int or not low <= value <= low + 4):
                raise ValueError(f"invalid {key} level")
    for key in ("complete", "accepted", "actionable"):
        if type(row[key]) is not bool:
            raise ValueError(f"invalid {key}")
    if not row["complete"] and (row["accepted"] or row["actionable"]
                                or any(v is not None for v in row["scores"].values())):
        raise ValueError("incomplete response cannot be scored or accepted")
    for key in ("cost_cny", "elapsed_ms", "review_seconds"):
        value = row[key]
        if type(value) not in (float, int) or not math.isfinite(value) or value < 0:
            raise ValueError(f"invalid {key}")
    if any(type(row[k]) is not int for k in ("supported", "citations")):
        raise ValueError("invalid citation count")
    if not 0 <= row["supported"] <= row["citations"]:
        raise ValueError("invalid citation count")
    if row["accepted"] and any(v is not None for v in row["scores"].values()) and not row["supported"]:
        raise ValueError("accepted scores require supporting evidence")


def summarize(rows):
    n = len(rows)
    cost = sum(r["cost_cny"] for r in rows)
    accepted = sum(r["accepted"] for r in rows)
    per_item = {}
    for key in sorted(rows[0]["gold"]):
        valid = [(r["gold"][key], r["scores"][key]) for r in rows if r["complete"]]
        pairs = [(x, y) for x, y in valid if x is not None and y is not None]
        expected = sum(r["gold"][key] is not None for r in rows)
        per_item[key] = {
            "paired": len(pairs), "expected": expected,
            "score_coverage": ratio(len(pairs), expected),
            "false_scores": sum(x is None and y is not None for x, y in valid),
            "unscorable": n - expected,
            "mae": mean(abs(x-y) for x, y in pairs) if pairs else None,
            "qwk": quadratic_kappa(pairs),
        }
    return {
        "cases": n, "complete_rate": mean(r["complete"] for r in rows),
        "accepted_rate": accepted/n, "actionable_rate": mean(r["actionable"] for r in rows),
        "evidence_support": ratio(sum(r["supported"] for r in rows), sum(r["citations"] for r in rows)),
        "mean_review_seconds": mean(r["review_seconds"] for r in rows),
        "p95_ms": sorted(r["elapsed_ms"] for r in rows)[math.ceil(0.95*n)-1],
        "total_cny": cost, "cny_per_accepted_report": ratio(cost, accepted),
        "items": per_item,
    }


def compare(records):
    by_arm = defaultdict(dict)
    refs = {}
    rubric = keys = None
    for index, row in enumerate(records, 1):
        try:
            validate(row)
            if rubric is None:
                rubric, keys = row["rubric"], row["gold"].keys()
            if row["rubric"] != rubric or row["gold"].keys() != keys:
                raise ValueError("compare one fixed rubric and item set at a time")
            case = row["case"]
            if refs.setdefault(case, row["gold"]) != row["gold"]:
                raise ValueError("teacher references differ across arms")
            arm = by_arm[row["arm"]]
            if case in arm:
                raise ValueError("duplicate case within arm")
            arm[case] = row
        except (KeyError, TypeError, ValueError) as error:
            raise ValueError(f"record {index}: {error}") from error
    if len(by_arm) < 2 or any(arm.keys() != refs.keys() for arm in by_arm.values()):
        raise ValueError("need at least two arms with identical cases, including failures")
    return {name: summarize(list(arm.values())) for name, arm in by_arm.items()}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path, help="teacher-reviewed JSONL, no student text")
    args = parser.parse_args()
    with args.file.open(encoding="utf-8") as stream:
        print(json.dumps(compare(json.loads(line) for line in stream if line.strip()),
                         allow_nan=False, indent=2, ensure_ascii=False))
