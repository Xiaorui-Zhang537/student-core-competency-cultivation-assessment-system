"""Paired native assignment-statistics numeric handling on disposable schema."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import signal
import tempfile

import check
import journey

KEYS = ("totalAssignments", "publishedAssignments", "draftAssignments", "totalSubmissions")
ROUTE = "/assignments/statistics"
SEED = b"""
    INSERT INTO courses (id,title,teacher_id,status) VALUES
      (905001,'Statistics fixture',9,'published'),(905002,'Empty statistics fixture',9,'published');
    INSERT INTO assignments (id,course_id,teacher_id,title,status,submission_count,deleted) VALUES
      (905011,905001,9,'First','published',2147483647,false),
      (905012,905001,9,'Second','published',1,false),
      (905013,905001,9,'Null count','draft',NULL,false),
      (905014,905001,9,'Closed','closed',3,false),
      (905015,905001,9,'Removed','draft',10,true);
"""


def totals(data):
    return tuple(data[k] for k in KEYS)


def observe(port, db, root, *, optimized):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    teacher = journey.login("fixtureteacher", 9, "teacher")
    admin = journey.login("fixtureadmin", 101, "admin")
    db.sql(SEED)
    # Empty success is independent of JDBC aggregate data types; also confirms
    # the baseline service, login and route are working before the red case.
    empty = journey.api(ROUTE + "?courseId=905002", teacher)
    assert totals(empty) == (0, 0, 0, 0) and empty["details"] == []
    admin_empty = journey.api(ROUTE + "?teacherId=9&courseId=905002", admin)
    assert admin_empty == empty
    delta = (4, 2, 1, 2147483651)
    # Same fixed synthetic filters as both actual routes; independent SQL
    # validates the aggregate and exclusion of soft-deleted rows.
    count_rows = db.sql(b"""
        SELECT status,COUNT(*),AVG(submission_count),SUM(submission_count)
        FROM assignments WHERE teacher_id=9 AND course_id=905001 AND deleted=FALSE
        GROUP BY status ORDER BY status;
    """).splitlines()
    assert {line.split("\t")[0] for line in count_rows} == {"closed", "draft", "published"}, count_rows
    assert len(count_rows) == 3
    n = {line.split("\t")[0]:line.split("\t")[1:] for line in count_rows}
    assert n["published"][0] == "2" and int(n["published"][2]) == 2147483648
    assert n["draft"][0] == "1" and n["draft"][2] == "NULL"
    assert n["closed"][0] == "1" and n["closed"][2] == "3"
    routes = ((ROUTE+"?courseId=905001",teacher),
              (ROUTE+"?teacherId=9&courseId=905001",admin),
              (ROUTE,teacher))
    if not optimized:
        for route, token in routes:
            http, raw = journey.call(route, token)
            body = json.loads(raw)
            assert (http, body.get("code")) == (400,400), (route,http,body.get("code"))
            message = body.get("message", "")
            assert "cannot be cast" in message and "java.lang.Integer" in message, route
        app_log = (root / "app.log").read_text(errors="replace")
        assert "java.lang.ClassCastException" in app_log and "AssignmentServiceImpl.getAssignmentStatistics" in app_log
        print("PASS native baseline: teacher/admin populated scope and teacher overall HTTP400/class cast; empty teacher/admin returns exact zeros")
        return empty
    scoped = journey.api(*routes[0])
    assert totals(scoped) == delta
    admin_scoped = journey.api(*routes[1])
    assert totals(admin_scoped) == delta
    rows = {row["status"]: row for row in scoped["details"]}
    assert {row["status"]: row for row in admin_scoped["details"]} == rows
    assert len(scoped["details"]) == 3 and set(rows) == {"draft","published","closed"}
    assert (rows["published"]["count"],rows["published"]["total_submissions"],rows["published"]["avg_submissions"]) == (2,2147483648,1073741824)
    assert rows["draft"]["count"] == 1 and rows["draft"].get("total_submissions") is None
    assert rows["closed"]["total_submissions"] == 3
    assert totals(journey.api(*routes[2])) == (5,3,1,2147483651)
    print("PASS native candidate: teacher/admin course totals (4,2,1,2147483651), teacher global (5,3,1,2147483651), exact grouped count/avg/null sum, soft-delete and empty scope")
    return empty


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
    check.require(args.baseline_sha != args.candidate_sha, "Distinct artifacts required.")
    with tempfile.TemporaryDirectory(prefix="stucore-post-pr8-assignment-statistics-") as tmp:
        root = Path(tmp)
        baseline, candidate = root / "baseline.jar", root / "candidate.jar"
        shutil.copyfile(args.baseline.resolve(strict=True), baseline)
        shutil.copyfile(args.candidate.resolve(strict=True), candidate)
        old_schema, old_count = check.preflight(baseline, args.baseline_sha)
        new_schema, new_count = check.preflight(candidate, args.candidate_sha)
        check.require(old_schema == new_schema and old_count == new_count == 46,
                      "Expected identical complete post-PR8 schema.")
        results = []
        for name, jar, optimized in (("baseline",baseline,False),("candidate",candidate,True)):
            fixture = root / name
            fixture.mkdir()
            db = check.DisposableMySql(fixture, args.image)
            try:
                port = db.create()
                check.initialize(db, new_schema, new_count)
                java_tmp, cfg = check.app_options(fixture)
                cfg += ["--spring.sql.init.mode=never",
                        "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                        "--spring.datasource.hikari.connection-timeout=5000",
                        "--ai.providers.qwen.base-url=http://127.0.0.1:1",
                        "--ai.providers.qwen.api-key=", "--ai.voice.app-id="]
                env = check.database_environment(check.clean_environment(fixture), port, db.app_pass)
                with check.application(args.java, [f"-Djava.io.tmpdir={java_tmp}", "-jar", str(jar), *cfg],
                                       env, fixture) as app_port:
                    results.append(observe(app_port,db,fixture,optimized=optimized))
            finally:
                db.close()
        assert results[0] == results[1], "Empty-scope payloads differ"
        digest = hashlib.sha256(json.dumps(results[0],sort_keys=True,separators=(",",":")).encode()).hexdigest()
        print(f"PASS paired post-PR8 assignment statistics: baseline HTTP400 -> candidate HTTP200 three populated calls; exact empty payload {digest}")


if __name__ == "__main__":
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
