"""Compare projected lesson activity against real own-course reports."""
from pathlib import Path

import check
import course_report
import journey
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


def main():
    import argparse
    import shutil
    import signal
    import tempfile

    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("before", "after"):
        parser.add_argument(f"--{name}", type=Path, required=True)
        parser.add_argument(f"--{name}-sha", required=True)
    parser.add_argument("--image", required=True)
    parser.add_argument("--java", required=True)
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
            fixture(db)
            java_tmp, cfg = check.app_options(root)
            cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver"]
            db_env = check.database_environment(env, jdbc, db.app_pass)
            results = {}
            for name, jar in jars.items():
                cmd = [f"-Djava.io.tmpdir={java_tmp}", "-jar", str(jar), *cfg]
                with check.application(args.java, cmd, db_env, root) as http:
                    results[name] = observe(http, db)
            prior, counts = results["before"]
            candidate, new_counts = results["after"]
            assert prior == candidate, "Lesson projection changed the actual teacher output."
            print(f"Native Com_select {counts} -> {new_counts}")
            assert all(counts[key] - new_counts[key] == 199 for key in counts)
            print("PASS exact lesson activity/report parity, with 199 fewer SELECTs per shape")
        finally:
            db.close()


if __name__ == "__main__":
    import signal
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
