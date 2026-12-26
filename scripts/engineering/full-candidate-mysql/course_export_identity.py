"""Exercise the course ZIP's display-name fallback on the disposable database."""
import csv
import io
import json
import zipfile

import journey


def verify(port, db):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    admin = journey.login("fixtureadmin", 101, "admin")
    # Grade rows with no current enrolment exercise the per-user fallback, not the roster's name.
    db.sql(b"""
        INSERT INTO users(id,username,email,password,role,status,nickname,student_no)
          VALUES (906011,'fixturezip11','zip11@example.test','unused','student','active','Zip,Alias','001'),
                 (906012,'fixturezip12','zip12@example.test','unused','student','active',' ',NULL);
        INSERT INTO courses(id,title,teacher_id,status) VALUES (906001,'ZIP fixture',9,'published');
        INSERT INTO assignments(id,course_id,teacher_id,title,status)
          VALUES (906021,906001,9,'ZIP exercise','published');
        INSERT INTO grades(student_id,assignment_id,score,max_score,status)
          VALUES (906011,906021,11,20,'published'),(906012,906021,12,20,'published');
    """)
    where = ("actor_id=101 AND action='admin.export.courseData.zip' "
             "AND target_type='export' AND target_id=906001")
    count = f"SELECT COUNT(*) FROM admin_audit_logs WHERE {where}".encode()
    before = int(db.sql(count))
    status, payload = journey.call("/admin/exports/course-data.zip?courseId=906001", admin)
    assert status == 200
    with zipfile.ZipFile(io.BytesIO(payload)) as package:
        names = ["course_student_summary.csv", "course_student_assignment_grades.csv",
                 "ability_reports.csv", "course_lesson_notes.csv"]
        assert package.namelist() == names
        for index, name in enumerate(names):
            reader = csv.DictReader(io.StringIO(package.read(name).decode("utf-8"), newline=""), strict=True)
            assert reader.fieldnames[:4] == ["courseId", "studentId", "studentName", "studentNo"]
            rows = list(reader)
            if index < 2:
                assert len(rows) == 2
                assert {r["studentId"]: (r["studentName"], r["studentNo"]) for r in rows} == {
                    "906011": ("Zip,Alias", "001"), "906012": ("fixturezip12", "")}
            else:
                assert rows == []
    assert int(db.sql(count)) == before + 1
    details = json.loads(db.sql(f"SELECT detail_json FROM admin_audit_logs WHERE {where} ORDER BY id DESC LIMIT 1".encode()))
    assert details == {"courseId": 906001, "zipBytes": len(payload)}
    print("PASS native course ZIP identity: four members, fallback names/numbers, one scoped audit")
