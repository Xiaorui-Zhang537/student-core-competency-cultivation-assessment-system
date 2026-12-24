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

    verify_reply(student, created["id"], detail_url, db, row_counts)


def verify_reply(student, ticket_id, detail_url, db, row_counts):
    admin = journey.login("fixtureadmin", 101, "admin")
    status, body = journey.call(f"/admin/help/tickets/{ticket_id}/status", admin, {"status": "closed"}, method="PUT")
    assert status == 200 and json.loads(body)["code"] == 200, "Failed to close fixture ticket"
    before = journey.api(detail_url, student)
    assert before["ticket"]["status"] == "closed" and before["ticket"]["closedAt"]
    payload = {"content": "  Synthetic reopened ticket  "}

    # Reject only the summary UPDATE, after the reply INSERT. Both should roll back together.
    db.sql(b"ALTER TABLE help_ticket ADD CONSTRAINT test_ticket_summary_failure "
           b"CHECK (description <> 'Synthetic reopened ticket');")
    try:
        status, body = journey.call(detail_url + "/reply", student, payload)
        assert status == 500 and json.loads(body)["code"] == 500, "Expected storage error updating ticket"
        assert db.sql(row_counts) == "2\t3", "Failed reply left a stray message"
        assert journey.api(detail_url, student) == before, "Failed reply changed closed conversation"
    finally:
        db.sql(b"ALTER TABLE help_ticket DROP CHECK test_ticket_summary_failure;")

    after = journey.api(detail_url + "/reply", student, payload)
    assert after["ticket"]["status"] == "open" and after["ticket"].get("closedAt") is None
    assert after["ticket"]["description"] == payload["content"].strip()
    assert after["messages"][:-1] == before["messages"]
    latest = after["messages"][-1]
    assert (latest["content"], int(latest["senderId"]), latest["senderRole"], latest["senderSide"]) == (
        payload["content"].strip(), 2001, "student", "user")
    assert db.sql(row_counts) == "2\t4" and journey.api(detail_url, student) == after
    print("PASS native help ticket reply rollback/retry: 2/3 -> 2/3 -> 2/4; closed ticket intact, reopened once")
