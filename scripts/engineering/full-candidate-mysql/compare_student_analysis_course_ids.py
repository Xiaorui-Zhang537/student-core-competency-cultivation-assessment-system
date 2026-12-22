"""Compare ordinary student-analysis GETs on adjacent, pinned builds with synthetic MySQL only."""
import argparse
import json
import math
from pathlib import Path
import re
import shutil
import signal
import tempfile

import check
import journey


# Distinct enrollment times make order testable. Legacy SQL does not order timestamp ties.
# The packaged schema enforces unique(student_id, course_id); native cases use distinct courses.
CASES = {
    "fixturestudent": (2001, (7, 8, 14), 100 / 3),
    "normalpair": (2002, (8, 7), 50.0),
    "emptyfixture": (2003, (), 0.0),
    "onlyfiltered": (2004, (), 0.0),
}
MAPPERS = {"before": "selectCoursesByStudentId", "after": "selectCourseIdsByStudentId"}
OLD_COLUMNS = (
    "id title description content cover_image teacher_id category difficulty duration max_students "
    "status start_date end_date objectives requirements price tags require_enroll_key enroll_key_hash "
    "enrollment_count rating review_count created_at updated_at deleted teacher_name"
).split()


def fixture(db):
    statements = []
    for name, (sid, _, _) in CASES.items():
        if sid != 2001:
            statements.append(f"""INSERT INTO users(id,username,email,password,role,status,email_verified)
                SELECT {sid},'{name}','{sid}@example.test',password,'student','active',TRUE
                FROM users WHERE id=2001""")
    statements.extend([
        """INSERT INTO courses(id,title,teacher_id,status,deleted) VALUES
           (8,'Completed enrollment in archived course',9,'archived',0),
           (9,'Dropped enrollment',9,'published',0),(10,'Deleted course',9,'published',1),
           (11,'NULL deletion flag',9,'published',NULL),(12,'NULL enrollment status',9,'published',0),
           (13,'Other student only',9,'published',0),(14,'Third selected course',9,'draft',0)""",
        """UPDATE courses SET content=REPEAT('s',4096),description=REPEAT('d',1024)
           WHERE id IN (7,8,14)""",
        """UPDATE enrollments SET enrolled_at='2020-01-03 12:00:00'
           WHERE student_id=2001 AND course_id=7""",
        """INSERT INTO enrollments(course_id,student_id,status,enrolled_at) VALUES
           (8,2001,'completed','2020-01-02'),(14,2001,'active','2020-01-01'),
           (9,2001,'dropped','2020-01-07'),(10,2001,'active','2020-01-06'),
           (11,2001,'active','2020-01-05'),(12,2001,NULL,'2020-01-04'),
           (7,2002,'active','2020-02-01'),(8,2002,'completed','2020-02-02'),
           (9,2004,'dropped','2020-03-01'),(10,2004,'active','2020-03-02'),
           (11,2004,'completed','2020-03-03'),(12,2004,NULL,'2020-03-04'),
           (13,2004,'dropped','2020-03-05')""",
        """UPDATE assignments SET created_at=UTC_DATE() - INTERVAL 4 DAY, due_date=NULL WHERE id=1058""",
        """INSERT INTO assignments(id,course_id,teacher_id,title,status,deleted,created_at)
           VALUES(1059,8,9,'Other visible assignment','published',0,UTC_DATE()-INTERVAL 5 DAY),
                 (1060,8,9,'Draft control','draft',0,UTC_DATE()-INTERVAL 5 DAY),
                 (1061,9,9,'Filtered course','published',0,UTC_DATE()-INTERVAL 5 DAY),
                 (1062,10,9,'Deleted course assignment','published',0,UTC_DATE()-INTERVAL 5 DAY),
                 (1063,13,9,'Different student','published',0,UTC_DATE()-INTERVAL 5 DAY),
                 (1064,14,9,'Third visible assignment','published',0,UTC_DATE()-INTERVAL 5 DAY)""",
        """INSERT INTO submissions(assignment_id,student_id,status,submitted_at)
           VALUES(1058,2001,'submitted',UTC_DATE()-INTERVAL 2 DAY),
                 (1058,2002,'submitted',UTC_DATE()-INTERVAL 2 DAY)""",
    ])
    db.sql((";\n".join(statements) + ";").encode(), timeout=45)


def trace(text, side, sid, ids):
    # Only synthetic mapper log lines. Do not print parameter values, content, or TRACE row payloads.
    target = MAPPERS[side]
    names = "|".join(MAPPERS.values())
    prefix = r"(?m)^com\.noncore\.assessment\.mapper\.CourseMapper\."
    calls = re.findall(prefix + "(" + names + r")\s+==>\s+Preparing:", text)
    parameters = re.findall(prefix + "(" + names + r")\s+==>\s+Parameters: (\d+)\(Long\)\s*$", text)
    totals = re.findall(prefix + "(" + names + r")\s+<==\s+Total: (\d+)\s*$", text)
    labels = re.findall(prefix + "(" + names + r")\s+<==\s+Columns: ([^\n]+)$", text)
    assert calls == [target], ("course SELECT count", side, calls)
    assert parameters == [(target, str(sid))]
    assert totals == [(target, str(len(ids)))], ("course rows", side, totals)
    columns = OLD_COLUMNS if side == "before" else ["id"]
    observed_labels = [(name, [c.strip().lower() for c in line.split(",")]) for name, line in labels]
    assert observed_labels == ([(target, columns)] if ids else []), ("course columns", side, observed_labels)
    lookups = tuple(map(int, re.findall(
        r"(?m)^com\.noncore\.assessment\.mapper\.AssignmentMapper\.selectAnalysisAssignmentsByCourseId"
        r"\s+==>\s+Parameters: (\d+)\(Long\)\s*$", text)))
    assert lookups == ids, ("course assignment query order", side, lookups, ids)
    return len(ids) * len(columns), lookups


def observe(port, side, logfile):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    results, observed = {}, {}
    for user, (sid, ids, rate) in CASES.items():
        token = journey.login(user, sid, "student")
        for days in (7, 30):
            start = logfile.stat().st_size
            status, raw = journey.call(f"/students/analysis?range={days}d", token)
            packet = json.loads(raw)
            assert status == packet["code"] == 200
            data = packet["data"]
            assert math.isclose(data["kpi"]["completionRate"], rate, abs_tol=1e-9), (user, days, "completion")
            trend = data["trends"]["completion"]
            assert len(trend) == days + 1, (user, days, "empty controller fallback or wrong range")
            # Exactly one submitted assignment on each nonempty case.
            positives = [p["y"] for p in trend if p["y"] > 0]
            if ids:
                assert len(positives) == 1 and math.isclose(positives[0], 100 / len(ids), abs_tol=1e-9)
            else:
                assert not positives
            with logfile.open("rb") as stream:
                stream.seek(start)
                observed[(user, days)] = trace(stream.read().decode(errors="replace"), side, sid, ids)
            results[(user, days)] = status, packet
    return results, observed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in MAPPERS:
        parser.add_argument(f"--{name}", required=True, type=Path)
        parser.add_argument(f"--{name}-sha", required=True)
    parser.add_argument("--image", required=True)
    parser.add_argument("--java", required=True)
    args = parser.parse_args()
    check.require(__debug__, "Run with assertions enabled.")
    with tempfile.TemporaryDirectory(prefix="stucore-analysis-course-ids-") as tmp:
        root = Path(tmp)
        jars, schemas = {}, {}
        for name in MAPPERS:
            jars[name] = root / (name + ".jar")
            shutil.copyfile(getattr(args, name).resolve(strict=True), jars[name])
            schemas[name] = check.preflight(jars[name], getattr(args, name + "_sha"))
        assert schemas["before"] == schemas["after"]
        db = check.DisposableMySql(root, args.image)
        try:
            port = db.create()
            check.initialize(db, *schemas["after"])
            fixture(db)
            scratch, cfg = check.app_options(root)
            cfg = [arg for arg in cfg if not arg.startswith("--mybatis.configuration.log-impl=")]
            cfg += [
                "--spring.sql.init.mode=never",
                "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                "--mybatis.configuration.log-impl=org.apache.ibatis.logging.slf4j.Slf4jImpl",
                "--spring.output.ansi.enabled=never",
                "--logging.pattern.console=%logger %msg%n",
                "--logging.level.com.noncore.assessment=INFO",
                "--logging.level.com.noncore.assessment.mapper.CourseMapper=TRACE",
                "--logging.level.com.noncore.assessment.mapper.AssignmentMapper=DEBUG",
            ]
            env = check.database_environment(check.clean_environment(root), port, db.app_pass)
            results = {}
            for side, jar in jars.items():
                jvm = ["-Duser.timezone=UTC", f"-Djava.io.tmpdir={scratch}", "-jar", str(jar), *cfg]
                with check.application(args.java, jvm, env, root) as http:
                    results[side] = observe(http, side, root / "app.log")
            (before, old), (after, new) = results["before"], results["after"]
            assert before == after, "Complete analysis envelope or HTTP status changed"
            for key, (old_cells, old_lookups) in old.items():
                new_cells, new_lookups = new[key]
                assert old_lookups == new_lookups, "Assignment SQL sequence changed"
                print(f"{key[0]}/{key[1]}d: projected JDBC fields across matched courses "
                      f"{old_cells} -> {new_cells}; assignment SQL calls unchanged: {len(old_lookups)}")
            print("PASS 8 complete HTTP pairs. Exactly one course SELECT per request; nonempty course rows "
                  "26 columns -> ID only. Not a rows-scanned, network-byte or timing measurement.")
        finally:
            db.close()


if __name__ == "__main__":
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
