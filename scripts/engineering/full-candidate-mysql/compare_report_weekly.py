"""Compare batched weekly watch time with the existing teacher report on MySQL."""
from pathlib import Path

import check
import course_report
import journey
import report_batch_boundary
from report_scale import ROUTE, select_count


def fixture(db):
    report_batch_boundary.fixture(db)
    db.sql(b"""
        INSERT INTO lessons(id,course_id,title,order_index) VALUES
        (7101,7,'Study duration fixture 1',1),(7102,7,'Study duration fixture 2',2),
        (7103,7,'Study duration fixture 3',3),(8101,8,'Another course lesson',1);
        INSERT INTO lesson_progress(lesson_id,student_id,course_id,completed,last_studied_at,watch_time,updated_at) VALUES
        (7101,2001,7,0,NULL,100,NOW() - INTERVAL 6 DAY),
        (7102,2001,7,0,NULL,999,NOW() - INTERVAL 8 DAY),
        (7103,2001,7,0,NULL,NULL,NOW()),
        (8101,2001,8,0,NULL,20,NOW() - INTERVAL 167 HOUR),
        (7101,2002,7,0,NULL,119,NOW()),
        (8101,2002,8,0,NULL,999,NOW() - INTERVAL 169 HOUR),
        (7101,2003,7,0,NULL,299,NOW()),
        (7101,2004,7,0,NULL,300,NOW()),
        (7101,2005,7,0,NULL,NULL,NOW()),
        (7101,2006,7,0,NULL,999,NOW() - INTERVAL 169 HOUR),
        (7101,2007,7,0,NULL,-1,NOW()),
        (8101,2501,8,0,NULL,60,NOW());
    """)


def observe(port, db):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    token = journey.login("fixtureteacher", 9, "teacher")
    paths = {
        "page": lambda: journey.api(ROUTE + "?page=1&size=20&sortBy=lastActive", token),
        "all_csv": lambda: course_report.download(ROUTE + "/export?sortBy=lastActive", token),
        "filtered": lambda: course_report.download(ROUTE + "/export?search=boundary-2501", token),
        "empty": lambda: journey.api(report_batch_boundary.EMPTY_ROSTER, token),
        "no_assignments": lambda: journey.api(report_batch_boundary.EMPTY_ASSIGNMENTS, token),
    }
    output, counts = {}, {}
    for key, read in paths.items():
        first = read()
        before = select_count(db)
        output[key] = read()
        counts[key] = select_count(db) - before
        assert output[key] == first
    rows = {int(row["studentId"]): row for row in output["all_csv"]}
    assert set(rows) == set(report_batch_boundary.STUDENTS) and len(output["all_csv"]) == 501
    assert output["page"]["total"] == 501 and len(output["page"]["items"]) == 20
    assert output["filtered"] == [rows[2501]]
    for sid, expected in {
        2001: ("medium", 2), 2002: ("low", 1), 2003: ("medium", 4),
        2004: ("high", 5), 2005: ("inactive", 0), 2006: ("inactive", 0),
        2007: ("inactive", 0), 2008: ("inactive", 0), 2501: ("low", 1),
    }.items():
        row = rows[sid]
        assert (row["activityLevel"], int(row["studyTimePerWeek"])) == expected, sid
    assert output["empty"]["items"] == []
    assert len(output["no_assignments"]["items"]) == 2
    return output, counts


def main():
    import argparse
    import shutil
    import tempfile

    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("before", "after"):
        parser.add_argument(f"--{name}", type=Path, required=True)
        parser.add_argument(f"--{name}-sha", required=True)
    parser.add_argument("--image", required=True)
    parser.add_argument("--java", required=True)
    args = parser.parse_args()
    check.require(__debug__, "Run with assertions enabled.")
    with tempfile.TemporaryDirectory(prefix="stucore-report-weekly-") as tmp:
        root = Path(tmp)
        jars = {name: root / (name + ".jar") for name in ("before", "after")}
        schemas = {}
        for name, dest in jars.items():
            shutil.copyfile(getattr(args, name).resolve(strict=True), dest)
            schemas[name] = check.preflight(dest, getattr(args, name + "_sha"))
        assert schemas["before"] == schemas["after"]
        db = check.DisposableMySql(root, args.image)
        env = check.clean_environment(root)
        try:
            jdbc = db.create()
            check.initialize(db, *schemas["after"])
            fixture(db)
            java_tmp, cfg = check.app_options(root)
            cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver"]
            db_env = check.database_environment(env, jdbc, db.app_pass)
            results = {}
            for name, jar in jars.items():
                cmd = [f"-Djava.io.tmpdir={java_tmp}", "-jar", str(jar), *cfg]
                with check.application(args.java, cmd, db_env, root) as http:
                    results[name] = observe(http, db)
            prior, counts = results["before"]
            candidate, new_counts = results["after"]
            assert prior == candidate, "Weekly projection changed the actual teacher output."
            print(f"Native Com_select {counts} -> {new_counts}")
            delta = {key: counts[key] - new_counts[key] for key in counts}
            assert delta == {"page": 499, "all_csv": 499, "filtered": 499, "empty": 0, "no_assignments": 1}, delta
            print("PASS 501-person weekly watch time parity and exact database query reduction")
        finally:
            db.close()


if __name__ == "__main__":
    import signal
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
