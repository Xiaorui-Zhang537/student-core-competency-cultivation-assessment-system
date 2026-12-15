"""One-fixture-per-pair report activity and progress comparison using exact native MySQL builds."""
import argparse
from pathlib import Path
import shutil
import signal
import tempfile

import check
import course_report
import journey
import report_scale


def observe_graded(http, db):
    journey.BASE = f"http://127.0.0.1:{http}/api"
    teacher = journey.login("fixtureteacher", 9, "teacher")
    route = report_scale.ROUTE
    readers = {
        "page": lambda: journey.api(route + "?page=1&size=20", teacher),
        "all_csv": lambda: course_report.download(route + "/export", teacher),
        "high_csv": lambda: course_report.download(route + "/export?activity=HIGH", teacher),
        "start_page": lambda: journey.api(route + "?progress=not-started", teacher),
        "in_progress_csv": lambda: course_report.download(route + "/export?progress=in-progress", teacher),
        "finished_page": lambda: journey.api(route + "?progress=completed", teacher),
        "both_page": lambda: journey.api(route + "?activity=medium&progress=in-progress&grade=below", teacher),
        "inactive_page": lambda: journey.api(route + "?activity=inactive", teacher),
        "invalid_progress": lambda: journey.api(route + "?progress=not-a-filter", teacher),
        "invalid_activity": lambda: journey.api(route + "?activity=not-a-filter", teacher),
        "blank": lambda: journey.api(route + "?progress=%20&activity=%20", teacher),
    }
    responses, counts = {}, {}
    for key, reader in readers.items():
        warm = reader()
        before = report_scale.select_count(db)
        responses[key] = reader()
        counts[key] = report_scale.select_count(db) - before
        assert warm == responses[key]
    page = responses["page"]
    assert page["total"] == 200 and len(page["items"]) == 20
    report_scale.assert_results(responses["all_csv"])
    assert [row["studentId"] for row in responses["high_csv"]] == ["2100"]
    assert responses["start_page"]["total"] == 50
    assert len(responses["in_progress_csv"]) == 150
    assert responses["finished_page"]["total"] == responses["invalid_activity"]["total"] == 0
    assert responses["inactive_page"]["total"] == 197
    assert [row["studentId"] for row in responses["both_page"]["items"]] == [2101]
    assert responses["invalid_progress"] == responses["blank"] == page
    return responses, counts


def compare(args, root, jars, schema, name):
    root.mkdir()
    env = check.clean_environment(root)
    db = check.DisposableMySql(root, args.image)
    try:
        jdbc = db.create()
        check.initialize(db, *schema)
        report_scale.fixture(db)
        db.sql(b"""UPDATE lesson_progress SET watch_time=CASE student_id
            WHEN 2100 THEN 300 WHEN 2101 THEN 120 ELSE 119 END, updated_at=NOW()
            WHERE lesson_id=7101 AND student_id BETWEEN 2100 AND 2102;""")
        tmp, cfg = check.app_options(root)
        cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver"]
        results = {}
        for key in ("current", "old"):
            cmd = [f"-Djava.io.tmpdir={tmp}", "-jar", str(jars[key]), *cfg]
            with check.application(args.java, cmd, check.database_environment(env, jdbc, db.app_pass), root) as port:
                observed, counts = observe_graded(port, db)
                results[key] = (observed, counts)
        old, a = results["old"]
        current, b = results["current"]
        assert old == current, f"{name}: teacher report changed"
        reductions = {key: a[key] - b[key] for key in a}
        unchanged = {"page", "all_csv", "invalid_progress", "blank"}
        assert all(reductions[key] == 0 for key in unchanged), reductions
        assert all(reductions[key] > 0 for key in a.keys() - unchanged), reductions
        assert b["high_csv"] < 40 and b["finished_page"] < 12, b
        print(f"{name}: native Com_select {a} -> {b}; exact teacher output parity")
    finally:
        db.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("old", "current"):
        parser.add_argument(f"--{name}", type=Path, required=True)
        parser.add_argument(f"--{name}-sha", required=True)
    parser.add_argument("--image", required=True)
    parser.add_argument("--java", required=True)
    args = parser.parse_args()
    check.require(__debug__, "Run with assertions enabled.")
    with tempfile.TemporaryDirectory(prefix="stucore-report-pipeline-") as tmp:
        root = Path(tmp)
        jars = {}
        schemas = {}
        for name in ("old", "current"):
            jars[name] = root / (name + ".jar")
            shutil.copyfile(getattr(args, name).resolve(strict=True), jars[name])
            schemas[name] = check.preflight(jars[name], getattr(args, name + "_sha"))
        assert schemas["old"] == schemas["current"]
        compare(args, root / "graded", jars, schemas["current"], "graded")
    print("PASS fixed-fixture activity and progress database count and complete results")


if __name__ == "__main__":
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
