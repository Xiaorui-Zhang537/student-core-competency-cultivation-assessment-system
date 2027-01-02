"""Normal assignment statistics reads on the final disposable MySQL database."""
import journey


def verify(port, db):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    teacher = journey.login("fixtureteacher", 9, "teacher")
    admin = journey.login("fixtureadmin", 101, "admin")
    route = "/assignments/statistics"
    keys = ("totalAssignments", "publishedAssignments", "draftAssignments", "totalSubmissions")

    def totals(data):
        return tuple(data[k] for k in keys)

    before = totals(journey.api(route, teacher))
    db.sql(b"""
        INSERT INTO courses (id,title,teacher_id,status) VALUES
          (905001,'Statistics fixture',9,'published'),(905002,'Empty statistics fixture',9,'published');
        INSERT INTO assignments (id,course_id,teacher_id,title,status,submission_count,deleted) VALUES
          (905011,905001,9,'First','published',2147483647,false),
          (905012,905001,9,'Second','published',1,false),
          (905013,905001,9,'Null count','draft',NULL,false),
          (905014,905001,9,'Closed','closed',3,false),
          (905015,905001,9,'Removed','draft',10,true);
    """)
    scoped = journey.api(route + "?courseId=905001", teacher)
    delta = (4, 2, 1, 2147483651)
    assert totals(scoped) == delta
    admin_scoped = journey.api(route + "?teacherId=9&courseId=905001", admin)
    assert totals(admin_scoped) == delta
    rows = {row["status"]: row for row in scoped["details"]}
    assert {row["status"]: row for row in admin_scoped["details"]} == rows
    assert len(scoped["details"]) == 3 and set(rows) == {"draft", "published", "closed"}
    assert (rows["published"]["count"], rows["published"]["total_submissions"],
            rows["published"]["avg_submissions"]) == (2, 2147483648, 1073741824)
    assert rows["draft"]["count"] == 1 and rows["draft"].get("total_submissions") is None
    assert rows["closed"]["total_submissions"] == 3
    assert totals(journey.api(route, teacher)) == tuple(a + b for a, b in zip(before, delta))
    empty = journey.api(route + "?courseId=905002", teacher)
    assert totals(empty) == (0, 0, 0, 0) and empty["details"] == []
    print("PASS native assignment statistics: teacher and course filters, grouped details, null sum, wide totals and empty scope")
