"""Read-only product baseline; actual authorized local HTTP, mapper ResultSet headers and totals.
Only seeded disposable MySQL; all names/content are synthetic. Never print or retain tokens or raw TRACE rows.
"""
import argparse
import datetime
import json
import re
import signal
import tempfile
from pathlib import Path
import check
import journey

AUTH = ["author_username", "author_nickname", "author_display_name", "author_avatar"]
POST = "id title content category author_id pinned anonymous allow_comments views likes_count comments_count status created_at updated_at deleted".split() + AUTH
COMMENT = "id post_id author_id parent_id content likes_count status created_at updated_at deleted".split() + AUTH


def observe(port, db, logfile, side, recent):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    teacher = journey.login("fixtureteacher", 9, "teacher")
    student = journey.login("fixturestudent", 2001, "student")
    observed={}
    day = recent + " 02:00:00"
    body = "S" * 32768
    reply = "甲"*29 + "🧠X🧪 synthetic reply"
    expected_reply = reply.encode("utf-16-le")[:64].decode("utf-16-le")
    assert expected_reply != reply[:32]
    def request(url,token):
        offset=logfile.stat().st_size
        status, raw=journey.call(url,token)
        packet=json.loads(raw)
        assert status==packet["code"]==200, (url,status)
        with logfile.open("rb") as f:
            f.seek(offset)
            trace=f.read().decode(errors="replace")
        return packet["data"],trace
    def activity(case,counts,want):
        data,trace=request("/teachers/students/2001/activity?days=7&limit=10",teacher)
        events=[(e["eventType"],e["title"]) for e in data["recentEvents"] if e["eventType"].startswith("community_")]
        assert events==want, (side,case,events)
        observed[case]=data
        for mapper,columns,num,alias in zip(("PostMapper","PostCommentMapper"),(POST,COMMENT),counts,("p","c")):
            method="selectByUserId" if side=="old" else "selectLatestActivityText"
            mapper_trace=[line for line in trace.splitlines() if line.startswith("com.noncore.assessment.mapper."+mapper+".")]
            other="selectLatestActivityText" if side=="old" else "selectByUserId"
            assert not any(mapper+"."+other+" " in line or "_COUNT " in line for line in mapper_trace)
            name=f"com.noncore.assessment.mapper.{mapper}.{method}"
            lines=[line[len(name):] for line in trace.splitlines() if line.startswith(name+" ")]
            assert not any(name+"_COUNT" in line for line in trace.splitlines())
            sqls=[s.split("Preparing: ",1)[1] for s in lines if "Preparing: " in s]
            assert len(sqls)==1, (case,mapper,len(sqls))
            sql=" ".join(sqls[0].lower().split())
            assert ("left join users" in sql)==(side=="old") and "author_id = ?" in sql and f"{alias}.deleted = false" in sql,sql
            if side=="app": columns=["eventtext","createdat"]
            assert re.search(rf"order by {alias}[.]created_at desc limit [+?0-9]+$",sql),sql
            if alias=="p": assert ("p.status = ?" if side=="old" else "p.status = 'published'") in sql,sql
            else: assert "c.status =" not in sql,sql
            assert not re.search(r"created_at\s*[<>]",sql),sql
            totals=[int(s.split("Total: ",1)[1]) for s in lines if "Total: " in s]
            assert totals==[num], (case,mapper,totals)
            headers=[s.split("Columns: ",1)[1].lower().split(", ") for s in lines if "Columns: " in s]
            assert headers==([columns] if num else []),(case,mapper,headers)
            print(f"PASS {side} {case} {mapper}: 1 bounded SELECT, {num} JDBC row(s), {len(columns) if num else 'no populated'} result columns",flush=True)
    db.sql(b"UPDATE enrollments SET last_access_time=NULL WHERE student_id=2001 AND course_id=7")
    activity("empty",(0,0),[])
    # utf8mb4 hex for all synthetic text: no shell escaping, real emoji UTF-16 length distinction.
    db.sql(f"""
      INSERT INTO posts(id,title,content,author_id,status,deleted,created_at,updated_at) VALUES
        (940201,'Visible',REPEAT('S',32768),2001,'published',0,'{day}','{day}'),
        (940202,'Draft','skip',2001,'draft',0,'{recent} 04:00','{day}'),
        (940203,'Deleted','skip',2001,'published',1,'{recent} 05:00','{day}');
      INSERT INTO post_comments(id,post_id,author_id,content,status,deleted,created_at,updated_at) VALUES
        (941001,940201,2001,CONVERT(UNHEX('{reply.encode().hex()}') USING utf8mb4),'hidden',0,'{day}','{day}'),
        (941002,940201,2001,'skip','published',1,'{recent} 06:00','{day}');
    """.encode())
    activity("both-tied",(1,1),[("community_ask","Visible"),("community_answer",expected_reply)])
    data,trace=request("/community/my-posts?page=1&size=1",student)
    assert data["total"]==1 and len(data["items"])==1 and data["items"][0]["content"]==body
    assert ".selectByUserId_COUNT" in trace
    observed["public-own-post"]=data
    print("PASS public own-post list returns full 32768-byte body, one published row and exact pagination count",flush=True)
    db.sql(b"UPDATE post_comments SET deleted=1 WHERE id=941001")
    activity("post-only",(1,0),[("community_ask","Visible")])
    db.sql(b"UPDATE post_comments SET deleted=0 WHERE id=941001; UPDATE posts SET deleted=1 WHERE id=940201")
    activity("comment-only",(0,1),[("community_answer",expected_reply)])
    db.sql(b"UPDATE posts SET deleted=0 WHERE id=940201")
    db.sql(b"UPDATE posts SET created_at=UTC_TIMESTAMP()-INTERVAL 30 DAY WHERE id=940201; UPDATE post_comments SET created_at=UTC_TIMESTAMP()-INTERVAL 30 DAY WHERE id=941001")
    activity("expired",(1,1),[])
    print("PASS preserved ask/answer equal-time ordering, no SQL cutoff, Java UTF-16 prefix, hidden non-deleted reply and excluded draft/deleted rows",flush=True)


    return observed


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--root",type=Path,required=True)
    p.add_argument("--java",type=Path,required=True)
    p.add_argument("--image",required=True)
    args=p.parse_args()
    root=args.root.resolve(strict=True)
    observations=[]
    recent=(datetime.datetime.now(datetime.timezone.utc).date()-datetime.timedelta(days=1)).isoformat()
    for side in ("old","app"):
        jar=root/side/"backend/target/student-assessment-system-1.0.5.jar"
        schema=check.preflight(jar,(root/f"{side}.sha256").read_text().strip())
        check.require(__debug__ and schema[1]==46,"Unexpected packaged schema")
        with tempfile.TemporaryDirectory(prefix="stucore-teacher-width-") as tmp:
            folder=Path(tmp)
            db=check.DisposableMySql(folder,args.image)
            try:
                port=db.create()
                check.initialize(db,*schema)
                jtmp,cfg=check.app_options(folder)
                cfg=[s for s in cfg if not s.startswith("--mybatis.configuration.log-impl=")]
                cfg+=["--spring.sql.init.mode=never","--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver","--mybatis.configuration.log-impl=org.apache.ibatis.logging.slf4j.Slf4jImpl","--spring.output.ansi.enabled=never","--logging.pattern.console=%logger %msg%n"]
                cfg.extend("--logging.level.com.noncore.assessment.mapper."+s+"=TRACE" for s in ("PostMapper","PostCommentMapper"))
                env=check.database_environment(check.clean_environment(folder),port,db.app_pass)
                env["SPRING_DATASOURCE_URL"]=env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong","UTC")
                with check.application(args.java.resolve(strict=True),["-Duser.timezone=UTC",f"-Djava.io.tmpdir={jtmp}","-jar",str(jar),*cfg],env,folder) as http:
                    observations.append(observe(http,db,folder/"app.log",side,recent))
            finally:
                db.close()
    assert observations[0]==observations[1], "Complete controlled HTTP data mismatch"
    print("PASS identical complete data for 5 teacher views and public full own-post view across isolated native MySQL pair",flush=True)


if __name__=="__main__":
    def stop(_sig,_frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM,stop)
    main()
