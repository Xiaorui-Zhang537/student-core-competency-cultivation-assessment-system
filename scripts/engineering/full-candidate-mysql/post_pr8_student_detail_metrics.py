"""Verify normal admin student detail HTTP payloads and measured reads against the immutable baseline."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import signal
import tempfile

import check
import journey
from profile_report_selects import difference, snapshot


def seed(db):
    db.sql(b"""
      INSERT INTO users(id,username,email,password,role,deleted,created_at,updated_at) VALUES
        (973001,'metrics-mixed','mixed@example.test','fixture','student',0,'2026-01-01','2026-01-01'),
        (973002,'metrics-empty','empty@example.test','fixture','student',0,'2026-01-01','2026-01-01'),
        (973003,'metrics-partial','partial@example.test','fixture','student',0,'2026-01-01','2026-01-01'),
        (973004,'metrics-deleted','deleted@example.test','fixture','student',1,'2026-01-01','2026-01-01');
      INSERT INTO courses(id,teacher_id,title,deleted) VALUES
        (973101,9,'Open A',0),(973102,9,'Open B',0),(973103,9,'Deleted C',1),
        (973104,9,'Open D',0),(973105,9,'Open E',0);
      INSERT INTO enrollments(course_id,student_id,status,progress,last_access_time,created_at,updated_at) VALUES
        (973101,973001,'active',10,'2026-02-04 05:06:07','2026-01-01','2026-01-01'),
        (973102,973001,'completed',NULL,NULL,'2026-01-01','2026-01-01'),
        (973103,973001,'active',40,NULL,'2026-01-01','2026-01-01'),
        (973104,973001,'dropped',98,NULL,'2026-01-01','2026-01-01'),
        (973105,973001,NULL,98,NULL,'2026-01-01','2026-01-01');
      INSERT INTO grades(student_id,assignment_id,score,max_score,percentage,status,deleted) VALUES
        (973001,1058,70,100,70,'draft',0),(973001,1058,90,100,90,'published',0),
        (973001,1058,33,100,NULL,'returned',0),(973001,1058,45,100,45,'published',1),
        (973001,1058,55,100,55,'published',NULL),(973003,1058,0,100,0,'returned',0);
      INSERT INTO ability_reports(student_id,title,overall_score,report_period_start,report_period_end,is_published) VALUES
        (973001,'one',70,'2026-02-01','2026-02-02',1),(973001,'two',80,'2026-02-01','2026-02-02',0),
        (973003,'other',90,'2026-02-01','2026-02-02',1);
      INSERT INTO behavior_events(id,student_id,course_id,event_type,occurred_at,metadata)
      WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<32)
      SELECT 973200+n,973001, IF(MOD(n,2)=0,973101,973102),IF(MOD(n,2)=0,'ai_question','assignment_submit'),
             TIMESTAMP('2026-02-10 00:00:00')+INTERVAL FLOOR(n/2) SECOND,
             JSON_OBJECT('title',CONCAT('event-',n),'durationSeconds',n) FROM seq;
    """)


def observe(port, db, logfile, side):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    admin = journey.login("fixtureadmin", 101, "admin")
    cases = [
        (973001, "", list(range(32,24,-1))),
        (973001, "?eventLimit=100", list(range(32,2,-1))),
        (973001, "?courseId=973102&eventLimit=3", [31,29,27]),
        (973001, "?eventLimit=0", list(range(32,24,-1))),
        (973001, "?courseId=973105&eventLimit=20", []),
        (973002, "", []), (973003, "", []),
        (9, "", 1001), (973004, "", 1101), (973099, "", 1101),
    ]
    old = side == "old"
    legacy = {"countEnrolledCourses","avgEnrollmentProgress","avgGradePercentage","lastActiveAt","countAbilityReports"}
    new = {"getStudentMetrics"}
    pattern = re.compile(r"(?m)^com\.noncore\.assessment\.mapper\.(UserMapper\.selectUserById|AdminPeopleMapper\.\w+)\s+==>\s+Preparing:")
    observed = []
    for ident, query, events in cases:
        valid = isinstance(events, list)
        pos = logfile.stat().st_size
        before = snapshot(db)
        status, raw = journey.call(f"/admin/people/students/{ident}{query}", admin)
        diffs = difference(before, snapshot(db))
        # Database-side evidence independent of mapper prepare logging. Excludes the course/event row lists.
        def is_metric(sql):
            text = " ".join(sql.replace(chr(96), "").upper().split())
            return any(x in text for x in (" FROM ENROLLMENTS ", " FROM GRADES ", " FROM BEHAVIOR_EVENTS ", " FROM ABILITY_REPORTS ")) and bool(re.search(r"\b(?:AVG|COUNT|MAX)\s*\(",text))
        aggregates = sum(stats[0] for sql,stats in diffs.values() if is_metric(sql))
        assert aggregates == ((5 if old else 1) if valid else 0), (side,ident,query,aggregates,diffs)
        with logfile.open("rb") as f:
            f.seek(pos); mappers = pattern.findall(f.read().decode(errors="replace"))
        expected = {"UserMapper.selectUserById"}
        if valid:
            expected |= {"AdminPeopleMapper."+x for x in ((legacy if old else new) | {"listStudentCourses","listStudentRecentEvents"})}
        assert set(mappers)==expected and len(mappers)==len(expected), (side,ident,query,mappers)
        result=json.loads(raw)
        if valid:
            assert status==200 and result["code"]==200,(status,result)
            detail=result["data"]; st=detail["student"]
            assert st["id"]==ident and st["role"]=="student" and "password" not in st
            metrics=tuple(detail.get(k) for k in ("enrolledCourses","completionRate","avgGradePercentage","lastActiveAt","abilityReports"))
            expect={973001:(3,25,80,"2026-02-10 00:00:16",2),973002:(0,None,None,None,0),973003:(0,None,0,None,1)}
            assert metrics==expect[ident],(side,ident,metrics)
            courses=detail["courses"]
            assert [c["id"] for c in courses]==([973101,973102] if ident==973001 else []), courses
            if courses:
                assert courses[0]["lastAccessTime"]=="2026-02-04 05:06:07" and courses[1].get("progress") is None
            rows=detail["recentEvents"]
            assert [r["title"] for r in rows]==[f"event-{i}" for i in events], (side,query,rows)
            assert all(r["durationSeconds"]==i and r["eventType"]==("ai" if i%2==0 else "submission") for i,r in zip(events,rows))
            observed.append(detail)
        else:
            assert status==400 and result["code"]==events, (ident,status,result["code"])
            observed.append((status,result["code"],result.get("message")))
        print(f"PASS {side} admin student {ident}{query}: detail SELECTs={len(mappers)} native aggregate SELECTs={aggregates}")
    print(f"PASS {side} stable payload digest {hashlib.sha256(json.dumps(observed,sort_keys=True).encode()).hexdigest()}")
    return observed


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
    check.require((root/"old.sha256").read_text().strip() != (root/"app.sha256").read_text().strip(), "Distinct build artifacts required")
    schemas = [check.preflight(path, (root / f"{v}.sha256").read_text().strip()) for v, path in zip(versions, archives)]
    check.require(schemas[0] == schemas[1] and schemas[0][1] == 46, "Unexpected packaged schema difference")
    rows_by_version = []
    with tempfile.TemporaryDirectory(prefix="stucore-admin-student-metrics-") as tmp:
        for v, jar, schema in zip(versions, archives, schemas):
            folder = Path(tmp) / v
            folder.mkdir()
            db = check.DisposableMySql(folder, args.image)
            try:
                port = db.create()
                check.initialize(db, *schema)
                seed(db)
                jtmp, cfg = check.app_options(folder)
                cfg = [s for s in cfg if not s.startswith("--mybatis.configuration.log-impl=")]
                cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                        "--mybatis.configuration.log-impl=org.apache.ibatis.logging.slf4j.Slf4jImpl",
                        "--spring.output.ansi.enabled=never", "--logging.pattern.console=%logger %msg%n"]
                cfg.extend("--logging.level.com.noncore.assessment.mapper."+s+"=DEBUG" for s in ("AdminPeopleMapper","UserMapper",))
                env = check.database_environment(check.clean_environment(folder), port, db.app_pass)
                env["SPRING_DATASOURCE_URL"] = env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong", "UTC")
                with check.application(java, ["-Duser.timezone=UTC", f"-Djava.io.tmpdir={jtmp}", "-jar", str(jar), *cfg], env, folder) as http:
                    rows_by_version.append(observe(http, db, folder / "app.log", v))
            finally:
                db.close()
    assert rows_by_version[0] == rows_by_version[1], "Student detail full payload parity failed"
    print("PASS full payload parity over ten student detail routes; five independent metric SELECTs to one, total detail reads eight to four (unchanged one on rejected identities).")

if __name__ == "__main__":
    def stop(_sig, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
