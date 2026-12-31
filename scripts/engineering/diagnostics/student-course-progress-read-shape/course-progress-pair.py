#!/usr/bin/env python3
"""Compare ordinary student reads on two exact disposable app/database instances."""
import argparse
from datetime import datetime, timezone, timedelta
import hashlib
import json
from pathlib import Path
import re
import signal
import subprocess
import tempfile

import check
import journey
from post_pr8_study_duration_pair import seed

SUMMARY = {
    "baseline": ["calculateCourseOverallProgress", "calculateTotalStudyTime", "calculateWeeklyStudyTime", "selectRecentStudiedLessons"],
    "candidate": ["calculateCourseOverallProgress", "selectCourseProgressWatchTime", "selectRecentStudiedLessons"],
}
PERCENT = ["calculateCourseOverallProgress"]


def seed_population(db, reference):
    # Extra independent learner: 100 own-course + 101 other-course progress rows.
    # 50 + 51 recent rows, 50 + 50 old rows, deterministic all 61 seconds.
    # No tie on newest studied timestamp, so no implicit sort refinement.
    db.sql(b"""INSERT INTO users(id,username,email,password,role,status,email_verified)
          SELECT 2005,'progresslarge','progresslarge@example.test',password,'student','active',TRUE FROM users WHERE id=2001;
          INSERT INTO enrollments(course_id,student_id,status) VALUES (7,2005,'active'),(8,2005,'active');""")
    lessons=[]; progress=[]
    for i in range(201):
        lesson=99000+i
        course=7 if i < 100 else 8
        name=f"Progress fixture {i}"
        lessons.append(f"({lesson},{course},'{name}',{i+10},1)")
        recent=(i % 100 < 50) if i < 200 else True
        at=(reference-timedelta(days=1 if recent else 14,minutes=201-i)).strftime("%Y-%m-%d %H:%M:%S")
        progress.append(f"(2005,{lesson},{course},{20 if course==7 else 60},FALSE,61,'{at}','{at}','{at}')")
    db.sql(("INSERT INTO lessons(id,course_id,title,order_index,weight) VALUES "+",".join(lessons)+";"+
          "INSERT INTO lesson_progress(student_id,lesson_id,course_id,progress,completed,watch_time,updated_at,last_studied_at,created_at) VALUES "
          +",".join(progress)+";").encode())
    expected=[(7,100,6100,3050),(8,101,6161,3111)]
    rows=db.sql(b"""SELECT course_id,COUNT(*),SUM(watch_time),
           SUM(CASE WHEN updated_at >= DATE_SUB(NOW(),INTERVAL 7 DAY) THEN watch_time ELSE 0 END)
           FROM lesson_progress WHERE student_id=2005 GROUP BY course_id ORDER BY course_id""")
    assert [tuple(map(int,row.split("\t"))) for row in rows.splitlines()]==expected


def seed_limits(db):
    # Values are directly seeded only into this disposable DB; no exceptional input to HTTP routes.
    # Row ages straddle seven days by an hour so the app startup cannot move them over cutoff.
    db.sql(b"""INSERT INTO users(id,username,email,password,role,status,email_verified)
          SELECT 2006,'weekboundary','weekboundary@example.test',password,'student','active',TRUE FROM users WHERE id=2001;
          INSERT INTO users(id,username,email,password,role,status,email_verified)
          SELECT 2007,'typeboundary','typeboundary@example.test',password,'student','active',TRUE FROM users WHERE id=2001;
          INSERT INTO enrollments(course_id,student_id,status) VALUES (7,2006,'active'),(7,2007,'active'),(8,2007,'active');
          INSERT INTO lesson_progress(student_id,lesson_id,course_id,progress,completed,watch_time,updated_at,last_studied_at) VALUES
          (2006,96701,7,20,FALSE,130,NOW() - INTERVAL 169 HOUR,NOW() - INTERVAL 169 HOUR),
          (2006,96702,7,60,FALSE,65,NOW() - INTERVAL 167 HOUR,NOW() - INTERVAL 167 HOUR),
          (2007,96701,7,20,FALSE,2147483640,NOW() - INTERVAL 4 HOUR,NOW() - INTERVAL 4 HOUR),
          (2007,96702,7,60,FALSE,30,NOW() - INTERVAL 3 HOUR,NOW() - INTERVAL 3 HOUR),
          (2007,96703,8,75,FALSE,61,NOW() - INTERVAL 2 HOUR,NOW() - INTERVAL 2 HOUR);""")


def observe(port, logfile, db, mode):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    snapshots = []
    cases = (
        (2001, "fixturestudent", 7, 50, 59, 59, "Synthetic most recent other lesson"),
        (2001, "fixturestudent", 8, 75, 58, 59, "Synthetic most recent other lesson"),
        (2002, "durationempty", 7, 0, 0, 0, ""),
        (2003, "durationnull", 7, 80, 0, 0, "Synthetic recent own lesson"),
        (2004, "durationshort", 7, 10, 0, 0, "Synthetic recent own lesson"),
        (2005, "progresslarge", 7, 20, 101, 102, "Progress fixture 200"),
        (2005, "progresslarge", 8, 60, 102, 102, "Progress fixture 200"),
        (2006, "weekboundary", 7, 40, 3, 1, "Synthetic recent own lesson"),
        (2007, "typeboundary", 8, 75, 1, (2147483640+30+61)//60, "Synthetic most recent other lesson"),
    )
    def get(route, token):
        before = logfile.stat().st_size
        status, raw = journey.call(route, token)
        envelope = json.loads(raw)
        assert status == 200 and envelope["code"] == 200
        snapshots.append({"route":route, "status":status, "raw":raw.decode("utf-8")})
        data = envelope["data"]
        with logfile.open("rb") as f:
            f.seek(before)
            delta=f.read().decode(errors="replace")
        methods=re.findall(r"(?m)^com\.noncore\.assessment\.mapper\.LessonProgressMapper\.(\w+)\s+==>\s+Preparing:",delta)
        return data, methods

    for idx,(student,username,course,expected,allmin,weekmin,title) in enumerate(cases):
        token = journey.login(username, student, "student")
        payload,summary = get(f"/students/courses/{course}/progress", token)
        assert (payload["courseId"],payload["progress"],payload["totalStudyMinutes"],payload["weeklyStudyMinutes"],
                payload.get("lastStudiedLessonTitle") or "") == (course,expected,allmin,weekmin,title), (idx,payload)
        percent,narrow = get(f"/lessons/course/{course}/progress-percentage", token)
        assert percent == payload["progress"], (idx,percent,payload["progress"])
        assert summary == SUMMARY[mode], (idx,summary)
        assert narrow == PERCENT, (idx,narrow)
        print(json.dumps({"case":idx,"progress":percent,"summary":payload,
                          "summaryMapperCount":len(summary),"summaryMappers":summary,
                          "percentMapperCount":len(narrow),"percentMappers":narrow},ensure_ascii=False),flush=True)
    # The historical course scalar uses the JDBC Integer handler: a sum exceeding
    # Integer.MAX_VALUE takes the controller's all-zero fallback. The weekly Long
    # remains readable on course 8 above; direct weighted percentage remains valid.
    token = journey.login("typeboundary",2007,"student")
    data, methods = get("/students/courses/7/progress",token)
    assert (data["courseId"],data["progress"],data["totalStudyMinutes"],data["weeklyStudyMinutes"],
            data.get("lastStudiedLessonTitle") or "") == (7,0,0,0,""), data
    assert methods == SUMMARY[mode][:2], methods
    percent,narrow = get("/lessons/course/7/progress-percentage",token)
    assert percent == 40 and narrow == PERCENT
    assert db.sql(b"SELECT COALESCE(SUM(watch_time),0),COUNT(*) FROM lesson_progress;") == f"{19457+130+65+2147483640+30+61}\t211"
    print(f"PASS {mode} overflow fallback/read order {methods}, independent weighted percentage {percent}; 9 normal + 1 fallback comparison cases.",flush=True)
    return snapshots


def run(a):
    assert __debug__
    with tempfile.TemporaryDirectory(prefix="stucore-progress-shape-") as raw:
        root=Path(raw)
        jar=a.jar.resolve(strict=True)
        schema, n=check.preflight(jar,a.sha256)
        env=check.clean_environment(root)
        v=subprocess.run([a.java,"-version"],env=env,check=True,text=True,capture_output=True,timeout=10)
        assert re.search(r'version "17[."]',v.stderr)
        db=check.DisposableMySql(root,a.mysql_image)
        try:
            port=db.create()
            check.initialize(db,schema,n)
            reference=datetime.now(timezone.utc).replace(microsecond=0)
            seed(db,reference)
            seed_population(db,reference)
            seed_limits(db)
            tmp,cfg=check.app_options(root)
            cfg=[s for s in cfg if not s.startswith("--mybatis.configuration.log-impl=")]
            cfg+=["--spring.sql.init.mode=never","--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                  "--spring.datasource.hikari.connection-timeout=5000",
                  "--mybatis.configuration.log-impl=org.apache.ibatis.logging.slf4j.Slf4jImpl",
                  "--spring.output.ansi.enabled=never", "--logging.pattern.console=%logger %msg%n",
                  "--logging.level.com.noncore.assessment.mapper.LessonProgressMapper=DEBUG"]
            # Check and observe only exact application child; never scan unrelated processes.
            with check.application(a.java,[f"-Djava.io.tmpdir={tmp}","-jar",str(jar),*cfg],
                                   check.database_environment(env,port,db.app_pass),root) as app_port:
                results = observe(app_port,root/"app.log",db,a.mode)
                a.out.write_text(json.dumps(results,sort_keys=True))
        finally:
            db.close()


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    parser=p
    commands=p.add_subparsers(dest="command", required=True)
    cmp=commands.add_parser("compare")
    cmp.add_argument("baseline",type=Path)
    cmp.add_argument("candidate",type=Path)
    p=commands.add_parser("run")
    p.add_argument("--mode",choices=("baseline","candidate"),required=True)
    p.add_argument("--out",type=Path,required=True)
    p.add_argument("--jar",type=Path,required=True)
    p.add_argument("--sha256",required=True)
    p.add_argument("--java",required=True)
    p.add_argument("--mysql-image",required=True)
    a=parser.parse_args()
    signal.signal(signal.SIGTERM,lambda *_:(_ for _ in ()).throw(KeyboardInterrupt()))
    if a.command=="run":
        run(a)
    else:
        left,right = a.baseline.read_bytes(), a.candidate.read_bytes()
        assert len(json.loads(left)) == 20 and left == right
        print("PASS 20 ordinary HTTP GETs per build: all complete raw JSON bodies and statuses equal; digest", hashlib.sha256(left).hexdigest())
