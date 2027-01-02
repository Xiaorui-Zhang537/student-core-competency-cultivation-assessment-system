"""Compare the normal student lesson-feedback flow on isolated packaged native MySQL apps."""
import argparse
import json
from pathlib import Path
import re
import tempfile

import check
import journey


def observe(port, db, logfile, side):
    journey.BASE=f"http://127.0.0.1:{port}/api"
    token=journey.login("fixturestudent",2001,"student")
    db.sql(b"""
        INSERT INTO lessons(id,course_id,title,order_index,description,content,deleted) VALUES
        (800161,7,'Synthetic current',1,REPEAT('d',32768),REPEAT('c',32768),false),
        (800162,7,'Earlier feedback',2,NULL,NULL,false),
        (800163,7,'Deleted lesson',3,NULL,NULL,true);
        INSERT INTO lesson_progress(student_id,course_id,lesson_id,rating,notes,status)
        VALUES(2001,7,800162,2,'Other note','not_started');
    """)
    assert db.sql(b"SELECT OCTET_LENGTH(description)+OCTET_LENGTH(content) FROM lessons WHERE id=800161")=="65536"
    probe="selectLessonById" if side=="old" else "selectIdentityForRating"
    prefix=r"(?m)^com\.noncore\.assessment\.mapper\.(LessonMapper|LessonProgressMapper|CourseMapper|EnrollmentMapper)\.(\w+)\s+"
    results={}
    def submit(label, lesson, payload, code, order):
        pos=logfile.stat().st_size
        http,body=journey.call(f"/lessons/{lesson}/rating",token,payload,method="POST")
        packet=json.loads(body)
        assert (http,packet["code"])==(200 if code==200 else 400,code),(side,label,http,packet)
        with logfile.open("rb") as f:
            f.seek(pos); text=f.read().decode(errors="replace")
        emitted=[name for _,name in re.findall(prefix+r"==>\s+Parameters:",text)]
        assert emitted==order,(side,label,emitted,order)
        if probe in order:
            sql=re.findall(r"(?m)^com\.noncore\.assessment\.mapper\.LessonMapper\."+probe+r"\s+==>\s+Preparing:[ \t]*([^\r\n]+)",text)
            params=re.findall(r"(?m)^com\.noncore\.assessment\.mapper\.LessonMapper\."+probe+r"\s+==>\s+Parameters:[ \t]*([^\r\n]+)",text)
            assert len(sql)==1 and params==[f"{lesson}(Long)"],(side,label,sql,params)
            match=re.fullmatch(r"select (.*?) from lessons where id = \? and deleted = false",sql[0].strip().lower()); assert match,sql
            fields=[s.strip() for s in match[1].split(",")]
            if side=="old": assert len(fields)==16 and {"id","course_id","description","content"}.issubset(fields)
            else: assert fields==["id","course_id"],fields
        results[label]=(http,packet)
        print(f"PASS {side} {label}: status={http}/{code}, SQL calls={len(order)}, lesson selector={probe if probe in order else 'none'}")
    normal=[probe,"selectByStudentAndLesson","updateLessonProgress","getCourseRatingStats","updateCourseRating"]
    # The class-level transaction shares the configured MyBatis SESSION cache.
    # The initial repeated missing-progress lookup is cached until the subsequent INSERT.
    first=[*normal[:2],"selectCourseIdForProgress","insertLessonProgress",
           "calculateCourseCompletionRate","updateProgress","selectByStudentAndLesson",*normal[2:]]
    def snapshot():
        return db.sql(b"""SELECT lp.student_id,lp.course_id,lp.lesson_id,lp.rating,CAST(lp.progress AS SIGNED),
        lp.completed,lp.watch_time,COALESCE(lp.notes,'(none)'),c.rating,c.review_count
        FROM lesson_progress lp JOIN courses c ON c.id=lp.course_id WHERE lp.student_id=2001 AND lp.lesson_id=800161""")
    submit("first-feedback",800161,{"rating":4},200,first)
    assert snapshot()=="2001\t7\t800161\t4\t0\t0\t0\t(none)\t3.0\t1",snapshot()
    db.sql(b"UPDATE lesson_progress SET progress=40,watch_time=21,notes='keep my note' WHERE student_id=2001 AND lesson_id=800161")
    submit("updated-feedback",800161,{"rating":2},200,normal)
    saved=snapshot(); assert saved=="2001\t7\t800161\t2\t40\t0\t21\tkeep my note\t2.0\t1",saved
    submit("upper-bound",800161,{"rating":5},200,normal)
    assert snapshot().endswith("5\t40\t0\t21\tkeep my note\t3.5\t1"),snapshot()
    submit("lower-bound",800161,{"rating":1},200,normal)
    saved=snapshot(); assert saved.endswith("1\t40\t0\t21\tkeep my note\t1.5\t1"),saved
    submit("removed-lesson",800163,{"rating":3},1600,[probe])
    assert snapshot()==saved
    assert db.sql(b"SELECT COUNT(*) FROM lesson_progress WHERE lesson_id=800163")=="0"
    results["other-row"]=db.sql(b"SELECT rating,notes FROM lesson_progress WHERE lesson_id=800162")
    assert results["other-row"]=="2\tOther note"
    results["final"]=saved
    return results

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
    with tempfile.TemporaryDirectory(prefix="stucore-lesson-feedback-") as tmp:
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
                      "--logging.level.com.noncore.assessment.mapper.EnrollmentMapper=DEBUG",
                      "--logging.level.com.noncore.assessment.mapper.CourseMapper=DEBUG"]
                env=check.database_environment(check.clean_environment(folder),port,db.app_pass)
                env["SPRING_DATASOURCE_URL"]=env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong","UTC")
                with check.application(java,["-Duser.timezone=UTC",f"-Djava.io.tmpdir={jtmp}","-jar",str(jar),*cfg],env,folder) as http:
                    results.append(observe(http,db,folder/"app.log",v))
            finally:
                db.close()
    assert results[0] == results[1], "Student feedback results differ"
    print("PASS 5 parity cases: unchanged progress, course aggregates, public responses, SQL/write order; 16 to 2 selected lesson columns; omitted 65536 bytes per synthetic large-body lookup")


if __name__ == "__main__":
    main()
