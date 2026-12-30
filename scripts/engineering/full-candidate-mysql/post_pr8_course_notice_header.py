"""Check normal teacher course/assignment notifications when the course display lookup is projected."""
import argparse
import json
from pathlib import Path
import re
import signal
import tempfile

import check
import journey


def observe(port, db, logfile, side):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    teacher = journey.login("fixtureteacher", 9, "teacher")
    # No subscriptions or email service: the application writes its ordinary database notifications
    # exclusively to disposable synthetic accounts. The native schema enforces one enrollment
    # per student/course. Repeated enrollments and equal timestamps are separately tested in H2.
    db.sql(b"""
       INSERT INTO courses(id,title,teacher_id,status) VALUES
         (96007,'Notification fixture',9,'published'),(96008,'Empty fixture',9,'published');
       INSERT INTO assignments(id,course_id,teacher_id,title,status,assignment_type) VALUES
         (96055,96007,9,'Synthetic task','published','normal'),(96056,96008,9,'Empty task','published','normal');
       INSERT INTO users(id,username,email,password,role,deleted,bio) VALUES
         (96011,'recipient_one','r1@example.test','unused','student',0,REPEAT('x',4096)),
         (96012,'recipient_two','r2@example.test','unused','student',0,REPEAT('y',4096)),
         (96013,'recipient_dropped','r3@example.test','unused','student',0,NULL),
         (96014,'recipient_deleted','r4@example.test','unused','student',1,NULL),
         (96015,'recipient_other','r5@example.test','unused','student',0,NULL);
       INSERT INTO enrollments(course_id,student_id,status,enrolled_at) VALUES
         (96007,96011,'active','2026-01-02'),(96007,96012,'completed','2026-01-04'),
         (96007,96013,'dropped','2026-01-05'),(96007,96014,'active','2026-01-06'),
         (7,96015,'active','2026-01-07');
    """)
    db.sql(b"UPDATE courses SET content=REPEAT('z',32000) WHERE id=96007")
    assert db.sql(b"SELECT COUNT(*) FROM notifications") == "0"
    method = r"(CourseMapper\.(?:selectCourseById|selectCourseRosterHeader)|CourseNotificationRecipientMapper\.selectIds|NotificationMapper\.batchInsertNotifications)"
    pattern = r"(?m)^com\.noncore\.assessment\.mapper\."+method+r"\s+==>\s+Preparing:[ \t]*([^\r\n]+)"
    executions = r"(?m)^com\.noncore\.assessment\.mapper\."+method+r"\s+==>\s+Parameters:"
    header = "CourseMapper.selectCourseById" if side=="old" else "CourseMapper.selectCourseRosterHeader"
    stored, packets = [], []
    for path, typ, ident, title, content, n in (
        ("/notifications/course/96007?type=course_updated","course",96007,"课程更新","课程《Notification fixture》已更新，请查看最新内容",2),
        ("/notifications/assignment/96055?type=custom&customMessage=Fixture","assignment",96055,"作业通知","Fixture",2),
        ("/notifications/assignment/96055?type=assignment_created","assignment",96055,"新作业发布","课程《Notification fixture》发布了新作业：Synthetic task",2),
        ("/notifications/course/96008?type=new_lesson","course",96008,None,None,0),
        ("/notifications/assignment/96056?type=assignment_updated","assignment",96056,None,None,0)):
        pos = logfile.stat().st_size
        code, raw = journey.call(path, teacher, method="POST")
        packet = json.loads(raw)
        expected = {"successCount":n,"failCount":0}
        if not n:
            expected["errors"] = ["接收者列表为空"]
        assert code == 200 and packet == {"code":200,"message":"Success","data":expected}, (side,typ,ident,code,packet)
        with logfile.open("rb") as f:
            f.seek(pos)
            captured = f.read().decode(errors="replace")
        preps = re.findall(pattern,captured)
        wanted = [header,"CourseNotificationRecipientMapper.selectIds"]+(["NotificationMapper.batchInsertNotifications"] if n else [])
        assert [k for k,v in preps] == wanted and re.findall(executions,captured) == wanted, (side,typ,ident,[k for k,v in preps])
        fields, tail=re.sub(r"\s+"," ",preps[0][1].lower().strip()).removeprefix("select ").split(" from courses c ",1)
        assert tail.endswith("where c.id = ? and c.deleted = false"),tail
        if side=="old":
            assert tail.startswith("left join users u on c.teacher_id = u.id ")
            assert len(re.findall(r"\bc\.\w+",fields))==25 and fields.endswith("coalesce(u.nickname, u.username) as teacher_name"),fields
        else:
            assert tail=="where c.id = ? and c.deleted = false"
            assert re.split(r",\s*",fields)==["c.id","c.title","c.teacher_id as teacherid"],fields
        assert re.fullmatch(r"select u\.id from users u inner join enrollments e on u\.id = e\.student_id where e\.course_id = \? and u\.deleted = false and e\.status in \('active',\s*'completed'\) order by e\.enrolled_at desc",
                            re.sub(r"\s+"," ",preps[1][1].lower().strip())),preps[1][1]
        if n:
            stored += [(str(id), "9", title, content, typ, "normal", "0", typ, str(ident), "0", "1", "1", "1", "1", "1")
                       for id in (96012,96011)]
        # Database-generated identities and timestamps need not equal across clocks.
        # Validate timestamps and all explicit columns and preserve insertion order via id.
        rows = db.sql(b"""SELECT user_id,sender_id,title,content,type,priority,is_read,related_type,related_id,deleted,
                             expired_at IS NULL,created_at IS NOT NULL,updated_at IS NOT NULL,
                             read_at IS NULL,category IS NULL FROM notifications ORDER BY id""")
        assert [tuple(r.split("\t")) for r in rows.splitlines()] == stored,(side,typ,ident)
        packets.append((packet,rows))
        print(f"PASS {side}: {typ} {ident}, {n} fixture rows, one course-header read ({26 if side=='old' else 3} columns), unchanged recipient query")
    # Stale teacher page after a course has been removed: no recipients selected or rows written.
    db.sql(b"UPDATE courses SET deleted=1 WHERE id=96007")
    for path in ("/notifications/course/96007?type=course_updated","/notifications/assignment/96055?type=assignment_created"):
        pos=logfile.stat().st_size
        code, raw=journey.call(path,teacher,method="POST")
        packet=json.loads(raw)
        assert (code,packet["code"],packet["message"])==(400,1200,"课程不存在"),packet
        with logfile.open("rb") as f:
            f.seek(pos); captured=f.read().decode(errors="replace")
        assert re.findall(executions,captured)==[header]
        assert db.sql(b"SELECT COUNT(*) FROM notifications")==str(len(stored))
        packets.append((code,packet))
    return packets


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
    with tempfile.TemporaryDirectory(prefix="stucore-course-notice-header-") as tmp:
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
                cfg.extend("--logging.level.com.noncore.assessment.mapper."+s+"=DEBUG" for s in ("NotificationMapper","CourseMapper","CourseNotificationRecipientMapper"))
                env = check.database_environment(check.clean_environment(folder), port, db.app_pass)
                env["SPRING_DATASOURCE_URL"] = env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong", "UTC")
                with check.application(java, ["-Duser.timezone=UTC", f"-Djava.io.tmpdir={jtmp}", "-jar", str(jar), *cfg], env, folder) as http:
                    rows_by_version.append(observe(http, db, folder / "app.log", v))
            finally:
                db.close()
    assert rows_by_version[0] == rows_by_version[1], "API or stored notification changed"
    print("PASS seven normal/stale synthetic HTTP paths, exact stored recipient/order/payload parity; course header from 26 columns and a users JOIN to 3 columns and no JOIN.")

if __name__ == "__main__":
    def stop(_sig, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
