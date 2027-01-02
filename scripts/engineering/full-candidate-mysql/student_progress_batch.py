"""Paired progress sync via the signed-in course page, on the disposable MySQL only."""
from decimal import Decimal
import re

import journey
import profile_report_selects as profiler


STUDENT = 86100
COURSES = list(range(86200, 86401))
SENTINEL = "2001-01-01 00:00:00"


def seed(db):
    db.sql(f"""
        INSERT INTO users(id,username,email,password,role,status,email_verified)
        SELECT {STUDENT},'progress_batch_fixture','progress-batch@example.test',password,'student','active',TRUE
        FROM users WHERE id=2001;
        INSERT INTO courses(id,title,teacher_id,status,deleted) VALUES
        {','.join(f"({i},'Progress batch {i}',9,'published',0)" for i in COURSES)},
        (86401,'Dropped fixture',9,'published',0),(86402,'Deleted fixture',9,'published',1);
        INSERT INTO enrollments(course_id,student_id,status,enrolled_at) VALUES
        {','.join(f"({i},{STUDENT},'{('completed' if n % 3 == 0 else 'active')}',"
                  f"DATE_ADD('2020-01-01', INTERVAL {n} DAY))" for n, i in enumerate(COURSES))},
        (86401,{STUDENT},'dropped','2019-01-02'),(86402,{STUDENT},'active','2019-01-01'),
        (86200,2001,'active','2018-01-01');
        INSERT INTO lessons(id,course_id,title,order_index,deleted) VALUES
        (86500,86200,'Complete',1,1),(86501,86200,'Incomplete',2,0),
        (86502,86201,'Submitted',1,0),(86503,86202,'Not eligible for credit',1,0),
        (86504,86400,'Graded',1,0),(86505,86203,'Other student only',1,0),
        (86506,86204,'One of three',1,0),(86507,86204,'Second',2,0),(86508,86204,'Third',3,0);
        INSERT INTO lesson_progress(student_id,lesson_id,course_id,completed) VALUES
        ({STUDENT},86500,86201,1),({STUDENT},86501,86200,0),({STUDENT},86502,86201,NULL),
        ({STUDENT},86503,86202,0),({STUDENT},86504,86400,0),(2001,86505,86203,1),
        ({STUDENT},86506,86204,1),({STUDENT},86507,86204,0),({STUDENT},86508,86204,0);
        INSERT INTO assignments(id,course_id,teacher_id,title,assignment_type,deleted,lesson_id) VALUES
        (86600,86201,9,'Bound','course_bound',0,86502),
        (86601,86202,9,'Deleted bound','course_bound',1,86503),
        (86602,86202,9,'Standalone','normal',0,86503),
        (86603,86202,9,'Only draft for this student','course_bound',0,86503),
        (86604,86400,9,'Graded','course_bound',0,86504),
        (86605,86201,9,'Another valid bound submission, same lesson','course_bound',0,86502);
        INSERT INTO submissions(assignment_id,student_id,status) VALUES
        (86600,{STUDENT},'submitted'),(86601,{STUDENT},'graded'),(86602,{STUDENT},'submitted'),
        (86603,{STUDENT},'draft'),(86603,2001,'graded'),(86604,{STUDENT},'graded'),(86605,{STUDENT},'graded');
    """.encode())


def reset_enrollments(db):
    # Only rows from this fixture; distinguish refreshed and untouched timestamps.
    db.sql(f"""UPDATE enrollments SET progress=17,last_access_time='{SENTINEL}',updated_at='{SENTINEL}'
               WHERE student_id={STUDENT} OR (course_id=86200 AND student_id=2001)""".encode())


def counters(db):
    raw = profiler.observe_sql(db, "SHOW GLOBAL STATUS WHERE Variable_name IN ('Com_select','Com_update');")
    return dict((k, int(v)) for k, v in (line.split("\t") for line in raw.splitlines()))


def verify_rows(db):
    rows = db.sql(f"""SELECT student_id,course_id,progress,last_access_time>'{SENTINEL}',updated_at>'{SENTINEL}'
                      FROM enrollments WHERE student_id={STUDENT} OR (course_id=86200 AND student_id=2001)
                      ORDER BY student_id,course_id""".encode()).splitlines()
    observed = [(int(s), int(c), Decimal(p), int(a), int(u)) for s,c,p,a,u in (row.split("\t") for row in rows)]
    expected = [(2001, 86200, 17, 0, 0)]
    rates = {86200: 50, 86201: 100, 86204: Decimal("33.33"), 86400: 100}
    expected += [(STUDENT, c, rates.get(c, 0), 1, 1) for c in COURSES]
    expected += [(STUDENT, 86401, 17, 0, 0), (STUDENT, 86402, 17, 0, 0)]
    assert observed == expected, "Scoped progress values or timestamp refreshes differ."


def observe(port, db, *, grouped):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    token = journey.login("progress_batch_fixture", STUDENT, "student")
    reset_enrollments(db)
    profile = profiler.snapshot(db)
    prior = counters(db)
    # Filter the actual returned list to one row: the existing sync still covers all 201 enrolled courses.
    page = journey.api("/students/my-courses/paged?page=1&size=12&q=Progress%20batch%2086200", token)
    after = counters(db)
    shapes = profiler.difference(profile, profiler.snapshot(db))
    rates = [(sql.lower().replace('`', ''), delta[0]) for sql, delta in shapes.values()
             if re.search(r'\bcompletion_rate\b', sql, re.I) and re.search(r'\blesson_progress\b', sql, re.I)]
    assert rates and all(("group by" in sql) == grouped for sql, _ in rates), ("completion group shape", rates)
    reads = sum(n for _, n in rates)
    assert reads == (3 if grouped else 201), ("completion statements", reads)
    assert after['Com_update'] - prior['Com_update'] == 201, "Every eligible enrollment must still be updated."
    assert (page['page'],page['size'],page['total'],page['totalPages']) == (1,12,1,1)
    assert [(int(r['id']), r['title'], r['progress']) for r in page['items']] == [(86200,'Progress batch 86200',50)]
    verify_rows(db)
    print(f"PASS native student progress: {'grouped' if grouped else 'scalar'} rate SELECTs={reads},"
          f" enrollment UPDATEs=201, total SELECTs={after['Com_select']-prior['Com_select']};"
          " one visible course, 201 stored percentages and timestamps, zero out-of-scope changes.")
