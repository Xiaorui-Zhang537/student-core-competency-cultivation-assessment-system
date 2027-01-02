"""Compare the ordinary teacher dashboard's two HTTP reads on exact adjacent builds."""
import argparse
import json
from pathlib import Path
import re
import shutil
import signal
import tempfile

import check
import journey

# Four courses owned by the same synthetic teacher: mixed, empty, all excluded, one row each.
CASES = {7: (33, 17), 8: (0, 0), 9: (0, 0), 10: (1, 1)}
KINDS = ("course", "class-performance")
MAPPERS = {
    "before": ("UserMapper.selectStudentsByCourseId", "AssignmentMapper.selectAssignmentsByCourseId"),
    "after": ("UserMapper.countAnalyticsCourseStudents", "AssignmentMapper.countAnalyticsCourseAssignments"),
}


def fixture(db):
    statements = ["""INSERT INTO courses(id,title,teacher_id,status) VALUES
        (8,'Empty fixture',9,'published'),(9,'Filtered fixture',9,'published'),
        (10,'Single fixture',9,'published')"""]
    # All variations are intentional: the legacy SQL tests deletion/enrollment status,
    # not account activity or the account's role. Do not silently add either filter.
    for i in range(64):
        sid, m = 2100 + i, i % 8
        deleted = "1" if m == 4 else "NULL" if m == 7 else "0"
        role, status = "teacher" if m == 6 else "student", "disabled" if m == 5 else "active"
        enrollment = ("'active'", "'completed'", "'dropped'", "NULL")[m] if m < 4 else "'active'"
        statements += [
            f"""INSERT INTO users(id,username,email,password,role,status,deleted,bio)
                VALUES({sid},'synthetic{sid}','{sid}@example.test','fixture-no-login',
                '{role}','{status}',{deleted},REPEAT('synthetic bio ',16))""",
            f"INSERT INTO enrollments(course_id,student_id,status) VALUES(7,{sid},{enrollment})",
        ]
    for i in range(24):
        aid, m = 8050 + i, i % 6
        deleted = "1" if m == 4 else "NULL" if m == 5 else "0"
        status = ("draft", "scheduled", "published", "closed")[i % 4]
        statements.append(f"""INSERT INTO assignments(id,course_id,teacher_id,title,description,status,deleted)
            VALUES({aid},7,9,'Synthetic assignment {i}',REPEAT('fixture description ',24),'{status}',{deleted})""")
    statements.extend([
        """INSERT INTO enrollments(course_id,student_id,status) VALUES
           (9,2001,'dropped'),(9,2104,'completed'),(10,2001,'completed')""",
        """INSERT INTO assignments(id,course_id,teacher_id,title,status,deleted) VALUES
           (8101,9,9,'Deleted sibling','published',1),(8102,10,9,'Other course draft','draft',0)""",
        """INSERT INTO grades(student_id,assignment_id,score,max_score,percentage,status,deleted)
           VALUES(2001,1058,88,100,88,'published',0),(2100,8050,68,100,68,'published',0),
                 (2101,8051,90,100,90,'draft',0)""",
    ])
    db.sql((";\n".join(statements) + ";").encode(), timeout=45)


def mapper_rows(fragment):
    # MyBatis logs the number of JDBC result rows consumed, *not* rows examined by MySQL.
    # Include both old and new names so duplicate/replaced calls cannot hide behind the filter.
    found = re.findall(
        r"(?m)^com\.noncore\.assessment\.mapper\.(\w+Mapper\.\w+)\s+<==\s+Total:\s*(\d+)\s*$",
        fragment,
    )
    names = set(MAPPERS["before"] + MAPPERS["after"])
    return [(name, int(n)) for name, n in found if name in names]


def observe(port, name, logfile):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    teacher = journey.login("fixtureteacher", 9, "teacher")
    results, rows = {}, {}
    for course, (students, assignments) in CASES.items():
        for kind in KINDS:
            key = (course, kind)
            start = logfile.stat().st_size
            code, raw = journey.call(f"/teachers/analytics/{kind}/{course}", teacher)
            result = json.loads(raw)
            assert code == result["code"] == 200, (course, kind, code)
            data = result["data"]
            assert data["course"]["id"] == course and data["totalStudents"] == students
            if kind == "course":
                assert data["totalAssignments"] == assignments
                assert data["averageScore"] == (78 if course == 7 else 0)
                assert data["completionRate"] == (0.36 if course == 7 else 0)
            elif course == 7:
                assert data["gradeStats"]["totalGrades"] == 2 and len(data["gradeDistribution"]) == 2
            with logfile.open("rb") as stream:
                stream.seek(start)
                observed = mapper_rows(stream.read().decode(errors="replace"))
            expected = [(MAPPERS[name][0], students if name == "before" else 1)]
            if kind == "course":
                expected.append((MAPPERS[name][1], assignments if name == "before" else 1))
            assert observed == expected, ("mapper result rows", name, key, observed, expected)
            rows[key] = [count for _, count in observed]
            results[key] = (code, result)
    return results, rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in MAPPERS:
        parser.add_argument(f"--{name}", required=True, type=Path)
        parser.add_argument(f"--{name}-sha", required=True)
    parser.add_argument("--image", required=True)
    parser.add_argument("--java", required=True)
    args = parser.parse_args()
    check.require(__debug__, "Run with assertions enabled.")
    with tempfile.TemporaryDirectory(prefix="stucore-teacher-dashboard-") as tmp:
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
                "--logging.level.com.noncore.assessment.mapper.UserMapper=DEBUG",
                "--logging.level.com.noncore.assessment.mapper.AssignmentMapper=DEBUG",
            ]
            env = check.database_environment(check.clean_environment(root), port, db.app_pass)
            results = {}
            for name, jar in jars.items():
                with check.application(args.java, [f"-Djava.io.tmpdir={scratch}", "-jar", str(jar), *cfg], env, root) as http:
                    results[name] = observe(http, name, root / "app.log")
            (before, old), (after, new) = results["before"], results["after"]
            assert before == after, "Complete HTTP envelope or status changed"
            for key in old:
                print(f"course {key[0]} {key[1]}: JDBC result rows {old[key]} -> {new[key]}")
            print("PASS all 8 complete HTTP pairs; statements unchanged for the target mappers. "
                  "Aggregate queries return one scalar even for empty sets. Not a latency or rows-examined claim.")
        finally:
            db.close()


if __name__ == "__main__":
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
