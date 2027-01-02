"""Repeat exact current submission harness on isolated native main and merged candidate."""
import argparse
import os
from pathlib import Path
import re
import signal
import subprocess
import tempfile

import check


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--java", type=Path, required=True)
    parser.add_argument("--image", required=True)
    args = parser.parse_args()
    source = args.root.resolve(strict=True)
    java = args.java.resolve(strict=True)
    check.require(__debug__, "Assertions must remain enabled")
    archives = [source / v / "backend/target/student-assessment-system-1.0.5.jar" for v in ("old", "app")]
    schemas = [check.preflight(jar, (source / f"{v}.sha256").read_text().strip()) for jar, v in zip(archives, ("old", "app"))]
    check.require(schemas[0] == schemas[1] and schemas[0][1] == 46, "Expected same 46 packaged tables")
    checks = (
        "PASS insert, resubmission and rollback through production SQL",
        "PASS draft promotion rollback restores the original draft and counter",
        "PASS 50 distinct students, up to 16 workers: stored rows and counters match",
        "PASS 100 distinct students, up to 16 workers: stored rows and counters match",
        "PASS 200 distinct students, up to 16 workers: stored rows and counters match",
        "PASS 16 concurrent first submissions: one winner, 15 conflicts rolled back",
        "PASS concurrent draft and first submission in both commit orders",
        "PASS 16 same-student revisions without lost updates or duplicate initial counts",
    )
    with tempfile.TemporaryDirectory(prefix="stucore-main-integration-") as tmp:
        for v, archive in zip(("old", "app"), archives):
            fixture = Path(tmp) / v
            fixture.mkdir()
            db = check.DisposableMySql(fixture, args.image)
            try:
                port = db.create()
                check.wait_empty(db)
                db.verify_owner(db.cid)
                check.require(re.fullmatch(r"[a-f0-9]{48}", db.app_pass) is not None, "Expected generated fixture credential")
                sql = ("CREATE DATABASE stucore_submission_smoke; "
                       "CREATE USER 'stucore_smoke'@'%' IDENTIFIED BY '" + db.app_pass + "'; "
                       "GRANT ALL PRIVILEGES ON stucore_submission_smoke.* TO 'stucore_smoke'@'%';").encode()
                db.docker("exec", "-i", "-e", "MYSQL_PWD", db.cid, "mysql", "--protocol=socket", "-uroot",
                          env={"MYSQL_PWD": db.root_pass}, input_data=sql)
                env = check.clean_environment(fixture)
                env.update(JAVA_HOME=str(java.parent.parent), PATH=str(java.parent)+":"+os.defpath,
                           STUCORE_MYSQL_PORT=str(port), STUCORE_MYSQL_PASSWORD=db.app_pass)
                harness = source / v / "scripts/backend/smoke-submission-jdbc.sh"
                result = subprocess.run(["bash", str(harness), str(archive), "--mysql"],
                                        cwd=fixture, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                        text=True, timeout=180, check=False)
                # Only fixed PASS results are displayed; never print JDBC credentials or raw environment.
                for marker in checks:
                    check.require(marker in result.stdout, f"{v} missing expected test: {marker}")
                    print(v, marker)
                check.require(result.returncode == 0, f"{v} exact harness returned failure")
            finally:
                db.close()
    print("PASS native integration: both current main and merge passed identical eight required transaction checks")
if __name__ == "__main__":
    def stop(_signum, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
