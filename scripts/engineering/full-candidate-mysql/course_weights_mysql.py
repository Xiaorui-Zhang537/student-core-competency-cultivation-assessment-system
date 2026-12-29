"""Run the combined candidate's explicit selected IT on a fresh owned MySQL only."""
import argparse
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import tempfile

import check


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--image", required=True)
    parser.add_argument("--test", choices=("CourseWeightsMysqlIT", "RadarGradeMysqlIT", "RadarReportMysqlIT", "RadarAssessmentMysqlIT", "GradeIsolationMysqlIT", "RadarCsvMysqlIT", "TeacherActivityCommunityMysqlIT", "TeacherActivityAiMysqlIT"), default="CourseWeightsMysqlIT")
    parser.add_argument("--pom", required=True, type=Path)
    parser.add_argument("--maven-repo", required=True, type=Path)
    parser.add_argument("--java-home", required=True, type=Path)
    args = parser.parse_args()
    maven = shutil.which("mvn")
    check.require(maven is not None, "Maven unavailable")
    pom = args.pom.resolve(strict=True)
    repo = args.maven_repo.resolve(strict=True)
    jdk = args.java_home.resolve(strict=True)
    check.require((jdk / "bin/java").is_file(), "Require pinned JDK")
    # This process has its own isolated schema; historical probes run separately.
    check.DB = "weight_test"
    with tempfile.TemporaryDirectory(prefix="stucore-weight-it-") as tmp:
        root = Path(tmp)
        db = check.DisposableMySql(root, args.image)
        password = secrets.token_hex(24)
        try:
            port = db.create()
            check.wait_empty(db)
            db.verify_owner(db.cid)
            # Only the random, freshly owned container is touched. Grant only its test schema.
            sql = (f"CREATE USER 'weight_fixture'@'%' IDENTIFIED BY '{password}';"
                   "GRANT ALL PRIVILEGES ON weight_test.* TO 'weight_fixture'@'%';").encode()
            db.docker("exec", "-i", "-e", "MYSQL_PWD", db.cid, "mysql",
                      "--protocol=TCP", "-h", "127.0.0.1", "-u", "root",
                      env={"MYSQL_PWD": db.root_pass}, input_data=sql)
            env = check.clean_environment(root)
            env.update({"JAVA_HOME": str(jdk), "PATH": str(jdk / "bin") + os.pathsep + os.defpath,
                        "WEIGHT_TEST_PORT": str(port), "WEIGHT_TEST_PASSWORD": password})
            subprocess.run([maven, "-o", "-B", "-ntp", f"-Dmaven.repo.local={repo}",
                            "-f", str(pom), f"-Dtest={args.test}", "test"],
                           env=env, check=True, timeout=120)
            source = "candidate" if args.test in {"TeacherActivityCommunityMysqlIT", "TeacherActivityAiMysqlIT"} else "current-main"
            print(f"PASS {source} {args.test} on fresh disposable MySQL")
        finally:
            db.close()


if __name__ == "__main__":
    main()
