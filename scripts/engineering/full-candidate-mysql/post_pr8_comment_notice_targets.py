"""Normal comments and replies from a synthetic student; verify actual in-app notifications and author lookups."""
import argparse
import json
from pathlib import Path
import re
import tempfile

import check
import journey


def observe(port, db, logfile, side):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    student = journey.login("fixturestudent",2001,"student")
    # Each action uses its own post, so the existing per-post notification deduplication is not time-dependent.
    # All rows and recipients exist only in this isolated DB; no mail or SSE subscribers.
    cases = [
        ("plain",9,None,False),
        ("distinct-parent",9,101,False),
        ("parent-is-poster",9,9,False),
        ("parent-is-commenter",9,2001,False),
        ("own-post",2001,9,False),
        ("removed-parent",9,101,True),
        ("own-top-level",2001,None,False),
    ]
    for idx,(_,author,parent,removed) in enumerate(cases):
        postid=817300+idx
        db.sql(f"INSERT INTO posts(id,title,content,author_id) VALUES ({postid},'Fixture topic',REPEAT('p',32000),{author})".encode())
        if parent is not None:
            db.sql(f"INSERT INTO post_comments(id,post_id,author_id,content,deleted) VALUES ({817400+idx},{postid},{parent},REPEAT('q',24000),{int(removed)})".encode())
    assert db.sql(b"SELECT COUNT(*) FROM notifications")=="0"
    post_probe="PostMapper."+("selectById" if side=="old" else "selectCommentNotificationTarget")
    parent_probe="PostCommentMapper."+("selectById" if side=="old" else "selectReplyNotificationAuthor")
    base=r"(?m)^com\.noncore\.assessment\.mapper\."
    notices=[]
    answers={}
    for idx,(label,poster,parent,removed) in enumerate(cases):
        postid=817300+idx
        parentid=817400+idx if parent is not None else None
        text="Synthetic classroom discussion: "+"detail "+label
        data={"content":text}
        if parentid is not None:
            data["parentId"]=parentid
        offset=logfile.stat().st_size
        status,body=journey.call(f"/community/posts/{postid}/comments",student,data,method="POST")
        packet=json.loads(body)
        assert (status,packet["code"])==(200,200),(side,label,status,packet["code"])
        row=packet["data"]; cid=int(row["id"])
        assert (row["postId"],row["authorId"],row.get("parentId"),row["content"])==(postid,2001,parentid,text)
        assert cid>817400
        output=db.sql(f"SELECT post_id,author_id,COALESCE(parent_id,0),content,status,deleted FROM post_comments WHERE id={cid}".encode())
        assert output==f"{postid}\t2001\t{parentid or 0}\t{text}\tpublished\t0"
        assert db.sql(f"SELECT comments_count,OCTET_LENGTH(content) FROM posts WHERE id={postid}".encode())=="1\t32000"
        with logfile.open("rb") as f:
            f.seek(offset); logs=f.read().decode(errors="replace")
        names=re.findall(base+r"((?:PostMapper|PostCommentMapper|NotificationMapper)\.\w+)\s+==>\s+Parameters:",logs)
        expected=["PostCommentMapper.insert","PostMapper.incrementComments",post_probe]
        if poster!=2001:
            expected.append("NotificationMapper.insertNotification")
            notices.append((str(poster),"2001","帖子被评论","你的帖子收到了新评论："+text[:30]+"...","post","general","normal","0","post",str(postid),"0","1","1"))
        if parentid is not None:
            expected.append(parent_probe)
            if not removed and parent not in (2001,poster):
                expected.append("NotificationMapper.insertNotification")
                notices.append((str(parent),"2001","评论被回复","你的评论收到了新回复","post","general","normal","0","post",str(postid),"0","1","1"))
        assert names==expected,(side,label,names,expected)
        for method,ident,alias,table in ((post_probe,postid,"p","posts"),(parent_probe,parentid,"c","post_comments")):
            if ident is None: continue
            pattern=base+re.escape(method)
            sql=re.findall(pattern+r"\s+==>\s+Preparing:[ \t]*([^\r\n]+)",logs)
            binds=re.findall(pattern+r"\s+==>\s+Parameters:[ \t]*([^\r\n]+)",logs)
            assert len(sql)==1 and binds==[f"{ident}(Long)"],(side,label,method,sql,binds)
            cols,tail=re.sub(r"\s+"," ",sql[0].lower().strip()).removeprefix("select ").split(" from ",1)
            assert tail==f"{table} {alias} where {alias}.id = ? and {alias}.deleted = false",tail
            cols=re.split(r",\s*",cols)
            if side=="old":
                assert len(cols)==(15 if alias=="p" else 10) and f"{alias}.content" in cols,cols
            else:
                assert cols==(["p.id","p.author_id as authorid"] if alias=="p" else ["c.author_id"]),cols
        actual=db.sql(b"SELECT user_id,sender_id,title,content,type,category,priority,is_read,related_type,related_id,deleted,created_at IS NOT NULL,updated_at IS NOT NULL FROM notifications ORDER BY id")
        assert [tuple(line.split("\t")) for line in actual.splitlines()]==notices,(side,label)
        answers[label]=(packet,actual)
        print(f"PASS {side} {label}: physical mapper order {names}; {len(notices)} cumulative synthetic notices")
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
    with tempfile.TemporaryDirectory(prefix="stucore-comment-notices-") as tmp:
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
                      "--logging.level.com.noncore.assessment.mapper.PostMapper=DEBUG",
                      "--logging.level.com.noncore.assessment.mapper.PostCommentMapper=DEBUG",
                      "--logging.level.com.noncore.assessment.mapper.NotificationMapper=DEBUG"]
                env=check.database_environment(check.clean_environment(folder),port,db.app_pass)
                env["SPRING_DATASOURCE_URL"]=env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong","UTC")
                with check.application(java,["-Duser.timezone=UTC",f"-Djava.io.tmpdir={jtmp}","-jar",str(jar),*cfg],env,folder) as http:
                    results.append(observe(http,db,folder/"app.log",v))
            finally:
                db.close()
    assert results[0]==results[1], "Comment response or stored notices differ"
    print("PASS community comment and reply notification lookups 15 to 2 and 10 to 1 columns; seven normal actions, identical stored post counters, comments, receipts and ordered notifications")


if __name__ == "__main__":
    main()
