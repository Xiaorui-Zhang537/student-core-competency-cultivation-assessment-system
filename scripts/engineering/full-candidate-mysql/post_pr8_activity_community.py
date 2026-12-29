"""Verify ordinary teacher activity and own-post pagination HTTP on a disposable exact MySQL pair."""
import argparse
import datetime
import json
from pathlib import Path
import re
import signal
import tempfile
import check
import journey


def fixture(db):
    db.sql(b"UPDATE enrollments SET last_access_time=NULL WHERE student_id=2001 AND course_id=7;")


def observe(port, db, logfile, side, recent):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    teacher = journey.login("fixtureteacher",9,"teacher")
    student = journey.login("fixturestudent",2001,"student")
    observations = {}
    sql_pattern = r"(?m)^com\.noncore\.assessment\.mapper\.(PostMapper|PostCommentMapper)\.selectByUserId(?:_COUNT)?\s+==>\s+Preparing:\s*([^\n]+)"
    def get(label, route, token, expected_counts, expected_limits):
        before = logfile.stat().st_size
        status, raw = journey.call(route,token)
        packet = json.loads(raw)
        assert status==packet["code"]==200,(label,status,packet["code"])
        with logfile.open("rb") as f:
            f.seek(before)
            trace=f.read().decode(errors="replace")
        found=re.findall(sql_pattern,trace)
        counts=[m for m,sql in found if re.match(r"select\s+count\s*\(",sql,re.I)]
        limits=[m for m,sql in found if re.search(r"\blimit\s+\?",sql,re.I)]
        assert sorted(counts)==sorted(expected_counts) and sorted(limits)==sorted(expected_limits) and len(found)==len(counts)+len(limits),(side,label,found)
        observations[label]=(status,packet)
        print(f"PASS {side} {label}: {len(counts)} COUNT + {len(limits)} bounded row SELECT")
        return packet["data"]
    post,comment="PostMapper","PostCommentMapper"
    def activity(label,legacy_limits,expected):
        data=get(label,"/teachers/students/2001/activity?days=7&limit=10",teacher,
                 [post,comment] if side=="old" else [], legacy_limits if side=="old" else [post,comment])
        events=[(e["eventType"],e["title"]) for e in data["recentEvents"] if e["eventType"].startswith("community_")]
        assert events==expected,(label,events)
    activity("empty",[],[])
    # Shared time for both databases. Old posts have distinct timestamps for deterministic page 2.
    day=recent.strftime("%Y-%m-%d")
    db.sql(f"""
      INSERT INTO posts(id,title,content,author_id,status,deleted,created_at,updated_at)
      WITH RECURSIVE nums(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM nums WHERE n<200)
      SELECT 940000+n,CONCAT('old ',n),'synthetic',2001,'published',0,
             TIMESTAMP('{day}')-INTERVAL 20 DAY+INTERVAL n SECOND,'2026-01-01' FROM nums;
      INSERT INTO posts(id,title,content,author_id,status,deleted,created_at,updated_at) VALUES
      (940201,'visible','synthetic',2001,'published',0,'{day} 02:00','2026-01-01'),
      (940202,'excluded draft','synthetic',2001,'draft',0,'{day} 04:00','2026-01-01'),
      (940203,'deleted','synthetic',2001,'published',1,'{day} 05:00','2026-01-01');
    """.encode())
    activity("post only",[post],[("community_ask","visible")])
    reply="0123456789"*4
    db.sql(f"""
      INSERT INTO post_comments(id,post_id,author_id,content,status,deleted,created_at,updated_at) VALUES
      (941001,940201,2001,'{reply}','published',0,'{day} 03:00','2026-01-01'),
      (941002,940201,2001,'deleted','published',1,'{day} 06:00','2026-01-01');
    """.encode())
    activity("both",[post,comment],[("community_answer",reply[:32]),("community_ask","visible")])
    for page,id_ in ((1,940201),(2,940200)):
        data=get(f"my-posts page {page}",f"/community/my-posts?page={page}&size=1",student,[post],[post])
        assert data["total"]==201 and data["totalPages"]==201 and data["page"]==page and [p["id"] for p in data["items"]]==[id_]
    return observations

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--root", type=Path, required=True)
    p.add_argument("--java", type=Path, required=True)
    p.add_argument("--image", required=True)
    args = p.parse_args()
    root, java = args.root.resolve(strict=True), args.java.resolve(strict=True)
    check.require(__debug__, "Run without -O")
    versions = ("old", "app")
    archives = [root / v / "backend/target/student-assessment-system-1.0.5.jar" for v in versions]
    schemas = [check.preflight(path, (root / f"{v}.sha256").read_text().strip()) for v, path in zip(versions, archives)]
    check.require(schemas[0] == schemas[1] and schemas[0][1] == 46, "Unexpected packaged schema difference")
    rows_by_version = []
    recent = datetime.datetime.now(datetime.timezone.utc).date() - datetime.timedelta(days=1)
    with tempfile.TemporaryDirectory(prefix="stucore-teacher-community-") as tmp:
        for v, jar, schema in zip(versions, archives, schemas):
            folder = Path(tmp) / v
            folder.mkdir()
            db = check.DisposableMySql(folder, args.image)
            try:
                port = db.create()
                check.initialize(db, *schema)
                fixture(db)
                jtmp, cfg = check.app_options(folder)
                cfg = [s for s in cfg if not s.startswith("--mybatis.configuration.log-impl=")]
                cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                        "--mybatis.configuration.log-impl=org.apache.ibatis.logging.slf4j.Slf4jImpl",
                        "--spring.output.ansi.enabled=never", "--logging.pattern.console=%logger %msg%n"]
                cfg.extend("--logging.level.com.noncore.assessment.mapper."+s+"=DEBUG" for s in ("PostMapper","PostCommentMapper"))
                env = check.database_environment(check.clean_environment(folder), port, db.app_pass)
                env["SPRING_DATASOURCE_URL"] = env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong", "UTC")
                with check.application(java, ["-Duser.timezone=UTC", f"-Djava.io.tmpdir={jtmp}", "-jar", str(jar), *cfg], env, folder) as http:
                    rows_by_version.append(observe(http, db, folder / "app.log", v, recent))
            finally:
                db.close()
    assert rows_by_version[0] == rows_by_version[1], "Complete teacher activity and own-post page envelopes must match"
    print("PASS five complete identical HTTP pairs: empty/post-only/populated teacher activity and two independently counted own-post pages")


if __name__ == "__main__":
    def stop(_sig, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
