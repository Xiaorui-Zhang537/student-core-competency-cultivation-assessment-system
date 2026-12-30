"""Authenticated request pairs; compare whole result packets and measured mapper row counts."""
import argparse
import calendar
from datetime import date, datetime, time, timedelta
import json
import math
from pathlib import Path
import re
import signal
import tempfile

import check
import journey

METHODS = ("CourseMapper.selectCourseIdsByStudentId", "AssignmentMapper.selectAnalysisAssignmentsByCourseId",
           "StudentAnalysisAssignmentMapper.selectForStudent")


def starts(day):
    year, month = divmod(day.year * 12 + day.month - 5, 12)
    term = date(year, month + 1, min(day.day, calendar.monthrange(year, month + 1)[1]))
    return {"7d": day-timedelta(days=7), "30d": day-timedelta(days=30), "term": term}


def fixture(db):
    today = date.fromisoformat(db.sql(b"SELECT UTC_DATE()"))
    ds = starts(today)
    midnight = lambda day: datetime.combine(day, time.min)
    last = lambda day: datetime.combine(day, time(23, 59, 59))
    rows, subs = [], []

    def add(created=None, due=None, status="published", course=921110, deleted="0"):
        aid = 932000 + len(rows)
        rows.append((aid, created, due, status, course, deleted))
        return aid

    # Ensure first and last natural days have a visible numerator. Duplicate submissions to
    # the same assignment count just once; two same-timestamp assignments remain distinct.
    for day in (*ds.values(), today):
        aid = add()
        subs.extend([(aid, midnight(day)), (aid, midnight(day))])
    add(last(today))
    add(last(today))
    add(midnight(today+timedelta(days=1)))
    for day in ds.values():
        add(due=midnight(day))
        add(due=midnight(day) - timedelta(seconds=1))
        add(due=last(day))
    add(status="draft")
    add(status="closed")
    add(created=midnight(today), due=last(ds["7d"]))  # reversed dates: legacy KPI and trend differ
    add(course=921111)  # enrolled only by a different student
    add(course=921112)  # dropped
    add(course=921113)  # deleted course
    add(deleted="1")
    add(deleted="NULL")
    for _ in range(200):
        add(due=midnight(ds["term"]-timedelta(days=2)))
        add(created=midnight(today+timedelta(days=2)))

    sql = []
    for sid, name in ((4261, "windowstudent"), (4262, "windowempty")):
        sql.append(f"""INSERT INTO users(id,username,email,password,role,status,email_verified)
                  SELECT {sid},'{name}','{sid}@example.test',password,'student','active',TRUE FROM users WHERE id=2001""")
    sql.append("""INSERT INTO courses(id,title,teacher_id,status,deleted) VALUES
               (921110,'Window',9,'published',0),(921111,'Unrelated',9,'published',0),
               (921112,'Dropped',9,'published',0),(921113,'Deleted',9,'published',1)""")
    sql.append("""INSERT INTO enrollments(student_id,course_id,status) VALUES
               (4261,921110,'completed'),(2001,921111,'active'),(4261,921112,'dropped'),(4261,921113,'active')""")
    stamp = lambda value: f"'{value.isoformat(' ')}'" if value else "NULL"
    sql.append("INSERT INTO assignments(id,course_id,teacher_id,title,status,deleted,created_at,due_date) VALUES " +
               ",".join(f"({aid},{course},9,'Window {aid}','{status}',{deleted},{stamp(c)},{stamp(d)})"
                        for aid,c,d,status,course,deleted in rows))
    sql.append("INSERT INTO submissions(assignment_id,student_id,status,submitted_at) VALUES " +
               ",".join(f"({aid},4261,'submitted',{stamp(t)})" for aid,t in subs))
    db.sql((";\n".join(sql) + ";").encode(), timeout=60)
    return today, [(i,c,d,s) for i,c,d,s,course,deleted in rows if course == 921110 and deleted == "0"], subs


def observe(port, db, logfile, side, today, owned, subs):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    data = {}
    for name, sid in (("windowstudent",4261), ("windowempty",4262)):
        token = journey.login(name, sid, "student")
        mine = owned if sid == 4261 else []
        work = subs if sid == 4261 else []
        for window, start in starts(today).items():
            offset = logfile.stat().st_size
            before = datetime.fromisoformat(db.sql(b"SELECT UTC_TIMESTAMP(6)"))
            status, payload = journey.call("/students/analysis?range=" + window, token)
            after = datetime.fromisoformat(db.sql(b"SELECT UTC_TIMESTAMP(6)"))
            # Data has midnight and 23:59:59 sentinels only. Both request endpoints must
            # be inside the same interval so all exact-timestamp comparisons are deterministic.
            assert today == before.date() == after.date() and time.min < before.time() <= after.time() < time(23,59,59)
            packet = json.loads(payload)
            assert status == packet["code"] == 200
            result = packet["data"]
            first = datetime.combine(start, before.time())
            relevant = [i for i,c,d,s in mine if s == "published" and (c is None or c <= before)
                        and (d is None or d >= first)]
            done = {i for i,t in work if t <= before}
            rate = 100 * len(done.intersection(relevant)) / len(relevant) if relevant else 0
            assert math.isclose(result["kpi"]["completionRate"], rate, abs_tol=1e-9), (side,name,window,"kpi")
            trend = result["trends"]["completion"]
            assert len(trend) == (today-start).days + 1
            for j, point in enumerate(trend):
                day = start + timedelta(days=j)
                n = sum(s == "published" and (c is None or c.date() <= day) and (d is None or d.date() >= day)
                        for _,c,d,s in mine)
                completed = len({i for i,t in work if t.date() == day})
                expected = min(100,100 * completed/n) if n else 0
                assert point["x"] == day.isoformat() and math.isclose(point["y"], expected, abs_tol=1e-9), (
                    side,name,window,day,point,expected)
            with logfile.open("rb") as stream:
                stream.seek(offset)
                trace = stream.read().decode(errors="replace")
            counts = tuple(len(re.findall(r"(?m)^com\.noncore\.assessment\.mapper\." + re.escape(method)
                                          + r"\s+==>\s+Preparing:", trace)) for method in METHODS)
            assert counts == (0,0,1), (side,name,window,counts)
            fetched = re.findall(r"(?m)^com\.noncore\.assessment\.mapper\."+re.escape(METHODS[-1])
                                 +r"\s+<==\s+Total:\s*(\d+)\s*$",trace)
            narrowed = sum((c is None or c.date() <= today) and (d is None or d.date() >= start) for _,c,d,_ in mine)
            assert fetched == [str(len(mine) if side == "old" else narrowed)], (side,name,window,fetched)
            if mine:
                assert narrowed < len(mine)
            data[(name,window)] = (status,packet)
            print(f"PASS {side} student={name} range={window}: assignment SELECTs=1, rows={fetched[0]}, KPI/daily trend oracle")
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
                fixture_rows = fixture(db)
                jtmp, cfg = check.app_options(folder)
                cfg = [s for s in cfg if not s.startswith("--mybatis.configuration.log-impl=")]
                cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                        "--mybatis.configuration.log-impl=org.apache.ibatis.logging.slf4j.Slf4jImpl",
                        "--spring.output.ansi.enabled=never", "--logging.pattern.console=%logger %msg%n"]
                cfg.extend("--logging.level.com.noncore.assessment.mapper."+s.split(".")[0]+"=DEBUG" for s in METHODS)
                env = check.database_environment(check.clean_environment(folder), port, db.app_pass)
                env["SPRING_DATASOURCE_URL"] = env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong", "UTC")
                with check.application(java, ["-Duser.timezone=UTC", f"-Djava.io.tmpdir={jtmp}", "-jar", str(jar), *cfg], env, folder) as http:
                    rows_by_version.append(observe(http, db, folder / "app.log", v, *fixture_rows))
            finally:
                db.close()
    assert rows_by_version[0] == rows_by_version[1], "Complete analysis envelopes must match"
    print("PASS six field-identical student HTTP pairs on independent 46-table native databases; one assignment SELECT on both sides")


if __name__ == "__main__":
    def stop(_sig, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
