"""Verify ordinary teacher activity student AI pages and teacher roster HTTP on a disposable exact MySQL pair."""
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
    """Normal authenticated reads only. No AI provider or actual conversation is invoked."""
    journey.BASE = f"http://127.0.0.1:{port}/api"
    teacher = journey.login("fixtureteacher", 9, "teacher")
    student = journey.login("fixturestudent", 2001, "student")
    observations = {}
    pattern = r"(?m)^com\.noncore\.assessment\.mapper\.(?:AiConversationMapper|AiMessageMapper)\.(\w+)\s+==>\s+Preparing:\s*([^\n]+)"
    def get(label, route, token, calls=None, compare=True):
        before = logfile.stat().st_size
        status, body = journey.call(route, token)
        packet = json.loads(body)
        assert status == packet["code"] == 200, (side, label, status, packet.get("code"))
        if calls is not None:
            with logfile.open("rb") as stream:
                stream.seek(before)
                found = re.findall(pattern, stream.read().decode(errors="replace"))
            assert [mapper_id for mapper_id, _ in found] == calls, (side, label, found)
            for mapper_id, sql in found:
                if mapper_id in ("listByUser","listByConversation"):
                    assert re.search(r"\blimit\s+\?", sql, re.I), (mapper_id, sql)
                if mapper_id == "selectByIdAndUser":
                    assert re.search(r"where id = \? and user_id = \? and deleted = 0", sql, re.I), sql
            print(f"PASS {side} {label}: {calls}")
        if compare:
            observations[label] = (status, packet)
        return packet["data"]

    route = "/teachers/students/2001/activity?days=7&limit=10"
    legacy = side == "old"
    listing = ["listByUser_COUNT","listByUser"]
    messages = ["selectByIdAndUser","listByConversation","countByConversation"]
    rows = ["listByUser","selectByIdAndUser","listByConversation"]
    def ai_titles(data):
        return [e["title"] for e in data["recentEvents"] if e["eventType"] == "ai"]
    empty = get("no-conversations", route, teacher, ["listByUser_COUNT"] if legacy else ["listByUser"])
    assert ai_titles(empty) == []
    day = recent.strftime("%Y-%m-%d")
    phrase = "0123456789"*4
    db.sql(f"""
    INSERT INTO ai_conversations(id,user_id,title,model,pinned,archived,deleted,last_message_at,created_at,updated_at)
    WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<200)
    SELECT 941000+n,2001,'old','glm-4.6',0,0,0,TIMESTAMP('{day}')-INTERVAL 20 DAY+INTERVAL n SECOND,
           '2026-01-01','2026-01-01' FROM seq;
    INSERT INTO ai_conversations(id,user_id,title,model,pinned,archived,deleted,last_message_at,created_at,updated_at) VALUES
    (941201,2001,'Archived pinned','glm-4.6',1,1,0,'{day} 02:00','2026-01-01','2026-01-03'),
    (941202,2001,'Newer, not pinned','glm-4.6',0,0,0,'{day} 03:00','2026-01-01','2026-01-04'),
    (941203,2001,'Deleted','glm-4.6',1,0,1,'{day} 05:00','2026-01-01','2026-01-05'),
    (941204,2001,'Older update same time','glm-4.6',1,0,0,'{day} 02:00','2026-01-01','2026-01-02');
    """.encode())
    full_calls = listing + messages if legacy else rows
    assert ai_titles(get("no-messages", route, teacher, full_calls)) == ["Archived pinned"]
    db.sql(f"""
    INSERT INTO ai_messages(id,conversation_id,user_id,role,content,created_at)
    WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<104)
    SELECT 943000+n,941201,2001,CASE WHEN n=98 THEN 'UsEr' WHEN n=99 OR n>100 THEN 'user' ELSE 'assistant' END,
        CASE WHEN n=98 THEN '  {phrase}  ' WHEN n=99 THEN '   ' WHEN n>100 THEN 'outside first 100' ELSE 'fixture' END,
        TIMESTAMP('{day}')+INTERVAL n SECOND FROM seq;
    """.encode())
    assert ai_titles(get("first-100-plus", route, teacher, full_calls)) == [phrase[:32]]
    for page, uid in ((1,941201),(2,941204)):
        data = get(f"student-conversations-{page}", f"/ai/conversations?page={page}&size=1", student, listing)
        assert (data["page"],data["total"],data["totalPages"],[r["id"] for r in data["items"]]) == (page,203,203,[uid])
    for page, seq in ((1,range(1,101)),(2,range(101,105))):
        data = get(f"student-messages-{page}", f"/ai/conversations/941201/messages?page={page}&size=100", student, messages)
        assert (data["page"],data["total"],data["totalPages"],[r["id"] for r in data["items"]]) == (page,104,2,[943000+i for i in seq])
    # The original ownership-protected getConversation tries the same legacy normalization inside a
    # read-only transaction. Compare attempt, event and actual stored value; do not assume the driver permits a write.
    db.sql(b"UPDATE ai_conversations SET model='z-ai/glm-4.5-air', updated_at='2026-01-03' WHERE id=941201")
    with logfile.open("rb") as stream:
        stream.seek(0,2)
        start=stream.tell()
    get("existing-legacy-alias", route, teacher)
    with logfile.open("rb") as stream:
        stream.seek(start)
        trace=re.findall(pattern,stream.read().decode(errors="replace"))
    assert [name for name,sql in trace].count("update") == 1 and any(name=="selectByIdAndUser" for name,sql in trace)
    actual_model=db.sql(b"SELECT model FROM ai_conversations WHERE id=941201")
    assert actual_model in ("z-ai/glm-4.5-air","glm-4.5-air")
    observations["stored-legacy-model"]=actual_model
    print(f"PASS {side} legacy normalization attempt; stored value {actual_model!r}")

    db.sql(b"""
      INSERT INTO courses(id,title,teacher_id,status) VALUES(945000,'Page fixture',9,'published');
      INSERT INTO users(id,username,email,password,role,nickname,student_no,status,deleted)
      WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<501)
      SELECT 946000+n,CONCAT('fixtureperson',n),CONCAT('fixtureperson',n,'@example.test'),'unused','student',
             IF(MOD(n,2)=0,CONCAT('Blue',n),NULL),CONCAT('R-',LPAD(n,3,'0')),'active',0 FROM seq;
      INSERT INTO enrollments(student_id,course_id,status,progress,enrolled_at)
      WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<501)
      SELECT 946000+n,945000,'active',MOD(n,100),TIMESTAMP('2026-01-03')-INTERVAL n SECOND FROM seq;
    """)
    roster = "/teachers/students/basic?courseId=945000"
    for label,query,total,ids in (
        ("first","&page=1&size=10",501,range(1,11)),
        ("middle","&page=25&size=10",501,range(241,251)),
        ("last","&page=51&size=10",501,[501]),
        ("beyond","&page=52&size=10",501,[]),
        ("not-found","&page=1&size=10&keyword=absent",0,[]),
        ("nickname","&page=2&size=2&keyword=bLuE",250,[6,8]),
        ("number","&page=1&size=10&keyword=r-501",1,[501]),
        ("space-not-trimmed","&page=1&size=10&keyword=%20bLuE%20",0,[])):
        data=get("roster-"+label,roster+query,teacher,[])
        assert data["total"]==total and [r["studentId"] for r in data["items"]]==[946000+i for i in ids], (side,label)
    if not legacy:
        data=get("roster-large-page",roster+"&page=2147483647&size=2147483647",teacher,[],False)
        assert data["total"]==501 and data["page"]==data["size"]==2147483647 and data["items"]==[]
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
    with tempfile.TemporaryDirectory(prefix="stucore-ai-roster-") as tmp:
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
                cfg.extend("--logging.level.com.noncore.assessment.mapper."+s+"=DEBUG" for s in ("AiConversationMapper","AiMessageMapper"))
                env = check.database_environment(check.clean_environment(folder), port, db.app_pass)
                env["SPRING_DATASOURCE_URL"] = env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong", "UTC")
                with check.application(java, ["-Duser.timezone=UTC", f"-Djava.io.tmpdir={jtmp}", "-jar", str(jar), *cfg], env, folder) as http:
                    rows_by_version.append(observe(http, db, folder / "app.log", v, recent))
            finally:
                db.close()
    assert rows_by_version[0] == rows_by_version[1], "Complete ordinary HTTP responses must match"
    print("PASS identical ordinary teacher AI activity, own conversation/message pages, teacher roster pages; full empty extreme page on candidate")


if __name__ == "__main__":
    def stop(_sig, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
