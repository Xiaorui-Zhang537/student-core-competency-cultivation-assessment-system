"""One-fixture-per-pair report search comparison using exact native MySQL builds."""
import argparse
from pathlib import Path
import shutil
import signal
import tempfile

import check
import compare_report_access
import compare_report_weekly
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
        "filtered_csv": lambda: course_report.download(route + "/export?search=REPORT-Fixture-2100", teacher),
        "filtered_page": lambda: journey.api(route + "?search=REPORT-fixture-2100&grade=below", teacher),
        "no_match": lambda: journey.api(route + "?search=nonexistent-fixture-id", teacher),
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
    assert responses["filtered_csv"] == [row for row in responses["all_csv"] if int(row["studentId"]) == 2100]
    assert responses["no_match"]["items"] == [] and responses["no_match"]["total"] == 0
    assert responses["filtered_page"]["total"] == 1
    assert responses["filtered_page"]["items"][0]["studentId"] == 2100
    return responses, counts


def compare(args, root, jars, schema, name):
    root.mkdir()
    env = check.clean_environment(root)
    db = check.DisposableMySql(root, args.image)
    try:
        jdbc = db.create()
        check.initialize(db, *schema)
        if name == "boundary":
            compare_report_access.fixture(db)
            observe = compare_report_weekly.observe
        else:
            report_scale.fixture(db)
            observe = observe_graded
        tmp, cfg = check.app_options(root)
        cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver"]
        results = {}
        for key in (("old", "current") if name == "boundary" else ("current", "old")):
            cmd = [f"-Djava.io.tmpdir={tmp}", "-jar", str(jars[key]), *cfg]
            with check.application(args.java, cmd, check.database_environment(env, jdbc, db.app_pass), root) as port:
                observed, counts = observe(port, db)
                if name == "boundary":
                    compare_report_access.verify_edges(observed)
                results[key] = (observed, counts)
        old, a = results["old"]
        current, b = results["current"]
        assert old == current, f"{name}: teacher report changed"
        reductions = {key: a[key] - b[key] for key in a}
        unchanged = {"page", "all_csv", "empty", "no_assignments"} & a.keys()
        assert all(reductions[key] == 0 for key in unchanged), reductions
        assert all(reductions[key] >= 190 for key in a.keys() - unchanged), reductions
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
        for fixture in ("boundary", "graded"):
            compare(args, root / fixture, jars, schemas["current"], fixture)
    print("PASS fixed-fixture search database count and complete results")


if __name__ == "__main__":
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
