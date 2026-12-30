"""Paired native MySQL: ordinary tagged posts, case-insensitive filter and existing tag metadata."""
import argparse
import json
from pathlib import Path
import re
import tempfile

import check
import journey


def observe(port,db,logfile,side):
    journey.BASE=f"http://127.0.0.1:{port}/api"
    token=journey.login("fixturestudent",2001,"student")
    db.sql(b"""INSERT INTO tags(id,name,description,color,posts_count,created_at) VALUES
       (818601,'FixtureAlpha',REPEAT('a',200),'#CCC111',3,'2026-01-01'),
       (818602,'FixtureBeta',REPEAT('b',200),'#DDD222',2,'2026-01-02'),
       (818603,'FixtureEmpty',NULL,NULL,0,'2026-01-03')""")
    byname="selectByName" if side=="old" else "selectIdByName"
    bynames="selectByNames" if side=="old" else "selectIdentitiesByNames"
    answers={}
    def request(label,method,path,data,expected,ok=True):
        pos=logfile.stat().st_size
        status,raw=journey.call(path,token,data,method=method); pkt=json.loads(raw)
        assert (status==200 and pkt["code"]==200)==ok,(side,label,status,pkt["code"])
        with logfile.open("rb") as f:
            f.seek(pos); logs=f.read().decode(errors="replace")
        prefix=r"(?m)^com\.noncore\.assessment\.mapper\.TagMapper\."
        names=re.findall(prefix+r"(\w+)\s+==>\s+Parameters:",logs)
        assert names==expected,(side,label,names,expected)
        for name,sql in re.findall(prefix+r"(\w+)\s+==>\s+Preparing:[ \t]*([^\r\n]+)",logs):
            if name not in (byname,bynames): continue
            cols,tail=re.sub(r"\s+"," ",sql.lower().strip()).removeprefix("select ").split(" from tags where ",1)
            if name==byname: assert tail=="name = ?",tail
            else: assert re.fullmatch(r"name in\s*\(\s*\?(?:\s*,\s*\?)*\s*\)",tail),tail
            fields=re.split(r",\s*",cols)
            assert fields==(("id name description color posts_count created_at".split()) if side=="old" else (["id"] if name==byname else ["id","name"])),fields
        answers[label]=(status,pkt)
        print(f"PASS {side} {label}: HTTP {status}/{pkt['code']}; physical tag mapper calls {names}")
        return pkt.get("data")
    base="/community/posts"
    payload={"title":"Synthetic discussion","content":"Example","category":"study","tags":["FixtureBeta","FixtureAlpha"]}
    created=request("create-existing","POST",base,payload,[bynames])
    pid=int(created["id"]); detail=f"{base}/{pid}"
    links=lambda:db.sql(f"SELECT tag_id FROM post_tags WHERE post_id={pid} ORDER BY id".encode()).splitlines()
    assert links()==["818602","818601"]
    fixed=lambda:db.sql(f"UPDATE posts SET created_at='2026-01-10',updated_at='2026-01-10' WHERE id={pid}".encode())
    fixed()
    page=request("search-collation","GET",base+"?tag=fixturealpha&page=1&size=10",None,[byname])
    assert ([i["id"] for i in page["items"]],page["total"])==([pid],1)
    assert page["items"][0]["author"]["username"]=="fixturestudent" and page["items"][0]["content"]=="Example"
    for label,tag in (("unknown","FixtureMissing"),("empty-existing","FixtureEmpty")):
        page=request(label,"GET",base+f"?tag={tag}&page=1&size=10",None,[byname])
        assert page["items"]==[] and page["total"]==0
    request("mixed-existing-and-new","PUT",detail,dict(payload,tags=["FixtureAlpha","FixtureNew"]),[bynames,"batchInsert"])
    new=db.sql(b"SELECT id FROM tags WHERE name='FixtureNew'")
    assert int(new)>818603 and links()==["818601",new]
    fixed()
    page=request("search-new","GET",base+"?tag=FixtureNew&page=1&size=10",None,[byname])
    assert [i["id"] for i in page["items"]]==[pid]
    request("untouched","PUT",detail,{k:v for k,v in payload.items() if k!="tags"},[])
    assert links()==["818601",new]
    request("clear","PUT",detail,dict(payload,tags=[]),[])
    assert links()==[]
    page=request("after-clear","GET",base+"?tag=FixtureAlpha&page=1&size=10",None,[byname])
    assert page["items"]==[] and page["total"]==0
    shown=request("full-display","GET","/community/search/tags?keyword=FixtureAlpha&limit=2",None,["searchTags"])
    assert len(shown)==1 and (shown[0]["name"],shown[0]["description"],shown[0]["color"],shown[0]["postsCount"])==("FixtureAlpha","a"*200,"#CCC111",3)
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
    with tempfile.TemporaryDirectory(prefix="stucore-tag-identities-") as tmp:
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
                      "--logging.level.com.noncore.assessment.mapper.TagMapper=DEBUG"]
                env=check.database_environment(check.clean_environment(folder),port,db.app_pass)
                env["SPRING_DATASOURCE_URL"]=env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong","UTC")
                with check.application(java,["-Duser.timezone=UTC",f"-Djava.io.tmpdir={jtmp}","-jar",str(jar),*cfg],env,folder) as http:
                    results.append(observe(http,db,folder/"app.log",v))
            finally:
                db.close()
    assert results[0]==results[1], "Tag writes, public metadata or search response differ"
    print("PASS ten native HTTP cases: six-to-one by name and six-to-two batch projections; filter pagination, full tag metadata and binding order preserved")
if __name__=="__main__":
    main()
