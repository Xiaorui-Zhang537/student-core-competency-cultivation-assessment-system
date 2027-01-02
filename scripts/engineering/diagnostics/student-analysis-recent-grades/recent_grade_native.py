#!/usr/bin/env python3
"""Baseline-only diagnostic. Run on hosted isolated Docker worker; no product patch."""
import argparse
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import tempfile
import zipfile

import check
import journey

CASES=(("recentzero",4810,0),("recentone",4811,1),("recentmany",4812,1000))
METHOD="com.noncore.assessment.mapper.GradeMapper.selectGradesForExport"

def seed(db):
    sql=[]
    for name,sid,_ in CASES:
        sql.append(f"""INSERT INTO users(id,username,email,password,role,status,email_verified)
            SELECT {sid},'{name}','{sid}@example.test',password,'student','active',TRUE FROM users WHERE id=2001""")
    sql.append("""INSERT INTO courses(id,title,teacher_id,status,deleted) VALUES
        (931001,'A shared title',9,'published',0),(931002,'A shared title',9,'archived',1),
        (931003,'Z ordinary title',9,'published',NULL)""")
    sql.append("""INSERT INTO assignments(id,course_id,teacher_id,title,status,deleted) VALUES
        (932001,931001,9,'A Shared','published',0),(932002,931002,9,'A Shared','draft',1),
        (932003,931001,9,'a shared','closed',NULL),(932004,931003,9,'Z ordinary','published',0)""")
    sql.append("""INSERT INTO submissions(id,assignment_id,student_id,status,submitted_at) VALUES (933999,932004,4812,'submitted','2023-01-02 04:05:06')""")
    cols="""INSERT INTO grades(id,student_id,assignment_id,score,max_score,feedback,status,deleted,created_at,updated_at,submission_id) VALUES """
    sql.append(cols+"(933000,4811,932004,11.25,100,NULL,'published',0,NULL,NULL,NULL)")
    records=[]
    for i in range(1000):
        aid=932001+i%3 if i<30 else 932004
        status=("draft","published","returned")[i%3]
        ts=("NULL","'2023-01-02 04:05:06'","'2028-01-02 04:05:06'")[i%3]
        fb="NULL" if i%5==0 else "REPEAT('x',4096)"
        sub="933999" if aid==932004 and i%2 else "NULL"
        records.append(f"({934000+i},4812,{aid},{1+i/100:.2f},100,{fb},'{status}',0,{ts},{ts},{sub})")
    records += ["(936000,4812,932001,90,100,'deleted','draft',1,NULL,NULL,NULL)",
                "(936001,4812,932001,91,100,'null deletion','returned',NULL,NULL,NULL,NULL)"]
    sql.append(cols+",".join(records))
    db.sql((";\n".join(sql)+";").encode(),timeout=60)
    print("NATIVE fixture collation/version",db.sql(b"SELECT @@version, @@collation_database, @@collation_connection"))
    print("NATIVE actual title collations",db.sql(b"SELECT TABLE_NAME,COLUMN_NAME,COLLATION_NAME FROM information_schema.columns WHERE table_schema=DATABASE() AND TABLE_NAME IN ('courses','assignments') AND COLUMN_NAME='title'"))
    for _,sid,expected in CASES:
        actual=db.sql(("""
            SELECT COUNT(*), COALESCE(SUM(OCTET_LENGTH(g.feedback)),0)
            FROM grades g JOIN users u ON g.student_id=u.id
            JOIN assignments a ON g.assignment_id=a.id JOIN courses c ON a.course_id=c.id
            WHERE g.deleted=false AND g.student_id=%d""" % sid).encode()).split("\t")
        assert int(actual[0])==expected,(sid,actual)
        print("NATIVE fixture matching rows / feedback bytes",sid,*actual)

def probe(jar,java,folder,env):
    extracted=folder/"unpacked";extracted.mkdir()
    with zipfile.ZipFile(jar) as package:
        # Extract only vetted jar's own BOOT-INF classes/libs into an isolated folder.
        for e in package.infolist():
            if e.filename.startswith(("BOOT-INF/classes/","BOOT-INF/lib/")):
                assert (extracted/e.filename).resolve().is_relative_to(extracted)
                package.extract(e,extracted)
    cp=os.pathsep.join(str(p) for p in (extracted/"BOOT-INF/classes",extracted/"BOOT-INF/lib/*",extracted))
    src=Path(__file__).resolve().with_name("RecentGradeReadProbe.java")
    subprocess.run([str(java.with_name("javac")),"-cp",cp,"-d",str(extracted),str(src)],cwd=folder,env=env,check=True,timeout=60)
    result=subprocess.run([str(java),"-Duser.timezone=UTC","-cp",cp,"RecentGradeReadProbe",*[str(sid) for _,sid,_ in CASES]],
                          cwd=folder,env=env,check=True,text=True,stdout=subprocess.PIPE,timeout=120)
    records=[line.removeprefix("PROBE_JSON ") for line in result.stdout.splitlines() if line.startswith("PROBE_JSON ")]
    assert len(records)==1
    result=json.loads(records[0]);assert [r["rowCount"] for r in result]==[n for _,_,n in CASES]
    print("NATIVE mapper actual keys, classes, first ordered rows, states and JDBC labels",json.dumps(result))
    return {r["student"]:r for r in result}

def observe(http,folder,maps):
    journey.BASE=f"http://127.0.0.1:{http}/api"
    log=folder/"app.log"
    data={}; differences=[]
    for name,sid,n in CASES:
        token=journey.login(name,sid,"student")
        for window in ("7d","30d","term"):
            offset=log.stat().st_size
            status,raw=journey.call("/students/analysis?range="+window,token)
            packet=json.loads(raw)
            assert status==packet["code"]==200
            result=packet["data"]
            with log.open("rb") as stream:
                stream.seek(offset);trace=stream.read().decode(errors="replace")
            reads=re.findall(r"(?m)^"+re.escape(METHOD)+r"\s+==>\s+Preparing:",trace)
            totals=re.findall(r"(?m)^"+re.escape(METHOD)+r"\s+<==\s+Total:\s*(\d+)\s*$",trace)
            assert len(reads)==1 and totals==[str(n)],(sid,window,reads,totals)
            assert len(result["recentGrades"])==min(n,10)
            expected=maps[sid]["recent"]
            assert all({"assignmentTitle","courseTitle","gradedAt"} <= set(item) <= {"assignmentTitle","courseTitle","gradedAt","score"} for item in result["recentGrades"])
            assert {tuple(sorted(item)) for item in result["recentGrades"]}=={tuple(sorted(item)) for item in expected}
            if result["recentGrades"]!=expected:
                differences.append((sid,window))
                print("OBSERVED ORDER OR VALUE DIFFERENCE (not certified equivalent; ties may differ)",sid,window,
                      json.dumps({"http":result["recentGrades"],"mapper_projection":expected}))
            else:
                print("PASS baseline HTTP",sid,window,"SELECTs=1,rows="+str(n),"items="+str(min(n,10)),json.dumps(result["recentGrades"]))
            data[(sid,window)]=packet
    if differences: raise AssertionError(('Baseline ordering/value differences, require investigation before any candidate',differences))
    return data

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--jar",type=Path,required=True);p.add_argument("--sha256",required=True)
    p.add_argument("--java",type=Path,required=True);p.add_argument("--image",required=True)
    args=p.parse_args();jar=args.jar.resolve(strict=True);java=args.java.resolve(strict=True)
    assert __debug__
    schema=check.preflight(jar,args.sha256);assert schema[1]==46
    with tempfile.TemporaryDirectory(prefix="student-recent-grade-fixture-only-") as work:
        folder=Path(work);db=check.DisposableMySql(folder,args.image)
        try:
            port=db.create();check.initialize(db,*schema);seed(db)
            env=check.database_environment(check.clean_environment(folder),port,db.app_pass);env["SPRING_DATASOURCE_URL"]=env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong","UTC")
            maps=probe(jar,java,folder,env)
            jtmp,cfg=check.app_options(folder)
            cfg=[s for s in cfg if not s.startswith("--mybatis.configuration.log-impl=")]
            cfg += ["--spring.sql.init.mode=never","--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
             "--mybatis.configuration.log-impl=org.apache.ibatis.logging.slf4j.Slf4jImpl","--spring.output.ansi.enabled=never",
             "--logging.pattern.console=%logger %msg%n","--logging.level.com.noncore.assessment.mapper.GradeMapper=DEBUG"]
            with check.application(java,["-Duser.timezone=UTC",f"-Djava.io.tmpdir={jtmp}","-jar",str(jar),*cfg],env,folder) as http:
                observe(http,folder,maps)
        finally:db.close()

if __name__=="__main__":
    def stop(_sig,_frame):raise KeyboardInterrupt
    signal.signal(signal.SIGTERM,stop)
    main()
