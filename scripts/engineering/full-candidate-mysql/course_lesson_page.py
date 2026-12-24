"""Verify course lesson pagination on the disposable database, after earlier probes."""
import json

import journey


SEED = b"""
    INSERT INTO courses(id,title,teacher_id,status)
      VALUES (904001,'Lesson page fixture',9,'published'),(904002,'Other course',9,'published'),
             (904003,'Empty course',9,'published');
    INSERT INTO lessons(id,course_id,title,description,content,order_index,deleted) VALUES
      (904014,904001,'Removed','Hidden','Removed body',0,true),
      (904013,904001,'Tied B','Description B','Body B',2,false),
      (904011,904001,'First','Description A','Body A',1,false),
      (904012,904001,'Tied A','Description C','Body C',2,false),
      (904015,904002,'Outside','Other','Other body',0,false);
"""


def verify(port, db):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    db.sql(SEED)
    teacher = journey.login("fixtureteacher", 9, "teacher")
    check_pages(teacher)
    print("PASS native course lesson pagination: field parity, ties, totals, default and empty pages, large offsets and invalid input")


def check_pages(teacher):
    base = "/lessons/course/904001"
    by_id = {row["id"]: row for row in journey.api(base, teacher)}
    ids = [904011, 904012, 904013]
    assert set(by_id) == set(ids)

    def page(query, expected, number, size, total=3, course=904001):
        data = journey.api(f"/lessons/course/{course}/page" + query, teacher)
        pages = (total + size - 1) // size
        assert (data["page"], data["size"], data["total"], data["totalPages"]) == (number, size, total, pages)
        assert (data["hasNext"], data["hasPrevious"]) == (number < pages, number > 1)
        assert data["items"] == [by_id[key] for key in expected]

    page("", ids, 1, 10)
    page("?page=1&size=2", ids[:2], 1, 2)
    page("?page=2&size=2", ids[2:], 2, 2)
    page("?page=2147483647&size=2", [], 2147483647, 2)
    page("?page=1&size=2147483647", ids, 1, 2147483647)
    page("", [], 1, 10, 0, 904003)
    for query in ("?page=0", "?size=0"):
        status, payload = journey.call(base + "/page" + query, teacher)
        assert status == 400 and json.loads(payload)["code"] == 1001
