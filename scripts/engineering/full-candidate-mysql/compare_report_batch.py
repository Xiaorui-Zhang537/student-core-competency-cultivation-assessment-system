"""Compare the exact teacher report before/after bounded latest-submission aggregation."""
import argparse
from pathlib import Path
import shutil
import signal
import statistics
import tempfile
import time

import check
import course_report
import journey
from report_scale import fixture, assert_results, select_count, ROUTE


def edge_cases(db):
    db.sql(b"""
        INSERT INTO courses(id,title,teacher_id,status) VALUES (8,'Separate synthetic course',9,'published');
        INSERT INTO assignments(id,course_id,teacher_id,title,status,assignment_type,deleted) VALUES
        (1059,7,9,'Own make-up','published','normal',FALSE),
        (1060,7,9,'Deleted exercise','published','normal',TRUE),
        (1061,8,9,'Separate course exercise','published','normal',FALSE);
        UPDATE submissions SET submitted_at=NULL WHERE student_id=2002 AND assignment_id=1058;
        UPDATE lesson_progress SET last_studied_at=NULL WHERE student_id IN (2001,2002,2003);
        UPDATE enrollments SET last_access_time='2026-04-10 12:00:00' WHERE student_id=2002 AND course_id=7;
        UPDATE submissions SET submitted_at='2026-03-01 12:00:00' WHERE student_id=2003 AND assignment_id=1058;
        INSERT INTO submissions(assignment_id,student_id,content,status,submitted_at) VALUES
        (1059,2001,'Own latest timestamp','returned','2027-02-01 12:00:00'),
        (1060,2001,'Excluded deleted exercise','submitted','2027-04-01 12:00:00'),
        (1061,2001,'Excluded separate course','submitted','2027-05-01 12:00:00'),
        (1061,2002,'Excluded separate course','submitted','2027-05-01 12:00:00'),
        (1059,2003,'Legacy draft with timestamp','draft','2026-05-01 12:00:00');
    """)


def observe(port, db):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    token = journey.login("fixtureteacher", 9, "teacher")
    paths = (
        ("page", lambda: journey.api(ROUTE + "?page=1&size=20&sortBy=lastActive", token)),
        ("all_csv", lambda: course_report.download(ROUTE + "/export?sortBy=lastActive", token)),
        ("filter_csv", lambda: course_report.download(ROUTE + "/export?search=report-fixture-2002", token)),
    )
    result, counts, timings = {}, {}, {}
    for label, run in paths:
        first = run()
        before = select_count(db)
        result[label] = run()
        counts[label] = select_count(db) - before
        assert first == result[label]
        samples = []
        for _ in range(6):
            start = time.perf_counter_ns()
            payload = run()
            samples.append((time.perf_counter_ns() - start) / 1e6)
            assert payload == first
        timings[label] = samples
    csv = result["all_csv"]
    assert_results(csv)
    assert result["page"]["total"] == 200 and len(result["page"]["items"]) == 20
    assert [r["studentId"] for r in csv[:20]] == [str(r["studentId"]) for r in result["page"]["items"]]
    by_id = {r["studentId"]: r for r in csv}
    assert csv[0]["studentId"] == "2001"
    assert by_id["2001"]["lastActiveAt"].startswith("2027-02-01")
    assert by_id["2002"]["lastActiveAt"].startswith("2026-04-10")
    assert by_id["2003"]["lastActiveAt"].startswith("2026-05-01")
    assert result["filter_csv"] == [by_id["2002"]]
    return result, counts, timings


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--before", type=Path, required=True)
    p.add_argument("--after", type=Path, required=True)
    p.add_argument("--before-sha", required=True)
    p.add_argument("--after-sha", required=True)
    p.add_argument("--image", required=True)
    p.add_argument("--java", required=True)
    args = p.parse_args()
    check.require(__debug__, "Run with assertions enabled.")
    with tempfile.TemporaryDirectory(prefix="stucore-report-batch-") as tmp:
        root = Path(tmp)
        jars = {label: root / (label + ".jar") for label in ("before", "after")}
        for label, dest in jars.items():
            shutil.copyfile(getattr(args, label).resolve(strict=True), dest)
            schema, table_count = check.preflight(dest, getattr(args, label + "_sha"))
        db = check.DisposableMySql(root, args.image)
        env = check.clean_environment(root)
        try:
            port = db.create()
            check.initialize(db, schema, table_count)
            fixture(db)
            edge_cases(db)
            java_tmp, cfg = check.app_options(root)
            cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver"]
            db_env = check.database_environment(env, port, db.app_pass)
            reference, measured = None, {}
            for label in ("before", "after", "after", "before"):
                cmd = [f"-Djava.io.tmpdir={java_tmp}", "-jar", str(jars[label]), *cfg]
                with check.application(args.java, cmd, db_env, root) as http:
                    payload, counters, timing = observe(http, db)
                if reference is None:
                    reference = payload
                assert payload == reference, "Teacher list or CSV output changed."
                if label in measured:
                    assert measured[label] == counters
                measured[label] = counters
                print(f"{label} native Com_select {counters}, per-block n=6 median_ms "
                      f"{ {key: round(statistics.median(value), 2) for key, value in timing.items()} }")
            assert all(measured["before"][k] - measured["after"][k] == 199 for k in measured["before"]), measured
            print("PASS exact list/CSV parity and 199 fewer native SELECTs on all 3 report shapes")
        finally:
            db.close()


if __name__ == "__main__":
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
