"""Check feedback history and vote totals through ordinary HTTP in the disposable database."""
import json

import journey


def verify(port, db):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    student = journey.login("fixturestudent", 2001, "student")
    db.sql(b"""INSERT INTO help_category (id,name,slug) VALUES (900025,'Fixture help','synthetic-help-25');
        INSERT INTO help_article (id,category_id,title,slug)
        VALUES (900025,900025,'Feedback fixture','synthetic-feedback-25');""")
    route = "/help/articles/900025/feedback"
    read = "/help/articles/synthetic-feedback-25?inc=false"
    history = (b"SELECT user_id, COALESCE(CAST(helpful AS CHAR),'null'), content "
               b"FROM help_article_feedback WHERE article_id=900025 ORDER BY id;")
    down = journey.api(route + "?helpful=false&content=Earlier", student, {})
    assert (down["upVotes"], down["downVotes"]) == (0, 1)
    earlier = "2001\t0\tEarlier"
    assert db.sql(history) == earlier

    # The second write alone fails. The rule exists only in this disposable CHECK fixture.
    db.sql(b"ALTER TABLE help_article ADD CONSTRAINT test_feedback_vote_failure "
           b"CHECK (slug <> 'synthetic-feedback-25' OR up_votes = 0);")
    retry = route + "?helpful=true&content=Useful"
    try:
        status, body = journey.call(retry, student, {})
        assert status == 500 and json.loads(body)["code"] == 500, "Expected vote update storage failure"
        assert db.sql(history) == earlier, "Failed vote left uncounted feedback"
        assert journey.api(read, student) == down, "Failed vote changed the article"
    finally:
        db.sql(b"ALTER TABLE help_article DROP CHECK test_feedback_vote_failure;")

    saved = journey.api(retry, student, {})
    assert (saved["upVotes"], saved["downVotes"]) == (1, 1)
    assert journey.api(read, student) == saved
    assert db.sql(history) == earlier + "\n2001\t1\tUseful"
    note = journey.api(route + "?content=Comment", student, {})
    assert note == saved, "Text-only feedback changed the article"
    assert db.sql(history) == earlier + "\n2001\t1\tUseful\n2001\tnull\tComment"
    print("PASS native help article feedback rollback/retry: history 1 -> 1 -> 2 -> 3; "
          "negative, positive and text-only totals preserved")
