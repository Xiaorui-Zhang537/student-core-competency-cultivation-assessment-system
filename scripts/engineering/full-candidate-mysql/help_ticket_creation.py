"""Verify ordinary ticket creation/rollback/retry on the final disposable classroom database."""
import json

import journey


def verify(port, db):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    student = journey.login("fixturestudent", 2001, "student")
    route = "/help/tickets"
    row_counts = b"SELECT (SELECT COUNT(*) FROM help_ticket), (SELECT COUNT(*) FROM help_ticket_message);"
    assert db.sql(row_counts) == "0\t0"
    previous = journey.api(route, student, {"title": "Previous ticket", "description": "Previous message"})
    request = {"title": "Test question", "content": "Synthetic retry body"}

    # Only this second INSERT is rejected; the runtime schema and production database are untouched.
    db.sql(b"ALTER TABLE help_ticket_message ADD CONSTRAINT test_ticket_message_failure "
           b"CHECK (content <> 'Synthetic retry body');")
    try:
        status, body = journey.call(route, student, request)
        assert status == 500 and json.loads(body)["code"] == 500, (status, "expected storage error")
        assert db.sql(row_counts) == "1\t1", "Failed create left a partial conversation"
        assert [row["id"] for row in journey.api(route, student)] == [previous["id"]]
    finally:
        db.sql(b"ALTER TABLE help_ticket_message DROP CHECK test_ticket_message_failure;")

    created = journey.api(route, student, request)
    assert created["id"] != previous["id"]
    assert db.sql(row_counts) == "2\t2"
    detail_url = f"{route}/{created['id']}"
    detail = journey.api(detail_url, student)
    assert detail["ticket"]["status"] == "open"
    assert [m["content"] for m in detail["messages"]] == [request["content"]]
    assert int(detail["messages"][0]["senderId"]) == 2001
    replied = journey.api(detail_url + "/reply", student, {"content": "Follow-up"})
    assert [m["content"] for m in replied["messages"]] == [request["content"], "Follow-up"]
    assert db.sql(row_counts) == "2\t3"
    assert {row["id"] for row in journey.api(route, student)} == {previous["id"], created["id"]}
    print("PASS native help ticket rollback/retry: rows 1/1 -> 1/1 -> 2/2 -> 2/3; list/detail/reply preserved")
