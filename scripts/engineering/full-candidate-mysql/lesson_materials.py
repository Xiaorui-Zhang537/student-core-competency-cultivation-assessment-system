"""Normal teacher/student material reads against the owned classroom fixture."""
import json

import journey

LESSON = 7001
ROUTE = f"/lessons/{LESSON}"
TEXT = b"Synthetic lesson notes; download bytes match before and after restore.\n"


def pdf_fixture():
    stream = b"BT /F1 16 Tf 35 100 Td (Synthetic lesson handout) Tj ET\n"
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 150] "
        b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        f"<< /Length {len(stream)} >>\nstream\n".encode() + stream + b"endstream",
    ]
    pdf = b"%PDF-1.4\n"
    offsets = []
    for index, body in enumerate(objects, 1):
        offsets.append(len(pdf))
        pdf += f"{index} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(pdf)
    pdf += b"xref\n0 6\n0000000000 65535 f \n"
    pdf += b"".join(f"{offset:010d} 00000 n \n".encode() for offset in offsets)
    return pdf + f"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()


def result(status, body, label):
    value = json.loads(body)
    assert status == 200 and value["code"] == 200, (label, status, value["code"])
    return value["data"]


def upload(token, filename, content_type, payload):
    boundary = "stucore-course-material-fixture"
    prefix = (
        f'--{boundary}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\ncourse_material\r\n'
        f'--{boundary}\r\nContent-Disposition: form-data; name="relatedId"\r\n\r\n7\r\n'
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\n'
        f"Content-Type: {content_type}\r\n\r\n"
    ).encode()
    status, body = journey.call("/files/upload", token, prefix + payload + f"\r\n--{boundary}--\r\n".encode(),
                                "multipart/form-data; boundary=" + boundary)
    record = result(status, body, "teacher material upload")
    assert type(record["id"]) is int and record["id"] > 0
    assert record["originalName"] == filename
    return record["id"]


def set_origin(port):
    assert type(port) is int and 0 < port < 65536
    journey.BASE = f"http://127.0.0.1:{port}/api"


def create(port):
    set_origin(port)
    teacher = journey.login("fixtureteacher", 9, "teacher")
    assert journey.api(ROUTE + "/materials", teacher) == []
    ids = {
        "pdf": upload(teacher, "fixture-lesson.pdf", "application/pdf", pdf_fixture()),
        "text": upload(teacher, "fixture-lesson-notes.txt", "text/plain", TEXT),
    }
    assert ids["pdf"] != ids["text"]
    status, body = journey.call(ROUTE + "/content", teacher, {"materialFileIds": list(ids.values())}, method="PUT")
    assert result(status, body, "teacher saves lesson materials")["materialFileIds"] == list(ids.values())
    print("PASS teaching account uploaded a PDF and text notes, then linked both to its own lesson")
    return ids


def verify(port, ids):
    set_origin(port)
    student = journey.login("fixturestudent", 2001, "student")
    files = journey.api(ROUTE + "/materials", student)
    assert len(files) == 2 and {r["id"]: r["originalName"] for r in files} == {
        ids["pdf"]: "fixture-lesson.pdf", ids["text"]: "fixture-lesson-notes.txt",
    }
    assert journey.call(f"/files/{ids['pdf']}/preview", student) == (200, pdf_fixture())
    assert journey.call(f"/files/{ids['text']}/download", student) == (200, TEXT)
    print("PASS enrolled student sees both linked materials, exact PDF preview and text download bytes")


def persisted(mysql, ids):
    expected = sorted(ids.values())
    rows = mysql.sql(f"""
        SELECT f.id, f.uploader_id, f.related_id, f.related_type FROM lesson_materials lm
        JOIN file_records f ON f.id=lm.file_id
        WHERE lm.lesson_id={LESSON}
        ORDER BY f.id;""".encode()).splitlines()
    assert rows == [f"{file_id}\t9\t7\tcourse_material" for file_id in expected], "Linked material rows differ."
    print("PASS native lesson material IDs, course and teacher match both uploaded records")
