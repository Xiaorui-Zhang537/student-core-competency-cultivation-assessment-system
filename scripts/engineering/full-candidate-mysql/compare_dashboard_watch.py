"""Compare complete ordinary student dashboard responses on native disposable MySQL."""
import argparse
import json
from pathlib import Path
import shutil
import signal
import tempfile

import check
import journey
from report_scale import select_count

FIXED_DB_CLOCK = 1800000000
ROUTE = "/students/dashboard"
CASES = {
    2001: (5, 2),  # mixed courses; cutoff -1s, at cutoff, +1s, future, null time and null seconds
    2002: (0, 0),  # no progress
    2003: (0, 0),  # only null seconds, present and old dates
    2004: (-2, 0),  # truncation toward zero, not floor
    2005: (35791394, 35791394),  # total INT MAX, weekly beyond INT
    2006: (-35791394, -35791394),  # total INT MIN, weekly below INT
    2007: None,  # positive total overflow => existing database error
    2008: None,  # negative total overflow => existing database error
    2009: (2, 0),  # exclusive legacy weekly cutoff even with recent non-null other student
    2010: (2, 0),  # null timestamp counts toward all-time only
}


def username(sid):
    return "fixturestudent" if sid == 2001 else f"watchstudent{sid}"


def fixture(db):
    db.sql(f"""
        SET @@session.time_zone='+00:00', @@session.timestamp={FIXED_DB_CLOCK};
        INSERT INTO courses(id,title,teacher_id,status) VALUES(8,'Synthetic second course',9,'published');
        INSERT INTO users (id,username,email,password,role,status,email_verified)
        SELECT ids.id,CONCAT('watchstudent',ids.id),CONCAT('watch',ids.id,'@example.test'),
               u.password,'student','active',TRUE
        FROM users u CROSS JOIN
             (SELECT 2002 id UNION ALL SELECT 2003 UNION ALL SELECT 2004 UNION ALL SELECT 2005
               UNION ALL SELECT 2006 UNION ALL SELECT 2007 UNION ALL SELECT 2008
               UNION ALL SELECT 2009 UNION ALL SELECT 2010) ids
        WHERE u.id=2001;
        INSERT INTO enrollments(course_id,student_id,status)
        SELECT 7,id,'active' FROM users WHERE id BETWEEN 2002 AND 2010;
        INSERT INTO enrollments(course_id,student_id,status) VALUES(8,2001,'active');
        INSERT INTO lessons(id,course_id,title,order_index) VALUES
          (7101,7,'Before cutoff',1),(7102,7,'At cutoff',2),(7103,7,'Null recent',3),
          (8101,8,'After cutoff',1),(8102,8,'Future',2),(8103,8,'Null time',3),
          (8104,8,'Null both',4);
        INSERT INTO lesson_progress(student_id,lesson_id,course_id,watch_time,updated_at,last_studied_at)
        VALUES
          (2001,7101,7,120,NOW()-INTERVAL 7 DAY-INTERVAL 1 SECOND,'2026-12-01 10:00:00'),
          (2001,7102,7,59,NOW()-INTERVAL 7 DAY,'2026-12-01 10:00:00'),
          (2001,8101,8,1,NOW()-INTERVAL 7 DAY+INTERVAL 1 SECOND,'2026-12-02 10:00:00'),
          (2001,8102,8,61,NOW()+INTERVAL 1 DAY,'2026-12-02 10:00:00'),
          (2001,8103,8,60,NULL,'2026-12-02 10:00:00'),
          (2001,7103,7,NULL,NOW(),'2026-12-01 10:00:00'),
          (2001,8104,8,NULL,NULL,'2026-12-02 10:00:00'),
          (2003,7101,7,NULL,NOW(),NULL),(2003,7102,7,NULL,NOW()-INTERVAL 8 DAY,NULL),
          (2004,7101,7,-61,NOW()-INTERVAL 8 DAY,NULL),(2004,7102,7,-59,NOW(),NULL),
          (2005,7101,7,2147483647,NOW(),NULL),(2005,7102,7,1,NOW(),NULL),(2005,7103,7,-1,NOW()-INTERVAL 8 DAY,NULL),
          (2006,7101,7,-2147483648,NOW(),NULL),(2006,7102,7,-1,NOW(),NULL),(2006,7103,7,1,NOW()-INTERVAL 8 DAY,NULL),
          (2007,7101,7,2147483647,NOW(),NULL),(2007,7102,7,1,NOW(),NULL),
          (2008,7101,7,-2147483648,NOW(),NULL),(2008,7102,7,-1,NOW(),NULL),
          (2009,7101,7,121,NOW()-INTERVAL 7 DAY-INTERVAL 1 SECOND,NULL),
          (2010,7101,7,121,NULL,NULL);
    """.encode())
    assert db.sql(b"SELECT COUNT(*) FROM lesson_progress;") == "23"


def observe(port, db):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    tokens = {sid: journey.login(username(sid), sid, "student") for sid in CASES}
    result, counts = {}, {}
    for sid, expected in CASES.items():
        def read():
            status, raw = journey.call(ROUTE, tokens[sid])
            return status, json.loads(raw)
        first = read()
        count = select_count(db)
        assert read() == first, ("unstable response", sid)
        second = select_count(db)
        assert read() == first, ("unstable response", sid)
        third = select_count(db)
        assert second - count == third - second > 0, ("unstable isolated query count", sid)
        result[sid] = first
        counts[sid] = third - second
        status, payload = first
        if expected is None:
            assert status == payload["code"] == 500 and payload.get("data") is None, sid
        else:
            assert status == payload["code"] == 200, sid
            data = payload["data"]
            assert data["stats"]["totalStudyTime"] == expected[0], sid
            assert data["stats"]["weeklyStudyTime"] == expected[1], sid
            assert len(data["recentCourses"]) == (2 if sid == 2001 else 1), sid
    return result, counts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("before", "after"):
        parser.add_argument(f"--{name}", type=Path, required=True)
        parser.add_argument(f"--{name}-sha", required=True)
    parser.add_argument("--image", required=True)
    parser.add_argument("--java", required=True)
    args = parser.parse_args()
    check.require(__debug__, "Run with assertions enabled.")
    with tempfile.TemporaryDirectory(prefix="stucore-dashboard-watch-") as tmp:
        root = Path(tmp)
        jars = {name: root / (name + ".jar") for name in ("before", "after")}
        schemas = {}
        for name, dest in jars.items():
            shutil.copyfile(getattr(args, name).resolve(strict=True), dest)
            schemas[name] = check.preflight(dest, getattr(args, name + "_sha"))
        assert schemas["before"] == schemas["after"], "Native application schema changed"
        db = check.DisposableMySql(root, args.image)
        try:
            jdbc = db.create()
            check.initialize(db, *schemas["after"])
            fixture(db)
            scratch, cfg = check.app_options(root)
            cfg += [
                "--spring.sql.init.mode=never",
                "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                f"--spring.datasource.hikari.connection-init-sql=SET @@session.time_zone='+00:00', @@session.timestamp={FIXED_DB_CLOCK}",
            ]
            db_env = check.database_environment(check.clean_environment(root), jdbc, db.app_pass)
            results = {}
            for name, jar in jars.items():
                cmd = [f"-Djava.io.tmpdir={scratch}", "-jar", str(jar), *cfg]
                with check.application(args.java, cmd, db_env, root) as port:
                    results[name] = observe(port, db)
            before, old_counts = results["before"]
            after, new_counts = results["after"]
            assert before == after, "Complete dashboard JSON/envelope or HTTP status changed"
            print(f"Native dashboard request Com_select {old_counts} -> {new_counts}")
            delta = {sid: old_counts[sid] - new_counts[sid] for sid in CASES}
            assert delta == {sid: (expected is not None) for sid, expected in CASES.items()}, delta
            print("PASS 8 success / 2 legacy overflow responses; one fewer SELECT per successful HTTP dashboard; no count change on overflow. Not a scan-cost or elapsed-time measurement.")
        finally:
            db.close()


if __name__ == "__main__":
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
