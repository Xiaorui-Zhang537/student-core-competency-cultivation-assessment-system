"""Check the student notebook read projection on two disposable, native MySQL databases."""
import argparse
import datetime
import json
from pathlib import Path
import re
import tempfile

import check
import journey


def observe(port, db, logfile, side):
    journey.BASE=f"http://127.0.0.1:{port}/api"
    regular=journey.login("fixturestudent",2001,"student")
    teacher=journey.login("fixtureteacher",9,"teacher")
    db.sql(b"""INSERT INTO users (id,username,email,password,role,status,email_verified)
      SELECT 2002,'fixturenotebook','notebook@example.test',password,'student','active',TRUE
      FROM users WHERE id=2001;
      INSERT INTO enrollments(course_id,student_id,status) VALUES (7,2002,'active');""")
    peer=journey.login("fixturenotebook",2002,"student")
    cases=range(800101,800106)
    lessons=",".join(f"({i},7,'Synthetic lesson {i}',{i})" for i in cases)
    db.sql(("INSERT INTO lessons (id,course_id,title,order_index) VALUES "+lessons).encode())
    main="  学习笔记\n第二行 📝  "
    literal="CONVERT(0x"+main.encode().hex()+" USING utf8mb4)"
    db.sql(f"""INSERT INTO lesson_progress(student_id,lesson_id,course_id,notes,updated_at) VALUES
      (2001,800101,7,{literal},'2024-01-02 03:04:05'),
      (2002,800101,7,'Another notebook','2024-01-02 03:04:05'),
      (2001,800102,7,NULL,'2024-01-02 03:04:05'),
      (2001,800103,7,'','2024-01-02 03:04:05'),
      (2001,800104,7,'   ','2024-01-02 03:04:05')""".encode())
    stable={}
    def trace(offset, stmt, ncols, student, lesson):
        with logfile.open("rb") as stream:
            stream.seek(offset)
            log=stream.read().decode(errors="replace")
        prefix=r"(?m)^com\.noncore\.assessment\.mapper\.LessonProgressMapper\.(\w+)\s+"
        queries=re.findall(prefix+r"==>\s+Preparing:[ \t]*([^\r\n]+)",log)
        assert [n for n,s in queries]==[stmt],(side,queries)
        shape=re.fullmatch(r"select (.*?) from lesson_progress where student_id = \? and lesson_id = \?",queries[0][1].strip().lower())
        assert shape,queries
        columns=[n.strip() for n in shape[1].split(",")]
        assert len(columns)==ncols and "notes" in columns
        # Confirm the current logged-in account, never a request-supplied owner.
        params=re.findall(prefix+r"==>\s+Parameters:[ \t]*([^\r\n]+)",log)
        assert params==[(stmt,f"{student}(Long), {lesson}(Long)")],(side,params)
    def get(label,user,who,lesson,expected):
        pos=logfile.stat().st_size
        status,raw=journey.call(f"/lessons/{lesson}/notes",who)
        packet=json.loads(raw)
        assert status==packet["code"]==200 and packet["data"]=={"notes":expected}
        trace(pos,"selectByStudentAndLesson" if side=="old" else "selectLessonNotes",17 if side=="old" else 1,user,lesson)
        stable[label]=(status,packet)
        print(f"PASS {side} {label}: ordinary student GET; 1 SELECT, {17 if side=='old' else 1} columns, exact notebook response")
    get("unicode-and-whitespace",2001,regular,800101,main)
    get("second-notebook",2002,peer,800101,"Another notebook")
    get("null-notes",2001,regular,800102,"")
    get("empty-notes",2001,regular,800103,"")
    get("spaces-only",2001,regular,800104,"   ")
    get("no-record",2001,regular,800105,"")
    pos=logfile.stat().st_size
    status,raw=journey.call("/lessons/800101/notes/by-student?studentId=2001",teacher)
    packet=json.loads(raw)
    row=packet["data"]
    assert status==packet["code"]==200 and row["lessonId"]==800101 and row["studentId"]==2001 and row["notes"]==main
    assert datetime.datetime.fromisoformat(row["updatedAt"])==datetime.datetime(2024,1,2,3,4,5)
    trace(pos,"selectByStudentAndLesson",17,2001,800101)
    stable["adjacent-teacher"]=(status,packet)
    assert db.sql(b"SELECT COUNT(*) FROM lesson_progress WHERE course_id=7;")=="5"
    print(f"PASS {side} teacher notebook read retains timestamp + full progress query; no rows created on GET")
    return stable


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
    with tempfile.TemporaryDirectory(prefix="stucore-lesson-notes-") as tmp:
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
                      "--logging.level.com.noncore.assessment.mapper.LessonProgressMapper=DEBUG"]
                env=check.database_environment(check.clean_environment(folder),port,db.app_pass)
                env["SPRING_DATASOURCE_URL"]=env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong","UTC")
                with check.application(java,["-Duser.timezone=UTC",f"-Djava.io.tmpdir={jtmp}","-jar",str(jar),*cfg],env,folder) as http:
                    results.append(observe(http,db,folder/"app.log",v))
            finally:
                db.close()
    assert results[0] == results[1], "Different public responses after checking generated timestamps separately"
    print("PASS 6 identical student notebook HTTP pairs, 17 -> 1 selected columns and one query, plus one identical teacher notebook response including timestamp")


if __name__ == "__main__":
    main()
