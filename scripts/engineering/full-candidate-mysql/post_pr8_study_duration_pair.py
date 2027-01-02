#!/usr/bin/env python3
"""Pin two packaged apps and compare only seconds-to-whole-minutes on normal student/teacher reads.

Two owned disposable MySQL instances; loopback HTTP; synthetic accounts only.
The teacher's weekly duration preserves the existing all-course scope, while
recent lesson details are restricted to courses shared with the requesting teacher.
"""
import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import shutil
import signal
import tempfile

import check
import journey


def seed(db, reference):
    at = lambda offset: (reference - offset).strftime("%Y-%m-%d %H:%M:%S")
    older = at(timedelta(days=9))
    own = at(timedelta(hours=2))
    other = at(timedelta(hours=1))
    visit = at(timedelta(minutes=20))
    db.sql(f"""
        INSERT INTO users(id,username,email,password,role,status,email_verified)
          SELECT 10,'durationteacher2','durationteacher2@example.test',password,'teacher','active',TRUE
            FROM users WHERE id=9;
        INSERT INTO users(id,username,email,password,role,status,email_verified)
          SELECT 2002,'durationempty','durationempty@example.test',password,'student','active',TRUE FROM users WHERE id=2001;
        INSERT INTO users(id,username,email,password,role,status,email_verified)
          SELECT 2003,'durationnull','durationnull@example.test',password,'student','active',TRUE FROM users WHERE id=2001;
        INSERT INTO users(id,username,email,password,role,status,email_verified)
          SELECT 2004,'durationshort','durationshort@example.test',password,'student','active',TRUE FROM users WHERE id=2001;
        INSERT INTO courses(id,title,teacher_id,status) VALUES(8,'Synthetic separate course',10,'published');
        INSERT INTO enrollments(course_id,student_id,status,last_access_time) VALUES
          (8,2001,'active','{visit}'),(7,2002,'active',NULL),(7,2003,'active',NULL),(7,2004,'active',NULL);
        UPDATE enrollments SET last_access_time='{visit}' WHERE student_id=2001 AND course_id=7;
        INSERT INTO lessons(id,course_id,title,order_index,weight) VALUES
          (96701,7,'Synthetic older lesson',1,1),
          (96702,7,'Synthetic recent own lesson',2,1),
          (96703,8,'Synthetic most recent other lesson',1,1);
        INSERT INTO lesson_progress(student_id,lesson_id,course_id,progress,completed,watch_time,updated_at,last_studied_at,created_at) VALUES
          (2001,96701,7,35,FALSE,3538,'{older}','{older}','{older}'),
          (2001,96702,7,65,FALSE,61,'{own}','{own}','{own}'),
          (2001,96703,8,75,FALSE,3538,'{other}','{other}','{other}'),
          (2003,96702,7,80,FALSE,NULL,'{own}','{own}','{own}'),
          (2004,96702,7,10,FALSE,59,'{own}','{own}','{own}');
    """.encode())
    raw = db.sql(b"""SELECT student_id,course_id,COALESCE(SUM(watch_time),0),
      COALESCE(SUM(CASE WHEN updated_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
        THEN watch_time ELSE 0 END),0)
      FROM lesson_progress GROUP BY student_id,course_id ORDER BY student_id,course_id;""")
    assert [tuple(map(int, row.split("\t"))) for row in raw.splitlines()] == [
        (2001, 7, 3599, 61), (2001, 8, 3538, 3538), (2003, 7, 0, 0), (2004, 7, 59, 59)
    ], "Fixture does not represent intended native second totals."


def observe(port, db, minutes):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    own_teacher = journey.login("fixtureteacher", 9, "teacher")
    other_teacher = journey.login("durationteacher2", 10, "teacher")
    # Remainder is discarded after summing raw seconds, not per lesson.
    convert = (lambda s: s // 60) if minutes else (lambda s: s)
    snapshots, durations = [], []
    cases = (
        (2001, "fixturestudent", 3599, 3599, 50, "Synthetic most recent other lesson", [96702]),
        (2002, "durationempty", 0, 0, 0, "", []),
        (2003, "durationnull", 0, 0, 80, "Synthetic recent own lesson", [96702]),
        (2004, "durationshort", 59, 59, 10, "Synthetic recent own lesson", [96702]),
    )

    def progress(token, course, total, weekly, expected_progress, title):
        payload = journey.api(f"/students/courses/{course}/progress", token)
        assert payload["courseId"] == course and float(payload["progress"]) == expected_progress
        assert (payload.get("lastStudiedLessonTitle") or "") == title
        keys = ("totalStudyMinutes", "weeklyStudyMinutes")
        measured = tuple(payload[key] for key in keys)
        assert measured == (convert(total), convert(weekly)), (course, measured)
        durations.append(measured)
        snapshots.append({k:v for k,v in payload.items() if k not in keys})

    def activity(token, student, weekly, recent_ids):
        payload = journey.api(f"/teachers/students/{student}/activity?days=7&limit=20", token)
        measured = payload["weeklyStudyMinutes"]
        assert measured == convert(weekly), (student, measured)
        assert [lesson["lessonId"] for lesson in payload["recentLessons"]] == recent_ids
        event_lessons = [event for event in payload["recentEvents"] if event["eventType"] == "lesson"]
        assert len(event_lessons) == len(recent_ids)
        expected_course = 8 if token == other_teacher else 7
        assert all(event["courseId"] == expected_course for event in event_lessons)
        durations.append((measured,))
        snapshots.append({k:v for k,v in payload.items() if k != "weeklyStudyMinutes"})

    for student, username, total, weekly, overall, title, recent_ids in cases:
        token = journey.login(username, student, "student")
        progress(token, 7, total, weekly, overall, title)
        activity(own_teacher, student, weekly, recent_ids)
        if student == 2001:
            progress(token, 8, 3538, weekly, 75, title)
            activity(other_teacher, student, weekly, [96703])

    # These report GETs must not rewrite stored seconds.
    assert db.sql(b"SELECT COALESCE(SUM(watch_time),0),COUNT(*) FROM lesson_progress;") == "7196\t5"
    digest = hashlib.sha256(json.dumps(snapshots, ensure_ascii=False, sort_keys=True,
                                      separators=(",",":")).encode()).hexdigest()
    print(f"PASS {'candidate' if minutes else 'baseline'} 10 normal scoped report GETs; values={durations}; metadata={digest}")
    return snapshots, durations


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for flag in ("baseline", "candidate"):
        parser.add_argument("--" + flag, type=Path, required=True)
        parser.add_argument("--" + flag + "-sha", required=True)
    parser.add_argument("--image", required=True)
    parser.add_argument("--java", required=True)
    args = parser.parse_args()
    check.require(__debug__ and args.baseline_sha != args.candidate_sha, "Distinct artifacts and assertions required.")
    # The identical timestamp anchors keep event/date payloads bit-exact across
    # owned databases while ensuring recent/old rows do not cross the week boundary.
    reference = datetime.now(timezone.utc).replace(microsecond=0)
    results = []
    with tempfile.TemporaryDirectory(prefix="stucore-post-pr8-duration-") as tmp:
        root = Path(tmp)
        baseline, candidate = root / "baseline.jar", root / "candidate.jar"
        shutil.copyfile(args.baseline.resolve(strict=True), baseline)
        shutil.copyfile(args.candidate.resolve(strict=True), candidate)
        old_schema, old_count = check.preflight(baseline, args.baseline_sha)
        new_schema, new_count = check.preflight(candidate, args.candidate_sha)
        check.require(old_schema == new_schema and old_count == new_count == 46,
                      "Expected identical, complete 46-table native schema.")
        for name, jar, minutes in (("baseline", baseline, False), ("candidate", candidate, True)):
            fixture = root / name
            fixture.mkdir()
            db = check.DisposableMySql(fixture, args.image)
            try:
                port = db.create()
                check.initialize(db, new_schema, new_count)
                seed(db, reference)
                java_tmp, cfg = check.app_options(fixture)
                cfg += ["--spring.sql.init.mode=never",
                        "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                        "--spring.datasource.hikari.connection-timeout=5000",
                        "--ai.providers.qwen.base-url=http://127.0.0.1:1",
                        "--ai.providers.qwen.api-key=", "--ai.voice.app-id="]
                env = check.database_environment(check.clean_environment(fixture), port, db.app_pass)
                with check.application(args.java, [f"-Djava.io.tmpdir={java_tmp}", "-jar", str(jar), *cfg],
                                       env, fixture) as app_port:
                    results.append(observe(app_port, db, minutes))
            finally:
                db.close()
    assert results[0][0] == results[1][0], "Non-duration response fields changed."
    assert any(v != w for v, w in zip(results[0][1], results[1][1]))
    print("PASS paired study duration: only target duration fields converted; total/weekly/empty/NULL/short, teacher scope and all metadata preserved")


if __name__ == "__main__":
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
