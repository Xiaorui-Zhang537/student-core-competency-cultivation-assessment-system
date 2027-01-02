#!/usr/bin/env python3
"""Preflight or run a pinned Spring Boot artifact against a NEW, local MySQL 8.4 container."""
import argparse
from contextlib import contextmanager
import hashlib
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import zipfile

from journey import run as classroom, verify_restored, verify_revision
import lesson_materials
import course_report

DB = "student_assessment_system"
LABEL = "org.stucore.disposable-mysql-check"
ROOT = Path(__file__).resolve().parent
PREFIX = "BOOT-INF/classes/"
REQUIRED_CLASSES = (
    "com/noncore/assessment/AssessmentApplication.class",
    "com/noncore/assessment/service/AiModelRegistryService.class",
    "com/noncore/assessment/realtime/ai/live/LiveVoiceSession.class",
    "com/noncore/assessment/realtime/ai/live/VolcRealtimeVoiceSession.class",
)
REQUIRED_TABLES = {
    "users", "courses", "enrollments", "assignments", "submissions", "grades",
    "file_records", "ai_model_visibility",
}


class CheckError(RuntimeError):
    pass


import dashboard_radar


def command_error(operation, returncode, stderr):
    # MySQL prints useful code, SQLSTATE and line before the message. The message
    # itself can include a literal, so it is deliberately omitted from CI output.
    header = re.search(rb"(?m)^ERROR ([0-9]{4,5}) \(([0-9A-Z]{5})\)(?: at line ([0-9]+))?:", stderr)
    if operation == "exec" and header:
        sql_code, state = (part.decode("ascii") for part in header.groups()[:2])
        column = f", input line {int(header[3])}" if header[3] else ""
        return CheckError(f"MySQL SQL error {sql_code} (SQLSTATE {state}{column}).")
    return CheckError(f"Local Docker {operation} failed (exit {returncode}).")


def require(ok, problem):
    if not ok:
        raise CheckError(problem)


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def preflight(jar, expected_sha):
    require(re.fullmatch(r"[a-f0-9]{64}", expected_sha), "Expected SHA-256 must be 64 lowercase hex digits.")
    require(digest(jar) == expected_sha, "JAR SHA-256 mismatch; refusing to run.")
    with zipfile.ZipFile(jar) as package:
        names = package.namelist()
        require(all(names.count(PREFIX + name) == 1 for name in REQUIRED_CLASSES),
                "Not a complete candidate: one or more required Boot classes missing or duplicated.")
        require(sum(name.startswith("BOOT-INF/lib/mysql-connector-j-") for name in names) == 1,
                "Expected one packaged MySQL driver.")
        schema_name = PREFIX + "schema.sql"
        require(names.count(schema_name) == 1, "Candidate does not contain exactly one native schema.")
        schema = package.read(schema_name)
    ddl = schema.decode("utf-8")
    tables = set(re.findall(rf"(?im)^\s*create table(?: if not exists)? {DB}\.(\w+)", ddl))
    require(REQUIRED_TABLES <= tables, "Native schema is missing a classroom/catalog table.")
    require(not re.search(r"(?im)^\s*(?:drop|truncate|use|grant|revoke|insert|update|delete|replace|source|\\!)\s", ddl),
            "Unexpected statement in packaged DDL; review it separately before executing.")
    print(f"PASS offline preflight: verified JAR {expected_sha}; packaged native DDL has {len(tables)} table names")
    return schema, len(tables)


def clean_environment(root):
    # No inherited account, Spring profile, proxy, provider key, or Docker context.
    return {"HOME": str(root), "PATH": os.defpath, "LANG": "C.UTF-8", "TZ": "Asia/Hong_Kong"}


class DisposableMySql:
    def __init__(self, root, image):
        require(re.fullmatch(r"sha256:[a-f0-9]{64}", image),
                "Pass the exact image ID of an already local, trusted MySQL 8.4 image.")
        docker_path = shutil.which("docker")
        require(docker_path is not None, "Local Docker CLI not available; MySQL was not run.")
        self.cli = [docker_path, "--host", "unix:///var/run/docker.sock"]
        self.root = root
        self.image = image
        self.tag = secrets.token_hex(16)
        self.name = f"stucore-mysql-check-{self.tag}"
        self.root_pass = secrets.token_hex(24)
        self.app_pass = secrets.token_hex(24)
        self.cid = None

    def docker(self, *args, env=None, input_data=None, timeout=60):
        opts = clean_environment(self.root)
        opts.update(env or {})
        call = subprocess.run([*self.cli, *args], env=opts, input=input_data,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout, check=False)
        # Do not print the child environment or SQL on failure.
        if call.returncode:
            raise command_error(args[0], call.returncode, call.stderr)
        return call.stdout.decode("utf-8").strip()

    def verify_owner(self, target):
        tag = self.docker("inspect", "--format", '{{ index .Config.Labels "' + LABEL + '" }}', target)
        require(tag == self.tag, "Container ownership check failed. No SQL or cleanup attempted on it.")

    def create(self):
        require(self.docker("image", "inspect", "--format", "{{.Id}}", self.image) == self.image,
                "Local image ID did not match the selected artifact.")
        env = {"MYSQL_ROOT_PASSWORD": self.root_pass, "MYSQL_DATABASE": DB,
               "MYSQL_USER": "stucore_fixture", "MYSQL_PASSWORD": self.app_pass}
        create_args = [item for name in env for item in ("-e", name)]
        cid = self.docker("create", "--pull=never", "--name", self.name, "--label", f"{LABEL}={self.tag}",
                          "--publish", "127.0.0.1::3306", *create_args, self.image, env=env)
        require(re.fullmatch(r"[a-f0-9]{64}", cid), "Docker did not return an exact container ID.")
        self.cid = cid
        self.verify_owner(self.cid)
        self.docker("start", self.cid)
        listeners = self.docker("port", self.cid, "3306/tcp")
        match = re.fullmatch(r"127\.0\.0\.1:([0-9]{1,5})", listeners)
        require(match and 0 < int(match[1]) < 65536, "Expected an exclusive loopback MySQL listener.")
        return int(match[1])

    def sql(self, statement, *, timeout=15):
        require(self.cid is not None, "No owned container is running.")
        self.verify_owner(self.cid)
        return self.docker("exec", "-i", "-e", "MYSQL_PWD", self.cid, "mysql", "--protocol=TCP",
                           "-h", "127.0.0.1", "--connect-timeout=3", "--default-character-set=utf8mb4",
                           "--batch", "--skip-column-names", "--database", DB, "-u", "stucore_fixture",
                           env={"MYSQL_PWD": self.app_pass}, input_data=statement, timeout=timeout)

    def dump(self):
        self.verify_owner(self.cid)
        text = self.docker(
            "exec", "-e", "MYSQL_PWD", self.cid, "mysqldump", "--protocol=TCP", "-h", "127.0.0.1",
            "--default-character-set=utf8mb4", "--single-transaction", "--skip-lock-tables",
            "--skip-add-drop-table", "--no-tablespaces", "--set-gtid-purged=OFF",
            "--column-statistics=0", "--hex-blob", "-u", "stucore_fixture", DB,
            env={"MYSQL_PWD": self.app_pass}, timeout=90,
        )
        require(text and "CREATE TABLE" in text and "INSERT INTO" in text, "Empty or incomplete synthetic dump.")
        return (text + "\n").encode()

    def close(self):
        # If Docker create timed out, remove only a container proving our nonce label by our fresh name.
        target = self.cid or self.name
        try:
            self.verify_owner(target)
        except (CheckError, subprocess.TimeoutExpired):
            if self.cid:
                raise CheckError("Could not verify fixture ownership during cleanup; verify the disposable container locally.") from None
            return
        self.docker("rm", "-f", "-v", target)
        self.cid = None


def wait_empty(mysql):
    deadline = time.monotonic() + 100
    metadata = None
    while time.monotonic() < deadline:
        try:
            # TCP excludes the image's short-lived Unix-only bootstrap server; app account must also work.
            metadata = mysql.sql(
                f"SELECT @@version, @@version_comment, DATABASE(), "
                f"(SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='{DB}');".encode()
            ).split("\t")
            break
        except CheckError:
            time.sleep(2)
    require(metadata is not None, "Local MySQL did not reach readiness.")
    require(len(metadata) == 4 and metadata[0].startswith("8.4.") and "mysql" in metadata[1].lower()
            and metadata[2:] == [DB, "0"], "Expected a fresh MySQL 8.4 schema with zero tables.")
    print(f"PASS isolated server: MySQL {metadata[0]}, empty app schema")


def initialize(mysql, schema, table_count):
    wait_empty(mysql)
    try:
        mysql.sql(schema, timeout=90)
    except CheckError as error:
        raise CheckError(f"Native DDL import failed: {error}") from None
    actual = mysql.sql(
        f"SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='{DB}';".encode()
    )
    require(actual == str(table_count), "Packaged native schema table count did not match.")
    print(f"PASS native MySQL DDL loaded: {actual} tables")
    try:
        mysql.sql((ROOT / "seed.sql").read_bytes())
    except CheckError as error:
        raise CheckError(f"Synthetic seed import failed: {error}") from None
    require(mysql.sql(b"SELECT (SELECT COUNT(*) FROM users), (SELECT COUNT(*) FROM ai_model_visibility);") == "3\t6", "Synthetic seed count mismatch.")
    print("PASS packaged native MySQL schema and synthetic role seed")


def app_options(root):
    uploads, temp = root / "uploads", root / "java-tmp"
    uploads.mkdir(exist_ok=True)
    temp.mkdir(exist_ok=True)
    cfg = ["--spring.config.location=classpath:/application.yml",
           "--server.address=127.0.0.1", "--server.port=0",
           "--spring.mail.host=127.0.0.1", "--spring.mail.port=1",
           "--ai.proxy.enabled=false", "--ai.voice.api-key=", "--ai.voice.app-key=",
           "--ai.voice.ws-base-url=ws://127.0.0.1:1", f"--file.upload-dir={uploads}",
           f"--logging.file.name={root / 'spring.log'}",
           "--mybatis.configuration.log-impl=org.apache.ibatis.logging.nologging.NoLoggingImpl",
           "--logging.level.root=INFO"]
    for provider in ("glm", "google", "deepseek", "volc"):
        cfg.extend((f"--ai.providers.{provider}.base-url=http://127.0.0.1:1",
                    f"--ai.providers.{provider}.api-key="))
    return temp, cfg


@contextmanager
def application(java, java_args, env, root):
    with (root / "app.log").open("wb") as output:
        process = subprocess.Popen([java, *java_args], stdout=output, stderr=subprocess.STDOUT, cwd=root, env=env)
        try:
            until = time.monotonic() + 120
            while time.monotonic() < until:
                require(process.poll() is None, "Spring Boot exited before startup; no HTTP result.")
                current = (root / "app.log").read_text(errors="replace")
                port = re.search(r"Tomcat started on port ([1-9][0-9]*)", current)
                if port and "Started AssessmentApplication" in current:
                    yield int(port[1])
                    return
                time.sleep(0.5)
            raise CheckError("Timed out waiting for complete Spring Boot startup.")
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=12)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=5)


def verify_student_latest_access(port, mysql):
    """Read the known teacher's own student on the fresh, disposable classroom."""
    import journey
    journey.BASE = f"http://127.0.0.1:{port}/api"
    token = journey.login("fixtureteacher", 9, "teacher")
    route = "/teachers/students/2001/activity?days=7&limit=8"
    require(mysql.sql(b"SELECT COUNT(*), COUNT(last_access_time) FROM enrollments WHERE student_id=2001;") == "1\t0",
            "Expected the fresh synthetic enrollment, with no last access.")
    empty = journey.api(route, token)
    require(empty.get("lastAccessTime") is None and not empty["recentEvents"],
            "Expected no last access or events on the untouched synthetic student.")
    # Preserve the automatic updated_at column. Restore before the rest of the classroom journey.
    try:
        mysql.sql(b"""UPDATE enrollments SET last_access_time='2020-01-02 03:04:05', updated_at=updated_at
                      WHERE student_id=2001 AND course_id=7;""")
        seen = journey.api(route, token)
        require(seen.get("lastAccessTime") == "2020-01-02 03:04:05" and not seen["recentEvents"],
                "Historical last access must be visible without adding an in-window visit.")
    finally:
        mysql.sql(b"""UPDATE enrollments SET last_access_time=NULL, updated_at=updated_at
                      WHERE student_id=2001 AND course_id=7;""")
    print("PASS native teacher student activity: null and historical enrollment access")


def verify_student_analysis_course_batch(port, mysql):
    """Final probe on the separate disposable radar DB. Never changes the restore/rollback classroom."""
    import journey
    journey.BASE = f"http://127.0.0.1:{port}/api"
    student = journey.login("fixturestudent", 2001, "student")

    def check_rate(expected):
        data = journey.api("/students/analysis?range=7d", student)
        require(data["kpi"]["completionRate"] == expected and len(data["trends"]["completion"]) == 8,
                "Expected the synthetic completion rate and a complete seven-day window.")

    check_rate(0)
    mysql.sql(b"""INSERT INTO submissions(assignment_id,student_id,status,submitted_at)
                  VALUES(1058,2001,'submitted',UTC_TIMESTAMP() - INTERVAL 1 HOUR);""")
    check_rate(100)
    mysql.sql(b"""START TRANSACTION;
        INSERT INTO courses(id,title,teacher_id,status) VALUES(83001,'Batch fixture course',9,'published');
        INSERT INTO enrollments(course_id,student_id,status) VALUES(83001,2001,'completed');
        INSERT INTO assignments(id,course_id,teacher_id,title,status,assignment_type)
            VALUES(83002,83001,9,'Batch fixture assignment','published','normal');
        COMMIT;""")
    check_rate(50)
    print("PASS native student analysis: no submission, single course, completed second course")


def verify_csv_optional_filters(port, mysql):
    """Check two normal admin downloads and their audit on the isolated radar fixture."""
    import csv
    import io
    import json
    import journey
    journey.BASE = f"http://127.0.0.1:{port}/api"
    admin = journey.login("fixtureadmin", 101, "admin")

    def export(path, action, expected, header):
        # Actions are fixed fixture constants, not request inputs.
        predicate = f"actor_id=101 AND action='{action}' AND target_type='export' AND target_id IS NULL"
        def audit_count():
            return int(mysql.sql(f"SELECT COUNT(*) FROM admin_audit_logs WHERE {predicate}".encode()))
        before = audit_count()
        status, payload = journey.call("/admin/exports/" + path, admin)
        require(status == 200, "Admin optional-filter CSV request failed.")
        reader = csv.DictReader(io.StringIO(payload.decode("utf-8")))
        require(reader.fieldnames == header.split(","), "Admin CSV header changed.")
        rows = list(reader)
        require(audit_count() == before + 1, "Expected one corresponding admin export audit event.")
        detail = json.loads(mysql.sql(
            f"SELECT detail_json FROM admin_audit_logs WHERE {predicate} ORDER BY id DESC LIMIT 1".encode()))
        expected = {**expected, "rows": len(rows)}
        require({k: v for k, v in detail.items() if v is not None} == expected
                and all(type(detail[k]) is type(v) for k, v in expected.items()),
                "CSV filters or row count missing from admin audit event.")
        return rows

    users_header = "id,username,email,role,status,nickname,mbti,studentNo,teacherNo,emailVerified,deleted,createdAt"
    users = export("users.csv", "admin.export.users.csv", {"includeDeleted": False}, users_header)
    require("2001" in {r["id"] for r in users} and "2012" not in {r["id"] for r in users},
            "Unfiltered users download must retain normal deletion scope.")
    teachers = export("users.csv?role=teacher", "admin.export.users.csv",
                      {"role": "teacher", "includeDeleted": False}, users_header)
    require(any(r["id"] == "9" for r in teachers) and all(r["role"] == "teacher" for r in teachers),
            "Teacher tab export must honor the role filter.")
    reports_header = "id,studentId,studentName,studentNo,reportType,title,overallScore,courseId,assignmentId,submissionId,isPublished,createdAt"
    reports = export("ability-reports.csv", "admin.export.abilityReports.csv", {}, reports_header)
    require(any(r["title"] == "Synthetic radar A" for r in reports), "Unfiltered report download omitted fixture.")
    monthly = export("ability-reports.csv?studentId=2004&reportType=monthly&isPublished=false",
                     "admin.export.abilityReports.csv",
                     {"studentId": 2004, "reportType": "monthly", "isPublished": False}, reports_header)
    require([r["title"] for r in monthly] == ["Synthetic excluded monthly radar"] and monthly[0]["isPublished"] == "false",
            "Filtered unpublished report download must retain the matching fixture only.")
    print("PASS native users and ability-report downloads: optional filters, CSV headers/rows and one actor-scoped audit per request")


def verify_course_students_export(port, mysql):
    """Exercise the advertised course-only CSV and ordinary search/sort on synthetic enrollments."""
    import csv
    import io
    import json
    import journey
    journey.BASE = f"http://127.0.0.1:{port}/api"
    admin = journey.login("fixtureadmin", 101, "admin")
    mysql.sql(b"""INSERT INTO courses(id,title,teacher_id,status) VALUES (85201,'CSV roster fixture',9,'published');
        INSERT INTO users(id,username,email,password,role,nickname,deleted) VALUES
        (85211,'csvroster_a','csv-a@example.test','unused','student','Alpha, Student',FALSE),
        (85212,'csvroster_b','csv-b@example.test','unused','student','Beta',FALSE),
        (85213,'csvroster_c','csv-c@example.test','unused','student','Dropped',FALSE),
        (85214,'csvroster_d','csv-d@example.test','unused','student','Deleted',TRUE);
        INSERT INTO enrollments(course_id,student_id,status,enrolled_at) VALUES
        (85201,85211,'completed','2026-01-01'),(85201,85212,'active','2026-02-01'),
        (85201,85213,'dropped','2026-03-01'),(85201,85214,'active','2026-04-01');""")
    predicate = "actor_id=101 AND action='admin.export.courseStudents.csv' AND target_type='export' AND target_id=85201"
    def count():
        return int(mysql.sql(f"SELECT COUNT(*) FROM admin_audit_logs WHERE {predicate}".encode()))
    for query, filters, ids in (
        ("", {"sortBy":"joinDate"}, ["85212", "85211"]),
        ("&search=csvroster&sortBy=name", {"search":"csvroster","sortBy":"name"}, ["85211", "85212"]),
        ("&search=csvroster_b", {"search":"csvroster_b","sortBy":"joinDate"}, ["85212"]),
        ("&search=absent", {"search":"absent","sortBy":"joinDate"}, []),
    ):
        before = count()
        status, raw = journey.call("/admin/exports/course-students.csv?courseId=85201"+query, admin)
        require(status == 200, "Course roster CSV request failed.")
        reader = csv.DictReader(io.StringIO(raw.decode("utf-8")))
        require(reader.fieldnames == "courseId,studentId,username,nickname,studentNo,email,role,status,createdAt".split(","),
                "Course roster CSV header changed.")
        rows = list(reader)
        require([row["studentId"] for row in rows] == ids and all(row["courseId"] == "85201" for row in rows)
                and all(row["nickname"] == "Alpha, Student" for row in rows if row["studentId"] == "85211"),
                "Course roster CSV ordering, search, quoting or enrollment scope changed.")
        require(count() == before+1, "Expected exactly one course-scoped export audit.")
        detail = json.loads(mysql.sql(f"SELECT detail_json FROM admin_audit_logs WHERE {predicate} ORDER BY id DESC LIMIT 1".encode()))
        require({k:v for k,v in detail.items() if v is not None} == {"courseId":85201, **filters, "rows":len(rows)},
                "Course roster export filters/rows absent from audit.")
    print("PASS native course roster CSV: default date order, name order, searched rows, empty CSV and course-scoped audits")


def verify_conversation_index_export(port, mysql):
    """Read only seeded conversation metadata on the disposable radar database."""
    import csv
    import io
    import json
    import journey
    journey.BASE = f"http://127.0.0.1:{port}/api"
    admin = journey.login("fixtureadmin", 101, "admin")
    mysql.sql(b"""INSERT INTO users(id,username,email,password,role) VALUES (85301,'convexport','student85301@example.test','unused','student');
INSERT INTO ai_conversations(id,user_id,title,pinned,archived,deleted,last_message_at,created_at,updated_at) VALUES
(85311,85301,'Sample, pinned',1,0,0,'2026-01-01','2026-01-01','2026-01-01'),
(85312,85301,'Sample archive',0,1,0,'2026-01-03','2026-01-01','2026-01-03'),
(85313,85301,'Other',0,0,0,'2026-01-02','2026-01-01','2026-01-02'),
(85314,85301,'Deleted',0,0,1,'2026-01-04','2026-01-01','2026-01-04'),
(85315,2001,'Other learner',1,0,0,'2026-01-05','2026-01-01','2026-01-05');""")
    predicate = "actor_id=101 AND action='admin.export.aiConversations.csv' AND target_type='export' AND target_id=85301"
    def count():
        return int(mysql.sql(f"SELECT COUNT(*) FROM admin_audit_logs WHERE {predicate}".encode()))
    for query, filters, ids in (
        ("", {}, ["85311", "85312", "85313"]),
        ("&q=Sample", {"q":"Sample"}, ["85311", "85312"]),
        ("&pinned=false", {"pinned":False}, ["85312", "85313"]),
        ("&archived=false", {"archived":False}, ["85311", "85313"]),
        ("&q=absent", {"q":"absent"}, []),
        ("&q=Sample&pinned=false&archived=true", {"q":"Sample","pinned":False,"archived":True}, ["85312"]),
    ):
        before = count()
        status, raw = journey.call("/admin/exports/ai-conversations.csv?studentId=85301"+query, admin)
        require(status == 200, "Conversation index CSV request failed.")
        reader = csv.DictReader(io.StringIO(raw.decode("utf-8")))
        require(reader.fieldnames == "studentId,conversationId,title,model,provider,pinned,archived,lastMessageAt,createdAt,updatedAt".split(","),
                "Conversation index CSV header changed.")
        rows = list(reader)
        require([row["conversationId"] for row in rows] == ids and all(row["studentId"] == "85301" for row in rows)
                and all(row["title"] == "Sample, pinned" for row in rows if row["conversationId"] == "85311"),
                "Conversation index CSV filters, ordering, quoting or student scope changed.")
        require(count() == before+1, "Expected one corresponding student-scoped export audit.")
        detail = json.loads(mysql.sql(f"SELECT detail_json FROM admin_audit_logs WHERE {predicate} ORDER BY id DESC LIMIT 1".encode()))
        expected = {"studentId":85301, **filters, "rows":len(rows)}
        require({k:v for k,v in detail.items() if v is not None} == expected
                and all(type(detail[k]) is type(v) for k,v in expected.items()), "Conversation export audit filters or count changed.")
    print("PASS native conversation index CSV: default, search, false booleans, no matches, row order and student-scoped audit")


def verify_course_lesson_notes_exports(port, mysql):
    """One synthetic classroom download in both formats, after the other isolated radar checks."""
    import io
    import json
    import journey
    journey.BASE = f"http://127.0.0.1:{port}/api"
    admin = journey.login("fixtureadmin", 101, "admin")
    mysql.sql("""INSERT INTO courses(id,title,teacher_id,status) VALUES (85501,'Notes fixture',9,'published');
INSERT INTO users(id,username,email,password,role,nickname,student_no) VALUES
(85502,'note_export','n85502@example.test','unused','student','Zoë','N85502');
INSERT INTO lessons(id,course_id,title,order_index) VALUES (85503,85501,'节,次',1),(85504,85501,'Deleted note',2);
INSERT INTO lesson_progress(student_id,lesson_id,notes,status,updated_at) VALUES
(85502,85503,CONCAT('Review, "A"',CHAR(13,10),'三'),'completed',NULL),
(85502,85504,'Review hidden','deleted',NULL);""".encode())
    header = b"courseId,lessonId,lessonTitle,chapterTitle,studentId,studentName,studentNo,updatedAt,notes\n"
    row = '85501,85503,"节,次",,85502,Zoë,N85502,,"Review, ""A""  三"\n'.encode()
    for query, filters, has_row in (
        ("", {}, True),
        ("&studentId=85502&lessonId=85503&q=%20Review%20", {"studentId":85502,"lessonId":85503,"q":"Review"}, True),
        ("&q=absent", {"q":"absent"}, False),
    ):
        expected = header + (row if has_row else b"")
        for ext in ("csv", "zip"):
            action = "admin.export.courseLessonNotes." + ext
            where = f"actor_id=101 AND action='{action}' AND target_type='export' AND target_id=85501"
            count = f"SELECT COUNT(*) FROM admin_audit_logs WHERE {where}"
            before = int(mysql.sql(count.encode()))
            status, raw = journey.call(f"/admin/exports/course-lesson-notes.{ext}?courseId=85501"+query, admin)
            require(status == 200, "Course lesson notes export request failed.")
            if ext == "zip":
                with zipfile.ZipFile(io.BytesIO(raw)) as archive:
                    require(archive.namelist() == ["lesson_notes.csv"] and
                            archive.getinfo("lesson_notes.csv").compress_type == zipfile.ZIP_DEFLATED,
                            "Lesson notes ZIP member changed.")
                    raw = archive.read("lesson_notes.csv")
            require(raw == expected, "Lesson notes CSV bytes, filters or scope changed.")
            require(int(mysql.sql(count.encode())) == before + 1, "Expected one course-scoped lesson notes export audit.")
            details = json.loads(mysql.sql(f"SELECT detail_json FROM admin_audit_logs WHERE {where} ORDER BY id DESC LIMIT 1".encode()))
            require({k:v for k,v in details.items() if v is not None} == {"courseId":85501,"rows":int(has_row),**filters},
                    "Lesson notes export audit filters or count changed.")
    print("PASS native lesson notes direct and ZIP-member byte parity: full, filtered and no matches; six scoped audits")


def verify_student_course_catalog(port, mysql):
    """Read the real first catalog page as the fixture student, without enrolling."""
    import journey
    journey.BASE = f"http://127.0.0.1:{port}/api"
    token = journey.login("fixturestudent", 2001, "student")
    # The public course-list query orders by creation time. Put both new test rows
    # on its first page relative to the other fixtures; no fixed dates or mutations of existing data.
    mysql.sql(b"""SET @last_catalog_time = (SELECT COALESCE(MAX(created_at), CURRENT_TIMESTAMP) FROM courses);
INSERT INTO courses(id,title,teacher_id,status,rating,review_count,created_at) VALUES
(85991,'Catalog rating fixture',9,'published',4.6,37,DATE_ADD(@last_catalog_time, INTERVAL 2 SECOND)),
(85992,'Catalog unrated fixture',9,'published',NULL,NULL,DATE_ADD(@last_catalog_time, INTERVAL 1 SECOND));""")
    page = journey.api("/courses?page=1&size=20", token)
    require(isinstance(page, dict) and page.get("page") == 1 and page.get("size") == 20
            and isinstance(page.get("items"), list) and 2 <= len(page["items"]) <= 20,
            "Expected the normal first catalog page and items array.")
    rated, unrated = page["items"][:2]
    require(str(rated.get("id")) == "85991" and rated.get("title") == "Catalog rating fixture"
            and rated.get("rating") == 4.6 and type(rated.get("reviewCount")) is int
            and rated["reviewCount"] == 37, "Rated course differs from the catalog fixture.")
    require(str(unrated.get("id")) == "85992" and unrated.get("title") == "Catalog unrated fixture",
            "Missing the unrated catalog course.")
    # Null DB values may be skipped by MyBatis (entity defaults) or omitted by
    # non-null JSON serialization. The UI maps either absence/null or numeric zero to zero.
    for key in ("rating", "reviewCount"):
        value = unrated.get(key)
        require(value is None or (type(value) in (int, float) and value == 0),
                "Unexpected unrated catalog metadata.")
    print("PASS native student course catalog: page 1 size 20, rating 4.6 / 37 and unrated fallback")


def verify_voice_session_metadata(port, mysql):
    """Patch normal session metadata, then reload the signed-in fixture user's list."""
    import json
    import journey
    journey.BASE = f"http://127.0.0.1:{port}/api"
    mysql.sql(b"""INSERT INTO ai_voice_sessions(id,user_id,title,mode,locale,pinned,deleted)
VALUES (85811,2001,'Metadata fixture A','text','en-US',0,0),(85812,9,'Metadata fixture B','text','en-US',0,0)""")
    for username, uid, role, sid in (("fixturestudent", 2001, "student", 85811), ("fixtureteacher", 9, "teacher", 85812)):
        token = journey.login(username, uid, role)
        for body, title, pinned in (({"title": "Updated synthetic title"}, "Updated synthetic title", False),
                                    ({"pinned": True}, "Updated synthetic title", True),
                                    ({"pinned": False}, "Updated synthetic title", False)):
            status, raw = journey.call(f"/ai/voice/sessions/{sid}", token, body, method="PATCH")
            require(status == 200, "Voice metadata PATCH returned unexpected HTTP status.")
            result = json.loads(raw)
            require(result.get("code") == 200, "Voice metadata PATCH was refused.")
            own = journey.api("/ai/voice/sessions?page=1&size=50", token)
            rows = [row for row in own if str(row["id"]) == str(sid)]
            require(len(rows) == 1, "Could not read back the updated voice session.")
            for row in (result["data"], rows[0]):
                require(str(row["id"]) == str(sid) and str(row["userId"]) == str(uid)
                        and row["title"] == title and row["pinned"] is pinned,
                        "Voice metadata PATCH and list readback disagree on owner, title or pin.")
    print("PASS native voice session metadata: student and teacher PATCH title and pin true/false, signed-in list readback")


def verify_voice_index_export(port, mysql):
    """Read synthetic voice-session index metadata; no audio or provider requests."""
    import csv
    import io
    import json
    import journey
    journey.BASE = f"http://127.0.0.1:{port}/api"
    admin = journey.login("fixtureadmin", 101, "admin")
    mysql.sql(b"""INSERT INTO users(id,username,email,password,role) VALUES (85401,'voiceexport','student85401@example.test','unused','student');
INSERT INTO ai_voice_sessions(id,user_id,title,mode,locale,pinned,deleted,created_at,updated_at) VALUES
(85411,85401,'Study, pinned','text','en-US',1,0,'2026-01-01','2026-01-01'),
(85412,85401,'Study review','text','en-US',0,0,'2026-01-02','2026-01-03'),
(85413,85401,'Other','text','en-US',0,0,'2026-01-01','2026-01-02'),
(85414,85401,'Deleted','text','en-US',1,1,'2026-01-01','2026-01-04'),
(85415,2001,'Another learner','text','en-US',1,0,'2026-01-01','2026-01-05');""")
    predicate = "actor_id=101 AND action='admin.export.voiceSessions.csv' AND target_type='export' AND target_id=85401"
    def count():
        return int(mysql.sql(f"SELECT COUNT(*) FROM admin_audit_logs WHERE {predicate}".encode()))
    for query, raw_q, ids in (
        ("", None, ["85411","85412","85413"]),
        ("&q=%20%20", "  ", ["85411","85412","85413"]),
        ("&q=%20Study%20", " Study ", ["85411","85412"]),
        ("&q=absent", "absent", []),
    ):
        before = count()
        status, raw = journey.call("/admin/exports/voice-sessions.csv?studentId=85401"+query, admin)
        require(status == 200, "Voice-session index CSV request failed.")
        reader = csv.DictReader(io.StringIO(raw.decode("utf-8")))
        require(reader.fieldnames == "studentId,sessionId,title,model,mode,locale,scenario,pinned,createdAt,updatedAt".split(","),
                "Voice-session index CSV header changed.")
        rows = list(reader)
        require([row["sessionId"] for row in rows] == ids and all(row["studentId"] == "85401" for row in rows)
                and all(row["title"] == "Study, pinned" for row in rows if row["sessionId"] == "85411"),
                "Voice-session index CSV scope, order, quoting or search changed.")
        require(count() == before+1, "Expected one corresponding student-scoped voice index export audit.")
        detail = json.loads(mysql.sql(f"SELECT detail_json FROM admin_audit_logs WHERE {predicate} ORDER BY id DESC LIMIT 1".encode()))
        expected = {"studentId":85401, "rows":len(rows)}
        if raw_q is not None:
            expected["q"] = raw_q
        require({k:v for k,v in detail.items() if v is not None} == expected, "Voice index export audit filters or count changed.")
    print("PASS native voice index CSV: default and blank, trimmed search, no matches, row order and student-scoped audit")


def verify_community_export_tags(port, mysql):
    """Exercise the normal admin CSV read on the disposable radar fixture, never the restore dataset."""
    import csv
    import io
    import journey
    journey.BASE = f"http://127.0.0.1:{port}/api"
    admin = journey.login("fixtureadmin", 101, "admin")
    mysql.sql(b"""INSERT INTO posts (id,title,content,category,author_id,status,deleted,created_at)
        WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n < 501)
        SELECT 987000+n,CONCAT('Synthetic post ',n),'Text, "quoted"','study',9,'draft',MOD(n,2)=0,
               TIMESTAMPADD(SECOND,n,'2026-01-01 00:00:00') FROM seq;
        INSERT INTO tags(id,name) VALUES (987001,'Alpha, CSV'),(987002,'Zeta CSV');
        INSERT INTO post_tags(post_id,tag_id) VALUES (987501,987002),(987501,987001),(987001,987002);
        INSERT INTO post_comments(id,post_id,author_id,content,created_at,deleted) VALUES
          (987001,987501,2001,'first','2026-01-01',FALSE),(987002,987501,9,'second','2026-01-02',TRUE);
    """)
    status, payload = journey.call("/admin/exports/community.csv", admin)
    require(status == 200, "Admin community CSV read failed.")
    rows = list(csv.DictReader(io.StringIO(payload.decode("utf-8"))))
    fixture = [r for r in rows if 987001 <= int(r["postId"]) <= 987501]
    require([int(r["postId"]) for r in fixture] == [987501, *range(987501,987000,-1)],
            "Exported synthetic post or comment rows differ from source order.")
    require([r["commentContent"] for r in fixture[:2]] == ["first", "second"]
            and all(r["postTags"] == "Alpha, CSV|Zeta CSV" for r in fixture[:2])
            and all(not r["postTags"] for r in fixture[2:-1])
            and fixture[-1]["postTags"] == "Zeta CSV" and fixture[0]["postContent"] == 'Text, "quoted"',
            "Exported tag text, comments or escaping changed.")
    audit = mysql.sql(b"""SELECT JSON_UNQUOTE(JSON_EXTRACT(detail_json,'$.rows')) FROM admin_audit_logs
        WHERE actor_id=101 AND action='admin.export.community.csv' ORDER BY id DESC LIMIT 1""")
    require(audit == str(len(rows)), "Community export audit row count mismatch.")
    print("PASS native community CSV: tag order and quoting, untagged posts, comments, export order and audit")


def verify_admin_teacher_counts(port, mysql):
    """Last read on the disposable radar database only; leave normal/restore fixtures untouched."""
    import journey
    journey.BASE = f"http://127.0.0.1:{port}/api"
    admin = journey.login("fixtureadmin", 101, "admin")
    # Teacher 9 already has two courses and assignments, but only one active enrollment.
    # Add an otherwise unreferenced teacher solely to exercise the true-zero case.
    mysql.sql(b"""INSERT INTO users(id,username,email,password,role,status,deleted)
        VALUES (83003,'no_course_teacher','no-course-teacher@example.test','unused','teacher','active',FALSE);""")
    for teacher, expected in ((9, (2, 2, 1)), (83003, (0, 0, 0))):
        data = journey.api(f"/admin/people/teachers/{teacher}", admin)
        require(data["teacher"]["id"] == teacher and data["teacher"].get("password") is None
                and tuple(data[k] for k in ("courses", "assignments", "activeEnrollments")) == expected,
                "Administrator teacher detail statistics changed.")
    print("PASS native admin teacher detail: populated and empty counts through ordinary authenticated HTTP")


def verify_student_watch_hours(port, mysql):
    """Check recorded seconds through the student analysis endpoint on the disposable radar DB."""
    import journey
    journey.BASE = f"http://127.0.0.1:{port}/api"
    student = journey.login("fixturestudent", 2001, "student")

    def check(window, hours, expected_days, expected_points):
        data = journey.api(f"/students/analysis?range={window}", student)
        require(data["kpi"]["studyHours"] == hours and data["kpi"]["activeDays"] == expected_days
                and [p["y"] for p in data["trends"]["hours"]] == expected_points,
                "Student overview must convert recorded watch seconds into hours.")

    check("7d", 0, 0, [])
    mysql.sql(b"""INSERT INTO lessons(id,course_id,title,order_index,weight)
        VALUES (83010,7,'Current watch fixture',1,1),(83011,7,'Earlier watch fixture',2,1),
               (83012,7,'Outside week fixture',3,1);
        INSERT INTO lesson_progress(student_id,course_id,lesson_id,watch_time,last_studied_at)
        VALUES (2001,7,83011,1800,CURRENT_DATE - INTERVAL 2 DAY),
               (2001,7,83012,7200,CURRENT_DATE - INTERVAL 14 DAY),
               (2002,7,83011,14400,CURRENT_DATE - INTERVAL 2 DAY);""")
    # Use the same progress endpoint and units as the video player's five-second updates.
    journey.api("/lessons/83010/progress", student, {"progress": 25, "studyTime": 1200})
    journey.api("/lessons/83010/progress", student, {"progress": 50, "studyTime": 2400})
    check("7d", 2, 2, [0.5, 1.0])
    check("30d", 4, 3, [2.0, 0.5, 1.0])
    print("PASS native student watch hours: progress accumulation, hours, active days and range isolation")

    # The course total uses course_id; the weekly metric spans courses by updated_at
    # (not last_studied_at). Keep that established scope and truncate only after SUM.
    mysql.sql(b"""UPDATE lesson_progress SET updated_at=CURRENT_DATE - INTERVAL 14 DAY
                    WHERE student_id=2001 AND lesson_id=83012;
        INSERT INTO lessons(id,course_id,title,order_index,weight)
        VALUES (83013,83001,'Second course minutes fixture',1,1);
        INSERT INTO lesson_progress(student_id,course_id,lesson_id,watch_time,last_studied_at)
        VALUES (2001,83001,83013,125,CURRENT_DATE - INTERVAL 2 DAY);""")
    for course, expected_total in ((7,210),(83001,2)):
        progress = journey.api(f"/students/courses/{course}/progress", student)
        require((progress["courseId"], progress["totalStudyMinutes"], progress["weeklyStudyMinutes"])
                == (course, expected_total, 92), "Student progress duration must use whole minutes.")
    teacher = journey.login("fixtureteacher", 9, "teacher")
    activity = journey.api("/teachers/students/2001/activity?days=30&limit=5", teacher)
    require(activity["weeklyStudyMinutes"] == 92, "Teacher activity duration must use whole minutes.")
    print("PASS native student course and teacher activity minutes: totals, seven-day scope and truncation")


def verify_teacher_profile_rank(port, mysql):
    """Compare ordinary teacher profile rankings on the final disposable radar database."""
    import journey
    journey.BASE = f"http://127.0.0.1:{port}/api"
    teacher = journey.login("fixtureteacher", 9, "teacher")

    def check(rank, percentile):
        data = journey.api("/teachers/students/2001", teacher)
        require((data["id"], data["averageScore"], data["rank"], data["percentile"])
                == (2001, 89, rank, percentile), "Unexpected peer rank or percentile.")

    check(1, 100)
    mysql.sql(b"""INSERT INTO enrollments(course_id,student_id,status) VALUES
        (7,2002,'active'),(83001,2002,'active'),(7,2003,'active'),(7,2004,'active');
        INSERT INTO grades(student_id,assignment_id,score,max_score,status)
        VALUES (2002,1058,95,100,'published'),(2003,1058,89,100,'published');""")
    # Four distinct active students: one higher, one tied, one with no grades.
    check(2, 66.67)
    print("PASS native teacher profile rank: singleton, tie, duplicate enrollment and zero-grade peer")

    # These three students must not enlarge teacher 9's active ranking population.
    mysql.sql(b"""INSERT INTO users(id,username,email,password,role,status,deleted) VALUES
        (83020,'completed_peer','completed-peer@example.test','unused','student','active',FALSE),
        (83021,'archived_peer','archived-peer@example.test','unused','student','active',FALSE),
        (83022,'other_peer','other-peer@example.test','unused','student','active',FALSE);
        INSERT INTO courses(id,title,teacher_id,status,deleted) VALUES
        (83023,'Removed membership fixture',9,'published',TRUE),
        (83024,'Other membership fixture',83003,'published',FALSE);
        INSERT INTO enrollments(course_id,student_id,status) VALUES
        (7,83020,'completed'),(83023,83021,'active'),(83024,83022,'active');""")
    check(2, 66.67)
    print("PASS native profile membership: completed, removed course and other teacher excluded")


def verify_student_submission_activity(port):
    """Check the event created by the ordinary submit and publish journey, without new writes."""
    import journey
    journey.BASE = f"http://127.0.0.1:{port}/api"
    token = journey.login("fixtureteacher", 9, "teacher")
    seen = journey.api("/teachers/students/2001/activity?days=7&limit=8", token)
    submissions = [event for event in seen["recentEvents"] if event["eventType"] == "submission"]
    require(len(submissions) == 1, "Expected exactly one graded submission in the teacher activity feed.")
    event = submissions[0]
    require(event["title"] == "Synthetic full app run（已批改）"
            and event["courseTitle"] == "Synthetic test course"
            and event["link"] == "/teacher/assignments/1058/submissions"
            and bool(event["occurredAt"]),
            "Expected the graded fixture's title, course, link and timestamp in the activity feed.")
    print("PASS native teacher student activity: graded submission title, course, link and timestamp")


def verify_own_course_lesson_activity(port, mysql):
    """Ordinary lesson progress in the teacher's own course, on the disposable restore only."""
    import journey
    journey.BASE = f"http://127.0.0.1:{port}/api"
    student = journey.login("fixturestudent", 2001, "student")
    teacher = journey.login("fixtureteacher", 9, "teacher")
    route = "/teachers/students/2001/activity?days=7&limit=8"
    mysql.sql(b"""INSERT INTO lessons(id,course_id,title,order_index,weight)
                  VALUES(7901,7,'Synthetic activity lesson',1,1);""")
    journey.api("/lessons/7901/progress", student, {"progress": 35, "studyTime": 11})
    latest = journey.api("/lessons/recent-studied?limit=8", student)
    source = [row for row in latest if row.get("lessonId") == 7901]
    require(len(source) == 1 and bool(source[0].get("lastStudiedAt")),
            "The ordinary student lesson update must appear on the student's recent list.")
    seen = journey.api(route, teacher)
    rows = [row for row in seen["recentLessons"] if row.get("lessonId") == 7901]
    require(len(rows) == 1, "Expected one recent lesson from the teacher's own course.")
    expected = rows[0]
    require(expected["lessonTitle"] == "Synthetic activity lesson"
            and expected["courseId"] == 7 and expected["courseTitle"] == "Synthetic test course"
            and bool(expected["studiedAt"]),
            "Own-course teacher recent lesson metadata is incomplete.")
    events = [row for row in seen["recentEvents"] if row.get("eventType") == "lesson"
              and row.get("title") == "Synthetic activity lesson"]
    require(len(events) == 1 and events[0]["courseId"] == 7
            and events[0]["courseTitle"] == "Synthetic test course"
            and events[0]["occurredAt"] == expected["studiedAt"],
            "Expected a matching recent lesson event in the teacher timeline.")
    print("PASS native teacher activity: latest own-course lesson and matching timeline event")


def verify_student_profile_rank(port, expected_score):
    """Use the ordinary teacher profile in the single-student classroom before/after publication."""
    import journey
    journey.BASE = f"http://127.0.0.1:{port}/api"
    teacher = journey.login("fixtureteacher", 9, "teacher")
    profile = journey.api("/teachers/students/2001", teacher)
    require(profile["id"] == 2001 and profile["averageScore"] == expected_score
            and profile["rank"] == 1 and profile["percentile"] == 100,
            "Expected the existing rank and percentile before/after ordinary grade publication.")
    print(f"PASS native teacher profile: average {expected_score}, rank 1, percentile 100")


def verify_teacher_contacts(port, display_name):
    """Read only a teacher's normal class contact list in the virgin synthetic classroom."""
    import journey
    journey.BASE = f"http://127.0.0.1:{port}/api"
    teacher = journey.login("fixtureteacher", 9, "teacher")
    route = "/teachers/contacts"
    groups = journey.api(route, teacher)["groups"]
    require(len(groups) == 1, "Expected one non-empty course group in the fresh fixture.")
    course = groups[0]
    require(course["courseId"] == 7 and course["courseTitle"] == "Synthetic test course"
            and len(course["students"]) == 1,
            "Expected exactly one synthetic course contact.")
    person = course["students"][0]
    require(person["id"] == 2001 and person["username"] == "fixturestudent"
            and person["displayName"] == display_name and person.get("avatar") is None,
            "Teacher contact display fields differ from the registered student.")
    require(journey.api(route + "?keyword=%20fixturestudent%20", teacher)["groups"] == groups
            and journey.api(route + "?keyword=contact-not-in-fixture", teacher)["groups"] == [],
            "Expected equivalent trimmed username search and zero groups for a miss.")
    print("PASS native teacher contacts: default group, trimmed username search and miss")

    # Confirm the normal backend contract that feeds the browser fallback separately.
    courses = journey.api("/teachers/my-courses", teacher)
    require(isinstance(courses, list)
            and any(c["id"] == course["courseId"] and c["title"] == course["courseTitle"] for c in courses),
            "Teacher course data should be an array containing the course used in contacts.")
    roster = journey.api("/teachers/students/basic?courseId=7", teacher)["items"]
    require(len(roster) == 1 and roster[0]["studentId"] == person["id"],
            "Expected the same synthetic student from the ordinary course roster fallback.")
    print("PASS native teacher contact fallback contracts: own course array and basic roster")


def persisted(mysql, seen, score=88, attempts=1):
    # Numeric identifiers are produced by the observed normal fixture calls, not SQL input from a user.
    sub, gr, file = (int(seen[key]) for key in ("submission", "grade", "file"))
    expected = {
        "SELECT COUNT(*) FROM submissions WHERE assignment_id=1058 AND student_id=2001": "1",
        "SELECT COUNT(*) FROM grades WHERE assignment_id=1058 AND student_id=2001": "1",
        f"SELECT COUNT(*) FROM submissions WHERE id={sub} AND assignment_id=1058 AND student_id=2001 AND status='graded' AND submission_count={attempts}": "1",
        f"SELECT COUNT(*) FROM grades WHERE id={gr} AND submission_id={sub} AND grader_id=9 AND assignment_id=1058 AND student_id=2001 AND status='published' AND score={score}": "1",
        f"SELECT COUNT(*) FROM file_records WHERE id={file} AND uploader_id=2001 AND related_id={sub} AND related_type='submission'": "1",
    }
    for sql, count in expected.items():
        require(mysql.sql(sql.encode()) == count, "Persisted classroom record did not match HTTP result.")
    print("PASS database readback: one synthetic graded submission, published score and attachment row")



def attachment_manifest(folder):
    entries = list(folder.rglob("*"))
    require(all(not p.is_symlink() and (p.is_file() or p.is_dir()) for p in entries),
            "Unexpected file type in disposable attachment directory.")
    summary = {p.relative_to(folder).as_posix(): digest(p) for p in entries if p.is_file()}
    require(summary, "No synthetic attachment at backup time.")
    return summary


def after_restore(java, root, env, cfg, image, source, observed, table_count, older=None, revision=False, browser=None, browser_course=False, materials=None, report=False, admin_baseline=None, teacher_baseline=None, teacher_selection=False):
    # Reached only after the source app exits; there are no concurrent writes.
    began = time.monotonic()
    before = source.sql(b"SELECT @@server_uuid;")
    dump = source.dump()
    snapshot = root / "snapshot"
    snapshot.mkdir()
    sql = snapshot / "fixture.sql"
    sql.write_bytes(dump)
    sql_sha = digest(sql)
    active = root / "uploads"
    files = attachment_manifest(active)
    shutil.copytree(active, snapshot / "uploads")
    require(attachment_manifest(snapshot / "uploads") == files, "Backup attachment bytes changed.")
    source.close()
    stale = root / "old-uploads"
    active.rename(stale)
    require(not active.exists(), "Original attachment directory still on the live path.")
    del dump
    print("PASS cold backup: owned source stopped, SQL dump and attachment hashes recorded")

    restore_root = root / "restore-db"
    restore_root.mkdir()
    target = DisposableMySql(restore_root, image)
    try:
        port = target.create()
        wait_empty(target)
        after = target.sql(b"SELECT @@server_uuid;")
        require(re.fullmatch(r"[0-9a-f-]{36}", before) and re.fullmatch(r"[0-9a-f-]{36}", after)
                and before != after, "Restore target is not an independent MySQL server.")
        require(digest(sql) == sql_sha, "Synthetic dump changed between backup and restore.")
        target.sql(sql.read_bytes(), timeout=90)
        actual = target.sql(
            f"SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='{DB}';".encode()
        )
        require(actual == str(table_count), "Restored database did not contain the same tables.")
        shutil.copytree(snapshot / "uploads", active)
        require(attachment_manifest(active) == files, "Restored attachment bytes differ.")
        restored_env = database_environment(env, port, target.app_pass)
        with application(java, [*cfg], restored_env, root) as app_port:
            verify_restored(app_port, observed)
            persisted(target, observed)
            if materials:
                lesson_materials.verify(app_port, materials)
                lesson_materials.persisted(target, materials)
        print(f"PASS disposable MySQL cold restore in {time.monotonic() - began:.1f}s including bootstrap")
        if older is not None:
            # Select the old binary only. Keep the same restored database, bytes and
            # initialization-disabled options, but issue fresh credentials per app.
            previous_cfg = list(cfg)
            jar_option = previous_cfg.index("-jar")
            previous_cfg[jar_option + 1] = str(older)
            for label, options in (("older rollback", previous_cfg), ("current restart", cfg)):
                print(f"Checking {label} on the same restored synthetic dataset")
                fresh_env = database_environment(env, port, target.app_pass)
                with application(java, options, fresh_env, root) as app_port:
                    verify_restored(app_port, observed)
                    persisted(target, observed)
                    if materials:
                        lesson_materials.verify(app_port, materials)
                        lesson_materials.persisted(target, materials)
                require(attachment_manifest(active) == files, "Persisted synthetic attachment bytes changed.")
                print(f"PASS {label}: preserved submission, grade, feedback and attachment")
        if revision:
            with application(java, cfg, database_environment(env, port, target.app_pass), root) as app_port:
                revised = verify_revision(app_port, observed)
                persisted(target, revised, score=89, attempts=2)
        if browser:
            if browser_course:
                target.sql(b"""
                  INSERT INTO courses(id,title,teacher_id,status,enrollment_count,difficulty)
                  VALUES (8,'Synthetic browser course',9,'published',0,'advanced');
                  INSERT INTO lessons(id,course_id,title,order_index,weight)
                  VALUES (8101,8,'Synthetic browser lesson one',1,1),
                         (8102,8,'Synthetic browser lesson two',2,1);
                """)
            with application(java, cfg, database_environment(env, port, target.app_pass), root) as app_port:
                revised = browser_revision(browser, app_port, observed, root, browser_course, materials)
                persisted(target, revised, score=89, attempts=2)
                if report:
                    # Keep the grading flow's original roster; expand only for the separate report UI.
                    course_report.add_pagination_roster(target)
                    run_browser(browser, app_port, revised, root, ["--report-only"], 150)
                    course_report.verify(app_port, target, 89, roster_size=11)
                    run_browser(browser, app_port, revised, root, ["--chat-only"], 150)
                    require(target.sql(b"""SELECT COUNT(*) FROM notifications WHERE
                        sender_id=9 AND user_id=2001 AND type='message' AND deleted=FALSE
                        AND content='Fixture: classroom chat still works from the single drawer.';""") == "1",
                        "Expected exactly one durable teacher-to-student message.")
                    print("PASS exactly one intended chat message row in restored MySQL.")
                    # Allow two previously seeded novice fixture students to log in.
                    target.sql(b"""UPDATE users u JOIN users s ON s.id=2001
                        SET u.password=s.password,u.email_verified=TRUE WHERE u.id IN (2002,2003);""")
                    run_browser(browser, app_port, revised, root, ["--reminder-only"], 150)
                    reminders = target.sql("""SELECT user_id,is_read FROM notifications
                        WHERE sender_id=9 AND type='assignment' AND related_type='assignment'
                        AND related_id=1058 AND title='作业提醒' AND deleted=FALSE
                        ORDER BY user_id;""".encode()).splitlines()
                    require(reminders == ["2002\t1", *[f"{i}\t0" for i in range(2003, 2012)]],
                            "Reminder recipients or their independent native read states differ.")
                    print("PASS native reminder recipients: ten unsubmitted students, only the reader marked read.")
                    # Separate fixtures: completed enrollment contributes to the roster navigation total;
                    # dropped and soft-deleted rows do not. Preserve the independent active-enrollment KPI.
                    target.sql(b"""INSERT INTO courses(id,title,teacher_id,status)
                        VALUES (18,'Overview count fixture',9,'published'),(19,'Empty overview fixture',9,'published');
                        INSERT INTO users(id,username,email,password,role,status,deleted)
                        VALUES (2012,'overview_deleted','overview-deleted@example.test','unused','student','active',TRUE);
                        INSERT INTO enrollments(course_id,student_id,status)
                        VALUES (18,2001,'active'),(18,2002,'completed'),(18,2003,'completed'),
                               (18,2004,'dropped'),(18,2012,'active');""")
                    if admin_baseline:
                        run_browser((admin_baseline, *browser[1:]), app_port, revised,
                                    root, ["--admin-overview-only", "--admin-roster-baseline"], 150)
                    run_browser(browser, app_port, revised, root, ["--admin-overview-only"], 150)
                    if admin_baseline:
                        old_admin = run_browser((admin_baseline, *browser[1:]), app_port, revised,
                                                root, ["--admin-roster-only", "--admin-roster-baseline"], 150)
                    current_admin = run_browser(browser, app_port, revised, root, ["--admin-roster-only"], 150)
                    if admin_baseline:
                        def signature(output):
                            hashes = re.findall(r"(?m)^ADMIN_ROSTER_RESPONSE=([a-f0-9]{64})$", output)
                            require(len(hashes) == 1, "Missing distinct administrator roster response digest.")
                            return hashes[0]
                        require(signature(old_admin) == signature(current_admin),
                                "Normal administrator roster response changed across identical data.")
                        print("PASS old/new administrator browser first loads each use one request with identical responses; only new keeps latest search under reversed response order.")
                    if teacher_baseline:
                        run_browser((teacher_baseline, *browser[1:]), app_port, revised,
                                    root, ["--teacher-course-switch", "--teacher-switch-baseline"], 125)
                        run_browser(browser, app_port, revised, root, ["--teacher-course-switch"], 125)
                    run_browser(browser, app_port, revised, root, ["--analytics-ranking-switch"], 125)
                    course_report.verify(app_port, target, 89, roster_size=11)
                    dashboard_radar.read_radar(app_port, 0)
                    print("PASS administrator radar uses the already restored classroom dataset")
                    if teacher_selection:
                        target.sql(Path(__file__).with_name("teacher_selection_seed.sql").read_bytes())
                        run_browser(browser, app_port, revised, root, ["--analytics-student-scope"], 125)
                        run_browser(browser, app_port, revised, root, ["--analytics-compare-assignments"], 125)
                        run_browser(browser, app_port, revised, root, ["--analytics-export-context"], 125)
                if browser_course:
                    require(target.sql(b"""SELECT
                      (SELECT COUNT(*) FROM enrollments WHERE course_id=8 AND status='active'),
                      (SELECT enrollment_count FROM courses WHERE id=8),
                      (SELECT COUNT(*) FROM lesson_progress WHERE student_id=2001 AND lesson_id=8101
                        AND progress=0 AND completed=0 AND completed_at IS NULL);""") == "0\t0\t1",
                        "Browser withdrawal and retained manual progress record differ from fixture expectations.")
                    print("PASS native course withdrawal and cleared progress row match browser.")
                if report:
                    verify_own_course_lesson_activity(app_port, target)
    finally:
        target.close()


def database_environment(env, port, password):
    return {**env, "JWT_SECRET": secrets.token_hex(48),
            "SPRING_DATASOURCE_URL": (f"jdbc:mysql://127.0.0.1:{port}/{DB}"
                                      "?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=Asia/Hong_Kong"),
            "SPRING_DATASOURCE_USERNAME": "stucore_fixture",
            "SPRING_DATASOURCE_PASSWORD": password}

def distinct_implementation(candidate, older):
    # A build timestamp, pom or schema-only change is not rollback evidence.
    entry = PREFIX + "com/noncore/assessment/service/impl/AssignmentServiceImpl.class"
    with zipfile.ZipFile(candidate) as current, zipfile.ZipFile(older) as previous:
        require(current.namelist().count(entry) == previous.namelist().count(entry) == 1,
                "Both versions must include the assignment implementation.")
        require(current.read(entry) != previous.read(entry),
                "Earlier candidate must differ in assignment implementation bytecode.")


def run_browser(browser, port, original, root, options, timeout):
    dist, executable, driver = browser
    node = shutil.which("node")
    require(node is not None, "Node.js is required for the browser fixture.")
    cmd = [node, str(ROOT / "browser-journey.cjs"), str(dist), str(port), str(executable),
           str(driver), str(original["submission"]), str(original["grade"]), *options]
    call = subprocess.run(cmd, cwd=root, env=clean_environment(root), capture_output=True,
                          text=True, timeout=timeout, check=False)
    print(call.stdout, end="")
    if call.returncode:
        print(call.stderr[-5000:], file=sys.stderr, end="")
        raise CheckError("Chromium classroom or course reporting journey did not pass.")
    return call.stdout


def browser_revision(browser, port, original, root, browser_course=False, materials=None):
    options = ["--course-card"] if browser_course else []
    if materials:
        options.extend(("--lesson-materials", str(materials["pdf"]), str(materials["text"])))
    output = run_browser(browser, port, original, root, options,
                         240 if browser_course or materials else 180)
    files = re.findall(r"(?m)^BROWSER_FILE_ID=([1-9][0-9]*)$", output)
    require(len(files) == 1 and int(files[0]) != original["file"],
            "Browser did not report a distinct second attachment.")
    return {**original, "file": int(files[0])}


def execute(args):
    require(bool(args.rollback_jar) == bool(args.rollback_sha256),
            "Specify both the rollback JAR and its expected SHA-256.")
    require(not args.rollback_jar or (args.verify_restore and args.mysql_image),
            "Rollback needs the explicit disposable MySQL restore option.")
    require(not args.verify_revision or (args.verify_restore and args.mysql_image),
            "Revision needs the explicit disposable MySQL restore option.")
    browser = (args.browser_dist, args.browser_chrome, args.browser_driver)
    require(not any(browser) or (all(browser) and args.verify_restore and args.mysql_image
                                 and not args.verify_revision),
            "Browser needs all three paths and isolated restore; it replaces the HTTP revision.")
    browser = tuple(p.resolve(strict=True) for p in browser) if all(browser) else None
    require(not args.browser_course_progress or browser,
            "Course card verification needs the isolated browser restore options.")
    require(not args.verify_lesson_materials or (args.verify_restore and args.mysql_image),
            "Lesson materials verification needs the owned MySQL restore options.")
    require(not args.verify_student_course_memberships or args.mysql_image,
            "Student course membership verification requires the disposable MySQL option.")
    require(not args.verify_course_report or browser,
            "Course report needs the native before/after browser restore fixture.")
    require(not args.verify_teacher_selection or (browser and args.verify_course_report),
            "Teacher selection checks need the owned course report browser fixture.")
    require(not args.browser_admin_baseline_dist or (browser and args.verify_course_report),
            "Administrator A/B needs the complete course report browser fixture.")
    admin_baseline = (args.browser_admin_baseline_dist.resolve(strict=True)
                      if args.browser_admin_baseline_dist else None)
    if admin_baseline is not None:
        require(admin_baseline != browser[0], "Use different baseline and candidate frontend directories.")
    require(not args.browser_teacher_baseline_dist or (browser and args.verify_course_report),
            "Teacher A/B needs the complete course report browser fixture.")
    teacher_baseline = (args.browser_teacher_baseline_dist.resolve(strict=True)
                        if args.browser_teacher_baseline_dist else None)
    if teacher_baseline is not None:
        require(teacher_baseline != browser[0], "Use different teacher baseline and candidate directories.")
    require(not args.verify_student_course_page_order or (args.verify_course_report and browser and args.mysql_image),
            "Student page order needs a fresh browser classroom and disposable MySQL.")
    require(not args.verify_student_progress_batch or
            (args.verify_course_report and args.rollback_jar and browser and args.mysql_image),
            "Paired progress sync needs a fresh browser classroom, disposable MySQL and a verified scalar baseline JAR.")
    candidate = args.jar.resolve(strict=True)
    if args.mysql_image is None:
        require(not args.verify_restore, "Restore needs the explicit disposable local MySQL option.")
        preflight(candidate, args.expected_sha256)
        print("PREFLIGHT ONLY: no Docker, JDBC, MySQL, or app requests executed")
        return
    require(__debug__, "Don't run acceptance with python -O; classroom checks need asserts enabled.")
    java = shutil.which(args.java)
    require(java is not None, "JDK 17 java not found.")
    with tempfile.TemporaryDirectory(prefix="stucore-full-mysql-") as raw:
        root = Path(raw)
        pinned = root / "candidate.jar"
        shutil.copyfile(candidate, pinned)
        schema, table_count = preflight(pinned, args.expected_sha256)
        older = None
        if args.rollback_jar:
            older = root / "earlier.jar"
            shutil.copyfile(args.rollback_jar.resolve(strict=True), older)
            preflight(older, args.rollback_sha256)
            distinct_implementation(pinned, older)
        env = clean_environment(root)
        version = subprocess.run([java, "-version"], env=env, capture_output=True, text=True, timeout=15, check=False)
        require(version.returncode == 0 and re.search(r'version "17[."]', version.stderr),
                "Use the same JDK 17 major version as the application baseline.")
        mysql = DisposableMySql(root, args.mysql_image)
        try:
            port = mysql.create()
            initialize(mysql, schema, table_count)
            if args.verify_lesson_materials:
                mysql.sql(b"""INSERT INTO lessons(id,course_id,title,order_index,weight)
                    VALUES (7001,7,'Synthetic lesson materials',1,1);""")
            materials = None
            if args.verify_course_report:
                course_report.seed(mysql)
            temp, cfg = app_options(root)
            app_env = database_environment(env, port, mysql.app_pass)
            cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                    "--spring.datasource.hikari.connection-timeout=5000"]
            java_args = [f"-Djava.io.tmpdir={temp}", "-jar", str(pinned), *cfg]
            with application(java, java_args, app_env, root) as app_port:
                dashboard_radar.verify_empty(app_port)
                verify_student_latest_access(app_port, mysql)
                verify_student_profile_rank(app_port, 0)
                if args.verify_student_course_memberships:
                    import student_course_memberships
                    student_course_memberships.verify(app_port, mysql)
                verify_teacher_contacts(app_port, course_report.NAME if args.verify_course_report else "fixturestudent")
                seen = classroom(app_port)
                persisted(mysql, seen)
                verify_student_profile_rank(app_port, 88)
                verify_student_submission_activity(app_port)
                if args.verify_course_report:
                    course_report.verify(app_port, mysql, 88)
                if args.verify_lesson_materials:
                    materials = lesson_materials.create(app_port)
                    lesson_materials.verify(app_port, materials)
                    lesson_materials.persisted(mysql, materials)
            if args.verify_restore:
                after_restore(java, root, env, java_args, args.mysql_image, mysql, seen, table_count, older, args.verify_revision,
                              browser, args.browser_course_progress, materials, args.verify_course_report, admin_baseline, teacher_baseline,
                              teacher_selection=args.verify_teacher_selection)
        finally:
            mysql.close()
        if browser and args.verify_course_report:
            # New owned fixture, separate from the classroom and recovery datasets.
            radar_root = root / "radar"
            radar_root.mkdir()
            radar_mysql = DisposableMySql(radar_root, args.mysql_image)
            try:
                radar_port = radar_mysql.create()
                initialize(radar_mysql, schema, table_count)
                radar_temp, radar_cfg = app_options(radar_root)
                radar_env = database_environment(clean_environment(radar_root), radar_port, radar_mysql.app_pass)
                radar_cfg += ["--spring.sql.init.mode=never",
                              "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                              "--spring.datasource.hikari.connection-timeout=5000"]
                radar_launch = [f"-Djava.io.tmpdir={radar_temp}", "-jar", str(pinned), *radar_cfg]
                with application(java, radar_launch, radar_env, radar_root) as app_port:
                    dashboard_radar.verify_empty(app_port)
                    dashboard_radar.seed_history(radar_mysql)
                    dashboard_radar.verify_history(app_port)
                    run_browser(browser, app_port, {"submission": 1, "grade": 1},
                                radar_root, ["--admin-radar-only"], 150)
                    verify_student_analysis_course_batch(app_port, radar_mysql)
                    verify_admin_teacher_counts(app_port, radar_mysql)
                    verify_student_watch_hours(app_port, radar_mysql)
                    verify_teacher_profile_rank(app_port, radar_mysql)
                    verify_community_export_tags(app_port, radar_mysql)
                    verify_csv_optional_filters(app_port, radar_mysql)
                    verify_course_students_export(app_port, radar_mysql)
                    verify_conversation_index_export(app_port, radar_mysql)
                    verify_voice_index_export(app_port, radar_mysql)
                    verify_voice_session_metadata(app_port, radar_mysql)
                    verify_course_lesson_notes_exports(app_port, radar_mysql)
                    verify_student_course_catalog(app_port, radar_mysql)
                    if args.verify_student_course_page_order:
                        import student_course_page_order
                        student_course_page_order.verify(app_port, radar_mysql)
                    if args.verify_student_progress_batch:
                        import student_progress_batch
                        student_progress_batch.seed(radar_mysql)
                        student_progress_batch.observe(app_port, radar_mysql, grouped=True)
                if args.verify_student_progress_batch:
                    # Separate application processes, same isolated fixture, same normal list entry point.
                    scalar_launch = [f"-Djava.io.tmpdir={radar_temp}", "-jar", str(older), *radar_cfg]
                    with application(java, scalar_launch, radar_env, radar_root) as scalar_port:
                        student_progress_batch.observe(scalar_port, radar_mysql, grouped=False)
                    print("PASS paired progress sync: 201 -> 3 completion reads; 201 writes and scopes unchanged")
            finally:
                radar_mysql.close()
        print("PASS complete candidate on disposable MySQL; no deployment or production gate approval")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("jar", type=Path, help="Complete candidate's packaged Boot JAR")
    parser.add_argument("--expected-sha256", required=True, help="SHA-256 of the pinned build")
    parser.add_argument("--mysql-image", help="Opt in to launch a disposable local container by exact local image ID")
    parser.add_argument("--verify-restore", action="store_true", help="Stop the fixture app, back up and restore into another disposable MySQL instance")
    parser.add_argument("--browser-course-progress", action="store_true")
    parser.add_argument("--verify-lesson-materials", action="store_true",
                        help="Upload teacher materials, read as enrolled student, and verify after restore")
    parser.add_argument("--verify-student-course-page-order", action="store_true",
                        help="Verify tied enrollment dates across normal student course pages")
    parser.add_argument("--verify-student-progress-batch", action="store_true",
                        help="Compare scoped student progress sync against the pinned scalar baseline")
    parser.add_argument("--verify-course-report", action="store_true",
                        help="Compare normal teacher CSV, list and DB after original/revised publishes")
    parser.add_argument("--verify-student-course-memberships", action="store_true",
                        help="Trace the teacher profile, activity, alerts and courses reads on the fresh synthetic classroom")
    parser.add_argument("--verify-teacher-selection", action="store_true",
                        help="Check course/student selection and delayed assignment options in the restored browser fixture")
    parser.add_argument("--browser-dist", type=Path)
    parser.add_argument("--browser-admin-baseline-dist", type=Path)
    parser.add_argument("--browser-teacher-baseline-dist", type=Path)
    parser.add_argument("--browser-chrome", type=Path)
    parser.add_argument("--browser-driver", type=Path, help="Verified playwright-core module directory")
    parser.add_argument("--verify-revision", action="store_true",
                        help="Return, resubmit and grade the restored fixture only in the latest JAR")
    parser.add_argument("--rollback-jar", type=Path, help="Earlier complete JAR; its DDL is never imported")
    parser.add_argument("--rollback-sha256", help="Expected SHA-256 of the earlier JAR")
    parser.add_argument("--java", default="java", help="Java 17 executable, if not on PATH")
    args = parser.parse_args()
    # SIGTERM from an outer budget must run the same scoped finally blocks.
    def stop(_signum, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    try:
        execute(args)
    except (CheckError, OSError, ValueError, subprocess.TimeoutExpired, zipfile.BadZipFile, AssertionError) as error:
        print(f"NOT PASSED: {error}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("ABORTED: no acceptance result", file=sys.stderr)
        return 130
    return 0


if __name__ == "__main__":
    sys.exit(main())
