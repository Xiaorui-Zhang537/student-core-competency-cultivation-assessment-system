"""Compare article-existence prechecks and complete normal application responses on two disposable, native MySQL databases."""
import argparse
import datetime
import json
from pathlib import Path
import re
import tempfile

import check
import journey


def observe(port, db, logfile, side):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    student = journey.login("fixturestudent", 2001, "student")
    admin = journey.login("fixtureadmin", 101, "admin")
    # Separately exercise the real feedback transaction, including rollback and successful retry.
    import help_article_feedback
    help_article_feedback.verify(port,db)
    db.sql(b"""INSERT INTO help_category (id,name,slug) VALUES (710000,'Article checks','article-checks');
        INSERT INTO help_article (id,category_id,title,slug,content_md,content_html,published,created_at,updated_at) VALUES
        (710001,710000,'Reader','synthetic-read',REPEAT('a',32768),REPEAT('b',32768),1,'2024-01-02','2024-01-03'),
        (710002,710000,'Editor','synthetic-edit',REPEAT('a',32768),REPEAT('b',32768),0,'2024-01-02','2024-01-03'),
        (710003,710000,'Archived','synthetic-remove',REPEAT('a',32768),REPEAT('b',32768),0,'2024-01-02','2024-01-03');""")
    assert db.sql(b"""SELECT COUNT(*),MIN(OCTET_LENGTH(content_md)+OCTET_LENGTH(content_html)),
                    MAX(OCTET_LENGTH(content_md)+OCTET_LENGTH(content_html)) FROM help_article
                    WHERE id BETWEEN 710001 AND 710003""") == "3\t65536\t65536"
    probe = "getArticleById" if side=="old" else "selectExistingArticleId"
    full = "getArticleById"
    stable = {}
    def call(label, method, route, who, data, expected, expected_status=200, row_id=None):
        pos = logfile.stat().st_size
        status, raw = journey.call(route, who, data, method=method)
        packet = json.loads(raw)
        assert status == expected_status and packet["code"] == (200 if status==200 else 1001), (side,label,status,packet.get("code"))
        if expected_status==400:
            assert packet["message"]=="帮助文章不存在"
        with logfile.open("rb") as stream:
            stream.seek(pos)
            log=stream.read().decode(errors="replace")
        prefix=r"(?m)^com\.noncore\.assessment\.mapper\.HelpMapper\.(\w+)\s+"
        executed=re.findall(prefix+r"==>\s+Parameters:",log)
        assert executed == expected, (side,label,executed,expected)
        prepared=re.findall(prefix+r"==>\s+Preparing:[ \t]*([^\r\n]+)",log)
        assert prepared[0][0]==probe
        shape=re.fullmatch(r"select (.*?) from help_article where id = \?", prepared[0][1].strip().lower())
        assert shape, prepared[0][1]
        cols=[n.strip() for n in shape[1].split(",")]
        assert (len(cols)==13 and "content_md" in cols and "content_html" in cols) if side=="old" else cols==["id"]
        stable_packet={**packet}
        if row_id is not None:
            row=packet["data"]
            assert row["id"]==row_id
            stamps=db.sql(f"SELECT created_at,updated_at FROM help_article WHERE id={row_id}".encode()).split("\t")
            assert len(stamps)==2
            for key,value in zip(("createdAt","updatedAt"),stamps):
                assert datetime.datetime.fromisoformat(row[key])==datetime.datetime.fromisoformat(value)
            stable_packet["data"]={k:v for k,v in row.items() if k not in ("createdAt","updatedAt")}
        stable[label]=(status,stable_packet)
        print(f"PASS {side} {label}: {len(cols)} precheck columns, {len(executed)} mapper statements, stable response + DB timestamps where present")
        return packet["data"] if "data" in packet else None

    feedback=call("positive-feedback","POST","/help/articles/710001/feedback?helpful=true&content=Useful",student,{},
        [probe,"insertArticleFeedback","incrementArticleVoteTotals",full],row_id=710001)
    assert feedback["contentMd"]=="a"*32768 and feedback["contentHtml"]=="b"*32768 and feedback["upVotes"]==1
    assert journey.api("/help/articles/synthetic-read?inc=false",student)==feedback
    assert db.sql(b"SELECT helpful,content FROM help_article_feedback WHERE article_id=710001")=="1\tUseful"
    update={"categoryId":710000,"title":" Revised article ","slug":"synthetic-edit","contentMd":" New body ",
            "contentHtml":"<p>New body</p>","tags":"new, new,fixture","published":False}
    saved=call("unpublished-admin-update","PUT","/admin/help/articles/710002",admin,update,
        [probe,"countCategoryById","countArticleSlug","updateArticleAdmin",full],row_id=710002)
    assert (saved["title"],saved["contentMd"],saved["contentHtml"],saved["published"],saved["tags"])==(
        "Revised article","New body","<p>New body</p>",False,"new,fixture")
    assert [r for r in journey.api("/admin/help/articles?published=false",admin) if r["id"]==710002]==[saved]
    call("unpublished-admin-delete","DELETE","/admin/help/articles/710003",admin,None,[probe,"deleteArticleById"])
    assert db.sql(b"SELECT COUNT(*) FROM help_article WHERE id=710003")=="0"
    # Ordinary retry of a removed article: no write, and existence is checked before request-body validation.
    call("removed-delete","DELETE","/admin/help/articles/710003",admin,None,[probe],400)
    call("removed-update","PUT","/admin/help/articles/710003",admin,{},[probe],400)
    call("removed-feedback","POST","/help/articles/710003/feedback?helpful=true",student,{},[probe],400)
    assert db.sql(b"SELECT COUNT(*) FROM help_article_feedback WHERE article_id=710003")=="0"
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
    with tempfile.TemporaryDirectory(prefix="stucore-help-article-") as tmp:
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
                      "--logging.level.com.noncore.assessment.mapper.HelpMapper=DEBUG"]
                env=check.database_environment(check.clean_environment(folder),port,db.app_pass)
                env["SPRING_DATASOURCE_URL"]=env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong","UTC")
                with check.application(java,["-Duser.timezone=UTC",f"-Djava.io.tmpdir={jtmp}","-jar",str(jar),*cfg],env,folder) as http:
                    results.append(observe(http,db,folder/"app.log",v))
            finally:
                db.close()
    assert results[0] == results[1], "Different public responses after checking generated timestamps separately"
    print("PASS 6 matching HTTP pairs; each precheck 13 -> 1 selected columns, excluding 65536 actual body bytes per populated fixture precheck; full article responses, affected rows and rollback+retry unchanged")


if __name__ == "__main__":
    main()
