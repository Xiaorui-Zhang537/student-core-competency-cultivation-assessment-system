"""Paired post-PR8 teacher detail counters on two owned disposable fixtures."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import signal
import tempfile

import check
import journey
from profile_report_selects import difference, snapshot


def seed(db):
    # Fixed identities and timestamps for exact detail payload comparison.
    db.sql(b"""INSERT INTO users(id,username,email,password,role,nickname,deleted,created_at,updated_at) VALUES
        (975007,'count-teacher','count-teacher@example.test','fixture','teacher','Mixed',0,'2025-01-01','2025-01-01'),
        (975008,'count-empty','count-empty@example.test','fixture','teacher','Empty',0,'2025-01-01','2025-01-01'),
        (975009,'count-student','count-student@example.test','fixture','student','Student',0,'2025-01-01','2025-01-01'),
        (975010,'count-deleted','count-deleted@example.test','fixture','teacher','Deleted',1,'2025-01-01','2025-01-01'),
        (975020,'count-other','count-other@example.test','fixture','teacher','Other',0,'2025-01-01','2025-01-01');""")
    db.sql(("INSERT INTO users(id,username,email,password,role) VALUES " +
            ",".join(f"({975000+n},'count-learner{n}','count-learner{n}@example.test','fixture','student')"
                     for n in range(41,50))+";").encode())
    db.sql(b"""INSERT INTO courses(id,teacher_id,title,deleted) VALUES
        (975101,975007,'Own A',0),(975102,975007,'Own B',0),(975103,975007,'Deleted course',1),
        (975104,975007,'Null deleted',NULL),(975105,975020,'Other course',0);
        INSERT INTO assignments(id,teacher_id,course_id,title,deleted) VALUES
        (975201,975007,975101,'Own task',0),(975202,975007,975105,'Author outside course',0),
        (975203,975007,975103,'Task on deleted course',0),(975204,975020,975101,'Other author',0),
        (975205,975007,975101,'Deleted task',1),(975206,975007,975101,'Null task delete',NULL);
        INSERT INTO enrollments(course_id,student_id,status) VALUES
        (975101,975041,'active'),(975101,975042,'active'),(975102,975041,'active'),
        (975102,975043,'active'),(975101,975044,'completed'),(975102,975045,'dropped'),
        (975102,975046,NULL),(975103,975047,'active'),(975104,975048,'active'),(975105,975049,'active');""")


def observe(port, db, *, optimized):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    admin = journey.login("fixtureadmin", 101, "admin")
    payloads, budgets = [], []
    for ident, want, error in ((975007, (2,3,4), None), (975008, (0,0,0), None),
                               (975009, None, 1001), (975010, None, 1101), (975011, None, 1101)):
        if want:
            oracle = db.sql(f"""SELECT
                (SELECT COUNT(*) FROM courses WHERE teacher_id={ident} AND deleted=0),
                (SELECT COUNT(*) FROM assignments WHERE teacher_id={ident} AND deleted=0),
                (SELECT COUNT(*) FROM enrollments e JOIN courses c ON c.id=e.course_id
                  WHERE c.teacher_id={ident} AND c.deleted=0 AND e.status='active');""".encode())
            assert tuple(map(int, oracle.split("\t"))) == want
        before = snapshot(db)
        status, raw = journey.call(f"/admin/people/teachers/{ident}", admin)
        changes = difference(before, snapshot(db))
        rows = [(" ".join(sql.replace(chr(96), "").upper().split()), vals[0])
                for sql, vals in changes.values()]
        names = (" FROM COURSES ", " FROM ASSIGNMENTS ", " FROM ENROLLMENTS ")
        stats = [(sql, n) for sql, n in rows if any(name in sql for name in names) and "COUNT" in sql]
        budget = sum(n for _, n in stats)
        assert budget == ((1 if optimized else 3) if want else 0), (ident, stats)
        if want and optimized:
            assert len(stats) == 1 and all(name in stats[0][0] for name in names), stats
        if want and not optimized:
            assert len(stats) == 3 and all(sum(name in sql for sql, _ in stats) >= 1 for name in names), stats
        envelope = json.loads(raw)
        if want:
            assert status == 200 and envelope["code"] == 200
            detail = envelope["data"]
            assert detail["teacher"]["id"] == ident and detail["teacher"].get("password") is None
            assert tuple(detail[k] for k in ("courses","assignments","activeEnrollments")) == want
            payloads.append(detail)
        else:
            assert status == 400 and envelope["code"] == error, (ident,status,envelope["code"])
            payloads.append((status,envelope["code"],envelope.get("message")))
        budgets.append(budget)
    digest = hashlib.sha256(json.dumps(payloads, sort_keys=True, separators=(",", ":"),
                                       ensure_ascii=False).encode()).hexdigest()
    print(f"MEASURE native admin teacher {'candidate' if optimized else 'baseline'}: statistics SELECTs={budgets}; payload={digest}")
    return payloads, digest, budgets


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
    with tempfile.TemporaryDirectory(prefix="stucore-post-pr8-teacher-counts-") as tmp:
        root = Path(tmp)
        baseline, candidate = root / "baseline.jar", root / "candidate.jar"
        shutil.copyfile(args.baseline.resolve(strict=True), baseline)
        shutil.copyfile(args.candidate.resolve(strict=True), candidate)
        old_schema, old_count = check.preflight(baseline, args.baseline_sha)
        new_schema, new_count = check.preflight(candidate, args.candidate_sha)
        check.require(old_schema == new_schema and old_count == new_count == 46,
                      "Expected identical complete post-PR8 schema.")
        results = []
        for name, jar, optimized in (("baseline", baseline, False),("candidate",candidate,True)):
            fixture = root / name
            fixture.mkdir()
            db = check.DisposableMySql(fixture, args.image)
            try:
                port = db.create()
                check.initialize(db, new_schema, new_count)
                seed(db)
                java_tmp, cfg = check.app_options(fixture)
                cfg += ["--spring.sql.init.mode=never",
                        "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                        "--spring.datasource.hikari.connection-timeout=5000",
                        "--ai.providers.qwen.base-url=http://127.0.0.1:1",
                        "--ai.providers.qwen.api-key=", "--ai.voice.app-id="]
                env = check.database_environment(check.clean_environment(fixture), port, db.app_pass)
                with check.application(args.java, [f"-Djava.io.tmpdir={java_tmp}", "-jar", str(jar), *cfg],
                                       env, fixture) as app_port:
                    results.append(observe(app_port, db, optimized=optimized))
            finally:
                db.close()
        assert results[0][:2] == results[1][:2], "Paired result payload mismatch"
        assert results[0][2] == [3,3,0,0,0] and results[1][2] == [1,1,0,0,0]
        print("PASS paired post-PR8 admin teacher counts: valid statistics 3 -> 1 SELECT; invalid zero; exact full response parity")


if __name__ == "__main__":
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
