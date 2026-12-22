"""Compare normal participant GETs and the course lookup columns on an isolated synthetic database."""
import argparse
import json
from pathlib import Path
import re
import shutil
import signal
import tempfile
from urllib.parse import urlencode

import check
import journey

MAPPERS = {"before": "selectCourseById", "after": "selectCourseRosterHeader"}
COLUMNS = {
    "before": ("id title description content cover_image teacher_id category difficulty duration max_students "
               "status start_date end_date objectives requirements price tags require_enroll_key enroll_key_hash "
               "enrollment_count rating review_count created_at updated_at deleted teacher_name").split(),
    "after": ["id", "title", "teacherid"],
}
# All requesters own or are enrolled in the requested course. Distinct enrollment times avoid tie assumptions.
CASES = [
    ("student", 7, None, [2002, 2003]),
    ("student", 7, " Needle ", [2002]),
    ("student", 7, "CL-03", [2003]),
    ("student", 7, "   ", [2002, 2003]),
    ("student", 7, "no-match", []),
    ("student", 7, "fixturestudent", []),  # self excluded after matching by login name
    ("teacher", 7, None, [2002, 2003, 2001]),
    ("student", 8, None, []),  # only self enrolled
    ("teacher", 9, None, []),  # own empty roster
]


def fixture(db):
    db.sql(b"""
        UPDATE users SET first_name='Tutor',last_name='Demo',nickname='Fixture mentor',
                         school='Fixture School',subject='Science',teacher_no='T-01' WHERE id=9;
        UPDATE courses SET description=REPEAT('d',1024),content=REPEAT('s',4096) WHERE id=7;
        INSERT INTO courses(id,title,teacher_id,status) VALUES
          (8,'Only self',9,'published'),(9,'Empty course',9,'published');
        INSERT INTO users(id,username,email,password,role,status,nickname,student_no,deleted) VALUES
          (2002,'studenttwo','two@example.test','no-login','student','active','Needle','CL-02',0),
          (2003,'studentthree','three@example.test','no-login','student','active',NULL,'CL-03',0),
          (2004,'droppedstudent','dropped@example.test','no-login','student','active',NULL,'CL-04',0),
          (2005,'deletedstudent','deleted@example.test','no-login','student','active',NULL,'CL-05',1);
        UPDATE users SET first_name='Two',last_name='Student',school='Fixture School' WHERE id=2002;
        UPDATE enrollments SET enrolled_at='2020-01-02' WHERE student_id=2001 AND course_id=7;
        INSERT INTO enrollments(course_id,student_id,status,enrolled_at) VALUES
          (7,2002,'active','2020-01-04'),(7,2003,'completed','2020-01-03'),
          (7,2004,'dropped','2020-01-07'),(7,2005,'active','2020-01-06'),(8,2001,'active','2020-01-01');
    """)


def trace(text, side, role, cid, keyword):
    # Inspect only statement names, course ID and course JDBC labels/counts, never dump row values.
    target = MAPPERS[side]
    names = "|".join(MAPPERS.values())
    base = r"(?m)^com\.noncore\.assessment\.mapper\.CourseMapper\.(" + names + r")\s+"
    assert re.findall(base + r"==>\s+Preparing:", text) == [target], ("course lookup count", side)
    assert re.findall(base + r"==>\s+Parameters: (\d+)\(Long\)\s*$", text) == [(target, str(cid))]
    assert re.findall(base + r"<==\s+Total: (\d+)\s*$", text) == [(target, "1")]
    labels = re.findall(base + r"<==\s+Columns: ([^\n]+)$", text)
    assert [(k, [col.strip().lower() for col in cols.split(",")]) for k, cols in labels] == [
        (target, COLUMNS[side])], ("course labels", side, labels)
    calls = re.findall(r"(?m)^com\.noncore\.assessment\.mapper\.(\w+Mapper\.\w+)\s+==>\s+Preparing:", text)
    rest = calls[calls.index("CourseMapper." + target) + 1:]
    expected = (["EnrollmentMapper.checkEnrollmentExists"] if role == "student" else []) + [
        "UserMapper.selectUserById",
        "UserMapper.selectStudentsByCourseIdWithSearch" if (keyword or "").strip() else "UserMapper.selectStudentsByCourseId",
    ]
    assert rest == expected, ("enrollment/people query sequence", side, rest, expected)
    return len(COLUMNS[side]), rest


def observe(port, side, logfile):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    tokens = {"student": journey.login("fixturestudent", 2001, "student"),
              "teacher": journey.login("fixtureteacher", 9, "teacher")}
    result, reads = [], []
    for role, cid, keyword, expected_ids in CASES:
        route = f"/students/courses/{cid}/participants"
        if keyword is not None:
            route += "?" + urlencode({"keyword": keyword})
        start = logfile.stat().st_size
        status, raw = journey.call(route, tokens[role])
        body = json.loads(raw)
        assert status == body["code"] == 200
        data = body["data"]
        assert [row["id"] for row in data["teachers"]] == [9]
        teacher = data["teachers"][0]
        assert (teacher["name"], teacher["role"], teacher["school"], teacher["teacherNo"]) == (
            "DemoTutor", "teacher", "Fixture School", "T-01")
        assert [row["id"] for row in data["classmates"]] == expected_ids, (role, cid, keyword, expected_ids)
        for row in data["classmates"]:
            assert row["role"] == "student"
            if row["id"] == 2002:
                assert (row["name"], row["nickname"], row["studentNo"]) == ("StudentTwo", "Needle", "CL-02")
            if row["id"] == 2003:
                assert row["name"] == "studentthree" and row["email"] == "three@example.test"
        with logfile.open("rb") as stream:
            stream.seek(start)
            reads.append(trace(stream.read().decode(errors="replace"), side, role, cid, keyword))
        result.append((status, body))
    return result, reads


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in MAPPERS:
        parser.add_argument(f"--{name}", required=True, type=Path)
        parser.add_argument(f"--{name}-sha", required=True)
    parser.add_argument("--image", required=True)
    parser.add_argument("--java", required=True)
    args = parser.parse_args()
    check.require(__debug__, "Run with assertions enabled.")
    with tempfile.TemporaryDirectory(prefix="stucore-participants-header-") as tmp:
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
                "--logging.level.com.noncore.assessment.mapper.EnrollmentMapper=DEBUG",
                "--logging.level.com.noncore.assessment.mapper.UserMapper=DEBUG",
            ]
            env = check.database_environment(check.clean_environment(root), port, db.app_pass)
            results = {}
            for side, jar in jars.items():
                jvm = ["-Duser.timezone=UTC", f"-Djava.io.tmpdir={scratch}", "-jar", str(jar), *cfg]
                with check.application(args.java, jvm, env, root) as http:
                    results[side] = observe(http, side, root / "app.log")
            (before, old), (after, new) = results["before"], results["after"]
            assert before == after, "Complete participants envelope or HTTP status changed"
            assert all(b_calls == a_calls for (_, b_calls), (_, a_calls) in zip(old, new, strict=True))
            print(f"PASS {len(CASES)} complete normal participant HTTP pairs. One course SELECT per request: "
                  f"{old[0][0]} -> {new[0][0]} JDBC columns. Same enrollment and participant query sequence; "
                  "not a latency, database rows-examined or network-bytes measurement.")
        finally:
            db.close()


if __name__ == "__main__":
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
