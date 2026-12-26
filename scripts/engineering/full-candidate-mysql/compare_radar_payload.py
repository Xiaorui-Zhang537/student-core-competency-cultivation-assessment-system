"""Compare DB payload volume for native fixed-dataset radar report reads."""
import argparse
from pathlib import Path
import shutil
import signal
import tempfile

import check
import report_radar_history as fixture


def compare(args, root, jars, schema):
    db = check.DisposableMySql(root, args.image)
    env = check.clean_environment(root)
    try:
        jdbc = db.create()
        check.initialize(db, *schema)
        fixture.seed(db)
        db.sql(b"""UPDATE ability_reports SET recommendations=REPEAT('x',50000)
            WHERE title IN ('Direct report A','Direct report B');
            INSERT INTO ability_reports
            (student_id,report_type,title,overall_score,report_period_start,report_period_end,
             dimension_scores,trends_analysis,course_id,created_at)
            VALUES (2001,'ai','Empty JSON row',0,CURRENT_DATE,CURRENT_DATE,
                    NULL,NULL,7,'2025-12-31 12:00:00');""")
        tmp, cfg = check.app_options(root)
        cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver"]
        results = {}
        for version in ("old", "current"):
            with check.application(args.java, [f"-Djava.io.tmpdir={tmp}", "-jar", str(jars[version]), *cfg],
                                   check.database_environment(env, jdbc, db.app_pass), root) as port:
                results[version] = fixture.verify(port, db)
        before, a = results["old"]
        after, b = results["current"]
        assert before == after, "Complete API or CSV output differed"
        for role in ("teacher", "admin"):
            assert a[role][:2] == b[role][:2], (role, a, b)
            # Only the owned, idle MySQL server and an identical observer are
            # measured; this is protocol bytes, not API size or latency.
            assert a[role][2] - b[role][2] >= 190000, (role, a, b)
            print(f"{role}: cold Bytes_sent {a[role][2]} -> {b[role][2]}; cold/warm query counts {b[role][:2]}")
        print("PASS paired native payload reduction and exact API/CSV parity")
    finally:
        db.close()


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("old", "current"):
        p.add_argument(f"--{name}", type=Path, required=True)
        p.add_argument(f"--{name}-sha", required=True)
    p.add_argument("--image", required=True)
    p.add_argument("--java", required=True)
    args = p.parse_args()
    check.require(__debug__, "Run with assertions enabled.")
    with tempfile.TemporaryDirectory(prefix="stucore-radar-payload-") as tmp:
        root = Path(tmp)
        jars, schemas = {}, {}
        for name in ("old", "current"):
            jar = root / (name + ".jar")
            shutil.copyfile(getattr(args, name).resolve(strict=True), jar)
            jars[name] = jar
            schemas[name] = check.preflight(jar, getattr(args, name + "_sha"))
        assert schemas["old"] == schemas["current"]
        compare(args, root, jars, schemas["current"])


if __name__ == "__main__":
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
