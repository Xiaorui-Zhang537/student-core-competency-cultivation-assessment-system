"""Read an ordinary enrolled student's ZIP from the final disposable mixed-radar database."""
import csv
import io
import json
import zipfile
from urllib.request import Request

import journey


def verify(port, db):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    token = journey.login("fixtureadmin", 101, "admin")
    # Reuse the radar seed: one enrolled student, one published grade, two direct reports.
    assert db.sql(b"SELECT COUNT(*) FROM enrollments WHERE course_id=7 AND student_id=2001 AND status='active'") == "1"
    where = ("actor_id=101 AND action='admin.export.courseStudentData.zip' "
             "AND target_type='export' AND target_id=7")
    count = f"SELECT COUNT(*) FROM admin_audit_logs WHERE {where}".encode()
    before = int(db.sql(count))
    request = Request(journey.BASE + "/admin/exports/course-student-data.zip?courseId=7&studentId=2001",
                      headers={"Authorization": "Bearer " + token})
    with journey.HTTP.open(request, timeout=65) as response:
        assert response.status == 200 and response.headers.get_content_type() == "application/zip"
        assert response.headers["Content-Disposition"] == "attachment; filename=course_student_data.zip"
        payload = response.read()
    with zipfile.ZipFile(io.BytesIO(payload)) as package:
        assert package.namelist() == ["assignments_grades.csv", "ability_reports.csv", "lesson_notes.csv", "summary.json"]

        def rows(name):
            reader = csv.DictReader(io.StringIO(package.read(name).decode("utf-8"), newline=""), strict=True)
            assert reader.fieldnames[:2] == ["courseId", "studentId"]
            assert "studentName" not in reader.fieldnames and "studentNo" not in reader.fieldnames
            data = list(reader)
            assert all((r["courseId"], r["studentId"]) == ("7", "2001") for r in data)
            return data

        grade, = rows("assignments_grades.csv")
        assert tuple(grade[k] for k in ("assignmentId", "assignmentTitle", "submissionId", "score", "maxScore",
                                        "percentage", "gradeLevel", "status", "publishedAt")) == (
            "1058", "Synthetic full app run", "", "45.00", "60.00", "", "", "published", "")
        assert grade["updatedAt"]  # MySQL supplies the insertion timestamp.
        reports = rows("ability_reports.csv")
        assert [r["title"] for r in reports] == ["Direct report B", "Direct report A"]
        assert rows("lesson_notes.csv") == []
        summary = json.loads(package.read("summary.json"))
        assert (summary["courseId"], summary["studentId"], summary["courseAverageScore"]) == (7, 2001, 45)
        assert "studentNo" not in summary and "studentName" not in summary
    assert int(db.sql(count)) == before + 1
    details = json.loads(db.sql(f"SELECT detail_json FROM admin_audit_logs WHERE {where} ORDER BY id DESC LIMIT 1".encode()))
    assert details == {"courseId": 7, "studentId": 2001, "zipBytes": len(payload)}
    print("PASS native single-student course ZIP: real enrolled grade, two reports, four members, one scoped audit")
