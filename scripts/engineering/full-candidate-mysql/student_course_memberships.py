"""Inspect just the course-membership SQL from ordinary read-only teacher routes on the owned fixture."""
import re

NARROW = "c.id,c.teacher_id as teacherid"
FULL = "c.*"


def membership_read(changes, expected):
    matches = []
    for digest, (sql, counts) in changes.items():
        sql = " ".join(sql.replace("`", "").lower().split())
        sql = re.sub(r"\s*([.,])\s*", r"\1", sql)
        # Exclude unrelated grade/activity joins through courses and enrollments.
        match = re.fullmatch(r"select (.+?) from courses (?:as )?c (?:inner )?join enrollments "
                             r"(?:as )?e on c\.id\s*=\s*e\.course_id (.+)", sql)
        if match:
            matches.append((digest, match[1], match[2], counts[0], counts[3]))
    assert len(matches) == 1, (expected, matches)
    digest, fields, scope, n, sent = matches[0]
    assert (fields, n, sent) == (expected, 1, 1), matches
    assert all(part in scope for part in ("where e.student_id", "c.deleted", "order by e.enrolled_at desc")), matches
    return digest


def verify(port, db):
    import journey
    from profile_report_selects import difference, snapshot

    journey.BASE = f"http://127.0.0.1:{port}/api"
    teacher = journey.login("fixtureteacher", 9, "teacher")
    base = "/teachers/students/2001"
    thin = []
    for suffix in ("", "/activity?days=7&limit=5", "/alerts", "/courses"):
        before = snapshot(db)
        response = journey.api(base + suffix, teacher)
        delta = difference(before, snapshot(db))
        if suffix == "/courses":
            full = membership_read(delta, FULL)
            assert [c["id"] for c in response] == [7] and response[0]["title"] == "Synthetic test course"
            assert len(set(thin)) == 1 and full != thin[0]
        else:
            thin.append(membership_read(delta, NARROW))
            if not suffix:
                assert response["id"] == 2001 and response["enrolledCourseCount"] == 1
            elif suffix.startswith("/activity"):
                assert isinstance(response["recentEvents"], list)
            else:
                assert isinstance(response["alerts"], list)
    print("PASS native teacher student profile/activity/alerts: same 2-column course membership once per route;"
          " courses route retains full projection (one fixture row each)")
