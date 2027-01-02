"""Verify a single preserved progress optimization against exact post-PR8 main.

Only disposable MySQL and loopback HTTP. Not an assessment, scoring, or
deployment gate; the user-owned competency profile is deliberately untouched.
"""
import argparse
from pathlib import Path
import shutil
import signal
import tempfile

import check
import student_progress_batch


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", type=Path, required=True)
    parser.add_argument("--candidate", type=Path, required=True)
    parser.add_argument("--baseline-sha", required=True)
    parser.add_argument("--candidate-sha", required=True)
    parser.add_argument("--image", required=True)
    parser.add_argument("--java", required=True)
    args = parser.parse_args()
    check.require(__debug__, "Assertions must remain enabled.")
    check.require(args.baseline_sha != args.candidate_sha, "Distinct artifact hashes required.")
    with tempfile.TemporaryDirectory(prefix="stucore-post-pr8-progress-") as tmp:
        root = Path(tmp)
        baseline, candidate = root / "baseline.jar", root / "candidate.jar"
        shutil.copyfile(args.baseline.resolve(strict=True), baseline)
        shutil.copyfile(args.candidate.resolve(strict=True), candidate)
        old_schema, old_count = check.preflight(baseline, args.baseline_sha)
        new_schema, new_count = check.preflight(candidate, args.candidate_sha)
        check.require(old_schema == new_schema and old_count == new_count == 46,
                      "Expected identical, complete post-PR8 schema (46 tables).")
        db = check.DisposableMySql(root, args.image)
        try:
            port = db.create()
            check.initialize(db, new_schema, new_count)
            student_progress_batch.seed(db)
            for jar, grouped in ((baseline, False), (candidate, True)):
                app_root = root / ("candidate" if grouped else "baseline")
                app_root.mkdir()
                java_tmp, cfg = check.app_options(app_root)
                cfg += ["--spring.sql.init.mode=never",
                        "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                        "--spring.datasource.hikari.connection-timeout=5000",
                        "--ai.providers.qwen.base-url=http://127.0.0.1:1",
                        "--ai.providers.qwen.api-key=",
                        "--ai.voice.app-id="]
                env = check.database_environment(check.clean_environment(app_root), port, db.app_pass)
                with check.application(args.java, [f"-Djava.io.tmpdir={java_tmp}", "-jar", str(jar), *cfg],
                                       env, app_root) as app_port:
                    student_progress_batch.observe(app_port, db, grouped=grouped)
            print("PASS paired post-PR8 progress: 201 -> 3 completion reads; 201 writes, data and scopes unchanged")
        finally:
            db.close()


if __name__ == "__main__":
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
