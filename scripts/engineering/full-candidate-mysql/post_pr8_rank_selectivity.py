"""Measure unchanged synthetic teacher profile with 20,000 irrelevant published grade rows."""
import argparse
import json
from pathlib import Path
import re
import signal
import tempfile
import check
import journey
from post_pr8_teacher_profile_rank import first, cohort, METHODS


def add_unrelated(db):
    # All test-only DML/ANALYZE is confined to this newly created disposable schema.
    db.sql(b"""
        SET SESSION cte_max_recursion_depth=5010;
        INSERT INTO users (id,username,email,password,role,status)
          WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<5000)
          SELECT 950000+n,CONCAT('external',n),CONCAT('external',n,'@example.test'),'unused','student','active' FROM seq;
        INSERT INTO assignments(id,course_id,teacher_id,title,status) VALUES
          (960001,940011,940009,'Unrelated 1','published'),(960002,940011,940009,'Unrelated 2','published'),
          (960003,940011,940009,'Unrelated 3','published'),(960004,940011,940009,'Unrelated 4','published');
        INSERT INTO enrollments(student_id,course_id,status)
          SELECT id,940011,'active' FROM users WHERE id BETWEEN 950001 AND 955000;
        INSERT INTO grades(student_id,assignment_id,status,score,max_score)
          SELECT u.id,a.id,'published',91,100 FROM users u CROSS JOIN assignments a
          WHERE u.id BETWEEN 950001 AND 955000 AND a.id BETWEEN 960001 AND 960004;
        ANALYZE TABLE grades,enrollments,courses;
    """,timeout=90)
    assert db.sql(b"SELECT COUNT(*) FROM grades WHERE student_id BETWEEN 950001 AND 955000 AND status='published' AND deleted=FALSE")=="20000"


def explain(db, statement, label):
    assert statement.startswith("SELECT ") and statement.count("?")==2 and ";" not in statement
    sql=statement.replace("?","9",1).replace("?","2001",1)
    plan=db.sql(("EXPLAIN "+sql).encode()).splitlines()
    grades=[k.split("\t") for k in plan if len(k.split("\t"))>=10 and k.split("\t")[2]=="g"]
    assert len(grades)==1,plan
    row=grades[0]
    print(f"EXPLAIN {label}: grades access={row[4]} possible_keys={row[5]} key={row[6]} estimated_rows={row[9]}")
    actual=db.sql(("EXPLAIN ANALYZE "+sql).encode(),timeout=45).replace("\\n","\n")
    assert "actual time=" in actual and "rows=501" in actual and len(actual)<24000
    for line in actual.splitlines():
        if re.search(r"\bon (?:g|grades)\b",line):
            print(f"ANALYZE {label}: {line.strip()[:700]}")


def observe(port,db,logfile,side):
    journey.BASE=f"http://127.0.0.1:{port}/api"
    token=journey.login("fixtureteacher",9,"teacher")
    cohort(db)
    result=[]
    for label in ("original","unrelated-20000"):
        if label=="unrelated-20000": add_unrelated(db)
        start=logfile.stat().st_size
        status,body=journey.call("/teachers/students/2001",token)
        packet=json.loads(body)
        profile=packet["data"]
        assert status==packet["code"]==200 and (profile["rank"],profile["percentile"],profile["averageScore"])==(3,99.6,80.01)
        with logfile.open("rb") as stream:
            stream.seek(start)
            trace=stream.read().decode(errors="replace")
        counts=tuple(len(re.findall(r"(?m)^com\.noncore\.assessment\.mapper\."+re.escape(m)+r"\s+==>\s+Preparing:",trace)) for m in METHODS)
        assert counts==((1,26,502,0) if side=="old" else (0,0,1,1)),counts
        if side=="app":
            query=re.search(r"(?m)^com\.noncore\.assessment\.mapper\.TeacherProfileRankMapper\.selectAverages\s+==>\s+Preparing:\s*(SELECT [^\n]+)$",trace).group(1)
            explain(db,query,label)
        print(f"PASS {side}/{label}: {sum(counts)} rank-related prepares, avg 80.01 rank 3/501 percentile 99.6")
        result.append(packet)
    assert result[0]==result[1],"Unrelated grades changed target response"
    return result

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
    print("PASS unchanged complete teacher profile envelope with and without 20000 unrelated published grades; synthetic query-count and plan observations only")


if __name__ == "__main__":
    def stop(_sig, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
