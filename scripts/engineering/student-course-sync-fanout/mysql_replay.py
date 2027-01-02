#!/usr/bin/env python3
"""Replay the *known synthetic* statement trace inside a new, offline MySQL 8.4 init.
No client connection, existing datadir, credentials, persistent schema, or real data.
This is a second SQL-engine replay, not the Java controller running against MySQL.
"""
import argparse
import hashlib
import os
from pathlib import Path
import re
import subprocess
import tempfile
import xml.etree.ElementTree as ET

TRACE_SHA = "66e9ebb1477715bd7cab24d26be80f9bfdd6a5bfd6217dc0c387ef9f72a3cf96"
OLD, FIRST = 946684800, 1768046400
NEXT, LATER = FIRST + 1, FIRST + 1 + 8 * 86400
TABLES = {"users", "courses", "lessons", "enrollments", "lesson_progress", "assignments", "submissions"}


def check(actual, expected, label):
    if actual != expected:
        raise ValueError(f"{label}: got {actual!r}, expected {expected!r}")


def run(mysql, resources, trace, tmp):
    # Never run arbitrary SQL received as a trace. Review a new execution shape before repinning.
    check(hashlib.sha256(trace.read_bytes()).hexdigest(), TRACE_SHA, "reviewed synthetic trace digest")
    script, results = [], []
    def sql(s):
        script.append(" ".join(s.strip().rstrip(";").split()) + ";")
    def result(label, query, expected):
        target = tmp/"out"/(label+".tsv")
        sql(query + f" INTO OUTFILE '{target.as_posix()}'")
        results.append((label, target, list(map(str,expected))))
    def observer(name, **params):
        node = mapper.find(f"./select[@id='{name}']")
        if node is None: raise ValueError(f"missing observer statement {name}")
        s = node.text.strip()
        for key, val in params.items(): s = s.replace("#{"+key+"}", str(int(val)))
        if "#{" in s: raise ValueError(f"unbound observer input in {name}")
        return s

    (tmp/"out").mkdir(); (tmp/"data").mkdir()
    if not re.fullmatch(r"[a-zA-Z0-9_./-]+",tmp.as_posix()): raise ValueError("please use a plain temporary path")
    mapper=ET.parse(resources/"mapper/EnrollmentMapper.xml").getroot()
    schema=(resources/"schema.sql").read_text()
    sql("CREATE DATABASE stucore_course_fanout_fixture")
    sql("USE stucore_course_fanout_fixture")
    sql("SET SESSION time_zone='+00:00'")
    found=set()
    for m in re.finditer(r"(?im)^create table(?: if not exists)? student_assessment_system\.(\w+)\b[^;]*;",schema):
        if m[1] in TABLES:
            sql(m[0].replace("student_assessment_system.","")); found.add(m[1])
    check(found,TABLES,"fixture tables")
    # Schema index statements are outside CREATE TABLE; retain relevant indexes in this engine replay.
    for m in re.finditer(r"(?im)^create (?:unique )?index \w+\s+on student_assessment_system\.(\w+)\b[^;]*;",schema):
        if m[1] in TABLES: sql(m[0].replace("student_assessment_system.",""))
    sql("INSERT INTO users(id,username,email,password,role) VALUES "+
        ",".join(f"({i},'t{i}','t{i}@example.invalid','unused','teacher')" for i in (1,2,3)))
    for c in range(1,27):
        teacher=3 if c>24 else 1 if c>12 else 2
        status="dropped" if c==26 else "completed" if c%3==0 else "active"
        seed=71 if c>24 else 37 if c==1 else 100 if c%2==0 else 0
        enrolled=OLD+(2-c if c>24 else c)*86400
        sql(f"INSERT INTO courses(id,title,teacher_id,status,deleted) VALUES({c},'Fixture-{c}',{teacher},'published',{int(c==25)})")
        sql(f"INSERT INTO lessons(id,course_id,title,order_index) VALUES({c},{c},'Lesson',1)")
        sql(f"INSERT INTO lesson_progress(student_id,lesson_id,course_id,progress,completed) VALUES(101,{c},{c},{100 if c%2==0 else 0},{int(c%2==0)})")
        sql(f"INSERT INTO enrollments(student_id,course_id,status,progress,enrolled_at,last_access_time,updated_at) VALUES(101,{c},'{status}',{seed},FROM_UNIXTIME({enrolled}),FROM_UNIXTIME({OLD}),FROM_UNIXTIME({OLD}))")
    sql(f"INSERT INTO enrollments(student_id,course_id,status,progress,enrolled_at,last_access_time,updated_at) VALUES(102,1,'active',44,FROM_UNIXTIME({OLD}),FROM_UNIXTIME({OLD}),FROM_UNIXTIME({OLD}))")
    sql("CREATE TEMPORARY TABLE previous(course_id BIGINT PRIMARY KEY, progress DECIMAL(5,2))")
    sql("CREATE TEMPORARY TABLE computed_ok(ok BOOLEAN NOT NULL)")
    sections=re.split(r"(?m)^-- GET ([^\n]+)\n",trace.read_text())[1:]
    headers=sections[::2]
    check(headers,["101 12 NONE false","101 1000 NONE false","101 12 no-such-course false","103 12 NONE false","101 12 Fixture-5 true"],"controller fixture calls")
    ids=list(range(24,0,-1))
    for i,(header,body) in enumerate(zip(headers,sections[1::2])):
        phase=["page","warm","miss","empty","partial"][i]
        sid=int(header.split()[0]); now=[FIRST,NEXT,LATER,LATER+1,LATER+1][i]
        sql(f"SET SESSION timestamp={now}")
        if phase=="partial":
            sql(f"UPDATE enrollments SET progress=37,last_access_time=FROM_UNIXTIME({OLD}),updated_at=FROM_UNIXTIME({OLD}) WHERE student_id=101 AND course_id IN (3,4,5)")
        sql("DELETE FROM previous")
        sql(f"INSERT INTO previous SELECT course_id,progress FROM enrollments WHERE student_id={sid}")
        weekly=",".join("("+observer("countWeeklyActiveStudentsByTeacher",teacherId=t)+")" for t in (1,2,3))
        result(phase+"_before_weekly","SELECT "+weekly,["0\t0\t0" if phase in ("page","miss") else "1\t1\t0"])
        seen=[]
        for stmt in body.splitlines():
            stmt=stmt.replace("CASEWHEN(","IF(").replace("CAST(@fixture_now AS TIMESTAMP)","NOW()")
            if not stmt: continue
            if stmt.startswith("SELECT c.id FROM courses"):
                result(phase+"_membership",stmt,ids if sid==101 else [])
            elif " AS completion_rate FROM lesson_progress " in stmt:
                sql("SET @actual_rate=("+stmt+")")
            elif stmt.startswith("UPDATE enrollments SET progress = "):
                val=re.search(r"progress = (\d+\.\d+),",stmt).group(1)
                sql(f"INSERT INTO computed_ok VALUES (@actual_rate={val})")
                sql(stmt)
            elif stmt.startswith("SELECT count(0) "):
                result(phase+"_total",stmt,[[26,26,0,0,1][i]])
            elif stmt.startswith("SELECT c.id AS id,"):
                # Preserve the SQL's own result order and page limit; check visible ids and actual progress.
                target=tmp/"out"/(phase+"_page.tsv")
                sql(stmt+f" INTO OUTFILE '{target.as_posix()}'")
                seen.append(target)
            else: raise ValueError("unknown traced statement")
        expected_ids=[ids[:12],ids+[25,26],[],[],[5]][i]
        check(len(seen),int(bool(expected_ids)),phase+" page-query presence")
        if seen:
            results.append(("projection:"+phase,seen[0],[
                f"{c}:{'37.00' if phase=='partial' else '71.00' if c>24 else '100.00' if c%2==0 else '0.00'}" for c in expected_ids]))
        # Timestamp of both columns, numeric changes, and a distinct student's unchanged access value.
        last=observer("selectLatestAccessTimeByStudentId",studentId=102)
        summary=f"""SELECT (SELECT COUNT(*) FROM enrollments WHERE student_id={sid}
             AND last_access_time=FROM_UNIXTIME({now}) AND updated_at=FROM_UNIXTIME({now})),
             (SELECT COUNT(*) FROM enrollments e JOIN previous p USING(course_id)
                  WHERE e.student_id={sid} AND e.progress<>p.progress),{weekly},UNIX_TIMESTAMP(({last}))"""
        n=[24,24,24,0,22][i]; changes=[1,0,0,0,1][i]
        result(phase+"_after",summary,[f"{n}\t{changes}\t1\t1\t0\t{OLD}"])
    result("computed_rate_matches","SELECT COUNT(*),SUM(ok) FROM computed_ok",["94\t94"])
    result("engine","SELECT VERSION()",["8.4.13"])
    engine=mysql/"bin/mysqld"; init=tmp/"fixture.sql"; init.write_text("\n".join(script)+"\n")
    log=tmp/"init.log"
    # Initialization mode exits by itself; unlike a daemon it cannot take live requests.
    args=[str(engine),"--no-defaults","--initialize-insecure","--skip-networking","--mysqlx=OFF","--skip-log-bin",
          "--basedir="+str(mysql),"--datadir="+str(tmp/"data"),"--secure-file-priv="+str(tmp/"out"),
          "--log-error="+str(log),"--init-file="+str(init)]
    completed=subprocess.run(args,timeout=90)
    if completed.returncode or not (tmp/"out"/"engine.tsv").is_file():
        raise RuntimeError("scratch MySQL initialization failed:\n"+log.read_text()[-2500:])
    if "[ERROR]" in log.read_text(): raise RuntimeError(log.read_text()[-2500:])
    for label,path,expected in results:
        lines=path.read_text().splitlines()
        if label.startswith("projection:"):
            cols=[row.split("\t") for row in lines]
            lines=[r[0]+":"+r[7] for r in cols]
        check(lines,expected,label)
    print("PASS MySQL 8.4.13 offline replay: 5 stages; 94/94 calculated rates matched bound writes; "+
          f"{len(results)} result files verified (membership, pages, counts, timestamps, numeric changes, teacher activity and control).")


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("mysql_home",type=Path);p.add_argument("resource_dir",type=Path);p.add_argument("trace",type=Path)
    a=p.parse_args()
    with tempfile.TemporaryDirectory(prefix="stucore-fanout-") as folder:
        run(a.mysql_home.resolve(),a.resource_dir.resolve(),a.trace.resolve(),Path(folder))
