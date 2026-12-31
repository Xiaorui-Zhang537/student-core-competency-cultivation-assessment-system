#!/usr/bin/env python3
"""Exact baseline ordinary student-course list HTTP read shape; synthetic, disposable MySQL only."""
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

# Repeated realistic short lecture notes in English/Chinese; all authored fixture text.
NOTES = (
    None,
    "",
    "Review the definition and explain each step in my own words. Try the second practice question again before class.",
    "课堂笔记：先复习定义，再用一个具体例子检查理解。课后重新完成练习，记录容易混淆的概念并向老师提问。" * 3,
    "Compare the worked example with my answer. I understood the first step but need to check the assumptions, then repeat the calculation without looking at the notes. " * 4,
)
VALUES = (None, 0, 24.25, 40, 49.49, 49.50, 99.49, 99.50, 99.99, 100)
SQL_COLUMNS = ["id", "student_id", "lesson_id", "course_id", "progress", "completed", "watch_time",
               "view_count", "last_position", "status", "notes", "rating", "started_at", "completed_at",
               "created_at", "updated_at", "last_studied_at"]


def seed_progress(db, reference):
    db.sql(b"""INSERT INTO users(id,username,email,password,role,status,email_verified)
          SELECT 2005,'progresslist','progresslist@example.test',password,'student','active',TRUE FROM users WHERE id=2001;
          INSERT INTO enrollments(course_id,student_id,status) VALUES (7,2005,'active'),(8,2005,'active');""")
    all_lessons, all_progress = [], []
    at = (reference-timedelta(hours=3)).strftime("%Y-%m-%d %H:%M:%S")
    expected={}
    for course,count,first in ((7,100,99200),(8,201,99400)):
        rows=[]
        for i in range(count):
            lid=first+i
            all_lessons.append(f"({lid},{course},'Progress list fixture {lid}',{i+10},1)")
            progress=VALUES[i % len(VALUES)]
            note=NOTES[i % len(NOTES)]
            code="NULL" if note is None else ("''" if not note else f"CONVERT(0x{note.encode().hex()} USING utf8mb4)")
            psql="NULL" if progress is None else str(progress)
            all_progress.append(f"(2005,{lid},{course},{psql},FALSE,61,2,20,'in_progress',{code},3,'{at}','{at}','{at}','{at}')")
            rows.append({"lessonId":lid,"progress":progress,"notes":note})
        expected[course]=rows
    # Another enrolled student owns a normal row in the same lesson; ordinary self-scope reads
    # are compared with known fixture IDs, no requests for someone else's information.
    all_progress.append(f"(2001,99200,7,17,FALSE,60,1,11,'in_progress','Own course notes',2,'{at}','{at}','{at}','{at}')")
    db.sql(("INSERT INTO lessons(id,course_id,title,order_index,weight) VALUES "+",".join(all_lessons)+";"+
          "INSERT INTO lesson_progress(student_id,lesson_id,course_id,progress,completed,watch_time,view_count,last_position,status,notes,rating,started_at,last_studied_at,created_at,updated_at) VALUES "
          +",".join(all_progress)+";").encode())
    return expected


def db_state(db):
    # Deterministic scoped aggregate plus note lengths before/after GETs.
    return db.sql(b"""SELECT student_id,course_id,COUNT(*),COALESCE(SUM(watch_time),0),
          COALESCE(SUM(OCTET_LENGTH(notes)),0),COALESCE(SUM(progress),0)
          FROM lesson_progress GROUP BY student_id,course_id ORDER BY student_id,course_id""")


def ui_transform(source, raw, node):
    # Extract the exact JS map loop from the pinned Vue file, not a guessed Python rounding rule.
    text=source.read_text()
    function=text[text.index("async function loadStudentProgress("):text.index("async function fetchCourseProgress(")]
    match=re.search(r"    for \(const p of \(Array\.isArray\(arr\) \? arr : \[\]\)\) \{.*?\n    \}",function,re.DOTALL)
    assert match is not None
    # App returns unwrapped data or envelope; this actual full envelope exercises the same branch.
    loop=match.group(0)
    program="""const fs = require('node:fs'); const assert = require('node:assert/strict');
const res = JSON.parse(fs.readFileSync(0,'utf8'));
function toMap(res) {
  const arr = res.data || res || [];
  const map = {};
""" + loop + """
  return map;
}
const baseline = toMap(res), projection = {...res, data: res.data.map(row=>({
  lessonId:row.lessonId,progress:row.progress
}))};
assert.deepEqual(baseline,toMap(projection));
const values=Object.values(baseline);
const bins={};
for (const v of values) bins[v]=(bins[v]||0)+1;
console.log(JSON.stringify({map:baseline, bins, completedFromMap:values.filter(v=>v>=100).length,
hypotheticalProjectionBytes:Buffer.byteLength(JSON.stringify(projection))}));
"""
    result=subprocess.run([node,"-e",program],input=raw,capture_output=True,check=True,timeout=15)
    parsed=json.loads(result.stdout)
    parsed["mapSha256"]=hashlib.sha256(json.dumps(parsed.pop("map"),sort_keys=True).encode()).hexdigest()
    return parsed


def observe(port, logfile, db, source, node, expected):
    journey.BASE=f"http://127.0.0.1:{port}/api"
    before=db_state(db)
    token=journey.login("progresslist",2005,"student")
    empty_token=journey.login("durationempty",2002,"student")
    for course, auth, rows in ((7,token,expected[7]),(8,token,expected[8]),(7,empty_token,[])):
        offset=logfile.stat().st_size
        status, raw=journey.call(f"/lessons/course/{course}/student-progress",auth)
        with logfile.open("rb") as f:
            f.seek(offset)
            delta=f.read().decode(errors="replace")
        data=json.loads(raw)
        assert status==200 and data["code"]==200, (status,data)
        arr=data["data"]
        assert isinstance(arr,list) and len(arr)==len(rows)
        # All existing metadata comes back on full route; identify exact row order and nullable fields.
        assert [x["lessonId"] for x in arr]==[x["lessonId"] for x in rows]
        # Legacy entity defaults may convert SQL NULL to 0; preserve observed distinction.
        assert all((x.get("progress") in (None,0) if r["progress"] is None else x.get("progress")==r["progress"])
                   for x,r in zip(arr,rows))
        assert [x.get("notes") for x in arr]==[x["notes"] for x in rows]
        assert all(x["studentId"]==2005 and x["courseId"]==course and x["studyDuration"]==61
                   and x["lastPosition"]==20 and x["viewCount"]==2 for x in arr)
        queries=re.findall(r"(?m)^com\.noncore\.assessment\.mapper\.LessonProgressMapper\.(\w+)\s+==>\s+Preparing:\s+([^\r\n]+)",delta)
        assert len(queries)==1 and queries[0][0]=="selectByStudentAndCourse",queries
        sql=" ".join(queries[0][1].split())
        columns=re.search(r"SELECT (.+?) FROM lesson_progress",sql,re.I).group(1)
        actual=[x.strip() for x in columns.split(",")]
        assert actual==SQL_COLUMNS,sql
        totals=re.findall(r"(?m)^com\.noncore\.assessment\.mapper\.LessonProgressMapper\.selectByStudentAndCourse\s+<==\s+Total:\s+(\d+)",delta)
        assert totals==[str(len(rows))],totals
        ui=ui_transform(source,raw,node)
        note_bytes=sum(len((r["notes"] or "").encode()) for r in rows)
        bins={}
        for r in rows:
            # All are nonnegative and finite; JavaScript Math.round ties upward.
            v=int((r["progress"] or 0)+.5)
            bins[str(v)]=bins.get(str(v),0)+1
        assert ui["bins"]==bins and ui["completedFromMap"]==bins.get("100",0),ui
        print(json.dumps({"course":course,"rows":len(rows),"mapperCount":len(queries),"columns":actual,
                          "rawHttpBodyBytes":len(raw),"syntheticNoteUtf8Bytes":note_bytes,
                          "sqlNullProgressJsonValues":[x.get("progress") for x,r in zip(arr,rows) if r["progress"] is None][:3],
                          "fullJsonFieldKeys":sorted({k for row in arr for k in row}),
                          "ui":ui},ensure_ascii=False),flush=True)
    assert db_state(db)==before
    print("PASS actual full HTTP read shape on ordinary enrolled self-scope, ordered current UI map, fixture state unchanged; 2-field estimate is serialization of the captured JSON, NOT an implemented narrow backend or transferred-byte/latency/SLA claim.",flush=True)


def run(a):
    assert __debug__
    with tempfile.TemporaryDirectory(prefix="stucore-progress-list-") as raw:
        root=Path(raw)
        jar=a.jar.resolve(strict=True)
        schema,n=check.preflight(jar,a.sha256)
        env=check.clean_environment(root)
        v=subprocess.run([a.java,"-version"],env=env,check=True,text=True,capture_output=True,timeout=10)
        assert re.search(r'version "17[."]',v.stderr)
        db=check.DisposableMySql(root,a.mysql_image)
        try:
            port=db.create()
            check.initialize(db,schema,n)
            ref=datetime.now(timezone.utc).replace(microsecond=0)
            seed(db,ref)
            expected=seed_progress(db,ref)
            tmp,cfg=check.app_options(root)
            cfg=[s for s in cfg if not s.startswith("--mybatis.configuration.log-impl=")]
            cfg += ["--spring.sql.init.mode=never","--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                    "--spring.datasource.hikari.connection-timeout=5000",
                    "--mybatis.configuration.log-impl=org.apache.ibatis.logging.slf4j.Slf4jImpl",
                    "--spring.output.ansi.enabled=never","--logging.pattern.console=%logger %msg%n",
                    "--logging.level.com.noncore.assessment.mapper.LessonProgressMapper=DEBUG"]
            with check.application(a.java,[f"-Djava.io.tmpdir={tmp}","-jar",str(jar),*cfg],
                                   check.database_environment(env,port,db.app_pass),root) as app_port:
                observe(app_port,root/"app.log",db,a.source,a.node,expected)
        finally:
            db.close()


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--jar",type=Path,required=True)
    p.add_argument("--sha256",required=True)
    p.add_argument("--java",required=True)
    p.add_argument("--mysql-image",required=True)
    p.add_argument("--source",type=Path,required=True)
    p.add_argument("--node",required=True)
    a=p.parse_args()
    signal.signal(signal.SIGTERM,lambda *_:(_ for _ in ()).throw(KeyboardInterrupt()))
    run(a)
