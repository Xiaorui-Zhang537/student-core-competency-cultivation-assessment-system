"""Compare the ordinary teacher course-edit endpoint on otherwise identical disposable native apps."""
import argparse
from datetime import datetime
import json
from pathlib import Path
import re
import tempfile

import check
import journey


def observe(port, db, logfile, side):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    token = journey.login("fixtureteacher",9,"teacher")
    db.sql(b"""INSERT INTO courses(id,title,teacher_id,description,content,enrollment_count,rating,
        review_count,created_at,updated_at,deleted) VALUES
      (817100,'Course A',9,'Original',REPEAT('x',32000),23,4.7,6,'2026-01-02 12:34:56','2026-01-02 12:34:56',0),
      (817101,'Course B',9,'Keep unrelated','Other',7,3.7,2,'2026-01-02 12:34:56','2026-01-02 12:34:56',0),
      (817102,'Legacy',9,'Original','Legacy material',NULL,NULL,NULL,'2026-01-02 12:34:56','2026-01-02 12:34:56',0),
      (817103,'Removed',9,'Original','Removed material',3,3.8,1,'2026-01-02 12:34:56','2026-01-02 12:34:56',1)""")
    full="selectCourseById"
    probe=full if side=="old" else "selectCourseEditBaseline"
    answers={}
    preserved=lambda:db.sql(b"SELECT * FROM courses WHERE id IN (817101,817103) ORDER BY id")
    unrelated=preserved()

    def request(label, method, cid, body, order, code=200):
        offset=logfile.stat().st_size
        status, raw=journey.call(f"/courses/{cid}",token,body,method=method)
        packet=json.loads(raw)
        assert (status,packet["code"])==(200 if code==200 else 400,code),(side,label,status,packet["code"])
        with logfile.open("rb") as fh:
            fh.seek(offset); logs=fh.read().decode(errors="replace")
        base=r"(?m)^com\.noncore\.assessment\.mapper\.CourseMapper\."
        names=re.findall(base+r"(\w+)\s+==>\s+Parameters:",logs)
        assert names==order,(side,label,names,order)
        if method=="PUT":
            sql=re.findall(base+probe+r"\s+==>\s+Preparing:[ \t]*([^\r\n]+)",logs)
            params=re.findall(base+probe+r"\s+==>\s+Parameters:[ \t]*([^\r\n]+)",logs)
            assert sql and params==[f"{cid}(Long)"]*names.count(probe),(side,label,len(sql),params)
            for q in sql:
                q=re.sub(r"\s+"," ",q.strip().lower())
                projection, query_tail=q.removeprefix("select ").split(" from courses c ",1)
                if side=="old":
                    assert query_tail=="left join users u on c.teacher_id = u.id where c.id = ? and c.deleted = false",query_tail
                    assert projection.endswith("coalesce(u.nickname, u.username) as teacher_name"),projection
                    assert len(re.findall(r"\bc\.\w+",projection))==25,projection
                else:
                    assert query_tail=="where c.id = ? and c.deleted = false",query_tail
                    assert re.split(r",\s*",projection)=="c.id c.title c.enrollment_count c.rating c.review_count c.created_at".split(),projection
        data=packet.get("data")
        if isinstance(data,dict):
            # Keep every public field for cross-build equality; independently verify the update clock against storage.
            stored=db.sql(f"SELECT updated_at FROM courses WHERE id={cid}".encode())
            assert datetime.fromisoformat(data["updatedAt"])==datetime.fromisoformat(stored),(side,label,data["updatedAt"],stored)
            data["updatedAt"]="<verified stored timestamp>"
        answers[label]=(status,packet)
        print(f"PASS {side} {label} HTTP {status}/{code}; mapper binds {names}")
        return data

    payload=dict(title="Course A",description="Updated description",content="Course outline",teacherId=9,
                 category="education",difficulty="intermediate",duration=38,maxStudents=52,status="draft",
                 price=15,tags="fixture",objectives="Discuss examples",requirements="Read Chapter 1")
    before=request("initial","GET",817100,None,[full])
    assert before["content"]=="x"*32000 and before["teacherName"]=="fixtureteacher"
    # Unchanged title skips the duplicate check, then returns the ordinary full course.
    saved=request("edit","PUT",817100,payload,[probe,"updateCourse",full])
    for k,v in payload.items():
        assert saved[k]==v,(k,v,saved[k])
    for key in ("id","teacherName","enrollmentCount","rating","reviewCount","createdAt"):
        assert saved[key]==before[key],key
    assert (saved["enrollmentCount"],saved["rating"],saved["reviewCount"])==(23,4.7,6)
    assert request("detail","GET",817100,None,[full])==saved
    dup=dict(payload,title="Course B")
    request("duplicate-title","PUT",817100,dup,[probe,"checkTitleExists"],1201)
    assert request("after-duplicate","GET",817100,None,[full])==saved
    changed=request("rename","PUT",817100,dict(payload,title="Course A revised"),[probe,"checkTitleExists","updateCourse",full])
    assert changed==dict(saved,title="Course A revised")
    legacy=request("legacy-statistics","PUT",817102,dict(payload,title="Legacy"),[probe,"updateCourse",full])
    assert (legacy["enrollmentCount"],legacy["rating"],legacy["reviewCount"])==(0,0,0)
    assert db.sql(b"SELECT enrollment_count,rating,review_count FROM courses WHERE id=817102")=="0\t0.0\t0"
    request("removed","PUT",817103,payload,[probe],1200)
    assert preserved()==unrelated
    return answers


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
    with tempfile.TemporaryDirectory(prefix="stucore-course-edit-") as tmp:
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
                      "--logging.level.com.noncore.assessment.mapper.CourseMapper=DEBUG"]
                env=check.database_environment(check.clean_environment(folder),port,db.app_pass)
                env["SPRING_DATASOURCE_URL"]=env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong","UTC")
                with check.application(java,["-Duser.timezone=UTC",f"-Djava.io.tmpdir={jtmp}","-jar",str(jar),*cfg],env,folder) as http:
                    results.append(observe(http,db,folder/"app.log",v))
            finally:
                db.close()
    assert results[0]==results[1], "Teacher course update responses differ"
    print("PASS course edit baseline 26 to 6 columns without users JOIN; same full readback, update, duplicate-title, nullable stats and stale selection")


if __name__ == "__main__":
    main()
