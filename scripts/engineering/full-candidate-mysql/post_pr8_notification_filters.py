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
    student = journey.login("fixturestudent", 2001, "student")
    teacher = journey.login("fixtureteacher", 9, "teacher")
    db.sql(b"""
        INSERT INTO notifications(id,user_id,title,type,priority,is_read,created_at,deleted) VALUES
        (96101,2001,'n1','course','high',0,'2026-01-01',0),
        (96102,2001,'n2','course','high',1,'2026-01-02',0),
        (96103,2001,'n3','system','normal',0,'2026-01-03',0),
        (96104,2001,'n4','course','high',0,'2026-01-04',0),
        (96105,9,'other','course','high',0,'2026-01-05',0),
        (96106,2001,'deleted','course','high',0,'2026-01-06',1),
        (96107,2001,'legacy','system',NULL,NULL,'2026-01-07',0);
    """)
    snapshot = db.sql(b"SELECT id,user_id,title,type,priority,is_read,deleted FROM notifications ORDER BY id")
    cases = [
      ("",1,10,[7,4,3,2,1],[7,4,3,2,1]),
      ("&type=course",1,10,[4,2,1],[4,2,1]),
      ("&isRead=true",1,10,[7,4,3,2,1],[2]),
      ("&isRead=false",1,10,[7,4,3,2,1],[7,4,3,1]),
      ("&priority=high",1,10,[7,4,3,2,1],[4,2,1]),
      ("&type=system&isRead=false&priority=normal",1,10,[7,3],[7,3]),
      ("&type=course&isRead=false&priority=high",1,1,[4,2,1],[4,1]),
      ("&type=course&isRead=false&priority=high",2,1,[4,2,1],[4,1]),
      ("&type=course&isRead=false&priority=high",3,1,[4,2,1],[4,1]),
      ("&type=course&isRead=true&priority=low",1,10,[4,2,1],[]),
      ("&type=&priority=",1,10,[7,4,3,2,1],[7,4,3,2,1]),
    ]
    pattern = r"(?m)^com\.noncore\.assessment\.mapper\.NotificationMapper\.(selectByRecipientWithPagination|countByRecipient|selectFilteredByRecipient|countFilteredByRecipient)\s+==>\s+Preparing:"
    observed=[]
    for query,page,size,before,after in cases:
        expected = before if side == "old" else after
        offset = (page-1)*size
        start = logfile.stat().st_size
        value=journey.api(f"/notifications/my?page={page}&size={size}"+query,student)
        ids=[int(x["id"])-96100 for x in value["items"]]
        assert (ids,value["total"],value["page"],value["size"],value["totalPages"]) == (expected[offset:offset+size],len(expected),page,size,(len(expected)+size-1)//size),(side,query,page,size,value)
        if 7 in ids:
            legacy=next(x for x in value["items"] if int(x["id"])==96107)
            assert legacy["isRead"] is False and legacy["priority"]=="normal",legacy
        with logfile.open("rb") as f:
            f.seek(start)
            reads=re.findall(pattern,f.read().decode(errors="replace"))
        use_new = side=="app" and ("isRead=" in query or ("priority=" in query and not query.endswith("priority=")))
        select,count = ("selectFilteredByRecipient","countFilteredByRecipient") if use_new else ("selectByRecipientWithPagination","countByRecipient")
        assert reads == [select]+([] if page==1 and len(expected)<size else [count]),(side,query,reads)
        print(f"PASS {side}: query={query or 'default'} page={page} size={size} ids={ids} total={len(expected)} SELECTs={len(reads)}")
        observed.append((ids,len(expected)))
    teacher_data=journey.api("/notifications/my?isRead=false&priority=high",teacher)
    assert [int(x["id"]) for x in teacher_data["items"]]==[96105] and teacher_data["total"]==1
    # The authenticated route must not expose another recipient or deleted row; filters are read-only.
    assert db.sql(b"SELECT id,user_id,title,type,priority,is_read,deleted FROM notifications ORDER BY id")==snapshot
    return observed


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
    with tempfile.TemporaryDirectory(prefix="stucore-notification-filters-") as tmp:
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
                cfg.extend("--logging.level.com.noncore.assessment.mapper."+s+"=DEBUG" for s in ("NotificationMapper","UserMapper","CourseNotificationRecipientMapper"))
                env = check.database_environment(check.clean_environment(folder), port, db.app_pass)
                env["SPRING_DATASOURCE_URL"] = env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong", "UTC")
                with check.application(java, ["-Duser.timezone=UTC", f"-Djava.io.tmpdir={jtmp}", "-jar", str(jar), *cfg], env, folder) as http:
                    rows_by_version.append(observe(http, db, folder / "app.log", v))
            finally:
                db.close()
    assert rows_by_version[0] != rows_by_version[1], "Baseline filter defect not reproduced"
    print("PASS 11 normal authenticated queries per side; candidate read and priority filters are applied before pagination; NULL defaults and recipient/deletion isolation preserved.")

if __name__ == "__main__":
    def stop(_sig, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
