"""Compare teacher reports with mixed historical grades on owned MySQL."""
from pathlib import Path

import check
import compare_report_access
import compare_report_weekly


def fixture(db):
    compare_report_access.fixture(db)
    db.sql(b"""
        INSERT INTO grades(student_id,assignment_id,grader_id,score,max_score,status,deleted,published_at)
        VALUES (2001,1058,9,95,100,'published',FALSE,NOW()),
               (2001,4595,9,63,100,'draft',FALSE,NULL),
               (2001,4704,9,17,100,'returned',FALSE,NULL),
               (2001,4595,9,100,100,'draft',TRUE,NULL),
               (2001,4596,9,100,100,'published',FALSE,NOW()),
               (2001,4597,9,100,100,'published',FALSE,NOW()),
               (2002,4096,9,60,100,'draft',FALSE,NULL),
               (2002,4096,9,70,100,'returned',FALSE,NULL),
               (2002,4096,9,90,100,'draft',NULL,NULL),
               (2501,4595,9,87,100,'published',FALSE,NOW()),
               (2501,1058,9,51,100,'returned',FALSE,NULL),
               (2502,1058,9,100,100,'published',FALSE,NOW());
    """)
    assert db.sql(b"""
        SELECT student_id, CAST(SUM(score) AS DECIMAL(8,2)), COUNT(*)
        FROM grades
        WHERE deleted=FALSE AND student_id IN (2001,2002,2501)
          AND assignment_id IN (SELECT id FROM assignments WHERE course_id=7 AND deleted=FALSE)
        GROUP BY student_id ORDER BY student_id;
    """).splitlines() == ["2001\t175.00\t3","2002\t130.00\t2","2501\t138.00\t2"]


def verify_edges(output):
    compare_report_access.verify_edges(output)
    rows = {int(row["studentId"]): row for row in output["all_csv"]}
    assert float(rows[2001]["averageGrade"]) > 0 and float(rows[2501]["averageGrade"]) > 0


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
    with tempfile.TemporaryDirectory(prefix="stucore-report-grades-") as tmp:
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
            assert prior == candidate, "Fallback-grade batching changed the actual teacher output."
            print(f"Native Com_select {counts} -> {new_counts}")
            delta = {key: counts[key] - new_counts[key] for key in counts}
            assert delta == {"page": 497, "all_csv": 497, "filtered": 497, "empty": 0, "no_assignments": 2}, delta
            print("PASS 501-person fallback-grade parity and exact database query reduction")
        finally:
            db.close()


if __name__ == "__main__":
    import signal
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
