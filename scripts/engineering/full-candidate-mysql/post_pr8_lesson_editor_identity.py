"""Check the normal teacher lesson editor create, update, material and delete lifecycle in two disposable native apps."""
import argparse
import json
from datetime import datetime
from pathlib import Path
import re
import tempfile

import check
import journey


def observe(port, db, logfile, side):
    journey.BASE=f"http://127.0.0.1:{port}/api"
    token=journey.login("fixtureteacher",9,"teacher")
    db.sql(b"""INSERT INTO lessons(id,course_id,title,order_index) VALUES (800170,7,'Keep unrelated',1);
      INSERT INTO file_records(id,original_name,saved_name,file_path,file_size,uploader_id)
        VALUES (800170,'fixture.txt','fixture.txt','fixture/not-served',2,9);
      INSERT INTO lesson_materials(lesson_id,file_id) VALUES(800170,800170);""")
    probe="selectLessonById" if side=="old" else "selectActiveLessonId"
    results={}
    def request(label, method, route, payload, order, code=200):
        pos=logfile.stat().st_size
        http,body=journey.call(route,token,payload,method=method)
        packet=json.loads(body)
        assert (http,packet["code"])==(200 if code==200 else 400,code),(side,label,http,packet["code"])
        with logfile.open("rb") as f:
            f.seek(pos); text=f.read().decode(errors="replace")
        prefix=r"(?m)^com\.noncore\.assessment\.mapper\.(LessonMapper|FileRecordMapper)\.(\w+)\s+"
        names=[name for _,name in re.findall(prefix+r"==>\s+Parameters:",text)]
        assert names==order,(side,label,names,order)
        if label in ("edit","remove","stale-edit"):
            sql=re.findall(r"(?m)^com\.noncore\.assessment\.mapper\.LessonMapper\." + probe + r"\s+==>\s+Preparing:[ \t]*([^\r\n]+)",text)
            bindings=re.findall(r"(?m)^com\.noncore\.assessment\.mapper\.LessonMapper\." + probe + r"\s+==>\s+Parameters:[ \t]*([^\r\n]+)",text)
            # REUSE executor prepares once per transaction, but logs each physical bind/execution.
            assert len(sql)==1 and bindings==[f"{lesson}(Long)"]*order.count(probe),(side,label,sql,bindings)
            parsed=re.fullmatch(r"select (.*?) from lessons where id = \? and deleted = false",sql[0].strip().lower()); assert parsed,sql
            fields=[n.strip() for n in parsed[1].split(",")]
            if side=="old": assert len(fields)==16 and {"description","content","course_id"}.issubset(fields)
            else: assert fields==["id"],fields
        data=packet.get("data")
        if isinstance(data,dict):
            stamps=db.sql(f"SELECT created_at, updated_at FROM lessons WHERE id={int(data['id'])}".encode()).split("\t")
            for key, stored in zip(("createdAt","updatedAt"),stamps):
                assert abs((datetime.fromisoformat(data[key])-datetime.fromisoformat(stored)).total_seconds()) <= (1 if label=="create" else 0),(side,label,key,data[key],stored)
                data[key]="<verified stored timestamp>"
        results[label]=(http,packet)
        print(f"PASS {side} {label}, status={http}/{code}, SQL order={names}")
        return data
    large="a"*32768
    created=request("create","POST","/lessons",{"title":"Fixture lesson","description":large,"courseId":7,"orderIndex":2,"duration":45},["insertLesson"])
    lesson=int(created["id"])
    assert lesson > 800170 and created["content"]==created["description"]==large
    url=f"/lessons/{lesson}"
    db.sql(f"INSERT INTO lesson_materials(lesson_id,file_id) VALUES ({lesson},800170)".encode())
    earlier=request("public-read","GET",url,None,["selectLessonById"])
    assert earlier["content"]==large and earlier["courseId"]==7 and earlier["duration"]==45
    edited=request("edit","PUT",url,{"title":"Fixture revised","duration":20},[probe,"updateLesson","selectLessonById"])
    assert edited["content"]==edited["description"]==large and edited["duration"]==20 and edited["title"]=="Fixture revised"
    assert tuple(edited[k] for k in ("courseId","id","orderIndex","isFree"))==tuple(earlier[k] for k in ("courseId","id","orderIndex","isFree"))
    assert db.sql(f"SELECT OCTET_LENGTH(description)+OCTET_LENGTH(content) FROM lessons WHERE id={lesson}".encode())=="65536"
    readback=request("reread","GET",url,None,["selectLessonById"])
    assert readback==edited
    request("remove","DELETE",url,None,[probe,"deleteLessonMaterialsByLessonId","deleteLesson"])
    assert db.sql(f"SELECT deleted,title,OCTET_LENGTH(content) FROM lessons WHERE id={lesson}".encode())=="1\tFixture revised\t32768"
    assert db.sql(b"SELECT lesson_id,file_id FROM lesson_materials WHERE file_id=800170")=="800170\t800170"
    assert db.sql(b"SELECT COUNT(*) FROM file_records WHERE id=800170")=="1"
    request("stale-edit","PUT",url,{"title":"Already removed"},[probe],1600)
    request("removed-read","GET",url,None,["selectLessonById"],1600)
    assert db.sql(b"SELECT title,deleted FROM lessons WHERE id=800170")=="Keep unrelated\t0"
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
    with tempfile.TemporaryDirectory(prefix="stucore-lesson-editor-") as tmp:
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
                      "--logging.level.com.noncore.assessment.mapper.LessonMapper=DEBUG",
                      "--logging.level.com.noncore.assessment.mapper.FileRecordMapper=DEBUG"]
                env=check.database_environment(check.clean_environment(folder),port,db.app_pass)
                env["SPRING_DATASOURCE_URL"]=env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong","UTC")
                with check.application(java,["-Duser.timezone=UTC",f"-Djava.io.tmpdir={jtmp}","-jar",str(jar),*cfg],env,folder) as http:
                    results.append(observe(http,db,folder/"app.log",v))
            finally:
                db.close()
    assert results[0]==results[1], "Normal lesson lifecycle results differ"
    print("PASS teacher editor lifecycle: existence probes 16 to 1 column, no change to full lesson readback, update, association cleanup, soft delete or stale handling")


if __name__ == "__main__":
    main()
