"""Compare matched, de-identified grading usage records. No API, essay or credentials needed."""
import json
import sys
from collections import defaultdict
from decimal import Decimal


def compare_usage(rows):
    groups = defaultdict(dict)
    versions = set()
    for row in rows:
        case = row["case"]
        usage = row["usage"]
        model, thinking = usage["snapshot"], usage["thinkingRequested"]
        if not isinstance(case, str) or not case.strip() or not model or type(thinking) is not bool:
            raise ValueError("invalid case, snapshot or mode")
        versions.add((usage["priceVersion"], usage["promptVersion"]))
        group = groups[(model, thinking)]
        if case in group:
            raise ValueError("duplicate case in same model and mode")
        runs = usage["runs"]
        if not runs or [r["index"] for r in runs] != list(range(1, len(runs)+1)):
            raise ValueError("missing run or invalid index")
        price = None
        if usage["complete"] is True:
            if any(r["status"] != "ESTIMATED" for r in runs):
                raise ValueError("inconsistent cost status")
            amounts = [Decimal(str(r["estimatedCny"])) for r in runs]
            if any(not v.is_finite() or v <= 0 for v in amounts):
                raise ValueError("invalid price")
            price = sum(amounts)
            if price != Decimal(str(usage["estimatedCny"])):
                raise ValueError("inconsistent total")
        group[case] = (len(runs), price)
    if len(versions) != 1 or not all(next(iter(versions))):
        raise ValueError("one price version and one prompt version required")
    if len({frozenset(g) for g in groups.values()}) != 1:
        raise ValueError("all arms must cover the same cases")
    results = []
    for (model, thinking), group in sorted(groups.items()):
        pending = sum(price is None for _, price in group.values())
        total = None if pending else sum(price for _, price in group.values())
        results.append(dict(snapshot=model, thinking=thinking, cases=len(group),
                            runs=sum(n for n, _ in group.values()), pending=pending,
                            estimated_cny=str(total) if total is not None else None,
                            per_1000_cny=f"{total*1000/len(group):.2f}" if total is not None else None))
    return results


if __name__ == "__main__":
    with open(sys.argv[1], encoding="utf-8") as source:
        print(json.dumps(compare_usage(json.loads(line, parse_float=Decimal)
                                       for line in source if line.strip()), indent=2))
