"""Exact page totals and business SELECT budgets on the disposable native admin fixture."""
from urllib.parse import urlencode

import journey
from profile_report_selects import difference, snapshot


def verify(port, db):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    admin = journey.login("fixtureadmin", 101, "admin")
    # Real schema FKs: make an owner, then posts, then parent/reply comments.
    db.sql(b"""INSERT INTO users(id,username,nickname,email,password,role)
        VALUES(947090,'mod-page-owner','Fixture Owner','mod-page@example.test','unused','student');
        INSERT INTO posts(id,title,content,category,author_id,pinned,anonymous,status,created_at,deleted) VALUES
        (947081,'d26mod title','A','study',947090,TRUE,TRUE,'published','2025-01-01',FALSE),
        (947082,'body','d26mod body','qa',947090,FALSE,FALSE,'draft','2025-01-03',FALSE),
        (947083,'d26mod archived','B','qa',947090,FALSE,FALSE,'published','2025-01-02',TRUE);
        INSERT INTO post_comments(id,post_id,author_id,parent_id,content,status,created_at,deleted) VALUES
        (947111,947081,947090,NULL,'d26mod parent','published','2025-01-01',FALSE),
        (947112,947081,947090,947111,'d26mod child','published','2025-01-03',FALSE),
        (947113,947082,947090,NULL,'d26mod archived','published','2025-01-02',TRUE);""")

    for kind, table, ordering, cases in (
        ("posts", "posts", "pinned DESC,created_at DESC", (
            (dict(page=0, size=101), [947081, 947082], False),
            (dict(category="qa", status="published", pinned="false", includeDeleted="true"), [947083], False),
            (dict(size=1, keyword="d26mod-none"), [], False),
            (dict(size=2), [947081, 947082], True),
            (dict(size=0, includeDeleted="true"), [947081], True),
            (dict(size=2, page=2, includeDeleted="true"), [947083], True),
            (dict(size=2, page=3, includeDeleted="true"), [], True),
        )),
        ("comments", "post_comments", "created_at DESC", (
            (dict(page=0, size=101, postId=947081, status="published"), [947112, 947111], False),
            (dict(postId=947082, status="published", includeDeleted="true"), [947113], False),
            (dict(size=1, postId=947082), [], False),
            (dict(size=2), [947112, 947111], True),
            (dict(size=0, includeDeleted="true"), [947112], True),
            (dict(size=2, page=2, includeDeleted="true"), [947111], True),
            (dict(size=2, page=3, includeDeleted="true"), [], True),
        )),
    ):
        for args, ids, count_expected in cases:
            params = {"keyword": "d26mod", **args}
            p, s = max(1, params.get("page", 1)), min(100, max(1, params.get("size", 20)))
            # Fixed fixture literals only. Compare to original unpaged count and ranked SQL IDs.
            like = "'%" + params["keyword"] + "%'"
            filters = [f"(title LIKE {like} OR content LIKE {like})" if kind == "posts" else f"content LIKE {like}"]
            if params.get("includeDeleted") != "true":
                filters.append("deleted=FALSE")
            for key in ("category", "status"):
                if key in params:
                    filters.append(f"{key}='{params[key]}'")
            if "pinned" in params:
                filters.append("pinned=FALSE")
            if "postId" in params:
                filters.append(f"post_id={params['postId']}")
            subset = " FROM " + table + " WHERE " + " AND ".join(filters)
            total = int(db.sql(("SELECT COUNT(*)" + subset).encode()))
            ordered = db.sql(("SELECT id" + subset + f" ORDER BY {ordering} LIMIT {s} OFFSET {(p-1)*s}").encode())
            assert list(map(int, ordered.splitlines())) == ids

            before = snapshot(db)
            data = journey.api("/admin/community/" + kind + "?" + urlencode(params), admin)
            delta = difference(before, snapshot(db))
            statements = [(" ".join(sql.replace("`", "").upper().split()), vals[0]) for sql, vals in delta.values()]
            business = [(sql, n) for sql, n in statements if f" FROM {table.upper()} " in sql]
            assert sum(n for sql, n in business if "ORDER BY" in sql) == 1, business
            assert sum(n for sql, n in business if sql.startswith("SELECT COUNT")) == int(count_expected), business
            assert sum(n for _, n in business) == 1 + int(count_expected), business
            pages = (total + s - 1) // s
            assert (data["page"], data["size"], data["total"], data["totalPages"], data["hasNext"], data["hasPrevious"]) == (
                p, s, total, pages, p < pages, p > 1)
            assert [row["id"] for row in data["items"]] == ids
            for row in data["items"]:
                assert row["authorId"] == 947090 and row["author"]["username"] == "mod-page-owner"
                if kind == "comments":
                    assert row["postAuthorName"] == "Fixture Owner"
                    assert row["postTitle"] == ("body" if row["id"] == 947113 else "d26mod title")
                    assert row.get("parentId") == (947111 if row["id"] == 947112 else None)
                elif row["id"] == 947081:
                    assert row["pinned"] and row["anonymous"] and not row["deleted"]
    print("PASS native moderation pagination: posts/comments partial or empty first 1 SELECT; full/later 2; filtered totals/order unchanged")
