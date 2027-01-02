"""Compare projected lesson activity against real own-course reports."""
from pathlib import Path

import check
import course_report
import journey
import report_batch_boundary
from report_scale import ROUTE, fixture as scale_fixture, select_count


def fixture(db):
    scale_fixture(db)
    db.sql(b"""
        UPDATE submissions SET submitted_at='2026-01-01 00:00:00' WHERE assignment_id=1058;
        UPDATE lesson_progress SET last_studied_at='2026-01-01 00:00:00' WHERE course_id=7;
        UPDATE lesson_progress SET completed=CASE lesson_id
            WHEN 7101 THEN 2 WHEN 7102 THEN -1 WHEN 7103 THEN -2 ELSE NULL END,
            status=IF(lesson_id=7104,'deleted',status),
            last_studied_at=IF(lesson_id=7104,'2026-02-01 12:00:00',NULL)
        WHERE student_id=2001 AND course_id=7;
        DELETE FROM lesson_progress WHERE student_id IN (2002,2004) AND course_id=7;
        UPDATE enrollments SET last_access_time='2026-03-01 12:00:00' WHERE course_id=7 AND student_id IN (2002,2006);
        INSERT INTO courses(id,title,teacher_id,status) VALUES(8,'Separate lesson activity fixture',9,'published');
        INSERT INTO lessons(id,course_id,title,order_index) VALUES(8101,8,'Separate lesson',1);
        INSERT INTO lesson_progress(lesson_id,student_id,course_id,completed,last_studied_at) VALUES
        (8101,2001,8,1,'2026-04-01 12:00:00'),(7101,2004,8,1,'2026-05-01 12:00:00');
        UPDATE submissions SET submitted_at='2026-02-05 12:00:00' WHERE assignment_id=1058 AND student_id=2005;
        INSERT INTO assignments(id,course_id,teacher_id,title,status,assignment_type,lesson_id)
        VALUES(1059,7,9,'Bound lesson exercise','published','course_bound',7104);
        INSERT INTO submissions(assignment_id,student_id,content,status,submitted_at)
        VALUES(1059,2007,'Qualifying bound exercise','submitted',NULL);
    """)


def observe(port, db):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    token = journey.login("fixtureteacher", 9, "teacher")
    shapes = {
        "page": lambda: journey.api(ROUTE + "?page=1&size=20&sortBy=lastActive", token),
        "all_csv": lambda: course_report.download(ROUTE + "/export?sortBy=lastActive", token),
        "filtered": lambda: course_report.download(ROUTE + "/export?search=report-fixture-2004", token),
    }
    results, counts = {}, {}
    for name, operation in shapes.items():
        first = operation()
        before = select_count(db)
        results[name] = operation()
        counts[name] = select_count(db) - before
        assert results[name] == first
    rows = {int(row["studentId"]): row for row in results["all_csv"]}
    assert len(rows) == results["page"]["total"] == 200
    assert len(results["page"]["items"]) == 20
    assert [r["studentId"] for r in results["all_csv"][:20]] == [
        str(r["studentId"]) for r in results["page"]["items"]]
    for sid, (completed, progress, active) in {
        2001: (2, 0, "2026-02-01T12:00"),
        2002: (0, 0, "2026-03-01T12:00"),
        2004: (0, 100, "2026-01-01T00:00"),
        2005: (1, 25, "2026-02-05T12:00"),
        2006: (2, 50, "2026-03-01T12:00"),
        2007: (3, 100, "2026-01-01T00:00"),
    }.items():
        row = rows[sid]
        assert (int(row["completedLessons"]), int(row["progress"]), row["lastActiveAt"]) == (
            completed, progress, active), (sid, row["completedLessons"], row["progress"], row["lastActiveAt"])
    assert results["filtered"] == [rows[2004]]
    return results, counts


def large_fixture(db):
    report_batch_boundary.fixture(db)
    db.sql(b"""
        INSERT INTO lessons(id,course_id,title,order_index) VALUES
        (7101,7,'First exercise',1),(7102,7,'Second exercise',2),
        (7103,7,'Third exercise',3),(7104,7,'Fourth exercise',4),
        (9101,9,'Lesson with no assignment',1);
        INSERT INTO lesson_progress(lesson_id,student_id,course_id,completed,status,last_studied_at) VALUES
        (7101,2001,7,-1,'completed','2026-01-01 12:00:00'),
        (7102,2001,7,2,'completed','2026-01-02 12:00:00'),
        (7103,2001,7,-2,'not_started','2026-01-03 12:00:00'),
        (7104,2001,7,NULL,'deleted','2027-03-01 12:00:00'),
        (7101,2002,7,NULL,'not_started','2026-12-01 12:00:00'),
        (7101,2501,7,1,'completed','2027-02-15 12:00:00'),
        (9101,2002,9,1,'completed','2028-01-01 12:00:00');
    """)


def observe_large(port, db):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    token = journey.login("fixtureteacher", 9, "teacher")
    reads = {
        "page": lambda: journey.api(ROUTE + "?page=1&size=20&sortBy=lastActive", token),
        "all_csv": lambda: course_report.download(ROUTE + "/export?sortBy=lastActive", token),
        "filtered": lambda: course_report.download(ROUTE + "/export?search=boundary-2501", token),
        "empty": lambda: journey.api(report_batch_boundary.EMPTY_ROSTER, token),
        "no_assignments": lambda: journey.api(report_batch_boundary.EMPTY_ASSIGNMENTS + "?sortBy=lastActive", token),
    }
    results, counts = {}, {}
    for name, operation in reads.items():
        first = operation()
        before = select_count(db)
        results[name] = operation()
        counts[name] = select_count(db) - before
        assert first == results[name], name
    rows = {int(row["studentId"]): row for row in results["all_csv"]}
    assert set(rows) == set(report_batch_boundary.STUDENTS)
    assert len(results["all_csv"]) == results["page"]["total"] == 501
    assert [int(row["studentId"]) for row in results["all_csv"][:20]] == [
        row["studentId"] for row in results["page"]["items"]]
    assert [int(row["studentId"]) for row in results["all_csv"][:3]] == [2001, 2501, 2002]
    for sid, (completed, progress, last) in {
        2001: (2, 0, "2027-03-01T12:00"),
        2002: (0, 0, "2026-12-01T12:00"),
        2003: (0, 0, "2026-01-01T00:00:03"),
        2501: (1, 100, "2027-02-15T12:00"),
    }.items():
        row = rows[sid]
        assert (int(row["completedLessons"]), int(row["progress"]), row["lastActiveAt"]) == (
            completed, progress, last), sid
    assert results["filtered"] == [rows[2501]]
    assert results["empty"]["total"] == 0 and results["empty"]["items"] == []
    assert [(r["studentId"], r.get("lastActiveAt")) for r in results["no_assignments"]["items"]] == [
        (2002, "2028-01-01T12:00"), (2001, "2026-01-10T12:00")]
    return results, counts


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
    parser.add_argument("--large", action="store_true", help="Check 501 enrolled students with boundary states.")
    parser.add_argument("--course-lesson-count", action="store_true", help="Check that course lesson count runs once per nonempty report.")
    args = parser.parse_args()
    check.require(__debug__, "Run with assertions enabled.")
    with tempfile.TemporaryDirectory(prefix="stucore-report-activity-") as tmp:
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
            (large_fixture if args.large else fixture)(db)
            java_tmp, cfg = check.app_options(root)
            cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver"]
            db_env = check.database_environment(env, jdbc, db.app_pass)
            results = {}
            for name, jar in jars.items():
                cmd = [f"-Djava.io.tmpdir={java_tmp}", "-jar", str(jar), *cfg]
                with check.application(args.java, cmd, db_env, root) as http:
                    results[name] = (observe_large if args.large else observe)(http, db)
            prior, counts = results["before"]
            candidate, new_counts = results["after"]
            assert prior == candidate, "Report optimisation changed the actual teacher output."
            print(f"Native Com_select {counts} -> {new_counts}")
            delta = {key: counts[key] - new_counts[key] for key in counts}
            if args.course_lesson_count:
                # MyBatis uses a session-local cache in this read-only transaction.
                # The unit test locks down mapper invocations; native SELECTs need not drop.
                assert all(value >= 0 for value in delta.values()), delta
                print("PASS exact report JSON/CSV parity with no increase in native SELECTs")
            elif args.large:
                assert delta == {"page": 499, "all_csv": 499, "filtered": 499, "empty": 0, "no_assignments": 1}, delta
                print("PASS 501-person lesson activity parity across the roster boundary and empty courses")
            else:
                assert all(value == 199 for value in delta.values()), delta
                print("PASS exact lesson activity/report parity, with 199 fewer SELECTs per shape")
        finally:
            db.close()


if __name__ == "__main__":
    import signal
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
