"""Paired ordinary student-analysis requests and exact SELECT counts on disposable MySQL."""
import argparse
from datetime import date, timedelta
import json
import math
from pathlib import Path
import re
import signal
import tempfile

import check
import journey

CASES = (("zerocourses", 4201, 0), ("fixturestudent", 2001, 1), ("manycourses", 4202, 201))
METHODS = ("CourseMapper.selectCourseIdsByStudentId", "AssignmentMapper.selectAnalysisAssignmentsByCourseId",
           "StudentAnalysisAssignmentMapper.selectForStudent")


def fixture(db):
    sql = []
    for name, sid, _ in (CASES[0], CASES[2]):
        sql.append(f"""INSERT INTO users(id,username,email,password,role,status,email_verified)
            SELECT {sid},'{name}','{sid}@example.test',password,'student','active',TRUE FROM users WHERE id=2001""")
    sql.extend([
        """UPDATE assignments SET created_at=NULL,due_date=NULL WHERE id=1058""",
        """INSERT INTO courses(id,title,teacher_id,status,deleted) VALUES
           (910001,'Dropped',9,'published',0),(910002,'Deleted',9,'published',1),
           (910003,'Null deleted',9,'published',NULL),(910004,'Different student',9,'published',0),
           (910005,'Null enrollment status',9,'published',0)""",
        """INSERT INTO enrollments(student_id,course_id,status) VALUES
           (4202,7,'completed'),(4202,910001,'dropped'),(4202,910002,'active'),(4202,910003,'active'),
           (4202,910005,NULL),(4201,910001,'dropped')""",
        """INSERT INTO assignments(id,course_id,teacher_id,title,status,deleted,created_at,due_date) VALUES
            (910010,7,9,'Past due ten days ago','published',0,UTC_DATE()-INTERVAL 60 DAY,UTC_DATE()-INTERVAL 10 DAY),
            (910011,7,9,'Future','published',0,UTC_DATE()+INTERVAL 2 DAY,NULL),
            (910012,7,9,'Draft','draft',0,NULL,NULL),(910013,7,9,'Deleted','published',1,NULL,NULL),
            (910014,7,9,'Null deletion flag','published',NULL,NULL,NULL),
            (910015,7,9,'Closed','closed',0,NULL,NULL),
            (910016,910001,9,'Dropped course','published',0,NULL,NULL),
            (910017,910002,9,'Deleted course','published',0,NULL,NULL),
            (910018,910003,9,'Null-deleted course','published',0,NULL,NULL),
            (910019,910004,9,'Not enrolled','published',0,NULL,NULL),
            (910020,910005,9,'Null enrollment status','published',0,NULL,NULL)""",
        """INSERT INTO submissions(assignment_id,student_id,status,submitted_at)
           VALUES (1058,2001,'submitted',UTC_DATE()-INTERVAL 1 DAY),(1058,4202,'submitted',UTC_DATE()-INTERVAL 1 DAY)""",
    ])
    extra = range(930000, 930200)
    sql.append("INSERT INTO courses(id,title,teacher_id,status) VALUES " +
               ",".join(f"({i},'Course {i}',9,'archived')" for i in extra))
    sql.append("INSERT INTO enrollments(student_id,course_id,status) VALUES " +
               ",".join(f"(4202,{i},'active')" for i in extra))
    sql.append("INSERT INTO assignments(id,course_id,teacher_id,title,status,created_at,due_date) VALUES " +
               ",".join(f"({i},{i},9,'Assignment {i}','published',NULL,NULL)" for i in extra))
    db.sql((";\n".join(sql) + ";").encode(), timeout=60)


def observe(port, db, logfile, side):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    asof = date.fromisoformat(db.sql(b"SELECT UTC_DATE()"))
    data = {}
    for name, sid, n in CASES:
        token = journey.login(name, sid, "student")
        for window in ("7d", "30d", "term"):
            offset = logfile.stat().st_size
            status, payload = journey.call("/students/analysis?range=" + window, token)
            packet = json.loads(payload)
            assert status == packet["code"] == 200
            result = packet["data"]
            rate = 100 / (n + int(window != "7d")) if n else 0
            assert math.isclose(result["kpi"]["completionRate"], rate, abs_tol=1e-9), (side, n, window, "kpi")
            trend = result["trends"]["completion"]
            if window == "term":
                import calendar
                month = (asof.month - 5) % 12 + 1
                year = asof.year - (month > asof.month)
                first = date(year, month, min(asof.day, calendar.monthrange(year, month)[1]))
            else:
                first = asof - timedelta(days=int(window[:-1]))
            assert len(trend) == (asof-first).days + 1
            for i, point in enumerate(trend):
                day = first + timedelta(days=i)
                expected = 100/n if n and day == asof-timedelta(days=1) else 0
                assert point["x"] == day.isoformat() and math.isclose(point["y"], expected, abs_tol=1e-9)
            with logfile.open("rb") as stream:
                stream.seek(offset)
                trace = stream.read().decode(errors="replace")
            counts = tuple(len(re.findall(r"(?m)^com\.noncore\.assessment\.mapper\." + re.escape(method)
                                          + r"\s+==>\s+Preparing:", trace)) for method in METHODS)
            assert counts == ((1,n,0) if side == "old" else (0,0,1)), (side,n,window,counts)
            data[(n, window)] = (status, packet)
            print(f"PASS {side} courses={n} range={window}: {sum(counts)} assignment-scope SELECT(s); full daily trend")
    return data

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
    with tempfile.TemporaryDirectory(prefix="stucore-analysis-assignment-pair-") as tmp:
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
                cfg.extend("--logging.level.com.noncore.assessment.mapper."+s.split(".")[0]+"=DEBUG" for s in METHODS)
                env = check.database_environment(check.clean_environment(folder), port, db.app_pass)
                env["SPRING_DATASOURCE_URL"] = env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong", "UTC")
                with check.application(java, ["-Duser.timezone=UTC", f"-Djava.io.tmpdir={jtmp}", "-jar", str(jar), *cfg], env, folder) as http:
                    rows_by_version.append(observe(http, db, folder / "app.log", v))
            finally:
                db.close()
    assert rows_by_version[0] == rows_by_version[1], "Complete analysis envelopes must match"
    print("PASS nine field-identical student HTTP pairs on independent 46-table native databases; 1, 2 and 202 SELECTs to 1 each")


if __name__ == "__main__":
    def stop(_sig, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
