"""Compare grouped and individual completion rates on the native teacher report."""
from pathlib import Path

import check
import compare_report_weekly


def fixture(db):
    compare_report_weekly.fixture(db)
    db.sql(b"""
        INSERT INTO lessons(id,course_id,title,order_index,deleted) VALUES
        (7201,7,'Completion fixture first',11,FALSE),
        (7202,7,'Completion fixture second',12,FALSE),
        (7203,7,'Historical deleted lesson',13,TRUE),
        (7204,7,'Ordinary unfinished lesson',15,FALSE),
        (8201,8,'Excluded different course',14,FALSE);
        INSERT INTO assignments(id,course_id,teacher_id,title,status,assignment_type,deleted,lesson_id) VALUES
        (4701,7,9,'Closed bound exercise','closed','course_bound',FALSE,7202),
        (4702,7,9,'Second bound exercise','published','course_bound',FALSE,7202),
        (4703,7,9,'Deleted bound exercise','published','course_bound',TRUE,7203),
        (4704,7,9,'Regular exercise not a completion','published','normal',FALSE,7203);
        INSERT INTO lesson_progress(lesson_id,student_id,course_id,completed,last_studied_at,updated_at) VALUES
        (7201,2010,7,1,NULL,NOW()),(7204,2010,7,0,NULL,NOW()),
        (7202,2010,7,NULL,NULL,NOW()),(7203,2010,7,0,NULL,NOW()),
        (7201,2011,8,1,NULL,NOW()),(8201,2011,7,0,NULL,NOW()),
        (7203,2012,7,1,NULL,NOW()),
        (7201,2013,7,2,NULL,NOW()),(7202,2013,7,-1,NULL,NOW()),
        (7201,2014,7,1,NULL,NOW()),(7202,2014,7,0,NULL,NOW()),(7203,2014,7,0,NULL,NOW()),
        (7202,2501,7,0,NULL,NOW());
        INSERT INTO submissions(assignment_id,student_id,content,status,submitted_at) VALUES
        (4701,2010,'First valid bound submission','submitted',NULL),
        (4702,2010,'Second valid bound submission','graded',NULL),
        (4703,2010,'Deleted assignment','graded',NULL),
        (4704,2010,'Regular assignment','graded',NULL),
        (4701,2013,'Returned bound assignment','returned',NULL),
        (4702,2013,'Draft bound assignment','draft',NULL),
        (4701,2501,'Bound submission in the second roster chunk','graded',NULL);
    """)


def verify_edges(output):
    rows = {int(row["studentId"]): row for row in output["all_csv"]}
    cases = {
        2010: (50, 1), # denominator is four physical progress rows, bound submissions count once
        2011: (100, 0), # percentage joins lesson course; completedLessons uses the stored progress course
        2012: (100, 1), # old percentage includes progress for a soft-deleted lesson
        2013: (0, 2), # percentage uses raw completed=1; completedLessons follows JDBC Boolean
        2014: (33, 1), # same integer truncation for one of three
        2015: (0, 0), # missing rows
        2501: (100, 0), # graded bound submission satisfies an otherwise incomplete lesson
    }
    for sid, expected in cases.items():
        row = rows[sid]
        assert (int(row["progress"]), int(row["completedLessons"])) == expected, (sid, expected)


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
    with tempfile.TemporaryDirectory(prefix="stucore-report-completion-") as tmp:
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
                    results[name] = compare_report_weekly.observe(http, db)
                    verify_edges(results[name][0])
            prior, counts = results["before"]
            candidate, new_counts = results["after"]
            assert prior == candidate, "Completion-rate batching changed the actual teacher output."
            print(f"Native Com_select {counts} -> {new_counts}")
            delta = {key: counts[key] - new_counts[key] for key in counts}
            assert delta == {"page": 499, "all_csv": 499, "filtered": 499, "empty": 0, "no_assignments": 1}, delta
            print("PASS 501-person completion-rate parity and exact database query reduction")
        finally:
            db.close()


if __name__ == "__main__":
    import signal
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
