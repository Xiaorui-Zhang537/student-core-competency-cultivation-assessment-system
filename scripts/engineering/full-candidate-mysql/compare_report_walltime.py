"""Measure complete local report HTTP calls with paired, warmed JVM blocks."""
import argparse
import math
from pathlib import Path
import shutil
import signal
import statistics
import tempfile
import time

import check
import compare_report_access
import course_report
import journey
import report_scale

WARM = 6
TRIALS = 10


def ms_since(start_ns):
    return (time.perf_counter_ns() - start_ns) / 1e6


def nearest_rank(values, q):
    assert values and 0 < q <= 1
    return sorted(values)[math.ceil(len(values) * q) - 1]


def block(port, db, fixture, phase, expected):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    teacher = journey.login("fixtureteacher", 9, "teacher")
    route = report_scale.ROUTE
    sort = "&sortBy=lastActive" if fixture == "boundary" else ""
    search = "boundary-2501" if fixture == "boundary" else "report-fixture-2100"
    csv_route = route + "/export" + ("?sortBy=lastActive" if fixture == "boundary" else "")
    readers = {
        "page": lambda: journey.api(route + "?page=1&size=20" + sort, teacher),
        "csv": lambda: course_report.download(csv_route, teacher),
    }
    actual = {key: read() for key, read in readers.items()}
    filtered = course_report.download(route + "/export?search=" + search, teacher)
    if fixture == "boundary":
        compare_report_access.verify_edges({
            "page": actual["page"],
            "all_csv": actual["csv"],
            "no_assignments": journey.api("/teachers/analytics/course/9/students", teacher),
        })
        student_id, roster_size = 2501, 501
    else:
        report_scale.assert_results(actual["csv"])
        student_id, roster_size = 2100, 200
    assert actual["page"]["total"] == len(actual["csv"]) == roster_size
    assert len(actual["page"]["items"]) == 20
    assert filtered == [row for row in actual["csv"] if int(row["studentId"]) == student_id]
    assert actual["page"]["items"][0]["studentId"] == int(actual["csv"][0]["studentId"])
    actual["filtered"] = filtered
    if expected is not None:
        assert actual == expected, "Report output differs across process blocks"

    samples = {key: [] for key in readers}
    for i in range(WARM + TRIALS):
        # Alternate pagination and CSV order, with different starting order
        # in successive JVM blocks. The request itself is always serial.
        modes = ("page", "csv") if (i + phase) % 2 == 0 else ("csv", "page")
        for mode in modes:
            start = time.perf_counter_ns()
            result = readers[mode]()
            elapsed_ms = ms_since(start)
            assert result == actual[mode], "Report output changed within one JVM block"
            if i >= WARM:
                samples[mode].append(elapsed_ms)
    return actual, samples


def bench(args, work, jars, schema):
    env = check.clean_environment(work)
    db = check.DisposableMySql(work, args.image)
    try:
        jdbc = db.create()
        check.initialize(db, *schema)
        seed = compare_report_access.fixture if args.fixture == "boundary" else report_scale.fixture
        seed(db)
        assert db.sql(b"SELECT @@version;") == "8.4.13"
        order = ("old", "current", "current", "old") if args.fixture == "boundary" else (
            "current", "old", "old", "current")
        expected = None
        observations = []
        for phase, name in enumerate(order):
            run_root = work / f"block-{phase+1}"
            run_root.mkdir()
            tmp, cfg = check.app_options(run_root)
            cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver"]
            cmd = [f"-Djava.io.tmpdir={tmp}", "-jar", str(jars[name]), *cfg]
            with check.application(args.java, cmd, check.database_environment(env, jdbc, db.app_pass), run_root) as port:
                expected, samples = block(port, db, args.fixture, phase, expected)
            observations.append((name, samples))
            med = [f"{key}={statistics.median(data):.1f}" for key, data in samples.items()]
            print(f"BLOCK {args.fixture} {phase+1} {name}: median_ms {' '.join(med)}, n={TRIALS}/route")

        for route in ("page", "csv"):
            pooled = {
                name: [x for version, samples in observations if version == name for x in samples[route]]
                for name in ("old", "current")
            }
            ms = {name: statistics.median(values) for name, values in pooled.items()}
            p95 = {name: nearest_rank(values, .95) for name, values in pooled.items()}
            pairs = [{name: statistics.median(samples[route]) for name, samples in observations[i:i+2]}
                     for i in (0, 2)]
            consistent = all(x["current"] < x["old"] for x in pairs)
            print(f"RESULT {args.fixture} {route}: median_ms {ms['old']:.1f}->{ms['current']:.1f}; "
                  f"descriptive_p95_ms {p95['old']:.1f}->{p95['current']:.1f}; "
                  f"median_reduction_pct={(1-ms['current']/ms['old'])*100:.1f}; "
                  f"both_pairs_faster={consistent}; n={2*TRIALS}/version")
        print(f"PASS {args.fixture}: paired local HTTP timing, all responses matched")
    finally:
        db.close()


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("old", "current"):
        p.add_argument(f"--{name}", type=Path, required=True)
        p.add_argument(f"--{name}-sha", required=True)
    p.add_argument("--image", required=True)
    p.add_argument("--java", required=True)
    p.add_argument("--fixture", choices=("boundary", "graded"), required=True)
    args = p.parse_args()
    check.require(__debug__, "Run with assertions enabled.")
    with tempfile.TemporaryDirectory(prefix="stucore-report-walltime-") as directory:
        work = Path(directory)
        jars, schemas = {}, {}
        for name in ("old", "current"):
            jars[name] = work / (name + ".jar")
            shutil.copyfile(getattr(args, name).resolve(strict=True), jars[name])
            schemas[name] = check.preflight(jars[name], getattr(args, name + "_sha"))
        assert schemas["old"] == schemas["current"]
        bench(args, work, jars, schemas["current"])


if __name__ == "__main__":
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
