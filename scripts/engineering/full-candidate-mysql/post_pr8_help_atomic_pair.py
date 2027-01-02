"""Post-PR8 transaction consistency: paired isolated native MySQL evidence.

Normal signed-in business endpoints only, deliberately failed second writes
using constraints on two freshly owned disposable fixtures. No real data,
provider access, or production changes.
"""
import argparse
import json
from pathlib import Path
import shutil
import signal
import tempfile

import check
import help_article_feedback
import help_ticket_creation
import journey


def expect_storage_failure(route, token, data):
    status, body = journey.call(route, token, data)
    assert status == 500 and json.loads(body)["code"] == 500, (route, status)


def observe_baseline(port, db):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    student = journey.login("fixturestudent", 2001, "student")
    admin = journey.login("fixtureadmin", 101, "admin")
    route = "/help/tickets"
    counts = b"SELECT (SELECT COUNT(*) FROM help_ticket), (SELECT COUNT(*) FROM help_ticket_message);"
    assert db.sql(counts) == "0\t0"
    previous = journey.api(route, student, {"title": "Previous ticket", "description": "Previous message"})
    assert db.sql(counts) == "1\t1"
    db.sql(b"ALTER TABLE help_ticket_message ADD CONSTRAINT test_ticket_message_failure CHECK (content <> 'Synthetic retry body');")
    try:
        expect_storage_failure(route, student, {"title": "Test question", "content": "Synthetic retry body"})
        assert db.sql(counts) == "2\t1", "Baseline must reproduce exactly one orphan conversation"
        orphan = next(row for row in journey.api(route, student) if row["id"] != previous["id"])
        assert orphan["description"] == "Synthetic retry body"
        assert journey.api(f"{route}/{orphan['id']}", student)["messages"] == []
    finally:
        db.sql(b"ALTER TABLE help_ticket_message DROP CHECK test_ticket_message_failure;")
    print("MEASURE baseline ticket failed create: 1/1 -> 2/1 (one partial conversation)")

    detail = f"{route}/{previous['id']}"
    status, body = journey.call(f"/admin/help/tickets/{previous['id']}/status", admin,
                                {"status": "closed"}, method="PUT")
    assert status == 200 and json.loads(body)["code"] == 200
    before = journey.api(detail, student)
    assert before["ticket"]["status"] == "closed" and before["ticket"]["closedAt"]
    db.sql(b"ALTER TABLE help_ticket ADD CONSTRAINT test_ticket_summary_failure CHECK (description <> 'Synthetic reopened ticket');")
    try:
        expect_storage_failure(detail + "/reply", student, {"content": "  Synthetic reopened ticket  "})
        after = journey.api(detail, student)
        assert after["ticket"] == before["ticket"]
        assert after["messages"][:-1] == before["messages"]
        assert after["messages"][-1]["content"] == "Synthetic reopened ticket"
        assert db.sql(counts) == "2\t2"
    finally:
        db.sql(b"ALTER TABLE help_ticket DROP CHECK test_ticket_summary_failure;")
    print("MEASURE baseline failed reply: one stray message, closed ticket summary unchanged")

    db.sql(b"""INSERT INTO help_category (id,name,slug) VALUES (900025,'Fixture help','synthetic-help-25');
        INSERT INTO help_article (id,category_id,title,slug)
        VALUES (900025,900025,'Feedback fixture','synthetic-feedback-25');""")
    feedback = "/help/articles/900025/feedback"
    read = "/help/articles/synthetic-feedback-25?inc=false"
    down = journey.api(feedback + "?helpful=false&content=Earlier", student, {})
    assert (down["upVotes"], down["downVotes"]) == (0, 1)
    history = b"SELECT user_id, CAST(helpful AS CHAR), content FROM help_article_feedback WHERE article_id=900025 ORDER BY id;"
    assert db.sql(history) == "2001\t0\tEarlier"
    db.sql(b"ALTER TABLE help_article ADD CONSTRAINT test_feedback_vote_failure CHECK (slug <> 'synthetic-feedback-25' OR up_votes = 0);")
    try:
        expect_storage_failure(feedback + "?helpful=true&content=Useful", student, {})
        assert db.sql(history) == "2001\t0\tEarlier\n2001\t1\tUseful"
        assert journey.api(read, student) == down
    finally:
        db.sql(b"ALTER TABLE help_article DROP CHECK test_feedback_vote_failure;")
    print("MEASURE baseline failed feedback: history 1 -> 2 but vote totals unchanged")


def observe_candidate(port, db):
    help_ticket_creation.verify(port, db)
    help_article_feedback.verify(port, db)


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
    with tempfile.TemporaryDirectory(prefix="stucore-post-pr8-help-") as tmp:
        root = Path(tmp)
        baseline, candidate = root / "baseline.jar", root / "candidate.jar"
        shutil.copyfile(args.baseline.resolve(strict=True), baseline)
        shutil.copyfile(args.candidate.resolve(strict=True), candidate)
        old_schema, old_count = check.preflight(baseline, args.baseline_sha)
        new_schema, new_count = check.preflight(candidate, args.candidate_sha)
        check.require(old_schema == new_schema and old_count == new_count == 46,
                      "Expected identical complete post-PR8 schema.")
        for name, jar, observe in (("baseline", baseline, observe_baseline),
                                   ("candidate", candidate, observe_candidate)):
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
                    observe(app_port, db)
            finally:
                db.close()
        print("PASS paired post-PR8 help: three baseline partial writes reproduced; candidate rolls back and retries exactly once")


if __name__ == "__main__":
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
