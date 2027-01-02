"""Paired native admin user pages: exact response and query count parity."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import signal
import tempfile

import check
from urllib.parse import urlencode

import journey
from profile_report_selects import difference, snapshot


SEED = b"""INSERT INTO users(id,username,email,password,role,status,nickname,first_name,last_name,student_no,
    teacher_no,email_verified,deleted,created_at) VALUES
    (948081,'d26u-list-one','d26mail1@example.test','fixture-only','student','active','d26Nick','d26First',
        'd26Last','d26snum01',NULL,TRUE,FALSE,'2025-01-01'),
    (948082,'d26u-list-two','d26mail2@example.test','fixture-only','teacher','disabled',NULL,NULL,NULL,
        NULL,'d26tnum02',FALSE,FALSE,'2025-01-03'),
    (948083,'d26u-list-three','d26mail3@example.test','fixture-only','student','active',NULL,NULL,NULL,
        'd26snum03',NULL,FALSE,TRUE,'2025-01-02');"""


def cases():
    yield dict(page=0, size=101), [948082, 948081], False
    for keyword in ("u-list-one", "d26mail1", "d26Nick", "d26First", "d26Last",
                    "d26Firstd26Last", "d26Lastd26First", "d26snum01"):
        yield dict(keyword=keyword), [948081], False
    yield dict(keyword="d26tnum02", role="teacher", status="disabled"), [948082], False
    yield dict(keyword="d26snum03", role="student", status="active", includeDeleted="true"), [948083], False
    yield dict(keyword="d26snum03", size=1), [], False
    yield dict(role="teacher", status="active"), [], False
    yield dict(size=2), [948082, 948081], True
    yield dict(size=0, includeDeleted="true"), [948082], True
    yield dict(page=2, size=2, includeDeleted="true"), [948081], True
    yield dict(page=3, size=2, includeDeleted="true"), [], True


def oracle(params, p, s):
    # All parameters are fixed synthetic literals from cases(), never request input.
    needle = "'%" + params["keyword"] + "%'"
    columns = ("username", "email", "nickname", "first_name", "last_name", "student_no", "teacher_no",
               "CONCAT(COALESCE(first_name,''), COALESCE(last_name,''))",
               "CONCAT(COALESCE(last_name,''), COALESCE(first_name,''))")
    filters = ["(" + " OR ".join(col + " LIKE " + needle for col in columns) + ")"]
    if params.get("includeDeleted") != "true":
        filters.append("deleted=FALSE")
    filters.extend(f"{key}='{params[key]}'" for key in ("role", "status") if key in params)
    subset = " FROM users WHERE " + " AND ".join(filters)
    return ("SELECT COUNT(*)" + subset,
            "SELECT id" + subset + f" ORDER BY created_at DESC LIMIT {s} OFFSET {(p - 1) * s}")


def observe(port, db, *, optimized):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    admin = journey.login("fixtureadmin", 101, "admin")
    db.sql(SEED)
    db.sql(b"UPDATE users SET updated_at='2025-01-04' WHERE id IN (948081,948082,948083)")
    payloads, reads = [], []
    for args, ids, expect_count in cases():
        expect_count = expect_count or not optimized
        params = {"keyword": "d26u-list", **args}
        p, s = max(1, params.get("page", 1)), min(100, max(1, params.get("size", 20)))
        count_sql, ids_sql = oracle(params, p, s)
        total = int(db.sql(count_sql.encode()))
        assert list(map(int, db.sql(ids_sql.encode()).splitlines())) == ids

        before = snapshot(db)
        data = journey.api("/admin/users?" + urlencode(params), admin)
        delta = difference(before, snapshot(db))
        statements = [(" ".join(sql.replace("`", "").upper().split()), vals[0]) for sql, vals in delta.values()]
        business = [(sql, n) for sql, n in statements if " FROM USERS U WHERE " in sql and " LIKE " in sql]
        assert sum(n for sql, n in business if not sql.startswith("SELECT COUNT")) == 1, business
        assert sum(n for sql, n in business if sql.startswith("SELECT COUNT")) == int(expect_count), business
        assert sum(n for _, n in business) == 1 + int(expect_count), business
        reads.append(sum(n for _, n in business))
        payloads.append(data)
        pages = (total + s - 1) // s
        assert (data["page"], data["size"], data["total"], data["totalPages"], data["hasNext"], data["hasPrevious"]) == (
            p, s, total, pages, p < pages, p > 1)
        assert [row["id"] for row in data["items"]] == ids
        for row in data["items"]:
            assert "password" not in row
            if row["id"] == 948081:
                assert row["nickname"] == "d26Nick" and row["emailVerified"] and row["studentNo"] == "d26snum01"
            elif row["id"] == 948082:
                assert row["role"] == "teacher" and row["status"] == "disabled" and row["teacherNo"] == "d26tnum02"
            elif row["id"] == 948083:
                assert row["deleted"] and row["studentNo"] == "d26snum03"
    assert reads == ([1]*13 + [2]*4 if optimized else [2]*17), reads
    digest = hashlib.sha256(json.dumps(payloads, sort_keys=True, separators=(",",":"),
                                       ensure_ascii=False).encode()).hexdigest()
    print(f"MEASURE native admin users {'candidate' if optimized else 'baseline'}: {reads}; total={sum(reads)}; payload={digest}")
    return payloads,digest,sum(reads)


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
    with tempfile.TemporaryDirectory(prefix="stucore-post-pr8-admin-users-") as tmp:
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
                    results.append(observe(app_port,db,optimized=optimized))
            finally:
                db.close()
        assert results[0][:2] == results[1][:2], "Seventeen admin user payloads differ"
        assert (results[0][2],results[1][2]) == (34,21)
        print("PASS paired post-PR8 admin users: 34 -> 21 business reads; all seventeen response payloads identical")


if __name__ == "__main__":
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
