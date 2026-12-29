"""Native classroom report parity on dated synthetic radar history and mixed cache paths."""
import argparse
import csv
import io
import json
import re
from urllib.parse import parse_qs
from urllib.request import Request
from pathlib import Path
import shutil
import signal
import tempfile
from xml.etree import ElementTree
from zipfile import ZipFile

import check
import course_report
import journey
from profile_report_selects import difference, select_count, snapshot


def seed(mysql, published_policy=False):
    course_report.add_pagination_roster(mysql)
    mysql.sql("""INSERT INTO courses(id,title,teacher_id,status)
        VALUES (8,'Independent course fixture',9,'published');
        INSERT INTO assignments(id,course_id,teacher_id,title,status,assignment_type)
        VALUES (2058,8,9,'Independent exercise', 'published','normal');
        INSERT INTO submissions(id,assignment_id,student_id,content,status)
        VALUES (3103,1058,2003,'Synthetic submission link','submitted');
        INSERT INTO grades(student_id,assignment_id,score,max_score,status)
        VALUES (2001,1058,45,60,'published'),(2005,1058,72,80,'published'),
               (2006,2058,99,100,'published');
        INSERT INTO ability_dimensions(id,name,code,category)
        VALUES (8101,'学习态度','LEARNING_ATTITUDE','soft')
        ON DUPLICATE KEY UPDATE code=code;
        INSERT INTO student_abilities(student_id,dimension_id,current_score)
        SELECT 2004,id,4.20 FROM ability_dimensions WHERE code='LEARNING_ATTITUDE';
        INSERT INTO ability_reports
          (student_id,report_type,title,overall_score,report_period_start,report_period_end,
           dimension_scores,trends_analysis,course_id,assignment_id,submission_id,created_at)
        VALUES
        (2001,'ai','Direct report A',80,CURRENT_DATE,CURRENT_DATE,
         JSON_OBJECT('moral_reasoning',4,'attitude',71),NULL,7,1058,NULL,'2026-01-01 12:00:00'),
        (2001,'ai','Direct report B',80,CURRENT_DATE,CURRENT_DATE,
         JSON_OBJECT('moral_reasoning',90,'attitude',10),
         JSON_OBJECT('overall',JSON_OBJECT('dimension_averages',JSON_OBJECT('moral_reasoning',100,'attitude',89))),
         7,1058,NULL,'2026-01-02 12:00:00'),
        (2002,'ai','Legacy via assignment',80,CURRENT_DATE,CURRENT_DATE,
         JSON_OBJECT('学习能力',82),NULL,NULL,1058,NULL,'2026-01-02 12:00:00'),
        (2002,'ai','Nonmatching course',80,CURRENT_DATE,CURRENT_DATE,
         JSON_OBJECT('学习能力',99),NULL,8,2058,NULL,'2026-01-03 12:00:00'),
        (2003,'ai','Legacy via submission',80,CURRENT_DATE,CURRENT_DATE,
         JSON_OBJECT('strategy',3.80),NULL,NULL,NULL,3103,'2026-01-02 12:00:00'),
        (2004,'ai','Partial snapshot and legacy supplement',80,CURRENT_DATE,CURRENT_DATE,
         JSON_OBJECT('attitude',99,'strategy',70),NULL,NULL,1058,NULL,'2026-01-02 12:00:00'),
        (2006,'ai','Other course only',80,CURRENT_DATE,CURRENT_DATE,
         JSON_OBJECT('学习方法',99),NULL,8,2058,NULL,'2026-01-02 12:00:00'),
        (2007,'monthly','Not an AI report',80,CURRENT_DATE,CURRENT_DATE,
         JSON_OBJECT('学习方法',99),NULL,7,1058,NULL,'2026-01-02 12:00:00');""".encode())

    if published_policy:
        # New main requires an explicit course and publication. Seed those
        # facts for the two real course-7 samples; keep unbound and draft
        # samples as distinct zero-score controls. Historical profile unchanged.
        mysql.sql(b"""UPDATE ability_reports SET is_published=true
            WHERE title IN ('Direct report A','Direct report B','Legacy via assignment',
                            'Legacy via submission','Nonmatching course','Other course only','Not an AI report');
            UPDATE ability_reports SET course_id=7, is_published=false
            WHERE title='Partial snapshot and legacy supplement';""")


# The workflow obtains this blob ID from the source it actually builds. Other
# callers (including the historical profiler) keep the legacy cache contract.
FRESH_WEIGHTS_SERVICE = "84e4d924a173e495aee45b1bce1725c2410ebbd2"
MERGED_GRADE_SERVICE = "aebf662c1ce64dfec4551b2533264e1dcc0eb7e8"
PUBLISHED_REPORT_SERVICE = "88e69ddaafe58ee779bff1b0320affced8ffd05a"
SOURCE_SCOPED_SERVICE = "099e7ffb10b86620325ba833a71dd8edd886eb52"
# Frozen main 0cc40392 changes compare/insights only; the roster/radar
# paths, XML and existing source-scoped query contract are unchanged.
COMPARE_REUSE_SERVICE = "058210a1030060f86473c576e10bcd9bbf1166c2"
SOURCE_SCOPED_SERVICES = (SOURCE_SCOPED_SERVICE, COMPARE_REUSE_SERVICE)
SOURCE_SCOPED_DIGEST = "cef3fab9aeeb37e41d02b7d11b5051352812b326cda5a25b3a1a3b977ca36e9f"
PUBLISHED_SERVICES = (PUBLISHED_REPORT_SERVICE, *SOURCE_SCOPED_SERVICES)


def verify_selects(role, cold, warm, service):
    if service is None:
        assert 0 < warm < cold, (role, cold, warm)
    elif service in SOURCE_SCOPED_SERVICES:
        # CI 52312080657 measured 27 on each role, both cold and warm.
        assert (cold, warm) == (27, 27), (role, cold, warm)
    elif service == PUBLISHED_REPORT_SERVICE:
        # One class report read replaces per-student histories and snapshots.
        # Native CI 52271686186 measured this fixture for both roles.
        assert (cold, warm) == (38, 38), (role, cold, warm)
    elif service == MERGED_GRADE_SERVICE:
        # The roster read is one transaction: the historical grade query for
        # the class is session-cached, so combining class + student saves one
        # SELECT, not eleven. Require the predicted exact count and digest.
        assert (cold, warm) == (72, 72), (role, cold, warm)
    else:
        assert service == FRESH_WEIGHTS_SERVICE, service
        # Eleven fixed roster members. Both role paths previously measured 73
        # on a cold read; this service rereads weights on the repeat request.
        assert (cold, warm) == (73, 73), (role, cold, warm)


def verify_merged_grade_digest(changes):
    grade_reads = [(sql, vals[0]) for sql, vals in changes.values()
                   if " grades " in sql.replace("`", "").lower()
                   and " assignments " in sql.replace("`", "").lower()]
    # Match both aliases, independent of the server quoting/case convention.
    merged = [(sql, n) for sql, n in grade_reads
              if "classratio" in sql.lower() and "studentratio" in sql.lower()]
    assert len(merged) == 1 and merged[0][1] == 11, grade_reads
    assert not any("avgratio" in sql.lower() for sql, _ in grade_reads), grade_reads


def verify_published_report_digest(changes):
    queries = [(sql.replace("`", "").lower(), vals[0]) for sql, vals in changes.values()]
    reports = [(sql, n) for sql, n in queries if " from ability_reports " in sql]
    assert len(reports) == 1, reports
    sql, count = reports[0]
    assert count == 1 and "is_published" in sql and "student_id" in sql and "dimension_scores" in sql, reports
    assert not any(" from student_abilities " in stmt for stmt, _ in queries), queries


def verify_source_scoped_digest(changes):
    # Work with identifiers, not literal binds: MySQL normalizes values to '?'.
    # Match every ability_assessments read, not just the desired query, so a
    # second shape or an extra invocation of the same shape fails the gate.
    rows = []
    for digest, (sql, vals) in changes.items():
        sql = " " + " ".join(sql.lower().replace("`", "").split()) + " "
        sql = re.sub(r"\s*\.\s*", ".", sql)
        if re.search(r"\bability_assessments\b", sql):
            rows.append((digest, sql, vals[0]))
    assert len(rows) == 1 and rows[0][2] == 1, rows
    digest, sql, _ = rows[0]
    # These identifiers are in the leading projection/joins (digest text can be truncated).
    # The separate native IT checks full course, enrollment, status and assignment predicates.
    required = (" from ability_assessments ", "assessmentid", " join grades ", "g.student_id",
                "g.deleted", "g.status", " join submissions ", "s.student_id", "s.submitted_at",
                " join assignments ", "case aa.assessment_type", "g.assignment_id", "s.assignment_id")
    assert all(part in sql for part in required), rows
    assert not re.search(r"\baa\.student_id\s*=\s*\?", sql), rows
    assert digest == SOURCE_SCOPED_DIGEST, (digest, SOURCE_SCOPED_DIGEST)
    return digest


def verify(port, db, service=None):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    route = course_report.REPORT
    expected = {
        2001: (90, 80, 0, 0, 75),   # mean of both direct reports, trend-over-raw priority, 45/60
        2002: (0, 0, 82, 0, 0),    # legacy assignment, ignore newer other-course report
        2003: (0, 0, 0, 76, 0),    # legacy submission, 3.8 -> 76
        2004: (0, 84, 0, 70, 0),   # snapshot wins existing field; latest supplies missing field
        2005: (0, 0, 0, 0, 90),    # grade only, 72/80
        2006: (0, 0, 0, 0, 0),     # unrelated history and grade
        2007: (0, 0, 0, 0, 0),     # monthly isn't an AI report
    }

    if service in PUBLISHED_SERVICES:
        # Unbound reports, unpublished reports, and a global student snapshot
        # are no longer a source of course radar scores.
        for sid in (2002, 2003, 2004):
            expected[sid] = (0, 0, 0, 0, 0)

    def measure(read, role, phase):
        before = snapshot(db) if service in (MERGED_GRADE_SERVICE, *PUBLISHED_SERVICES) else None
        prior_bytes = sent_bytes(db)
        prior = select_count(db)
        value = read()
        count = select_count(db) - prior
        delta_bytes = sent_bytes(db) - prior_bytes
        if before is not None:
            changes = difference(before, snapshot(db))
            verify_merged_grade_digest(changes)
            if service in PUBLISHED_SERVICES:
                verify_published_report_digest(changes)
            if service in SOURCE_SCOPED_SERVICES:
                digest = verify_source_scoped_digest(changes)
                print(f"MEASURE {role} {phase}: native SELECTs={count}, shared assessment digest={digest} x1")
        return value, count, delta_bytes

    by_role = []
    metrics = {}
    for login, uid, role in [("fixtureteacher", 9, "teacher"), ("fixtureadmin", 101, "admin")]:
        tok = journey.login(login, uid, role)
        page = lambda: journey.api(route + "?sortBy=radar&size=20", tok)
        first, cold, delta_bytes = measure(page, role, "cold")
        warm_result, warm, _ = measure(page, role, "warm")
        csv = course_report.download(route + "/export?sortBy=radar", tok)
        assert first == warm_result and first["total"] == len(csv) == 11
        verify_selects(role, cold, warm, service)
        assert [str(row["studentId"]) for row in first["items"]] == [row["studentId"] for row in csv]
        for item, line in zip(first["items"], csv):
            sid = int(item["studentId"])
            want = expected.get(sid, (0, 0, 0, 0, 0))
            codes = course_report.DIMENSIONS
            assert tuple(item["dimensionScores"][code] for code in codes) == want, (role, sid, item)
            assert tuple(float(line[f"{code}_score"]) for code in codes) == want
            assert item["averageGrade"] == float(line["averageGrade"]) == want[-1]
        by_role.append((first, csv))
        metrics[role] = (cold, warm, delta_bytes)
        print(f"PASS {role}: native cold/warm SELECT {cold}/{warm}; API, CSV and seven history cases match")
        if service in PUBLISHED_SERVICES:
            print(f"PASS {role}: one published course-report read, zero global snapshots; unbound and unpublished examples excluded")
    assert by_role[0] == by_role[1], "Teacher and administrator report outputs differ"
    return by_role[0], metrics


def verify_fresh_weights(db):
    # Only called inside the owned disposable history fixture. Baseline is
    # deliberately unconfigured; restore it before the existing probes run.
    check_empty = b"SELECT COUNT(*) FROM course_ability_weights WHERE course_id IN (7,8);"
    assert db.sql(check_empty).strip() == "0"
    teacher = journey.login("fixtureteacher", 9, "teacher")
    student = journey.login("fixturestudent", 2001, "student")
    tpath = "/teachers/ability/radar?courseId=7&studentId=2001"
    spath = "/ability/student/radar?courseId=7"
    endpoints = [(tpath, teacher), (spath, student)]
    codes = course_report.DIMENSIONS
    defaults = dict(zip(codes, (1, 1, 1, 1, 0)))
    changed = dict(zip(codes, (1, 0, 0, 0, 0)))

    def check_radar(weights, composite):
        for path, token in endpoints:
            value = journey.api(path, token)
            assert value["studentScores"] == [90, 80, 0, 0, 75], (path, value["studentScores"])
            assert value["weights"] == weights and value["studentComposite"] == composite, (path, value)
        assert journey.api("/teachers/ability/weights?courseId=8", teacher)["weights"] == defaults

    check_radar(defaults, 42.5)
    try:
        status, raw = journey.call("/teachers/ability/weights", teacher,
                                   {"courseId": 7, "weights": {**changed, "ACADEMIC_GRADE": 10}},
                                   method="PUT")
        body = json.loads(raw)
        assert status == body["code"] == 200 and body["data"]["weights"] == changed, status
        check_radar(changed, 90)
        persisted = db.sql(b"SELECT dimension_code, weight FROM course_ability_weights WHERE course_id=7;")
        assert {k: float(v) for k, v in (line.split("\t") for line in persisted.splitlines())} == {
            k: v for k, v in changed.items() if k != "ACADEMIC_GRADE"}
    finally:
        db.sql(b"DELETE FROM course_ability_weights WHERE course_id=7;")
    assert db.sql(check_empty).strip() == "0"
    check_radar(defaults, 42.5)
    print("PASS fresh weights: teacher and student radar 42.5/90/42.5, grade 75 separate, course 8 unchanged")


def verify_assessment_route(db):
    # Last probe only: keep earlier roster/report/export fixtures and measurements unchanged.
    # Packaged schema accepts ordinary assignment and self records, no ALTER and no legacy types.
    db.sql(b"""INSERT INTO courses(id,title,teacher_id,status)
        VALUES (972221,'Shared radar assessment fixture',9,'published');
        INSERT INTO assignments(id,course_id,teacher_id,title,status,assignment_type)
        VALUES (972231,972221,9,'Synthetic radar task A','published','normal'),
               (972232,972221,9,'Synthetic radar task B','published','normal');
        INSERT INTO enrollments(course_id,student_id,status)
        VALUES (972221,2001,'active'),(972221,2002,'active');
        SET @att=(SELECT id FROM ability_dimensions WHERE code='LEARNING_ATTITUDE');
        INSERT INTO ability_assessments
            (id,student_id,dimension_id,assessment_type,related_id,score,max_score,status,assessed_at)
        VALUES (972245,2001,@att,'assignment',972231,90,100,'completed','2026-01-01 12:00:00'),
               (972244,2001,@att,'assignment',972231,10,100,'completed','2026-01-01 12:00:00'),
               (972246,2001,@att,'assignment',972232,50,100,'completed','2026-01-01 12:00:00'),
               (972247,2002,@att,'assignment',972231,30,100,'completed','2026-01-01 12:00:00'),
               (972248,2001,@att,'self',972231,99,100,'completed','2026-01-02 12:00:00'),
               (972249,2001,@att,'assignment',972232,99,100,'draft','2026-01-02 12:00:00'),
               (972250,2001,@att,'assignment',1058,99,100,'completed','2026-01-02 12:00:00');""")
    student = journey.login("fixturestudent", 2001, "student")
    teacher = journey.login("fixtureteacher", 9, "teacher")
    for path, token in (("/ability/student/radar?courseId=972221", student),
                        ("/teachers/ability/radar?courseId=972221&studentId=2001", teacher)):
        result = journey.api(path, token)
        assert result["studentScores"] == [0, 70, 0, 0, 0], (path, result)
        assert result["classAvgScores"] == [0, 50, 0, 0, 0], (path, result)
    print("PASS native student/teacher radar: same-second ID winner, personal average 70, equal-student class average 50")


def verify_basic_roster_page(port, db):
    # Isolated from the original restore/rollback and radar fixtures above.
    # Give the three rows distinct dates: the roster has no tie-break contract.
    db.sql(b"""INSERT INTO courses(id,title,teacher_id,status)
        VALUES (900022,'Roster window fixture',9,'published');
        INSERT INTO enrollments(course_id,student_id,status,progress,enrolled_at) VALUES
        (900022,2001,'active',10.00,'2026-01-01'),
        (900022,2002,'completed',100.00,'2026-01-02'),
        (900022,2003,'dropped',25.50,'2026-01-03');""")
    journey.BASE = f"http://127.0.0.1:{port}/api"
    teacher = journey.login("fixtureteacher", 9, "teacher")
    base = "/teachers/students/basic?courseId=900022"
    full = journey.api(base, teacher)
    assert full["total"] == 3
    assert [(int(row["studentId"]), row["progress"]) for row in full["items"]] == [
        (2003, 25.5), (2002, 100.0), (2001, 10.0)]
    second = journey.api(base + "&page=2&size=2", teacher)
    assert second["total"] == 3 and second["items"] == full["items"][2:]
    filtered = journey.api(base + "&keyword=REPORTFIXTURE2002", teacher)
    assert filtered["total"] == 1 and filtered["items"] == full["items"][1:2]
    huge = journey.api(base + "&page=2147483647&size=2147483647", teacher)
    assert huge["total"] == 3 and huge["items"] == []
    print("PASS native teacher basic roster window: ordered rows, partial page, filtered total and large offset")

    # Separate synthetic course so the prior ordered roster remains unchanged.
    db.sql(b"""INSERT INTO users(id,username,email,password,role,status,nickname,avatar,student_no,first_name,last_name)
        VALUES (900023,'rosteruser23','roster23@example.test','unused','student','active',
                'Alias23','fixture-avatar23','S-23','Given23','Family23');
        INSERT INTO courses(id,title,teacher_id,status) VALUES (900023,'Roster mapping fixture',9,'published');
        INSERT INTO enrollments(course_id,student_id,status) VALUES (900023,900023,'active');""")
    mapped = journey.api("/teachers/students/basic?courseId=900023&keyword=alias23", teacher)
    assert mapped["total"] == len(mapped["items"]) == 1
    row = mapped["items"][0]
    assert int(row["studentId"]) == 900023
    assert tuple(row[k] for k in ("username", "nickname", "avatar", "studentNo", "firstName", "lastName")) == (
        "rosteruser23", "Alias23", "fixture-avatar23", "S-23", "Given23", "Family23")
    assert row["studentName"] == "Family23Given23"
    print("PASS native teacher basic roster projection: seven explicit record fields and display name")


def verify_analytics_roster(port):
    # The two disposable courses in verify_basic_roster_page already contain named and mixed-status enrollments.
    journey.BASE = f"http://127.0.0.1:{port}/api"
    token = journey.login("fixtureteacher", 9, "teacher")
    report = "/teachers/analytics/course/900023/students"
    for needle in ("family23given23", "S-23"):
        page = journey.api(report + "?search=" + needle, token)
        assert page["total"] == len(page["items"]) == 1
        row, = page["items"]
        assert (int(row["studentId"]), row["studentName"], row["studentNo"], row["avatar"]) == (
            900023, "Family23Given23", "S-23", "fixture-avatar23")
    assert journey.api(report + "?search=Alias23", token)["total"] == 0  # search only the resolved name/number
    mixed = journey.api("/teachers/analytics/course/900022/students", token)
    assert sorted(int(row["studentId"]) for row in mixed["items"]) == [2001, 2002]  # active and completed only

    url = "/teachers/ability/radar/export?courseId=900023&studentId=900023&scope=single"
    request = Request(journey.BASE + url, headers={"Authorization": "Bearer " + token})
    with journey.HTTP.open(request, timeout=65) as response:
        assert response.status == 200 and response.headers.get_content_type() == "text/csv"
        reader = csv.DictReader(io.StringIO(response.read().decode("utf-8"), newline=""), strict=True)
        row, = reader
        assert (row["studentId"], row["studentName"], row["studentNo"]) == ("900023", "Family23Given23", "S-23")
    print("PASS native analytics roster: visible enrollments, report identity/search and single radar CSV")


def verify_notification_recipient_ids(db, jar):
    # Exercise the exact mapper SELECT from the candidate JAR; never send a notification.
    with ZipFile(jar) as archive:
        mapper = ElementTree.fromstring(archive.read("BOOT-INF/classes/mapper/UserMapper.xml"))
    query = mapper.find("./select[@id='selectCourseNotificationRecipientIds']")
    assert query is not None and len(query) == 0 and query.get("resultType") == "long"
    sql = " ".join(query.text.split())
    assert sql.startswith("SELECT u.id FROM ") and ";" not in sql and sql.count("#{courseId}") == 1
    for course_id, expected in ((900022, ["2002", "2001"]), (900023, ["900023"]), (-1, [])):
        selected = sql.replace("#{courseId}", str(course_id))
        result = db.sql(("START TRANSACTION READ ONLY; " + selected + "; ROLLBACK;").encode())
        assert result.splitlines() == expected, (course_id, result)
    print("PASS native notification recipient SELECT: ordered active/completed IDs, no delivery")


def verify_notification_list_filters(port, db):
    # Fresh synthetic recipient with no goals. The controller still runs the normal
    # reminder sync; there is no reason to send a reminder to this account.
    db.sql(b"""INSERT INTO users(id,username,email,password,role,status,email_verified)
        SELECT 900024,'filterfixture','filterfixture@example.test',password,'student','active',TRUE
        FROM users WHERE id=2001;
        INSERT INTO notifications(id,user_id,title,type,priority,is_read,created_at,deleted) VALUES
        (910001,900024,'First','course','high',0,'2026-01-01',0),
        (910002,900024,'Read','course','high',1,'2026-01-02',0),
        (910003,900024,'Normal','system','normal',0,'2026-01-03',0),
        (910004,900024,'Last','course','high',0,'2026-01-04',0),
        (910005,2001,'Other','course','high',0,'2026-01-05',0),
        (910006,900024,'Removed','course','high',0,'2026-01-06',1),
        (910007,900024,'Legacy','system',NULL,NULL,'2026-01-07',0);""")
    assert db.sql(b"SELECT COUNT(*) FROM ability_goals WHERE student_id=900024;").strip() == "0"
    journey.BASE = f"http://127.0.0.1:{port}/api"
    token = journey.login("filterfixture", 900024, "student")
    # Both reads in the original service share a repeatable-read snapshot on
    # this fixture. Confirm the baseline context rather than assuming it.
    assert db.sql(b"SELECT @@session.transaction_isolation, ENGINE FROM information_schema.TABLES "
                  b"WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='notifications';").strip() == "REPEATABLE-READ\tInnoDB"

    def notification_selects(before):
        changes = difference(before, snapshot(db))
        shapes = [(" ".join(sql.replace("`", "").upper().split()), values[0])
                  for sql, values in changes.values()]
        return [(sql, n) for sql, n in shapes if " FROM NOTIFICATIONS " in sql]

    for query, ids, total, pages in (
            ("", [910007, 910004, 910003, 910002, 910001], 5, 1),
            ("isRead=false", [910007, 910004, 910003, 910001], 4, 1),
            ("isRead=true", [910002], 1, 1),
            ("priority=high", [910004, 910002, 910001], 3, 1),
            ("type=system&isRead=false&priority=normal", [910007, 910003], 2, 1),
            ("type=course&isRead=false&priority=high&size=1&page=1", [910004], 2, 2),
            ("type=course&isRead=false&priority=high&size=1&page=2", [910001], 2, 2),
            ("type=course&isRead=false&priority=high&size=1&page=3", [], 2, 2),
            ("size=5&page=1", [910007, 910004, 910003, 910002, 910001], 5, 1),
            ("size=3&page=2", [910002, 910001], 5, 2),
            ("type=course&isRead=true&priority=low", [], 0, 0)):
        before = snapshot(db)
        data = journey.api("/notifications/my" + ("?" + query if query else ""), token)
        assert [int(n["id"]) for n in data["items"]] == ids, query
        assert (data["total"], data["totalPages"]) == (total, pages), query
        params = parse_qs(query)
        page, size = int(params.get("page", ["1"])[0]), int(params.get("size", ["20"])[0])
        assert (data["page"], data["size"], data["hasNext"], data["hasPrevious"]) == (
            page, size, page < pages, page > 1), query
        reads = notification_selects(before)
        wants_count = int(page != 1 or len(ids) == size)
        assert sum(n for sql, n in reads if " ORDER BY " in sql) == 1, (query, reads)
        assert sum(n for sql, n in reads if sql.startswith("SELECT COUNT")) == wants_count, (query, reads)
        assert sum(n for _, n in reads) == 1 + wants_count, (query, reads)
        for row in data["items"]:
            if int(row["id"]) == 910007:
                assert row["isRead"] is False and row["priority"] == "normal"
    assert db.sql(b"SELECT COUNT(*) FROM notifications WHERE user_id=900024;").strip() == "6"
    print("PASS native notification filters: unchanged scoped pages; partial/empty first page 1 SELECT, full/later pages 2")

    # Reuse the same isolated account. NULL is_read is not counted by the
    # existing unread counter, even though it is shown as unread on list rows.
    expected = {"total": 5, "unread": 3, "read": 2, "byType": {"course": 3, "system": 2}}
    for cold in (True, False):
        before = snapshot(db)
        result = journey.api("/notifications/stats", token)
        notification_reads = notification_selects(before)
        assert result == expected, result
        assert sum(n for sql, n in notification_reads if " GROUP BY " in sql) == 1, notification_reads
        assert sum(n for sql, n in notification_reads if "IS_READ" in sql) == int(cold), notification_reads
        assert sum(n for _, n in notification_reads) == 1 + int(cold), notification_reads
    print("PASS native notification stats: scoped response parity; 2 cold / 1 warm notification SELECTs")


def verify_admin_overview(port, db):
    db.sql(b"""INSERT INTO courses(id,title,teacher_id,status,deleted) VALUES
        (900030,'Dashboard draft',9,'draft',0),
        (900031,'Dashboard archive',9,'archived',0),
        (900032,'Dashboard historical status',9,NULL,0),
        (900033,'Removed dashboard course',9,'published',1);
        INSERT INTO grades(student_id,assignment_id,score,max_score,grade_level,status,deleted) VALUES
        (2001,1058,1,10,' a','draft',0),(2001,1058,1,10,'b ','returned',0),
        (2001,1058,1,10,'C','published',0),(2001,1058,1,10,'D','draft',0),
        (2001,1058,1,10,'e','draft',0),(2001,1058,1,10,'f','draft',0),
        (2001,1058,1,10,'A+','published',0),(2001,1058,1,10,'E','draft',1),
        (9,1058,1,10,'F','published',0);""")
    # Oracle: the former individual counts on the same disposable fixture. Run
    # before sampling digests so the observer cannot inflate the HTTP counts.
    sql = []
    for table, field, values in (("users", "role", ("student", "teacher", "admin")),
                                 ("courses", "status", ("draft", "published", "archived"))):
        prefix = f"SELECT COUNT(*) FROM {table} WHERE deleted=false"
        sql.extend([prefix] + [f"{prefix} AND {field}='{value}'" for value in values])
    levels = "ABCDEF"
    for level in levels:
        sql.append("SELECT COUNT(*) FROM grades g JOIN users u ON g.student_id=u.id "
                   "WHERE g.deleted=0 AND u.deleted=0 AND u.role='student' "
                   f"AND UPPER(TRIM(COALESCE(g.grade_level,'')))='{level}'")
    counts = [int(n) for n in db.sql((";".join(sql) + ";").encode()).splitlines()]
    assert len(counts) == 14
    journey.BASE = f"http://127.0.0.1:{port}/api"
    token = journey.login("fixtureadmin", 101, "admin")
    before = snapshot(db)
    result = journey.api("/admin/dashboard/overview?days=7", token)
    changes = difference(before, snapshot(db))
    assert result["users"] == dict(zip(("total", "students", "teachers", "admins"), counts[:4]))
    assert result["courses"] == dict(zip(("total", "draft", "published", "archived"), counts[4:8]))
    assert result["grades"] == dict(zip(levels, counts[8:]))
    assert result["daysActiveWindow"] == 7
    assert set(result) == {"daysActiveWindow", "users", "courses", "community", "activity", "grades"}
    reads = [(" ".join(sql.replace("`", "").upper().split()), vals[0]) for sql, vals in changes.values()]
    for table in ("USERS", "COURSES", "GRADES"):
        targeted = [(sql, n) for sql, n in reads if sql.startswith("SELECT COUNT") and f" FROM {table} " in sql]
        assert sum(n for _, n in targeted) == 1 and "CASE WHEN" in targeted[0][0], (table, targeted)
    print("PASS native admin overview: role/status counts 8 to 2; normalized A-F grade counts 6 to 1; exact parity")


def sent_bytes(db):
    key, value = db.sql(b"SHOW GLOBAL STATUS LIKE 'Bytes_sent';").split("\t")
    assert key == "Bytes_sent"
    return int(value)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("jar", type=Path)
    p.add_argument("--sha", required=True)
    p.add_argument("--java", required=True)
    p.add_argument("--image", required=True)
    p.add_argument("--fresh-weights-service", choices=(FRESH_WEIGHTS_SERVICE, MERGED_GRADE_SERVICE, *PUBLISHED_SERVICES),
                   help="verified service blob using request-fresh course weights instead of report caching")
    p.add_argument("--verify-ticket-creation", action="store_true",
                   help="also verify candidate help tickets in the final disposable database")
    p.add_argument("--verify-article-feedback", action="store_true",
                   help="also verify feedback rollback and retry in the final disposable database")
    p.add_argument("--verify-course-lesson-page", action="store_true",
                   help="also verify course lesson pagination in the final disposable database")
    p.add_argument("--verify-assignment-statistics", action="store_true",
                   help="also verify aggregate assignment statistics in the final disposable database")
    p.add_argument("--verify-course-export-identity", action="store_true",
                   help="also verify identity fallback in the final disposable course ZIP")
    p.add_argument("--verify-course-student-export", action="store_true",
                   help="also verify the single enrolled student ZIP in the final disposable database")
    p.add_argument("--verify-analytics-roster", action="store_true",
                   help="verify the joined report roster projection on the two disposable roster courses")
    p.add_argument("--verify-notification-recipient-ids", action="store_true",
                   help="exercise the candidate's recipient SELECT without creating notifications")
    p.add_argument("--verify-notification-list-filters", action="store_true",
                   help="verify filtered notification pages on a synthetic recipient with no goals")
    p.add_argument("--verify-admin-overview", action="store_true",
                   help="check dashboard user and course counts against their original predicates")
    p.add_argument("--verify-admin-ai-usage", action="store_true",
                   help="verify read-only AI usage summary counts on the disposable classroom")
    p.add_argument("--verify-admin-ticket-page", action="store_true",
                   help="verify admin help ticket pagination parity and native read counts")
    p.add_argument("--verify-admin-moderation-pages", action="store_true",
                   help="verify admin post/comment page parity and native read counts")
    p.add_argument("--verify-admin-user-page", action="store_true",
                   help="verify admin user list search, page totals, safe projection and native read counts")
    args = p.parse_args()
    check.require(__debug__, "Run with assertions enabled.")
    with tempfile.TemporaryDirectory(prefix="stucore-mixed-radar-") as tmp:
        root = Path(tmp)
        jar = root / "candidate.jar"
        shutil.copyfile(args.jar.resolve(strict=True), jar)
        schema = check.preflight(jar, args.sha)
        db = check.DisposableMySql(root, args.image)
        env = check.clean_environment(root)
        try:
            jdbc = db.create()
            check.initialize(db, *schema)
            seed(db, args.fresh_weights_service in PUBLISHED_SERVICES)
            java_tmp, cfg = check.app_options(root)
            cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver"]
            with check.application(args.java, [f"-Djava.io.tmpdir={java_tmp}", "-jar", str(jar), *cfg],
                                   check.database_environment(env, jdbc, db.app_pass), root) as port:
                verify(port, db, args.fresh_weights_service)
                if args.fresh_weights_service:
                    verify_fresh_weights(db)
                verify_basic_roster_page(port, db)
                if args.verify_ticket_creation:
                    import help_ticket_creation
                    help_ticket_creation.verify(port, db)
                if args.verify_article_feedback:
                    import help_article_feedback
                    help_article_feedback.verify(port, db)
                if args.verify_course_lesson_page:
                    import course_lesson_page
                    course_lesson_page.verify(port, db)
                if args.verify_assignment_statistics:
                    import assignment_statistics
                    assignment_statistics.verify(port, db)
                if args.verify_course_export_identity:
                    import course_export_identity
                    course_export_identity.verify(port, db)
                if args.verify_course_student_export:
                    import course_student_export
                    course_student_export.verify(port, db)
                if args.verify_analytics_roster:
                    verify_analytics_roster(port)
                if args.verify_notification_recipient_ids:
                    verify_notification_recipient_ids(db, jar)
                if args.verify_notification_list_filters:
                    verify_notification_list_filters(port, db)
                if args.verify_admin_overview:
                    verify_admin_overview(port, db)
                if args.verify_admin_ai_usage:
                    import admin_ai_usage_counts
                    admin_ai_usage_counts.verify(port, db)
                if args.verify_admin_ticket_page:
                    import admin_ticket_page
                    admin_ticket_page.verify(port, db)
                if args.verify_admin_moderation_pages:
                    import admin_moderation_pages
                    admin_moderation_pages.verify(port, db)
                if args.verify_admin_user_page:
                    import admin_user_page
                    admin_user_page.verify(port, db)
                if args.fresh_weights_service in SOURCE_SCOPED_SERVICES:
                    verify_assessment_route(db)
        finally:
            db.close()
    policy = "fresh weights" if args.fresh_weights_service else "cache"
    print(f"PASS mixed radar baseline with exact role/{policy}/CSV parity")


if __name__ == "__main__":
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
