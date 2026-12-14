"""Check teacher report parity at the two-axis batching boundary on owned MySQL."""
import argparse
from pathlib import Path
import shutil
import signal
import tempfile

import check
import course_report
import journey
from report_scale import ROUTE, select_count

STUDENTS = range(2001, 2502)
EMPTY_ROSTER = "/teachers/analytics/course/8/students"
EMPTY_ASSIGNMENTS = "/teachers/analytics/course/9/students"


def fixture(db):
    users = ",".join(f"({sid},'boundary-{sid}','boundary-{sid}@example.test','unused-fixture-only','student','active')"
                     for sid in STUDENTS if sid != 2001)
    assignments = ",".join(f"({aid},7,9,'Boundary exercise {aid}','published','normal',FALSE)"
                           for aid in range(4096, 4596))
    db.sql(("INSERT INTO users(id,username,email,password,role,status) VALUES " + users + ";").encode())
    db.sql(("INSERT INTO assignments(id,course_id,teacher_id,title,status,assignment_type,deleted) VALUES "
            + assignments + ";").encode())
    db.sql(b"""
        UPDATE enrollments SET enrolled_at='2025-01-01 00:00:00',last_access_time=NULL WHERE course_id=7;
        INSERT INTO enrollments(course_id,student_id,status,enrolled_at)
        SELECT 7,id,'active',DATE_ADD('2025-01-01 00:00:00',INTERVAL (id-2001) SECOND)
        FROM users WHERE id BETWEEN 2002 AND 2501;
        INSERT INTO courses(id,title,teacher_id,status) VALUES
        (8,'No enrolled students',9,'published'),(9,'No assignments',9,'published');
        INSERT INTO enrollments(course_id,student_id,status,last_access_time) VALUES
        (9,2001,'active','2026-01-10 12:00:00'),(9,2002,'active',NULL);
        INSERT INTO assignments(id,course_id,teacher_id,title,status,assignment_type,deleted) VALUES
        (4596,7,9,'Deleted exercise','published','normal',TRUE),
        (4597,8,9,'Different course exercise','published','normal',FALSE);
        INSERT INTO submissions(assignment_id,student_id,content,status,submitted_at)
        SELECT IF(id=2001,1058,4096+id-2002),id,'Own paired exercise','submitted',
               IF(id=2002,NULL,DATE_ADD('2026-01-01 00:00:00', INTERVAL (id-2000) SECOND))
        FROM users WHERE id BETWEEN 2001 AND 2501;
        INSERT INTO submissions(assignment_id,student_id,content,status,submitted_at) VALUES
        (4595,2001,'Later exercise on the roster boundary','returned','2027-02-01 12:00:00'),
        (1058,2501,'Later legacy draft, earlier assignment batch','draft','2027-01-01 12:00:00'),
        (4596,2001,'Excluded deleted exercise','submitted','2027-03-01 12:00:00'),
        (4597,2001,'Excluded other course exercise','submitted','2027-04-01 12:00:00');
    """)
    assert db.sql(b"SELECT (SELECT COUNT(*) FROM assignments WHERE course_id=7 AND deleted=FALSE),"
                  b"(SELECT COUNT(*) FROM enrollments WHERE course_id=7);") == "501\t501"


def observe(port, db):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    teacher = journey.login("fixtureteacher", 9, "teacher")

    def measure(read):
        before = select_count(db)
        result = read()
        return result, select_count(db) - before

    csv, csv_count = measure(lambda: course_report.download(ROUTE + "/export?sortBy=lastActive", teacher))
    page, page_count = measure(lambda: journey.api(ROUTE + "?page=1&size=20&sortBy=lastActive", teacher))
    empty, empty_count = measure(lambda: journey.api(EMPTY_ROSTER, teacher))
    fallback, fallback_count = measure(lambda: journey.api(EMPTY_ASSIGNMENTS + "?sortBy=lastActive", teacher))
    assert len(csv) == page["total"] == 501 and len(page["items"]) == 20
    by_id = {int(row["studentId"]): row["lastActiveAt"] for row in csv}
    assert set(by_id) == set(STUDENTS)
    assert [int(row["studentId"]) for row in csv[:20]] == [row["studentId"] for row in page["items"]]
    assert [int(row["studentId"]) for row in csv[:2]] == [2001, 2501]
    assert by_id[2001] == "2027-02-01T12:00"
    assert by_id[2501] == "2027-01-01T12:00"
    assert by_id[2002] == ""
    for sid in range(2003, 2501):
        n = sid - 2000
        assert by_id[sid] == f"2026-01-01T00:{n // 60:02d}" + (f":{n % 60:02d}" if n % 60 else ""), sid
    assert empty["total"] == 0 and empty["items"] == []
    assert fallback["total"] == 2 and len(fallback["items"]) == 2
    assert [(row["studentId"], row.get("lastActiveAt")) for row in fallback["items"]] == [
        (2001, "2026-01-10T12:00"), (2002, None)]
    return (csv, page, empty, fallback), (csv_count, page_count, empty_count, fallback_count)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("before", "after"):
        p.add_argument(f"--{name}", type=Path, required=True)
        p.add_argument(f"--{name}-sha", required=True)
    p.add_argument("--image", required=True)
    p.add_argument("--java", required=True)
    args = p.parse_args()
    check.require(__debug__, "Run with assertions enabled.")
    with tempfile.TemporaryDirectory(prefix="stucore-report-boundary-") as tmp:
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
            measurements = {}
            for name, jar in jars.items():
                cmd = [f"-Djava.io.tmpdir={java_tmp}", "-jar", str(jar), *cfg]
                with check.application(args.java, cmd, db_env, root) as http:
                    measurements[name] = observe(http, db)
            before, prior_count = measurements["before"]
            after, current_count = measurements["after"]
            assert before == after, "Boundary teacher report output changed."
            print(f"Boundary native Com_select CSV/page/no roster/no assignments: {prior_count} -> {current_count}")
            assert tuple(a - b for a, b in zip(prior_count, current_count)) == (497, 497, 0, 2)
            print("PASS report results match across 501 students and 501 exercises, empty roster and no assignments")
        finally:
            db.close()


if __name__ == "__main__":
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
