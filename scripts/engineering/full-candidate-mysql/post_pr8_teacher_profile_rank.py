"""Compare ordinary teacher/student profile read shapes on separate disposable MySQL databases."""
import argparse
import json
from pathlib import Path
import re
import signal
import tempfile

import check
import journey


METHODS = ("CourseMapper.selectCourseIdsByTeacherId","EnrollmentMapper.findActiveStudentIdsByCourse",
           "GradeMapper.calculateAverageScore","TeacherProfileRankMapper.selectAverages")


def first(db):
    db.sql(b"""
        UPDATE users SET created_at='2026-03-02 05:00:00', updated_at='2026-03-02 05:00:00' WHERE id=2001;
        UPDATE enrollments SET last_access_time='2026-03-03 14:05:00' WHERE student_id=2001;
        INSERT INTO grades(student_id,assignment_id,status,score,max_score) VALUES (2001,1058,'published',80.01,100);
    """)


def cohort(db):
    # 500 peers and three outside controls; all identifiers are synthetic.
    rows = ",".join(f"({i},'peer{i}','peer{i}@example.test','unused','student','active')" for i in range(2002,2505))
    courses = ",".join(f"({i},'Peer course {i}',9,'published',FALSE)" for i in range(934000,934025))
    sql = ["INSERT INTO users(id,username,email,password,role,status) VALUES " + rows,
           "INSERT INTO courses(id,title,teacher_id,status,deleted) VALUES " + courses,
           """INSERT INTO users(id,username,email,password,role,status) VALUES
              (940009,'otherteacher','otherteacher@example.test','unused','teacher','active')""",
           """INSERT INTO courses(id,title,teacher_id,status,deleted) VALUES
              (940010,'Deleted fixture',9,'published',TRUE),(940011,'Different teacher',940009,'published',FALSE)""",
           """UPDATE enrollments SET status='completed' WHERE course_id=7 AND student_id=2001""",
           """INSERT INTO enrollments(student_id,course_id,status) SELECT id,7,'active' FROM users WHERE id BETWEEN 2002 AND 2501""",
           """INSERT INTO enrollments(student_id,course_id,status) SELECT id,934000,'active' FROM users WHERE id BETWEEN 2002 AND 2006""",
           """INSERT INTO enrollments(student_id,course_id,status) VALUES(2502,7,'completed'),(2503,940010,'active'),(2504,940011,'active')""",
           """INSERT INTO assignments(id,course_id,teacher_id,title,status) VALUES (940101,940011,940009,'Separate assignment','published')""",
           """INSERT INTO grades(student_id,assignment_id,status,score,max_score,deleted) VALUES
              (2002,1058,'published',80.02,100,FALSE),(2003,1058,'published',80.01,100,FALSE),
              (2004,1058,'draft',99,100,FALSE),(2004,940101,'published',99,100,TRUE),
              (2005,1058,'published',-2,100,FALSE),(2006,1058,'published',75.03,100,FALSE),
              (2006,940101,'published',85,100,FALSE),
              (2502,1058,'published',99,100,FALSE),(2503,1058,'published',99,100,FALSE),(2504,1058,'published',99,100,FALSE)""",
           """INSERT INTO grades(student_id,assignment_id,status,score,max_score)
              SELECT id,1058,'published',50,100 FROM users WHERE id BETWEEN 2007 AND 2399"""]
    db.sql((";\n".join(sql)+";").encode(),timeout=60)


def observe(port,db,logfile,side):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    teacher = journey.login("fixtureteacher",9,"teacher")
    results = []
    def read(label,n,c,avg,rank,percentile):
        start = logfile.stat().st_size
        status,payload = journey.call("/teachers/students/2001",teacher)
        packet = json.loads(payload)
        assert status == packet["code"] == 200
        profile = packet["data"]
        assert (profile["id"],profile["enrolledCourseCount"],profile["averageScore"],profile["rank"],profile["percentile"]) == (
            2001,1,avg,rank,percentile), (side,label,"profile ranking")
        with logfile.open("rb") as stream:
            stream.seek(start)
            trace = stream.read().decode(errors="replace")
        counts = tuple(len(re.findall(r"(?m)^com\.noncore\.assessment\.mapper\."+re.escape(method)
                                      +r"\s+==>\s+Preparing:",trace)) for method in METHODS)
        assert counts == ((1,c,n+1,0) if side=="old" else (0,0,1,1)), (side,label,counts)
        if side=="app" and label=="large":
            # Explain the very same prepared statement with this request's known synthetic IDs.
            sql = re.search(r"(?m)^com\.noncore\.assessment\.mapper\.TeacherProfileRankMapper\.selectAverages"
                            +r"\s+==>\s+Preparing:\s*(SELECT [^\n]+)$",trace).group(1)
            assert sql.count("?")==2 and ";" not in sql
            lines = db.sql(("EXPLAIN " + sql.replace("?","9",1).replace("?","2001",1)).encode()).splitlines()
            grade = [line.split("\t") for line in lines if len(line.split("\t"))>=10 and line.split("\t")[2]=="g"]
            assert len(grade)==1, "Missing native EXPLAIN result for grades"
            print(f"INFO native grade join: access={grade[0][4]} key={grade[0][6]} estimated rows={grade[0][9]}; not a timing claim")
        print(f"PASS {side} {label}: {n} unique peers incl target, {c} teacher courses; ranking-related SELECTs={sum(counts)}")
        results.append((status,packet))

    read("solo",1,1,80.01,1,100.0)
    cohort(db)
    read("large",501,26,80.01,3,99.6)
    db.sql(b"UPDATE grades SET score=90 WHERE student_id=2001")
    read("updated",501,26,90,1,100.0)
    db.sql(b"UPDATE grades SET status='draft' WHERE student_id=2001")
    read("no-grade",501,26,0,397,20.8)
    db.sql(b"UPDATE grades SET status='published',score=-1 WHERE student_id=2001")
    read("negative",501,26,-1,500,0.2)
    return results

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--root", type=Path, required=True)
    p.add_argument("--java", type=Path, required=True)
    p.add_argument("--image", required=True)
    args = p.parse_args()
    root, java = args.root.resolve(strict=True), args.java.resolve(strict=True)
    check.require(__debug__, "Run without -O")
    versions = ("old", "app")
    archives = [root / v / "backend/target/student-assessment-system-1.0.5.jar" for v in versions]
    schemas = [check.preflight(path, (root / f"{v}.sha256").read_text().strip()) for v, path in zip(versions, archives)]
    check.require(schemas[0] == schemas[1] and schemas[0][1] == 46, "Unexpected packaged schema difference")
    rows_by_version = []
    with tempfile.TemporaryDirectory(prefix="stucore-teacher-profile-rank-") as tmp:
        for v, jar, schema in zip(versions, archives, schemas):
            folder = Path(tmp) / v
            folder.mkdir()
            db = check.DisposableMySql(folder, args.image)
            try:
                port = db.create()
                check.initialize(db, *schema)
                first(db)
                jtmp, cfg = check.app_options(folder)
                cfg = [s for s in cfg if not s.startswith("--mybatis.configuration.log-impl=")]
                cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                        "--mybatis.configuration.log-impl=org.apache.ibatis.logging.slf4j.Slf4jImpl",
                        "--spring.output.ansi.enabled=never", "--logging.pattern.console=%logger %msg%n"]
                cfg.extend("--logging.level.com.noncore.assessment.mapper."+s.split(".")[0]+"=DEBUG" for s in METHODS)
                env = check.database_environment(check.clean_environment(folder), port, db.app_pass)
                env["SPRING_DATASOURCE_URL"] = env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong", "UTC")
                with check.application(java, ["-Duser.timezone=UTC", f"-Djava.io.tmpdir={jtmp}", "-jar", str(jar), *cfg], env, folder) as http:
                    rows_by_version.append(observe(http, db, folder / "app.log", v))
            finally:
                db.close()
    assert rows_by_version[0] == rows_by_version[1], "Complete teacher profile envelopes must match"
    print("PASS five field-identical teacher profile HTTP pairs, 4 to 2 and 529 to 2 ranking-related SELECTs. Normal synthetic fixture only")


if __name__ == "__main__":
    def stop(_sig, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
