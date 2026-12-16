"""Compare the old/new teacher first-load rank request sequences on one owned fixture.

Measure HTTP response completion, not Chrome rendering or production latency.
"""
import argparse
import json
from pathlib import Path
import signal
import statistics
import tempfile
import time

import check
import journey
import report_batch_boundary
import report_scale


def measure(port, db, roster):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    token = journey.login("fixtureteacher", 9, "teacher")

    def read(size):
        route = report_scale.ROUTE + f"?page=1&size={size}&sortBy=radar"
        status, payload = journey.call(route, token)
        assert status == 200, status
        body = json.loads(payload)
        assert body["code"] == 200
        return body["data"], len(payload)

    small, small_bytes = read(10)
    pool, pool_bytes = read(1000)
    assert small["items"] == pool["items"][:10]
    assert small["total"] == pool["total"] == len(pool["items"]) == roster
    assert {item["studentId"] for item in pool["items"]} == set(range(2001, 2001 + roster))
    for name in ("averageProgress", "averageGrade", "activeStudents", "passRate"):
        assert small[name] == pool[name], name

    def observe(mode):
        before = report_scale.select_count(db)
        start = time.perf_counter_ns()
        initial = read(10 if mode == "before" else 1000)
        first_ms = (time.perf_counter_ns() - start) / 1e6
        final = read(1000) if mode == "before" else initial
        ready_ms = (time.perf_counter_ns() - start) / 1e6
        queries = report_scale.select_count(db) - before
        assert initial == ((small, small_bytes) if mode == "before" else (pool, pool_bytes))
        assert final == (pool, pool_bytes)
        return {
            "first_ms": round(first_ms, 2), "ready_ms": round(ready_ms, 2),
            "selects": queries, "first_bytes": initial[1],
            "total_bytes": initial[1] + final[1] if mode == "before" else initial[1],
        }

    samples = {"before": [], "after": []}
    # The first block is warm-up. Reverse order across pairs so neither shape always runs first.
    for pair in range(10):
        order = ("before", "after") if pair % 2 == 0 else ("after", "before")
        for mode in order:
            values = observe(mode)
            if pair >= 2:
                samples[mode].append(values)
    names = samples["before"][0]
    med = {mode: {key: statistics.median(s[key] for s in values) for key in names}
           for mode, values in samples.items()}
    for mode in samples:
        assert len(samples[mode]) == 8
        for col in ("first_bytes", "total_bytes"):
            assert len({s[col] for s in samples[mode]}) == 1, (mode, col)
    def count_shape(size):
        start = report_scale.select_count(db)
        actual = read(size)
        count = report_scale.select_count(db) - start
        assert actual == ((small, small_bytes) if size == 10 else (pool, pool_bytes))
        return count

    counts = {"size10": count_shape(10), "size1000": count_shape(1000)}
    assert counts["size10"] > 0 and counts["size1000"] > 0, counts
    # SHOW GLOBAL STATUS is observed in a separate SQL session. Two single-request
    # samples have two measurement brackets, while each old/new trial has one.
    # Report the raw counts and a blank bracket; compare the like-for-like trials.
    blank_start = report_scale.select_count(db)
    empty_bracket = report_scale.select_count(db) - blank_start
    print("INITIAL_RANK_PROFILE=" + json.dumps({
        "roster": roster, "median": med, "individual_selects": counts,
        "empty_bracket_selects": empty_bracket, "samples": samples
    }, separators=(",", ":"), sort_keys=True))
    assert min(s["selects"] for s in samples["before"]) > max(s["selects"] for s in samples["after"]) > 0, med
    print(f"PASS {roster}-student MySQL report parity, identical order and one fewer complete report SELECT sequence")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("jar", type=Path)
    parser.add_argument("--sha", required=True)
    parser.add_argument("--image", required=True)
    parser.add_argument("--java", required=True)
    args = parser.parse_args()
    check.require(__debug__, "Run with assertions enabled.")
    jar = args.jar.resolve(strict=True)
    schema = check.preflight(jar, args.sha)
    for roster, seed in ((501, report_batch_boundary.fixture), (200, report_scale.fixture)):
        with tempfile.TemporaryDirectory(prefix="stucore-initial-rank-") as tmp:
            root = Path(tmp)
            db = check.DisposableMySql(root, args.image)
            try:
                jdbc = db.create()
                check.initialize(db, *schema)
                seed(db)
                java_tmp, cfg = check.app_options(root)
                cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver"]
                cmd = [f"-Djava.io.tmpdir={java_tmp}", "-jar", str(jar), *cfg]
                env = check.database_environment(check.clean_environment(root), jdbc, db.app_pass)
                with check.application(args.java, cmd, env, root) as port:
                    measure(port, db, roster)
            finally:
                db.close()


if __name__ == "__main__":
    def stop(_signum, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
