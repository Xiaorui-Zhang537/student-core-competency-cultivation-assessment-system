"""Check the student playback lesson projection on two disposable, native MySQL databases."""
import argparse
import json
from pathlib import Path
import re
import tempfile

import check
import journey


def observe(port, db, logfile, side):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    token = journey.login("fixturestudent", 2001, "student")
    db.sql(b"""INSERT INTO lessons(id,course_id,title,order_index,description,content)
      VALUES(800151,7,'Synthetic playback',1,REPEAT('d',32768),REPEAT('c',32768));""")
    assert db.sql(b"SELECT OCTET_LENGTH(description)+OCTET_LENGTH(content) FROM lessons WHERE id=800151")=="65536"
    probe="selectLessonById" if side=="old" else "selectCourseIdForProgress"
    packets={}
    def submit(label,route,payload,write,expected):
        pos=logfile.stat().st_size
        status,raw=journey.call(route,token,payload,method="POST")
        packet=json.loads(raw)
        assert status==packet["code"]==200,(side,label,packet)
        with logfile.open("rb") as f:
            f.seek(pos)
            text=f.read().decode(errors="replace")
        prefix=r"(?m)^com\.noncore\.assessment\.mapper\.(LessonMapper|LessonProgressMapper|EnrollmentMapper)\.(\w+)\s+"
        ordered=re.findall(prefix+r"==>\s+Parameters:",text)
        assert ordered==[("LessonProgressMapper","selectByStudentAndLesson"),("LessonMapper",probe),
                         ("LessonProgressMapper",write),("LessonProgressMapper","calculateCourseCompletionRate"),
                         ("EnrollmentMapper","updateProgress")],(side,label,ordered)
        only=r"(?m)^com\.noncore\.assessment\.mapper\.LessonMapper\."+probe+r"\s+==>\s+"
        prepared=re.findall(only+r"Preparing:[ \t]*([^\r\n]+)",text)
        params=re.findall(only+r"Parameters:[ \t]*([^\r\n]+)",text)
        assert len(prepared)==1 and params==["800151(Long)"],(side,label,prepared,params)
        query=re.fullmatch(r"select (.*?) from lessons where id = \? and deleted = false",prepared[0].strip().lower())
        assert query,prepared
        fields=[n.strip() for n in query[1].split(",")]
        assert (len(fields)==16 and {"description","content","course_id"}.issubset(fields)) if side=="old" else fields==["course_id"]
        snap=db.sql(b"""SELECT CAST(lp.progress AS SIGNED),lp.completed,lp.watch_time,
         IFNULL(lp.last_position,-1),lp.completed_at IS NOT NULL,lp.course_id,CAST(e.progress AS SIGNED),
         COALESCE(lp.notes,'(none)'),lp.view_count,lp.rating,lp.status,
         lp.created_at IS NOT NULL,lp.updated_at IS NOT NULL,lp.last_studied_at IS NOT NULL
         FROM lesson_progress lp JOIN enrollments e ON e.course_id=7 AND e.student_id=2001
         WHERE lp.lesson_id=800151 AND lp.student_id=2001;""")
        actual=snap.split("\t")
        assert actual==[str(n) for n in expected]+["0","0","not_started","1","1","1"],(side,label,actual,expected)
        packets[label]=(status,packet,snap)
        print(f"PASS {side} {label}: identical write & aggregate sequence, 5 mapper calls, {len(fields)} lesson fields; persisted and enrolment values verified")
    progress="/lessons/800151/progress"
    submit("first-playback",progress,{"progress":20,"lastPosition":6,"studyTime":5},"insertLessonProgress",
           (20,0,5,6,0,7,0,"(none)"))
    db.sql(b"UPDATE lesson_progress SET notes='preserve notebook' WHERE student_id=2001 AND lesson_id=800151;")
    submit("next-playback",progress,{"progress":60,"lastPosition":10,"studyTime":5},"updateLessonProgress",
           (60,0,10,10,0,7,0,"preserve notebook"))
    submit("explicit-completion","/lessons/800151/complete",{},"updateLessonProgress",
           (100,1,10,-1,1,7,100,"preserve notebook"))
    submit("partial-after-completion",progress,{"progress":35,"lastPosition":11,"studyTime":2},"updateLessonProgress",
           (35,1,12,11,1,7,100,"preserve notebook"))
    submit("explicit-undo","/students/lessons/800151/incomplete",{},"updateLessonProgress",
           (0,0,12,-1,0,7,0,"preserve notebook"))
    assert db.sql(b"SELECT COUNT(*) FROM lesson_progress WHERE lesson_id=800151")== "1"
    status,raw=journey.call(progress,token)
    packet=json.loads(raw)
    row=packet["data"]
    assert status==packet["code"]==200 and row["studentId"]==2001 and row["courseId"]==7 and row["lessonId"]==800151
    assert row["progress"]==0 and row["completed"] is False and row["studyDuration"]==12 and row["notes"]=="preserve notebook"
    assert row.get("completedAt") is None
    stamps=db.sql(b"SELECT created_at,updated_at,last_studied_at FROM lesson_progress WHERE student_id=2001 AND lesson_id=800151").split("\t")
    for key,stored in zip(("createdAt","updatedAt","lastStudiedAt"),stamps):
        assert row[key].replace("T"," ")==stored,(side,key,row[key],stored)
        row[key]="<verified stored timestamp>"
    packets["final-public-read"]=(status,packet)
    print(f"PASS {side} adjacent student GET returns stored final row and verified native timestamps")
    return packets


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--root", type=Path, required=True)
    p.add_argument("--java", type=Path, required=True)
    p.add_argument("--image", required=True)
    args = p.parse_args()
    root, java = args.root.resolve(strict=True), args.java.resolve(strict=True)
    check.require(__debug__, "Run without -O")
    versions = ("old","app")
    jars = [root/v/"backend/target/student-assessment-system-1.0.5.jar" for v in versions]
    schemas = [check.preflight(jar,(root/f"{v}.sha256").read_text().strip()) for v,jar in zip(versions,jars)]
    check.require(schemas[0] == schemas[1] and schemas[0][1] == 46,"Unexpected packaged schema")
    results=[]
    with tempfile.TemporaryDirectory(prefix="stucore-playback-") as tmp:
        for v,jar,schema in zip(versions,jars,schemas):
            folder=Path(tmp)/v
            folder.mkdir()
            db=check.DisposableMySql(folder,args.image)
            try:
                port=db.create()
                check.initialize(db,*schema)
                jtmp,cfg=check.app_options(folder)
                cfg=[s for s in cfg if not s.startswith("--mybatis.configuration.log-impl=")]
                cfg+=["--spring.sql.init.mode=never","--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                      "--mybatis.configuration.log-impl=org.apache.ibatis.logging.slf4j.Slf4jImpl",
                      "--spring.output.ansi.enabled=never","--logging.pattern.console=%logger %msg%n",
                      "--logging.level.com.noncore.assessment.mapper.LessonProgressMapper=DEBUG",
                      "--logging.level.com.noncore.assessment.mapper.LessonMapper=DEBUG",
                      "--logging.level.com.noncore.assessment.mapper.EnrollmentMapper=DEBUG"]
                env=check.database_environment(check.clean_environment(folder),port,db.app_pass)
                env["SPRING_DATASOURCE_URL"]=env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong","UTC")
                with check.application(java,["-Duser.timezone=UTC",f"-Djava.io.tmpdir={jtmp}","-jar",str(jar),*cfg],env,folder) as http:
                    results.append(observe(http,db,folder/"app.log",v))
            finally:
                db.close()
    assert results[0] == results[1], "Progress responses or stored values differed"
    print("PASS 5 identical normal student playback/completion responses and DB states, 16 -> 1 lesson columns, 65536 bytes of synthetic lesson body skipped in each lookup, unchanged progress/enrolment writes")


if __name__ == "__main__":
    main()
