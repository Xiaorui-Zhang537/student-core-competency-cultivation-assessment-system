"""Profile the ordinary teacher membership projection without changing the returned course list."""
import argparse
import json
from pathlib import Path
import re
import signal
import tempfile
import check
import journey


def fixture(db):
    db.sql(b"""
        UPDATE users SET created_at='2026-03-02', updated_at='2026-03-02' WHERE id=2001;
        INSERT INTO users(id,username,email,password,role,status) VALUES
        (950001,'otherteacher','elsewhere@example.test','unused','teacher','active');
        INSERT INTO courses(id,title,teacher_id,status,deleted) VALUES
        (950010,'Other course',950001,'published',FALSE),(950011,'Archived course',9,'archived',FALSE),
        (950012,'Deleted fixture',9,'archived',TRUE),(950013,'Null flag',9,'draft',NULL);
        UPDATE courses SET content=REPEAT('x',8192),created_at='2026-01-01',updated_at='2026-01-02'
          WHERE id IN (7,950010,950011,950012,950013);
        UPDATE enrollments SET enrolled_at='2025-01-01',last_access_time=NULL WHERE student_id=2001 AND course_id=7;
        INSERT INTO enrollments(student_id,course_id,status,enrolled_at,last_access_time) VALUES
        (2001,950010,'active','2025-01-06',NULL),(2001,950011,'dropped','2025-01-04',NULL),
        (2001,950012,'active','2025-01-07',NULL),(2001,950013,'active','2025-01-08',NULL);
        INSERT INTO ability_dimensions(id,name,code,category) VALUES(950090,'Synthetic dimension','FIXTURE','academic');
        INSERT INTO learning_recommendations(id,student_id,dimension_id,title,description,priority_score,created_at)
          VALUES(950091,2001,950090,'Stored fixture','Practice',1.00,'2026-01-04');
    """)


def observe(port, db, logfile, side):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    teacher = journey.login("fixtureteacher",9,"teacher")
    methods = ("CourseMapper.findCoursesByStudentId","TeacherStudentMembershipMapper.selectMemberships")
    results = {}
    for i, suffix in enumerate(("", "/activity?days=7&limit=5", "/alerts", "/courses", "/recommendations?limit=1")):
        start = logfile.stat().st_size
        status,raw = journey.call("/teachers/students/2001"+suffix,teacher)
        packet = json.loads(raw)
        assert packet["code"]==status==200
        data = packet["data"]
        if i==0: assert data["enrolledCourseCount"]==3 and data["id"]==2001
        if i==1: assert isinstance(data["recentEvents"],list)
        if i==2: assert any(a["code"]=="LOW_SCORE" for a in data["alerts"])
        if i==3: assert [c["id"] for c in data]==[950011,7] and all(c["content"]=="x"*8192 for c in data)
        if i==4: assert [r["id"] for r in data]==[950091]
        with logfile.open("rb") as stream:
            stream.seek(start)
            trace = stream.read().decode(errors="replace")
        index = int(side=="app" and i<3)
        for k,m in enumerate(methods):
            prefix = r"(?m)^com\.noncore\.assessment\.mapper\."+re.escape(m)+r"\s+"
            assert len(re.findall(prefix+r"==>\s+Preparing:",trace)) == int(k==index),(side,i,m)
            if k!=index: continue
            totals = re.findall(prefix+r"<==\s+Total: (\d+)\s*$",trace)
            assert totals==["3"],(side,i,totals)
            names=re.findall(prefix+r"<==\s+Columns: ([^\n]+)$",trace)
            assert len(names)==1
            cols=[v.strip().lower() for v in names[0].split(",")]
            if index: assert cols==["id","teacherid"],cols
            else: assert len(cols)==25 and all(k in cols for k in ("id","teacher_id","description","content")),cols
        print(f"PASS {side} route {i+1}: 1 membership SELECT, 3 rows, {len(cols)} JDBC fields per row")
        results[suffix]=(status,packet)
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
    with tempfile.TemporaryDirectory(prefix="stucore-teacher-memberships-") as tmp:
        for v, jar, schema in zip(versions, archives, schemas):
            folder = Path(tmp) / v
            folder.mkdir()
            db = check.DisposableMySql(folder, args.image)
            try:
                port = db.create()
                check.initialize(db, *schema)
                fixture(db)
                jtmp, cfg = check.app_options(folder)
                cfg = [s for s in cfg if not s.startswith("--mybatis.configuration.log-impl=")]
                cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                        "--mybatis.configuration.log-impl=org.apache.ibatis.logging.slf4j.Slf4jImpl",
                        "--spring.output.ansi.enabled=never", "--logging.pattern.console=%logger %msg%n"]
                cfg.extend("--logging.level.com.noncore.assessment.mapper."+s+"=TRACE" for s in ("CourseMapper.findCoursesByStudentId","TeacherStudentMembershipMapper.selectMemberships"))
                env = check.database_environment(check.clean_environment(folder), port, db.app_pass)
                env["SPRING_DATASOURCE_URL"] = env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong", "UTC")
                with check.application(java, ["-Duser.timezone=UTC", f"-Djava.io.tmpdir={jtmp}", "-jar", str(jar), *cfg], env, folder) as http:
                    rows_by_version.append(observe(http, db, folder / "app.log", v))
            finally:
                db.close()
    assert rows_by_version[0] == rows_by_version[1], "Complete teacher profile envelopes must match"
    print("PASS five field-identical teacher HTTP pairs; profile, activity, alerts project two fields; courses and recommendation context still read complete courses")


if __name__ == "__main__":
    def stop(_sig, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
