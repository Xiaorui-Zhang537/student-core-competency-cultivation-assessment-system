"""Exercise teacher material selection through the ordinary HTTP endpoint on two isolated MySQL apps."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import tempfile

import check
import journey


def observe(port, db, logfile, side):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    token = journey.login("fixtureteacher", 9, "teacher")
    db.sql(b"""INSERT INTO lessons(id,course_id,title,order_index) VALUES
        (817010,7,'Materials A',1),(817011,7,'Materials B',2);
      INSERT INTO file_records(id,original_name,saved_name,file_path,file_size,file_type,mime_type,
        uploader_id,related_type,related_id,download_count,created_at) VALUES
        (817001,'reading-a.txt','a.txt','fixture/not-served/a',10,'txt','text/plain',9,'course',7,3,'2026-01-01 00:00:01'),
        (817002,'reading-b.txt','b.txt','fixture/not-served/b',20,'txt','text/plain',9,'course',7,4,'2026-01-01 00:00:02'),
        (817003,'legacy.txt','c.txt','fixture/not-served/c',30,'txt','text/plain',9,'lesson_material',817010,5,'2026-01-01 00:00:03');
      INSERT INTO lesson_materials(lesson_id,file_id) VALUES (817010,817001),(817011,817001);""")
    url = "/lessons/817010"
    probe = "selectByIds" if side == "old" else "selectExistingIds"
    answers = {}
    def links():
        return db.sql(b"SELECT lesson_id,file_id FROM lesson_materials WHERE lesson_id IN (817010,817011) ORDER BY lesson_id,file_id")
    def metadata():
        return db.sql(b"SELECT * FROM file_records WHERE id IN (817001,817002,817003) ORDER BY id")
    untouched = metadata()

    def request(label, method, route, body, expected_status=200, ids=(), matches=None):
        offset = logfile.stat().st_size
        http, raw = journey.call(url + route, token, body, method=method)
        packet = json.loads(raw)
        assert (http,packet["code"]) == (expected_status,200 if expected_status==200 else 1001), (side,label,http,packet)
        with logfile.open("rb") as fh:
            fh.seek(offset)
            logs = fh.read().decode(errors="replace")
        base = r"(?m)^com\.noncore\.assessment\.mapper\.FileRecordMapper\."
        names = re.findall(base+r"(\w+)\s+==>\s+Parameters:", logs)
        if ids:
            sql = re.findall(base+probe+r"\s+==>\s+Preparing:[ \t]*([^\r\n]+)", logs)
            binds = re.findall(base+probe+r"\s+==>\s+Parameters:[ \t]*([^\r\n]+)", logs)
            rows = re.findall(base+probe+r"\s+<==\s+Total:\s+(\d+)", logs)
            assert len(sql)==1 and binds==[", ".join(f"{x}(Long)" for x in ids)] and rows==[str(matches)], (side,label,sql,binds,rows)
            normal = re.sub(r"\s+", " ", sql[0].lower().strip())
            parts = re.fullmatch(r"select (.*?) from file_records where id in\s*\(\s*([?, ]+)\s*\)", normal)
            assert parts and parts[2].replace(" ","")==",".join("?" for _ in ids),sql
            fields = [s.strip() for s in parts[1].split(",")]
            baseline = "id original_name saved_name file_path file_size file_type mime_type uploader_id related_type related_id download_count created_at".split()
            assert fields==(baseline if side=="old" else ["id"]), (label,fields)
            print(f"PASS {side} {label}: one physical validation SELECT, {matches} rows, {len(fields)} columns")
        data = packet.get("data")
        if isinstance(data,list):
            for row in data:
                # FileRecord.updatedAt is generated in the Java constructor; this is not a stored column.
                stamp = datetime.fromisoformat(row["updatedAt"]).replace(tzinfo=timezone.utc)
                assert abs((stamp-datetime.now(timezone.utc)).total_seconds())<120,(label,stamp)
                row["updatedAt"] = "<verified request-time default>"
        answers[label] = (http,packet)
        print(f"PASS {side} {label}: HTTP {http}, mapper binds {names}")
        return data, names

    good=[817002,817001,817002,None,0]
    data, names = request("replace","PUT","/content",{"materialFileIds":good},ids=(817002,817001),matches=2)
    assert names == [probe,"deleteLessonMaterialsByLessonId","insertLessonMaterials"]
    assert data["lessonId"]==817010 and data["materialFileIds"]==[817002,817001,817002,0]
    populated="817010\t817001\n817010\t817002\n817011\t817001"
    assert links()==populated
    data, names = request("linked-read","GET","/materials",None)
    assert names==["selectFileIdsByLessonId","selectByIds"]
    assert sorted((r["id"],r["originalName"],r["fileSize"],r["downloadCount"]) for r in data)==[
        (817001,"reading-a.txt",10,3),(817002,"reading-b.txt",20,4)]
    _, names=request("stale-selection","PUT","/content",{"materialFileIds":[817002,817099]},400,(817002,817099),1)
    assert names==[probe] and answers["stale-selection"][1]["message"]=="存在无效的文件ID"
    assert links()==populated
    for name, payload in (("omitted",{}),("null",{"materialFileIds":None})):
        data,names=request(name,"PUT","/content",payload)
        assert names==[] and data["materialFileIds"]==[] and links()==populated
    data,names=request("clear","PUT","/content",{"materialFileIds":[]})
    assert names==["deleteLessonMaterialsByLessonId"] and data["materialFileIds"]==[]
    assert links()=="817011\t817001"
    data,names=request("legacy-read","GET","/materials",None)
    assert names[0]=="selectFileIdsByLessonId" and names[-1]=="selectByPurposeAndRelatedId"
    assert [(r["id"],r["originalName"]) for r in data]==[(817003,"legacy.txt")]
    assert metadata()==untouched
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
    with tempfile.TemporaryDirectory(prefix="stucore-lesson-materials-") as tmp:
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
    assert results[0]==results[1], "Teacher material selection responses differ"
    print("PASS teacher material selection: validation 12 to 1 column, physical query count unchanged; full/legacy readback, invalid, no-op, clear and independent associations verified")


if __name__ == "__main__":
    main()
