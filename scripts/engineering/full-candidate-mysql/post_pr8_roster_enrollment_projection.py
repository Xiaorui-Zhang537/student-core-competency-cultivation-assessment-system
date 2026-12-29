import argparse
import json
from pathlib import Path
import re
import signal
import tempfile

import check
import journey


def observe(port, db, logfile, side):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    teacher = journey.login("fixtureteacher", 9, "teacher")
    db.sql(b"""
      INSERT INTO courses(id,title,teacher_id,status) VALUES
        (945000,'Projection fixture',9,'published'),(945001,'Empty fixture',9,'published'),
        (945002,'Other owner fixture',2001,'published');
      INSERT INTO users(id,username,email,password,role,nickname,student_no,status,deleted)
      WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<501)
      SELECT 946000+n,CONCAT('fixtureperson',n),CONCAT('fixtureperson',n,'@example.test'),'unused','student',
             IF(MOD(n,2)=0,CONCAT('Blue',n),NULL),CONCAT('R-',LPAD(n,3,'0')),'active',0 FROM seq;
      INSERT INTO enrollments(student_id,course_id,status,progress,enrolled_at)
      WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<501)
      SELECT 946000+n,945000,CASE WHEN MOD(n,3)=0 THEN 'dropped' WHEN MOD(n,3)=1 THEN 'active' ELSE 'completed' END,
             IF(n=1,NULL,MOD(n,100)),TIMESTAMP('2026-01-03')-INTERVAL n SECOND FROM seq;
    """)
    pattern = r"(?m)^com\.noncore\.assessment\.mapper\.EnrollmentMapper\.(selectEnrollmentsByCourseId|selectCourseRosterEnrollments)\s+==>\s+Preparing:\s*([^\n]+)"
    observations = []
    expected_mapper = "selectEnrollmentsByCourseId" if side=="old" else "selectCourseRosterEnrollments"
    columns = db.sql(b"SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='enrollments'")
    assert columns == "11", columns
    for label,course,query,total,ids in (
        ("first",945000,"&page=1&size=10",501,range(1,11)),
        ("middle",945000,"&page=25&size=10",501,range(241,251)),
        ("last",945000,"&page=51&size=10",501,[501]),
        ("beyond",945000,"&page=52&size=10",501,[]),
        ("not-found",945000,"&page=1&size=10&keyword=absent",0,[]),
        ("nickname",945000,"&page=2&size=2&keyword=bLuE",250,[6,8]),
        ("number",945000,"&page=1&size=10&keyword=r-501",1,[501]),
        ("extreme",945000,"&page=2147483647&size=2147483647",501,[]),
        ("empty-course",945001,"&page=1&size=10",0,[])):
        start = logfile.stat().st_size
        data=journey.api(f"/teachers/students/basic?courseId={course}"+query,teacher)
        assert data["total"]==total and [r["studentId"] for r in data["items"]]==[946000+i for i in ids], (side,label,data)
        if label=="first":
            assert data["items"][0]["progress"]==0 and data["items"][1]["progress"]==2
        with logfile.open("rb") as f:
            f.seek(start)
            reads=re.findall(pattern,f.read().decode(errors="replace"))
        assert len(reads)==1 and reads[0][0]==expected_mapper,(side,label,reads)
        sql=reads[0][1].lower()
        if side=="old": assert "select e.*, coalesce(u.nickname, u.username) as student_name" in sql,sql
        else: assert "select e.id, e.student_id, e.progress from" in sql,sql
        assert "where e.course_id = ?" in sql and "order by e.enrolled_at desc" in sql,sql
        observations.append(data)
        print(f"PASS {side}: {label} total={total} returned={len(data['items'])}, one roster enrollment SELECT, {12 if side=='old' else 3} columns")
    start=logfile.stat().st_size
    status,raw=journey.call("/teachers/students/basic?courseId=945002",teacher)
    packet=json.loads(raw)
    assert status!=200 or packet["code"]!=200,(status,packet)
    with logfile.open("rb") as f:
        f.seek(start)
        assert not re.findall(pattern,f.read().decode(errors="replace"))
    observations.append((status,packet))
    print(f"PASS {side}: unrelated-owner course denied before roster enrollment SELECT")
    return observations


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
    with tempfile.TemporaryDirectory(prefix="stucore-roster-enrollment-projection-") as tmp:
        for v, jar, schema in zip(versions, archives, schemas):
            folder = Path(tmp) / v
            folder.mkdir()
            db = check.DisposableMySql(folder, args.image)
            try:
                port = db.create()
                check.initialize(db, *schema)
                jtmp, cfg = check.app_options(folder)
                cfg = [s for s in cfg if not s.startswith("--mybatis.configuration.log-impl=")]
                cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                        "--mybatis.configuration.log-impl=org.apache.ibatis.logging.slf4j.Slf4jImpl",
                        "--spring.output.ansi.enabled=never", "--logging.pattern.console=%logger %msg%n"]
                cfg.extend("--logging.level.com.noncore.assessment.mapper."+s+"=DEBUG" for s in ("EnrollmentMapper",))
                env = check.database_environment(check.clean_environment(folder), port, db.app_pass)
                env["SPRING_DATASOURCE_URL"] = env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong", "UTC")
                with check.application(java, ["-Duser.timezone=UTC", f"-Djava.io.tmpdir={jtmp}", "-jar", str(jar), *cfg], env, folder) as http:
                    rows_by_version.append(observe(http, db, folder / "app.log", v))
            finally:
                db.close()
    assert rows_by_version[0] == rows_by_version[1], "Roster response parity failed"
    print("PASS complete equal teacher roster responses, including empty/filtered/paged/permission cases; enrolled rows project 12 to 3 columns.")

if __name__ == "__main__":
    def stop(_sig, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
