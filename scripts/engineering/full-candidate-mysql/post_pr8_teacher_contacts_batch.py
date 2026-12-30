import argparse
import json
from pathlib import Path
import re
import signal
import tempfile
from urllib.parse import quote

import check
import journey


def observe(port, db, logfile, side):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    teacher = journey.login("fixtureteacher", 9, "teacher")
    db.sql(b"""
      UPDATE courses SET created_at='2026-01-03 00:00:00' WHERE id=7;
      INSERT INTO courses(id,title,teacher_id,status,deleted,created_at)
      WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<200)
      SELECT 950000+n, CONCAT('Fixture course ',n), 9,
             CASE WHEN MOD(n,3)=0 THEN 'archived' WHEN MOD(n,3)=1 THEN 'draft' ELSE 'published' END,
             0, TIMESTAMP('2025-01-01')+INTERVAL n SECOND FROM seq;
      INSERT INTO courses(id,title,teacher_id,status,deleted,created_at) VALUES
        (950201,'Unrelated course',2001,'published',0,'2026-02-01'),
        (950202,'Deleted course',9,'published',1,'2026-02-01');
      INSERT INTO users(id,username,email,password,role,nickname,student_no,teacher_no,avatar,status,deleted) VALUES
        (951001,'Fixture Alpha','alpha@example.test','unused','student','Alex','S01',NULL,NULL,'active',0),
        (951002,'Fixture Beta','beta@example.test','unused','student','  ',NULL,'T02',NULL,'active',0),
        (951003,'Fixture Deleted','gone@example.test','unused','student','Bad',NULL,NULL,NULL,'active',1),
        (951004,'Fixture Gamma','gamma@example.test','unused','student','Alex',NULL,NULL,NULL,'active',0),
        (951005,'Fixture Delta','delta@example.test','unused','student','Delta',NULL,NULL,NULL,'active',0),
        (951006,'Fixture Echo','echo@example.test','unused','student','Echo',NULL,NULL,NULL,'active',0);
      INSERT INTO enrollments(course_id,student_id,status,enrolled_at) VALUES
        (950001,951001,'active','2025-01-01 00:00:11'),(950001,951002,'completed','2025-01-01 00:00:10'),
        (950001,951005,'active','2025-01-01 00:00:09'),(950200,951002,'active','2025-01-01 00:00:20'),
        (950200,951001,'active','2025-01-01 00:00:12'),(950200,951004,'active','2025-01-01 00:00:12'),
        (950001,951003,'active','2025-01-01 00:00:30'),(950001,951004,'dropped','2025-01-01 00:00:50'),
        (950201,951001,'active','2025-01-01 00:00:40'),(950202,951002,'completed','2025-01-01 00:00:40'),
        (950200,951005,'completed',NULL),(950200,951006,'active',NULL);
    """)
    pattern = r"(?m)^com\.noncore\.assessment\.mapper\.(CourseMapper\.selectTeacherContactCourses|UserMapper\.selectTeacherContactStudents|TeacherContactEnrollmentMapper\.selectByCourses)\s+==>\s+Preparing:\s*([^\n]+)"
    observations=[]
    for label, keyword, tied in (
        ("all",None,True),("blank","  ",True),("student-number","  S01 ",False),
        ("teacher-number","T02",False),("nickname","A_ex",True),("missing","absent",False),
        ("wildcard","%",True),("seed","fixturestudent",False)):
        start=logfile.stat().st_size
        url="/teachers/contacts" if keyword is None else "/teachers/contacts?keyword="+quote(keyword,safe="")
        data=journey.api(url,teacher)
        groups=data["groups"]
        ids=[g["courseId"] for g in groups]
        assert not ({950201,950202}&set(ids)),(side,label,ids)
        if label in ("all","blank","wildcard"):
            assert ids==[7,950200,950001],(side,label,ids)
            assert [p["id"] for p in groups[-1]["students"]]==[951001,951002,951005]
            assert [p["displayName"] for p in groups[-1]["students"]]==["Alex","Fixture Beta","Delta"]
            assert len(groups[1]["students"])==5
        elif label=="missing": assert not groups
        elif label=="seed": assert ids==[7]
        else: assert ids==[950200,950001],(side,label,ids)
        with logfile.open("rb") as f:
            f.seek(start); reads=re.findall(pattern,f.read().decode(errors="replace"))
        kinds=[row[0] for row in reads]
        assert kinds.count("CourseMapper.selectTeacherContactCourses")==1,(side,label,kinds)
        old=kinds.count("UserMapper.selectTeacherContactStudents")
        batches=kinds.count("TeacherContactEnrollmentMapper.selectByCourses")
        if side=="old":assert old==201 and batches==0,(label,old,batches)
        else:
            assert batches==2 and old==int(tied),(label,old,batches)
            for mapper,sql in reads:
                if mapper.endswith("selectByCourses"):
                    assert "e.course_id IN" in sql and "ORDER BY e.course_id, e.enrolled_at DESC" in sql,sql
                    assert sql.count("?") in (1,5,200,204),sql
        observations.append(data)
        print(f"PASS {side}: {label}, groups {len(groups)}, queries {len(kinds)}, legacy student {old}, batches {batches}")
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
    with tempfile.TemporaryDirectory(prefix="stucore-teacher-contacts-batch-") as tmp:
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
                cfg.extend("--logging.level.com.noncore.assessment.mapper."+s+"=DEBUG" for s in ("CourseMapper","UserMapper","TeacherContactEnrollmentMapper",))
                env = check.database_environment(check.clean_environment(folder), port, db.app_pass)
                env["SPRING_DATASOURCE_URL"] = env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong", "UTC")
                with check.application(java, ["-Duser.timezone=UTC", f"-Djava.io.tmpdir={jtmp}", "-jar", str(jar), *cfg], env, folder) as http:
                    rows_by_version.append(observe(http, db, folder / "app.log", v))
            finally:
                db.close()
    assert rows_by_version[0] == rows_by_version[1], "Teacher contact response parity failed"
    print("PASS complete equal teacher contact groups and person order across all keywords; bounded batches and explicit tie fallback.")

if __name__ == "__main__":
    def stop(_sig, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
