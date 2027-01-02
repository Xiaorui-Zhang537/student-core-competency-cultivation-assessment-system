"""Count and projection parity for the existing ADMIN user list, on disposable identities only."""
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


def verify(port, db):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    admin = journey.login("fixtureadmin", 101, "admin")
    db.sql(SEED)
    for args, ids, expect_count in cases():
        params = {"keyword": "d26u-list", **args}
        p, s = max(1, params.get("page", 1)), min(100, max(1, params.get("size", 20)))
        count_sql, ids_sql = oracle(params, p, s)
        total = int(db.sql(count_sql.encode()))
        assert list(map(int, db.sql(ids_sql.encode()).splitlines())) == ids

        before = snapshot(db)
        data = journey.api("/admin/users?" + urlencode(params), admin)
        delta = difference(before, snapshot(db))
        statements = [(" ".join(sql.replace("`", "").upper().split()), vals[0]) for sql, vals in delta.values()]
        # Both mapper statements reference aliased users with a keyword LIKE predicate. The
        # authentication lookup has a different SQL shape; the oracle is outside this interval.
        business = [(sql, n) for sql, n in statements if " FROM USERS U WHERE " in sql and " LIKE " in sql]
        assert sum(n for sql, n in business if not sql.startswith("SELECT COUNT")) == 1, business
        assert sum(n for sql, n in business if sql.startswith("SELECT COUNT")) == int(expect_count), business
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
    print("PASS native admin user pagination: partial/empty first 1 business SELECT, full/later 2; IDs, metadata and projection unchanged")
