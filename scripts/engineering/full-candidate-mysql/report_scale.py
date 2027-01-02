"""Measure the real teacher report on one owned 200-student MySQL fixture."""
import argparse
from collections import Counter
from decimal import Decimal
from pathlib import Path
import re
import shutil
import signal
import statistics
import tempfile
import time

import check
import course_report
import journey

ROUTE = course_report.REPORT
IDS = set(range(2001, 2201))


def fixture(mysql):
    students = ",".join(f"({i},'report-fixture-{i}','report-{i}@example.test','unused-fixture-only','student','active')"
                        for i in sorted(IDS - {2001}))
    mysql.sql(("INSERT INTO users(id,username,email,password,role,status) VALUES " + students + ";").encode())
    mysql.sql(b"""
        UPDATE users SET nickname='report-fixture-2001' WHERE id=2001;
        INSERT INTO enrollments(course_id,student_id,status)
        SELECT 7,id,'active' FROM users WHERE id BETWEEN 2002 AND 2200;
        INSERT INTO lessons(id,course_id,title,order_index) VALUES
           (7101,7,'Synthetic report lesson A',1),(7102,7,'Synthetic report lesson B',2),
           (7103,7,'Synthetic report lesson C',3),(7104,7,'Synthetic report lesson D',4);
        INSERT INTO lesson_progress(lesson_id,student_id,course_id,completed,progress)
        SELECT l.id,u.id,7,l.order_index <= MOD(u.id,4),IF(l.order_index <= MOD(u.id,4),100,0)
        FROM users u CROSS JOIN lessons l
        WHERE u.id BETWEEN 2001 AND 2200 AND l.course_id=7;
        INSERT INTO submissions(assignment_id,student_id,content,status,submitted_at)
        SELECT 1058,id,'Synthetic report exercise','graded',NOW() FROM users WHERE id BETWEEN 2001 AND 2200;
        UPDATE assignments SET submission_count=200 WHERE id=1058;
        INSERT INTO grades(student_id,assignment_id,submission_id,grader_id,score,max_score,status,published_at)
        SELECT student_id,1058,id,9,50+MOD(student_id,51),100,'published',NOW() FROM submissions WHERE assignment_id=1058;
    """)
    assert mysql.sql(b"SELECT (SELECT COUNT(*) FROM grades WHERE assignment_id=1058),"
                     b"(SELECT COUNT(*) FROM lesson_progress WHERE course_id=7);") == "200\t800"


def assert_results(rows):
    assert len(rows) == len(IDS)
    assert {int(row["studentId"]) for row in rows} == IDS
    for row in rows:
        sid = int(row["studentId"])
        assert row["studentName"] == f"report-fixture-{sid}"
        assert int(row["progress"]) == (sid % 4) * 25
        assert int(row["completedLessons"]) == sid % 4 and int(row["totalLessons"]) == 4
        assert Decimal(str(row["averageGrade"])) == 50 + sid % 51


def select_count(mysql):
    key, value = mysql.sql(b"SHOW GLOBAL STATUS LIKE 'Com_select';").split("\t")
    assert key == "Com_select"
    return int(value)


def observe(port, mysql, mode, logfile):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    token = journey.login("fixtureteacher", 9, "teacher")
    page_path = ROUTE + "?page=1&size=20"
    initial = journey.api(page_path, token)
    assert initial["total"] == 200 and len(initial["items"]) == 20
    csv = course_report.download(ROUTE + "/export", token)
    assert_results(csv)
    assert initial["items"][0]["studentId"] == int(csv[0]["studentId"])
    # Both requests are one-owner, read-only and serial on the owned MySQL.
    counts = []
    for path, fn in ((page_path, lambda: journey.api(page_path, token)),
                     (ROUTE + "/export", lambda: course_report.download(ROUTE + "/export", token)),
                     (ROUTE + "/export?search=report-fixture-2109", lambda: course_report.download(
                         ROUTE + "/export?search=report-fixture-2109", token))):
        before = select_count(mysql)
        with logfile.open("rb") as log:
            log.seek(0, 2)
            result = fn()
            chunk = log.read().decode(errors="replace")
        count = select_count(mysql) - before
        sql = [" ".join(line.partition("Preparing:")[2].lower().split())
               for line in chunk.splitlines() if "Preparing:" in line]
        methods = Counter({
            "countLessonsByCourse": sum(bool(re.match(
                r"select count\(\*\) from lessons where course_id = \? and deleted = false\b", line)) for line in sql),
            "calculateCourseCompletionRate": sum("as completion_rate from lesson_progress lp join lessons l"
                                                 in line for line in sql),
            "other": 0,
        })
        methods["other"] = len(sql) - sum(methods.values())
        for name in ("countLessonsByCourse", "calculateCourseCompletionRate"):
            assert methods[name] > 0, (name, len(sql), count)
        counts.append((count, methods))
        print(f"{mode} {path} native_select={count} total_logged={sum(methods.values())} "
              f"count_lessons={methods['countLessonsByCourse']} completion={methods['calculateCourseCompletionRate']}")
        if "search=" in path:
            assert result == [row for row in csv if row["studentId"] == "2109"]
    return (initial, csv), counts


def timings(port, mysql):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    teacher = journey.login("fixtureteacher", 9, "teacher")
    for kind, fn in (("page20", lambda: journey.api(ROUTE + "?page=1&size=20", teacher)),
                     ("csv200", lambda: course_report.download(ROUTE + "/export", teacher))):
        samples = []
        for i in range(11):
            start = time.perf_counter_ns()
            result = fn()
            elapsed = (time.perf_counter_ns() - start) / 1e6
            if kind == "csv200":
                assert_results(result)
            else:
                assert result["total"] == 200 and len(result["items"]) == 20
            if i >= 3:
                samples.append(elapsed)
        before = select_count(mysql)
        fn()
        count = select_count(mysql) - before
        print(f"default {kind} n=8 median_ms={statistics.median(samples):.2f} max_ms={max(samples):.2f}"
              f" native_select={count}")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--jar", type=Path, required=True)
    p.add_argument("--sha", required=True)
    p.add_argument("--image", required=True)
    p.add_argument("--java", required=True)
    args = p.parse_args()
    check.require(__debug__, "Run with assertions enabled.")
    with tempfile.TemporaryDirectory(prefix="stucore-report-scale-") as tmp:
        root = Path(tmp)
        jar = root / "candidate.jar"
        shutil.copyfile(args.jar.resolve(strict=True), jar)
        schema, count = check.preflight(jar, args.sha)
        env = check.clean_environment(root)
        mysql = check.DisposableMySql(root, args.image)
        try:
            jdbc = mysql.create()
            check.initialize(mysql, schema, count)
            fixture(mysql)
            temp, cfg = check.app_options(root)
            cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver"]
            boot = [f"-Djava.io.tmpdir={temp}", "-jar", str(jar)]
            db = check.database_environment(env, jdbc, mysql.app_pass)
            with check.application(args.java, [*boot, *cfg], db, root) as http:
                timings(http, mysql)
            quiet = [opt for opt in cfg if not opt.startswith("--mybatis.configuration.log-impl=")]
            # SIMPLE makes every logged preparation correspond to a real execution.
            # Default REUSE measurements are above; their preparations are not execution counts.
            logged = ["--mybatis.configuration.log-impl=org.apache.ibatis.logging.stdout.StdOutImpl",
                      "--mybatis.configuration.default-executor-type=SIMPLE"]
            with check.application(args.java, [*boot, *quiet,
                                               *logged], db, root) as http:
                original, session = observe(http, mysql, "diagnostic-simple-session", root / "app.log")
            # Deliberate test-only control; packaged/production config is unchanged.
            with check.application(args.java, [*boot, *quiet, *logged,
                                               "--mybatis.configuration.local-cache-scope=STATEMENT"], db, root) as http:
                control, statement = observe(http, mysql, "diagnostic-simple-statement", root / "app.log")
            assert original == control, "Report output changed across read-only control profiles."
            assert session[1][1]["countLessonsByCourse"] == 1
            assert session[1][1]["calculateCourseCompletionRate"] == 200
            assert statement[1][1]["countLessonsByCourse"] == 200
            assert statement[1][1]["calculateCourseCompletionRate"] == 400
            assert statement[1][0] > session[1][0]
            print("PASS 200-student CSV/list parity; SESSION suppresses repeated physical lesson queries")
        finally:
            mysql.close()


if __name__ == "__main__":
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
