"""Compare normal authenticated admin overview counts using disposable native MySQL databases."""
import argparse
import datetime
import json
from pathlib import Path
import re
import signal
import tempfile

import check
import journey


def observe(port, db, logfile, side, anchor):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    admin = journey.login("fixtureadmin",101,"admin")
    stable = {}
    # Production MyBatis uses REUSE. Preparing is once per distinct prepared SQL
    # shape in a transaction, whereas Parameters logs every JDBC query execution,
    # including queries with no bind parameters. Keep both metrics separately.
    pat = r"(?m)^com\.noncore\.assessment\.mapper\.(?:AdminDashboardMapper|AdminOverviewCountsMapper)\.(\w+)\s+==>\s+(Preparing|Parameters):[ \t]*([^\r\n]*)"
    def trace(offset, expected):
        with logfile.open("rb") as stream:
            stream.seek(offset)
            events = re.findall(pat, stream.read().decode(errors="replace"))
        preparations = [(name, sql) for name, kind, sql in events if kind == "Preparing"]
        executions = [(name, params) for name, kind, params in events if kind == "Parameters"]
        assert [n for n,p in executions] == expected, (side, "executions", executions, expected)
        assert [n for n,p in preparations] == list(dict.fromkeys(expected)), (side, "preparations", preparations)
        for name, sql in preparations:
            assert sql.lower().startswith("select "), (side,name,sql)
            if name == "countUsersByRole":
                assert "u.deleted = false" in sql and "u.role = ?" in sql
            elif name == "countCoursesByStatus":
                assert "c.deleted = false" in sql and "c.status = ?" in sql
            elif name == "countGradesByLevel":
                assert "g.deleted = 0" in sql and "u.deleted = 0" in sql and "u.role = 'student'" in sql and "UPPER(TRIM(COALESCE(g.grade_level, ''))) = ?" in sql
            elif name == "countOverviewUsers":
                assert "COUNT(CASE WHEN role = 'student'" in sql and "COUNT(CASE WHEN role = 'teacher'" in sql and "COUNT(CASE WHEN role = 'admin'" in sql and "WHERE deleted = false" in sql
            elif name == "countOverviewCourses":
                assert "COUNT(CASE WHEN status = 'draft'" in sql and "COUNT(CASE WHEN status = 'published'" in sql and "COUNT(CASE WHEN status = 'archived'" in sql and "WHERE deleted = false" in sql
            elif name == "countOverviewGradeLevels":
                assert all("UPPER(TRIM(COALESCE(g.grade_level, ''))) = '%s'" % bucket in sql for bucket in "ABCDEF")
                assert "g.deleted = 0" in sql and "u.deleted = 0" in sql and "u.role = 'student'" in sql
            elif name == "countOverviewCommunity":
                assert "SELECT COUNT(1) FROM posts p WHERE p.deleted = false" in sql
                assert "SELECT COUNT(1) FROM post_comments c WHERE c.deleted = false" in sql
            elif name == "countConversationUsageSince":
                assert "COUNT(CASE WHEN c.created_at >= ?" in sql and "COUNT(DISTINCT c.user_id)" in sql and "c.deleted = 0" in sql and "(c.updated_at >= ? OR c.created_at >= ?)" in sql
        for name, values in (("countUsersByRole", ["student","teacher","admin"]),
                             ("countCoursesByStatus", ["draft","published","archived"]),
                             ("countGradesByLevel", list("ABCDEF"))):
            if name in expected:
                assert [params.strip() for n,params in executions if n == name] == [v+"(String)" for v in values], (side,name,executions)
        return len(executions), len(preparations)
    old = ["countOverviewUsers","countOverviewCourses","countPostsAll","countPostCommentsAll","countActiveUsersSince","countOverviewGradeLevels"]
    new = ["countOverviewUsers","countOverviewCourses","countOverviewCommunity","countActiveUsersSince","countOverviewGradeLevels"]
    def snapshot(label,query,days,users,courses,grades,community,active):
        # 'since' is deliberately constructed from the clock at request time, not from a fixture.
        # Verify its actual interval, then compare every other value across the two JVMs.
        start = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
        offset = logfile.stat().st_size
        status, raw = journey.call("/admin/dashboard/overview"+query,admin)
        end = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
        response = json.loads(raw)
        assert status == response["code"] == 200,(side,label,status,response["code"])
        executions, prepares = trace(offset, old if side=="old" else new)
        data = response["data"]
        assert data["daysActiveWindow"] == days
        assert data["users"] == dict(zip(("total","students","teachers","admins"),users))
        assert data["courses"] == dict(zip(("total","draft","published","archived"),courses))
        assert data["grades"] == dict(zip("ABCDEF",grades))
        assert data["community"] == {"posts":community[0],"comments":community[1]}
        assert data["activity"]["activeUsers"] == active
        elapsed = datetime.timedelta(days=days)
        timestamp = datetime.datetime.fromisoformat(data["activity"].pop("since"))
        assert start-elapsed-datetime.timedelta(seconds=1) <= timestamp <= end-elapsed+datetime.timedelta(seconds=1)
        stable[label]=(status,response)
        print(f"PASS {side} {label}: {executions} overview SELECT executions; {prepares} prepares; 'since' checked against request wall time")
    snapshot("initial","",7,(3,1,1,1),(1,0,1,0),(0,)*6,(0,0),0)
    # Native role/status ENUMs keep their real constraints; unknown role/status combinations are covered in H2.
    db.sql(b"""
      INSERT INTO users(id,username,email,password,role,deleted) VALUES
        (970001,'overviewstudent','overviewstudent@example.test','fixture','student',0),
        (970002,'overviewteacher','overviewteacher@example.test','fixture','teacher',0),
        (970003,'overviewdeleted','overviewdeleted@example.test','fixture','student',1),
        (970004,'overviewnull','overviewnull@example.test','fixture','student',NULL);
      INSERT INTO courses(id,title,teacher_id,status,deleted) VALUES
        (971001,'Example A',9,'draft',0),(971002,'Example B',9,'published',0),
        (971003,'Example C',9,'archived',0),(971004,'No status',9,NULL,0),
        (971005,'Deleted',9,'draft',1),(971006,'Unspecified deletion',9,'draft',NULL);
      INSERT INTO posts(id,title,content,author_id,deleted) VALUES
        (972001,'Example','Synthetic',2001,0),(972002,'Deleted','Synthetic',2001,1),
        (972003,'Null marker','Synthetic',2001,NULL),(972004,'Independent status','Synthetic',2001,0);
      UPDATE posts SET status='draft' WHERE id=972004;
      INSERT INTO post_comments(id,post_id,author_id,content,status,deleted) VALUES
        (973001,972001,2001,'One','published',0),(973002,972001,2001,'Two','published',0),
        (973003,972002,2001,'Parent deleted','published',0),(973004,972001,2001,'Status independent','deleted',0),
        (973005,972001,2001,'Deleted marker','published',1),(973006,972001,2001,'Null marker','published',NULL);
      INSERT INTO behavior_events(student_id,course_id,event_type,occurred_at) VALUES
        (2001,7,'fixture',UTC_TIMESTAMP()-INTERVAL 1 DAY),(2001,7,'fixture',UTC_TIMESTAMP()-INTERVAL 1 DAY),
        (970001,7,'fixture',UTC_TIMESTAMP()-INTERVAL 14 DAY);
      INSERT INTO grades(student_id,assignment_id,score,max_score,grade_level,deleted,status)
      VALUES (970003,1058,50,100,'A',0,'draft'),(970004,1058,50,100,'C',0,'draft'),
             (9,1058,50,100,'D',0,'published'),(2001,1058,50,100,'B',1,'draft'),
             (2001,1058,50,100,'F',NULL,'draft'),(2001,1058,50,100,NULL,0,'draft'),
             (2001,1058,50,100,'A+',0,'draft'),(2001,1058,50,100,'',0,'draft');
    """)
    # Two-character native grade column: exercise upper, lower, leading and trailing whitespace and all six buckets.
    values=[]
    for bucket,level in enumerate(("a"," b","C","d ","e","F"),1):
        for n in range(bucket):
            status=("draft","published","returned")[n%3]
            values.append(f"(2001,1058,50,100,'{level}',0,'{status}')")
    db.sql(("INSERT INTO grades(student_id,assignment_id,score,max_score,grade_level,deleted,status) VALUES "+",".join(values)).encode())
    snapshot("default-window","?days=0",7,(5,2,2,1),(5,1,2,1),range(1,7),(2,4),1)
    snapshot("custom-window","?days=30",30,(5,2,2,1),(5,1,2,1),range(1,7),(2,4),2)
    def usage(label,query,days,limit,created,active,messages,ranked):
        offset = logfile.stat().st_size
        status, raw = journey.call("/admin/dashboard/ai-usage-overview"+query,admin)
        packet = json.loads(raw)
        assert status == packet["code"] == 200,(side,label,status,packet["code"])
        original = ["countAiConversationsSince","countAiMessagesSince","countAiActiveUsersSince","aiUsageByUser"]
        updated = ["countConversationUsageSince","countAiMessagesSince","aiUsageByUser"]
        executions, prepares = trace(offset, updated)
        data = packet["data"]
        assert data["days"]==days and data["limit"]==limit and data["summary"] == {
            "conversationCount":created, "activeUsers":active, "messageCount":messages}, (label,data["summary"])
        assert [(r["userId"],r["conversationCount"],r["messageCount"]) for r in data["users"]] == ranked
        stable[label]=(status,packet)
        print(f"PASS {side} {label}: {executions} usage SELECT executions; {prepares} prepares; complete summary, ranking, limits and timestamps")
    usage("empty-usage","?days=0&limit=0",30,20,0,0,0,[])
    # One stable day for both sides; dates in ranked rows are compared too.
    day = anchor.isoformat()
    db.sql(f"""
      INSERT INTO ai_conversations(id,user_id,title,model,pinned,archived,deleted,created_at,updated_at) VALUES
      (978001,2001,'Created only',NULL,0,0,0,'{day}',NULL),
      (978002,2001,'Repeated owner',NULL,0,0,0,'{day}',TIMESTAMP('{day}')-INTERVAL 800 DAY),
      (978003,9,'Updated only',NULL,0,0,0,TIMESTAMP('{day}')-INTERVAL 800 DAY,'{day}'),
      (978004,970001,'Old',NULL,0,0,0,TIMESTAMP('{day}')-INTERVAL 800 DAY,TIMESTAMP('{day}')-INTERVAL 800 DAY),
      (978005,970003,'Deleted user, live conversation',NULL,0,0,0,'{day}','{day}'),
      (978006,2001,'Deleted conversation',NULL,0,0,1,'{day}','{day}'),
      (978007,970001,'No date',NULL,0,0,0,NULL,NULL),
      (978008,970002,'Null deletion marker',NULL,0,0,NULL,NULL,'{day}'),
      (978009,970002,'Longer window',NULL,0,0,0,TIMESTAMP('{day}')-INTERVAL 40 DAY,TIMESTAMP('{day}')-INTERVAL 40 DAY);
      INSERT INTO ai_messages(id,conversation_id,user_id,role,content,created_at) VALUES
      (979001,978001,2001,'user','Synthetic','{day}'),
      (979002,978001,2001,'assistant','Synthetic',TIMESTAMP('{day}')+INTERVAL 1 MINUTE),
      (979003,978003,9,'user','Synthetic','{day}'),
      (979004,978005,970003,'user','Synthetic','{day}'),
      (979005,978006,2001,'user','Synthetic','{day}'),
      (979006,978004,970001,'user','Synthetic','{day}'),
      (979007,978001,2001,'user','Synthetic',TIMESTAMP('{day}')-INTERVAL 800 DAY),
      (979008,978009,970002,'user','Synthetic',TIMESTAMP('{day}')-INTERVAL 40 DAY);
    """.encode())
    usage("short-usage","?days=7&limit=1",7,1,3,3,6,[(2001,2,2)])
    usage("normal-usage","",30,20,3,3,6,[(2001,2,2),(9,1,1)])
    usage("long-usage","?days=999&limit=999",365,100,4,4,7,[(2001,2,2),(9,1,1),(970002,1,1)])
    return stable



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
    anchor = datetime.datetime.now(datetime.timezone.utc).date() - datetime.timedelta(days=1)
    with tempfile.TemporaryDirectory(prefix="stucore-admin-overview-") as tmp:
        for v, jar, schema in zip(versions, archives, schemas):
            folder = Path(tmp) / v
            folder.mkdir()
            db = check.DisposableMySql(folder, args.image)
            try:
                port = db.create()
                check.initialize(db, *schema)
                jtmp, cfg = check.app_options(folder)
                cfg = [s for s in cfg if not s.startswith("--mybatis.configuration.log-impl=")]
                cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                        "--mybatis.configuration.log-impl=org.apache.ibatis.logging.slf4j.Slf4jImpl",
                        "--spring.output.ansi.enabled=never", "--logging.pattern.console=%logger %msg%n"]
                cfg.extend("--logging.level.com.noncore.assessment.mapper."+s+"=DEBUG" for s in ("AdminDashboardMapper","AdminOverviewCountsMapper"))
                env = check.database_environment(check.clean_environment(folder), port, db.app_pass)
                env["SPRING_DATASOURCE_URL"] = env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong", "UTC")
                with check.application(java, ["-Duser.timezone=UTC", f"-Djava.io.tmpdir={jtmp}", "-jar", str(jar), *cfg], env, folder) as http:
                    rows_by_version.append(observe(http, db, folder / "app.log", v, anchor))
            finally:
                db.close()
    assert rows_by_version[0] == rows_by_version[1], "Complete ordinary HTTP responses must match"
    print("PASS identical stable fields on three native admin overview HTTP pairs; community count executions 6 to 5, all grade buckets and activity timestamps verified; four unchanged AI usage HTTP pairs")


if __name__ == "__main__":
    def stop(_sig, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
