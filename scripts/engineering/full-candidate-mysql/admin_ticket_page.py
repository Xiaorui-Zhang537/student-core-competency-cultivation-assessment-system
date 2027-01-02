"""Native read budget and pagination parity for the admin help desk on the owned fixture."""
from urllib.parse import urlencode

import journey
from profile_report_selects import difference, snapshot


def verify(port, db):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    admin = journey.login("fixtureadmin", 101, "admin")
    # Native help_ticket requires a real owner. Keep the body-only match independent of its username.
    db.sql(b"""INSERT INTO users(id,username,email,password,role) VALUES
        (946010,'d26tkt-owner','d26tkt@example.test','unused','student'),
        (946098,'fixture-ticket-body-owner','fixture-ticket-body-owner@example.test','unused','student');
        INSERT INTO help_ticket(id,user_id,title,description,channel,priority,source_role,contact,
          is_anonymous,status,assignee_admin_id,created_at,updated_at,last_reply_at) VALUES
        (946001,946010,'ordinary','body','support','high','student','fixture-contact',1,'open',101,'2025-01-02',NULL,NULL),
        (946002,9,'d26tkt-title','body','feedback','low','teacher',NULL,0,'open',946099,'2025-01-01',NULL,'2025-01-03'),
        (946003,946098,'ordinary','d26tkt-body','support','high','student',NULL,1,'resolved',NULL,'2025-01-04',NULL,NULL);""")
    # Only fixture literals below feed these original COUNT/list predicates. Oracle queries
    # run outside the digest interval; the HTTP call itself does not write help records.
    for params, expected_ids, should_count in (
        (dict(q="d26tkt"), [946002, 946001, 946003], False),
        (dict(q="d26tkt", size=3), [946002, 946001, 946003], True),
        (dict(q="d26tkt", size=2), [946002, 946001], True),
        (dict(q="d26tkt", size=2, page=2), [946003], True),
        (dict(q="d26tkt", size=2, page=3), [], True),
        (dict(q="d26tkt-owner", page=0, size=-1, channel="support", status="open", priority="high",
              sourceRole=" ROLE_STUDENT "), [946001], False),
        (dict(q="d26tkt-title", channel="feedback", priority="low", sourceRole="teacher"), [946002], False),
        (dict(q="d26tkt-body", size=200, status="resolved"), [946003], False),
        (dict(q="d26tkt", sourceRole="unused"), [], False),
    ):
        page = max(1, params.get("page", 1))
        size = min(100, params.get("size", 20)) if params.get("size", 20) > 0 else 20
        like = "'%" + params["q"] + "%'"
        filters = [f"(ht.title LIKE {like} OR ht.description LIKE {like} OR u.username LIKE {like})"]
        for key, col in (("status", "status"), ("channel", "channel"), ("priority", "priority"), ("sourceRole", "source_role")):
            if key in params:
                val = params[key].strip().lower().removeprefix("role_")
                filters.append(f"ht.{col}='{val}'")
        joins = " FROM help_ticket ht LEFT JOIN users u ON u.id=ht.user_id "
        where = " WHERE " + " AND ".join(filters)
        total = int(db.sql(("SELECT COUNT(1)" + joins + where).encode()))
        listing = ("SELECT ht.id" + joins + " LEFT JOIN users a ON a.id=ht.assignee_admin_id" + where
                   + " ORDER BY CASE ht.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1"
                     " WHEN 'resolved' THEN 2 ELSE 3 END, COALESCE(ht.last_reply_at,ht.updated_at,ht.created_at) DESC"
                   + f" LIMIT {size} OFFSET {(page-1)*size}")
        assert list(map(int, db.sql(listing.encode()).splitlines())) == expected_ids
        before = snapshot(db)
        data = journey.api("/admin/help/tickets?" + urlencode(params), admin)
        delta = difference(before, snapshot(db))
        business = [(" ".join(sql.replace("`", "").upper().split()), vals[0]) for sql, vals in delta.values()]
        business = [(sql, runs) for sql, runs in business if " FROM HELP_TICKET " in sql]
        assert sum(n for sql, n in business if "ORDER BY" in sql) == 1, business
        assert sum(n for sql, n in business if sql.startswith("SELECT COUNT")) == int(should_count), business
        assert sum(n for _, n in business) == 1 + int(should_count), business
        pages = (total + size - 1) // size
        assert (data["page"], data["size"], data["total"], data["totalPages"], data["hasNext"], data["hasPrevious"]) == (
            page, size, total, pages, page < pages, page > 1)
        assert [item["id"] for item in data["items"]] == expected_ids
        for row in data["items"]:
            if row["id"] == 946001:
                assert (row["username"], row["assigneeName"], row["anonymous"], row["contact"]) == (
                    "d26tkt-owner", "fixtureadmin", True, "fixture-contact")
            elif row["id"] == 946002:
                assert row["username"] == "fixtureteacher" and row.get("assigneeName") is None
            else:
                assert row["username"] == "fixture-ticket-body-owner" and row.get("assigneeName") is None
    print("PASS native admin ticket pagination: partial/empty first page 1 SELECT; full/later pages 2; original totals/order")
