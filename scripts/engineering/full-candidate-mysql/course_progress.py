#!/usr/bin/env python3
"""Normal course enrollment and progress journey for synthetic users on disposable MySQL."""
import argparse
import json
from pathlib import Path
import shutil
import signal
import tempfile
from urllib.request import Request

import check
import journey


def fixture(mysql):
    mysql.sql(b"""
INSERT INTO users(id,username,email,password,role,status,email_verified)
 SELECT 10,'fixtureteacher2','course-teacher-2@example.test',password,'teacher','active',TRUE FROM users WHERE id=9;
INSERT INTO users(id,username,email,password,role,status,email_verified)
 SELECT 2002,'fixturestudent2','course-student-2@example.test',password,'student','active',TRUE FROM users WHERE id=2001;
INSERT INTO courses(id,title,teacher_id,status,enrollment_count)
 VALUES(8,'Synthetic lifecycle course',10,'published',0);
INSERT INTO lessons(id,course_id,title,order_index,weight) VALUES
 (8101,8,'Synthetic lesson one',1,1),(8102,8,'Synthetic lesson two',2,1);
INSERT INTO assignments(id,course_id,teacher_id,title,status,assignment_type,lesson_id)
 VALUES (1088,8,10,'Synthetic lesson assignment','published','course_bound',8101);
""")


def roster(token, course, expected):
    rows = journey.api(f"/teachers/students/basic?courseId={course}", token)["items"]
    check.require(sorted(int(row["studentId"]) for row in rows) == sorted(expected), "Own teaching roster differs.")


def course_page(token):
    rows = journey.api("/students/my-courses/paged?page=1&size=12", token)["items"]
    return {int(r["id"]): float(r["progress"]) for r in rows}


def total_progress(token):
    return float(journey.api("/students/courses/8/progress", token)["progress"])


def completion_snapshot(mysql, student=2001):
    check.require(student in (2001, 2002), "Unexpected synthetic progress identity.")
    raw = mysql.sql(f"""SELECT
      progress,completed,completed_at IS NULL
      FROM lesson_progress WHERE student_id={student} AND lesson_id=8101;""".encode())
    columns = raw.split("\t")
    check.require(len(columns) == 3, "One matching progress row was expected.")
    db_progress, completed, timestamp_missing = columns
    return float(db_progress), int(completed), int(timestamp_missing)


def exercise(port, mysql, baseline):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    t1 = journey.login("fixtureteacher", 9, "teacher")
    t2 = journey.login("fixtureteacher2", 10, "teacher")
    s1 = journey.login("fixturestudent", 2001, "student")
    s2 = journey.login("fixturestudent2", 2002, "student")
    roster(t1, 7, [2001])
    roster(t2, 8, [])
    check.require(course_page(s1) == {7: 0.0} and course_page(s2) == {}, "Initial student course pages differ.")
    for token in (s1, s2):
        check.require(journey.api("/courses/8/enrollment-status", token) is False, "Fixture enrollment unexpectedly exists.")
        journey.api("/courses/8/enroll", token, {})
        check.require(journey.api("/courses/8/enrollment-status", token) is True, "Enrollment did not appear.")
    roster(t1, 7, [2001])
    roster(t2, 8, [2001, 2002])
    check.require(course_page(s1) == {7: 0.0, 8: 0.0} and course_page(s2) == {8: 0.0},
                  "Student course pages do not reflect enrollment.")
    print("PASS ordinary enrollment and two independently taught course rosters")

    for lesson in (8101, 8102):
        journey.api(f"/students/lessons/{lesson}/incomplete", s1, {})
    check.require(completion_snapshot(mysql) == (0.0, 0, 1), "New incomplete lesson did not start clear.")
    journey.api("/students/lessons/8101/complete", s1, {})
    check.require(total_progress(s1) == 50.0 and course_page(s1)[8] == 50.0, "First completion should give 50 percent.")
    check.require(completion_snapshot(mysql) == (100.0, 1, 0), "First completion not persisted.")
    journey.api("/students/lessons/8102/complete", s1, {})
    check.require(total_progress(s1) == 100.0 and course_page(s1)[8] == 100.0, "Two completions should give 100 percent.")
    journey.api("/students/lessons/8101/incomplete", s1, {})
    observed = (total_progress(s1), course_page(s1)[8], completion_snapshot(mysql))
    expected = (50.0, 100.0, (0.0, 1, 0)) if baseline else (50.0, 50.0, (0.0, 0, 1))
    print(f"After undo: detail, course card, (row progress, completed, timestamp cleared) = {observed}", flush=True)
    check.require(observed == expected, "Undo semantics differ from the expected verification case.")
    if baseline:
        print("OBSERVED baseline discrepancy: undo clears numeric progress but not the stored completion flag/time.")
    else:
        journey.api("/students/lessons/8101/incomplete", s1, {})
        check.require(total_progress(s1) == 50.0 and course_page(s1)[8] == 50.0
                      and completion_snapshot(mysql) == (0.0, 0, 1), "Repeated undo should remain cleared.")
        journey.api("/students/lessons/8101/complete", s1, {})
        check.require(total_progress(s1) == 100.0 and course_page(s1)[8] == 100.0
                      and completion_snapshot(mysql) == (100.0, 1, 0), "Completing again did not restore progress.")
        print("PASS explicit undo, repeated undo, and completion again agree across detail/card/DB")

    check.require(course_page(s1)[7] == 0.0 and course_page(s2)[8] == 0.0, "Unrelated own course or classmate progress changed.")
    req = Request(journey.BASE + "/courses/8/enroll", method="DELETE", headers={"Authorization": "Bearer " + s1})
    with journey.HTTP.open(req, timeout=20) as response:
        check.require(response.status == 200 and json.load(response)["code"] == 200, "Normal withdrawal failed.")
    check.require(journey.api("/courses/8/enrollment-status", s1) is False and course_page(s1) == {7: 0.0}, "Withdrawal missing on own page.")
    roster(t1, 7, [2001])
    roster(t2, 8, [2002])
    remaining = mysql.sql(b"""SELECT (SELECT enrollment_count FROM courses WHERE id=8),
      (SELECT COUNT(*) FROM enrollments WHERE course_id=8 AND status='active' AND student_id=2002),
      (SELECT COUNT(*) FROM enrollments WHERE course_id=8 AND status='active' AND student_id=2001);""")
    check.require(remaining == "1\t1\t0", "Roster and course count not reconciled.")
    print("PASS withdrawal and both own-class rosters agree with MySQL")

    for lesson in (8101, 8102):
        journey.api(f"/students/lessons/{lesson}/incomplete", s2, {})
    linked = journey.api("/assignments/1088/submit", s2, {"content": "Synthetic course-linked homework"})
    check.require(linked["status"] == "submitted" and linked["studentId"] == 2002 and
                  linked["assignmentId"] == 1088, "The ordinary course-linked assignment was not submitted.")
    check.require(total_progress(s2) == 50.0 and course_page(s2)[8] == 50.0, "Existing assignment completion credit did not count.")
    journey.api("/students/lessons/8101/complete", s2, {})
    journey.api("/students/lessons/8101/incomplete", s2, {})
    check.require(total_progress(s2) == 50.0 and course_page(s2)[8] == 50.0 and
                  journey.api("/assignments/1088/submission", s2)["id"] == linked["id"],
                  "Undo unexpectedly removed existing assignment completion credit or submission.")
    expected_row = (0.0, 1, 0) if baseline else (0.0, 0, 1)
    check.require(completion_snapshot(mysql, 2002) == expected_row, "Manual completion state differs for linked lesson.")
    print("PASS undo preserves original credit and existing submission from a course-linked assignment")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--jar", type=Path, required=True)
    p.add_argument("--sha", required=True)
    p.add_argument("--image", required=True)
    p.add_argument("--java", type=Path, required=True)
    p.add_argument("--baseline-witness", action="store_true", help="Verify the observed earlier progress discrepancy rather than claiming it fixed")
    args = p.parse_args()
    check.require(__debug__, "Do not run with Python assertions disabled.")
    with tempfile.TemporaryDirectory(prefix="stucore-course-progress-") as raw:
        root = Path(raw)
        jar = root / "candidate.jar"
        shutil.copyfile(args.jar.resolve(strict=True), jar)
        schema, tables = check.preflight(jar, args.sha)
        env = check.clean_environment(root)
        java = args.java.resolve(strict=True)
        mysql = check.DisposableMySql(root, args.image)
        try:
            port = mysql.create()
            check.initialize(mysql, schema, tables)
            fixture(mysql)
            temp, opts = check.app_options(root)
            opts += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver"]
            cfg = [f"-Djava.io.tmpdir={temp}", "-jar", str(jar), *opts]
            with check.application(java, cfg, check.database_environment(env, port, mysql.app_pass), root) as app_port:
                exercise(app_port, mysql, args.baseline_witness)
            print("PASS localized lifecycle verification" if not args.baseline_witness else "PASS baseline observation only; not a fixed candidate.")
        finally:
            mysql.close()


def stop(_signum, _frame):
    raise KeyboardInterrupt


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, stop)
    main()
