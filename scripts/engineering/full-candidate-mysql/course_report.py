"""Verify normal own-course CSV results from the actual synthetic classroom."""
import csv
from decimal import Decimal
from io import StringIO

import journey

NAME = '合成学生, "课堂测试"'
REPORT = "/teachers/analytics/course/7/students"
DIMENSIONS = ("MORAL_COGNITION", "LEARNING_ATTITUDE", "LEARNING_ABILITY",
              "LEARNING_METHOD", "ACADEMIC_GRADE")


def seed(mysql):
    # Only the known classroom fixture account, never a real person's name.
    mysql.sql(('UPDATE users SET nickname=\'' + NAME + '\' WHERE id=2001;').encode())


def add_pagination_roster(mysql):
    # Only after cold restore checks: retain the original single-student baseline above.
    users = ",".join(
        f"({i},'reportfixture{i}','report{i}@example.test','unused','student','active')"
        for i in range(2002, 2012))
    mysql.sql(("INSERT INTO users(id,username,email,password,role,status) VALUES "
               + users + ";").encode())
    mysql.sql(b"""INSERT INTO enrollments(course_id,student_id,status)
        SELECT 7,id,'active' FROM users WHERE id BETWEEN 2002 AND 2011;
        UPDATE courses SET enrollment_count=11 WHERE id=7;""")


def download(path, token):
    request = journey.urllib.request.Request(journey.BASE + path,
                                             headers={"Authorization": "Bearer " + token})
    with journey.HTTP.open(request, timeout=65) as response:
        assert response.status == 200 and response.headers.get_content_type() == "text/csv"
        assert response.headers.get_content_charset() == "utf-8"
        assert response.headers.get("Content-Disposition") == "attachment; filename=course_7_students.csv"
        reader = csv.DictReader(StringIO(response.read().decode("utf-8"), newline=""), strict=True)
        assert reader.fieldnames is not None and len(reader.fieldnames) == len(set(reader.fieldnames))
        assert reader.fieldnames[-10:] == [f"{d}_{s}" for d in DIMENSIONS for s in ("score", "rating")]
        rows = list(reader)
        assert all(None not in row and all(v is not None for v in row.values()) for row in rows)
        return rows


def verify(port, mysql, expected_score, roster_size=1):
    assert type(port) is int and 0 < port < 65536
    journey.BASE = f"http://127.0.0.1:{port}/api"
    teacher = journey.login("fixtureteacher", 9, "teacher")
    native = mysql.sql(b"""SELECT g.student_id,g.score,u.nickname FROM grades g
        JOIN assignments a ON a.id=g.assignment_id JOIN users u ON u.id=g.student_id
        WHERE a.course_id=7 AND a.id=1058 AND g.student_id=2001
          AND g.status='published' AND g.deleted=FALSE;""")
    student_id, score, display_name = native.split("\t")
    assert student_id == "2001" and display_name == NAME and Decimal(score) == expected_score
    listed = journey.api(REPORT + "?page=1&size=10", teacher)["items"]
    rows = download(REPORT + "/export", teacher)
    roster = mysql.sql(b"""SELECT student_id FROM enrollments
        WHERE course_id=7 AND status='active' ORDER BY student_id;""").splitlines()
    assert len(roster) == len(rows) == roster_size
    assert sorted(entry["studentId"] for entry in rows) == roster
    assert len(listed) == min(roster_size, 10)
    if roster_size > 1:
        listed += journey.api(REPORT + "?page=2&size=10", teacher)["items"]
    assert sorted(str(entry["studentId"]) for entry in listed) == roster
    row = next(entry for entry in rows if entry["studentId"] == student_id)
    item = next(entry for entry in listed if str(entry["studentId"]) == student_id)
    assert row["studentId"] == str(item["studentId"]) == student_id
    assert row["studentName"] == item["studentName"] == display_name
    assert Decimal(row["averageGrade"]) == Decimal(str(item["averageGrade"])) == Decimal(score)
    for code in DIMENSIONS:
        value = item["dimensionScores"].get(code)
        expected = "" if value is None else (
            "A" if value >= 85 else "B" if value >= 70 else "C" if value >= 60 else "D")
        assert row[f"{code}_rating"] == expected
        assert (row[f"{code}_score"] == "" if value is None
                else Decimal(row[f"{code}_score"]) == Decimal(str(value)))
    assert download(REPORT + "/export?search=report-no-match-fixture", teacher) == []
    assert download(REPORT + "/export?search=%E5%90%88%E6%88%90%E5%AD%A6%E7%94%9F", teacher) == [row]
    print(f"PASS course analytics CSV and list match native grade {expected_score}; UTF-8 name and filters match")
