"""Pair ordinary student enrolled-course pages on disposable native MySQL only."""
import argparse
import json
from pathlib import Path
import re
import signal
import tempfile
from urllib.parse import urlencode
import check
import journey

def cid(n):
    return 7 if n == 0 else 910000 + (17*n % 27)

def fixture(db):
    sql = [
        "UPDATE courses SET title='Tie even 0',description='synthetic 0',difficulty='advanced' WHERE id=7",
        "UPDATE enrollments SET enrolled_at='2025-05-04 00:00:00' WHERE student_id=2001 AND course_id=7",
        "INSERT INTO users(id,username,email,password,role,status,email_verified) SELECT 4200,'otherstudent','otherstudent@example.test',password,'student','active',TRUE FROM users WHERE id=2001",
        "INSERT INTO courses(id,title,teacher_id,status) VALUES (919999,'Tie even unrelated',9,'published')",
        "INSERT INTO enrollments(student_id,course_id,status,enrolled_at) VALUES (4200,919999,'active','2025-06-04')",
    ]
    for n in range(1,27):
        timestamp = "NULL" if n >= 25 else "'2025-05-03 00:00:00'"
        parity = "even" if n%2==0 else "odd"
        difficulty = ("beginner","intermediate","advanced")[n%3]
        sql.append(f"INSERT INTO courses(id,title,description,difficulty,teacher_id,status) VALUES ({cid(n)},'Tie {parity} {n}','synthetic {n}','{difficulty}',9,'published')")
        sql.append(f"INSERT INTO enrollments(id,student_id,course_id,status,enrolled_at) VALUES ({910000+n},2001,{cid(n)},'active',{timestamp})")
    db.sql((";\n".join(sql)+";").encode(),timeout=60)

def observe(port,db,log,side):
    journey.BASE=f"http://127.0.0.1:{port}/api"
    token=journey.login("fixturestudent",2001,"student")
    order=[0]+list(range(24,0,-1))+[26,25]
    out={}
    for keyword in ("","  even  "):
        expect=[cid(n) for n in order if not keyword or n%2==0]
        result=[]
        snapshots={}
        def read(page,size):
            before=log.stat().st_size
            status,raw=journey.call("/students/my-courses/paged?"+urlencode({"page":page,"size":size,"q":keyword}),token)
            packet=json.loads(raw)
            assert status==packet["code"]==200,(side,page,size,status)
            data=packet["data"]
            assert data["total"]==len(expect) and data["page"]==page and data["size"]==size,(side,page,data)
            assert data["totalPages"]==(len(expect)+size-1)//size
            with log.open("rb") as f:
                f.seek(before)
                trace=f.read().decode(errors="replace")
            rows=re.findall(r"(?m)^com\.noncore\.assessment\.mapper\.EnrollmentMapper\.selectStudentCoursesPaged\s+==>\s+Preparing:\s*([^\n]+)",trace)
            assert len(rows)==1 and "order by e.enrolled_at desc" in rows[0].lower(),(side,rows)
            assert ("e.id desc" in rows[0].lower())==(side=="app"),(side,rows)
            assert all(row["id"] in expect for row in data["items"]), (side,page)
            return data["items"]
        full=read(1,100)
        assert len(full)==len(expect) and set(row["id"] for row in full)==set(expect)
        snapshots={row["id"]:row for row in full}
        for page in range(1,(len(expect)+11)//12+1):
            rows=read(page,12)
            assert all(row==snapshots[row["id"]] for row in rows)
            result.extend(row["id"] for row in rows)
        repeat=read(1,12)
        assert all(row==snapshots[row["id"]] for row in repeat)
        duplicate=len(result)-len(set(result)); missing=len(set(expect)-set(result))
        if side=="app":
            assert result==expect and [r["id"] for r in full]==expect and [r["id"] for r in repeat]==expect[:12],(side,keyword,result,expect)
            assert not duplicate and not missing
        print(f"PASS {side} {'filtered' if keyword else 'unfiltered'}: total={len(expect)}, duplicate across pages={duplicate}, missing={missing}; {'unique tie order confirmed' if side=='app' else 'old order recorded, not asserted'}")
        out[keyword]=snapshots
    # Existing GET route performs ordinary synthetic progress synchronization; no data outside student changed.
    assert db.sql(b"SELECT COUNT(*) FROM enrollments WHERE student_id=4200 AND course_id=919999 AND progress=0")== "1"
    return out

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--root",type=Path,required=True)
    p.add_argument("--java",type=Path,required=True)
    p.add_argument("--image",required=True)
    args=p.parse_args()
    root,java=args.root.resolve(strict=True),args.java.resolve(strict=True)
    check.require(__debug__,"Run without -O")
    versions=("old","app")
    archives=[root/v/"backend/target/student-assessment-system-1.0.5.jar" for v in versions]
    schemas=[check.preflight(path,(root/f"{v}.sha256").read_text().strip()) for v,path in zip(versions,archives)]
    check.require(schemas[0]==schemas[1] and schemas[0][1]==46,"Unexpected packaged schema difference")
    results=[]
    with tempfile.TemporaryDirectory(prefix="stucore-course-ties-") as tmp:
        for v,jar,schema in zip(versions,archives,schemas):
            folder=Path(tmp)/v
            folder.mkdir()
            db=check.DisposableMySql(folder,args.image)
            try:
                port=db.create()
                check.initialize(db,*schema)
                fixture(db)
                jtmp,cfg=check.app_options(folder)
                cfg=[s for s in cfg if not s.startswith("--mybatis.configuration.log-impl=")]
                cfg+=["--spring.sql.init.mode=never","--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                      "--mybatis.configuration.log-impl=org.apache.ibatis.logging.slf4j.Slf4jImpl",
                      "--spring.output.ansi.enabled=never","--logging.pattern.console=%logger %msg%n",
                      "--logging.level.com.noncore.assessment.mapper.EnrollmentMapper=DEBUG"]
                env=check.database_environment(check.clean_environment(folder),port,db.app_pass)
                env["SPRING_DATASOURCE_URL"]=env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong","UTC")
                with check.application(java,["-Duser.timezone=UTC",f"-Djava.io.tmpdir={jtmp}","-jar",str(jar),*cfg],env,folder) as http:
                    results.append(observe(http,db,folder/"app.log",v))
            finally:
                db.close()
    assert results[0]==results[1],"Full course rows changed other than tie ordering"
    print("PASS full course fields by ID identical; exact candidate unique tie order across pages, filtered/unfiltered repeat")

if __name__=="__main__":
    signal.signal(signal.SIGTERM,lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    main()
