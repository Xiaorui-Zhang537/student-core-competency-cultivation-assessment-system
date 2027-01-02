"""Compare narrow grouped enrollment-access reads on a native teacher report."""
from pathlib import Path

import check
import compare_report_completion
import compare_report_weekly


def fixture(db):
    compare_report_completion.fixture(db)
    db.sql(b"""
        UPDATE enrollments SET last_access_time='2026-12-01 09:00:00'
        WHERE course_id=7 AND student_id IN (2001,2002);
        UPDATE enrollments SET status='completed', last_access_time='2027-03-02 10:30:35'
        WHERE course_id=7 AND student_id=2501;
        INSERT INTO courses(id,title,teacher_id,status) VALUES (10,'Other course visit',9,'published');
        INSERT INTO enrollments(course_id,student_id,status,last_access_time) VALUES
        (10,2017,'active','2027-04-03 12:00:00');
        INSERT INTO users(id,username,email,password,role,status) VALUES
        (2502,'dropped-2502','dropped-2502@example.test','unused-fixture-only','student','active');
        INSERT INTO enrollments(course_id,student_id,status,last_access_time) VALUES
        (7,2502,'dropped','2027-05-01 12:00:00');
        UPDATE lesson_progress
        SET last_studied_at='2027-02-09 12:00:00'
        WHERE lesson_id=7202 AND student_id=2010;
        UPDATE enrollments SET last_access_time='2027-02-01 12:00:00'
        WHERE course_id=7 AND student_id=2010;
    """)


def verify_edges(output):
    compare_report_completion.verify_edges(output)
    by_id = {int(row["studentId"]): row["lastActiveAt"] for row in output["all_csv"]}
    assert len(by_id) == 501 and 2502 not in by_id
    assert [row["studentId"] for row in output["page"]["items"][:2]] == [2501, 2010]
    assert by_id[2501] == "2027-03-02T10:30:35"
    assert by_id[2010] == "2027-02-09T12:00"
    assert by_id[2001] == "2027-02-01T12:00"
    assert by_id[2002] == "2026-12-01T09:00"
    assert by_id[2017] == "2026-01-01T00:00:17"
    assert {row["studentId"]: row.get("lastActiveAt") for row in output["no_assignments"]["items"]
            if row["studentId"] in (2001, 2002)} == {2001: "2026-01-10T12:00", 2002: None}


def main():
    import argparse
    import shutil
    import tempfile

    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("before", "after"):
        parser.add_argument(f"--{name}", type=Path, required=True)
        parser.add_argument(f"--{name}-sha", required=True)
    parser.add_argument("--image", required=True)
    parser.add_argument("--java", required=True)
    args = parser.parse_args()
    check.require(__debug__, "Run with assertions enabled.")
    with tempfile.TemporaryDirectory(prefix="stucore-report-access-") as tmp:
        root = Path(tmp)
        jars = {name: root / (name + ".jar") for name in ("before", "after")}
        schemas = {}
        for name, dest in jars.items():
            shutil.copyfile(getattr(args, name).resolve(strict=True), dest)
            schemas[name] = check.preflight(dest, getattr(args, name + "_sha"))
        assert schemas["before"] == schemas["after"]
        db = check.DisposableMySql(root, args.image)
        env = check.clean_environment(root)
        try:
            jdbc = db.create()
            check.initialize(db, *schemas["after"])
            fixture(db)
            java_tmp, cfg = check.app_options(root)
            cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver"]
            db_env = check.database_environment(env, jdbc, db.app_pass)
            results = {}
            for name, jar in jars.items():
                cmd = [f"-Djava.io.tmpdir={java_tmp}", "-jar", str(jar), *cfg]
                with check.application(args.java, cmd, db_env, root) as http:
                    results[name] = compare_report_weekly.observe(http, db)
                    verify_edges(results[name][0])
            prior, counts = results["before"]
            candidate, new_counts = results["after"]
            assert prior == candidate, "Enrollment-access batching changed the actual teacher output."
            print(f"Native Com_select {counts} -> {new_counts}")
            delta = {key: counts[key] - new_counts[key] for key in counts}
            assert delta == {"page": 499, "all_csv": 499, "filtered": 499, "empty": 0, "no_assignments": 1}, delta
            print("PASS 501-person enrollment-access parity and exact database query reduction")
        finally:
            db.close()


if __name__ == "__main__":
    import signal
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
