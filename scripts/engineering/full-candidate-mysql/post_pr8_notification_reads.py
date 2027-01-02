"""Compare normal authenticated notification list and stats against isolated native MySQL databases."""
import argparse
import datetime
import json
from pathlib import Path
import re
import signal
import tempfile

import check
import journey


def observe(port, db, logfile, side):
    journey.BASE=f"http://127.0.0.1:{port}/api"
    student=journey.login("fixturestudent",2001,"student")
    teacher=journey.login("fixtureteacher",9,"teacher")
    admin=journey.login("fixtureadmin",101,"admin")
    stable={}
    pat=r"(?m)^com\.noncore\.assessment\.mapper\.NotificationMapper\.(\w+)\s+==>\s+Preparing:\s*([^\n]+)"
    page_id="selectByRecipientWithPagination"
    total_id="countByRecipient"
    group_id="countByRecipientGroupByType"
    unread_id="countUnreadByRecipient"
    def get(label,route,token,expected):
        offset=logfile.stat().st_size
        start=datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
        status,raw=journey.call(route,token)
        end=datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
        packet=json.loads(raw)
        assert status==packet["code"]==200,(side,label,status,packet["code"])
        with logfile.open("rb") as stream:
            stream.seek(offset)
            found=re.findall(pat,stream.read().decode(errors="replace"))
        assert [name for name,sql in found]==expected,(side,label,found)
        for name,sql in found:
            assert sql.upper().startswith("SELECT"), (name,sql)
            if name==page_id:
                assert re.search(r"order by created_at desc\s+limit \?, \?",sql,re.I),sql
        if route.startswith("/notifications/my"):
            # Notification.getAgeInMinutes() is computed at serialization from
            # the running JVM's clock, not stored in the row. Independently
            # assert its minute range using the request interval, then remove
            # ONLY this time-dependent scalar from cross-process equality.
            # Retain and validate its related isNew() field as well.
            for item in packet["data"]["items"]:
                origin=datetime.datetime.fromisoformat(item["createdAt"])
                lower=int((start-origin).total_seconds()/60)
                upper=int((end-origin).total_seconds()/60)
                age=item["ageInMinutes"]
                assert type(age) is int and lower-1<=age<=upper+1, (side,label,item["id"],age,lower,upper)
                assert item["new"] is (age<=30), (side,label,item["id"],item["new"],age)
                del item["ageInMinutes"]
        stable[label]=(status,packet)
        print(f"PASS {side} {label}: {expected}")
        return packet["data"]
    # Fresh, deterministic synthetic rows only. Never invoke mark/read, delete, send, or SSE.
    db.sql(b"""
      INSERT INTO notifications(id,user_id,title,content,type,priority,is_read,deleted,created_at,updated_at) VALUES
      (961001,2001,'One','Fixture','course','high',0,0,'2026-01-01','2026-01-01'),
      (961002,2001,'Two','Fixture','course','high',1,0,'2026-01-02','2026-01-02'),
      (961003,2001,'Three','Fixture','system','normal',0,0,'2026-01-03','2026-01-03'),
      (961004,2001,'Four','Fixture','course','high',0,0,'2026-01-04','2026-01-04'),
      (961005,9,'Teacher own','Fixture','grade','high',0,0,'2026-01-05','2026-01-05'),
      (961006,2001,'Soft deleted','Fixture','course','high',0,1,'2026-01-06','2026-01-06'),
      (961007,2001,'Legacy unset read flag','Fixture','system',NULL,NULL,0,'2026-01-07','2026-01-07'),
      (961008,2001,'Null deletion flag','Fixture','grade','normal',0,NULL,'2026-01-08','2026-01-08');
    """)
    state_query=b"SELECT id,user_id,type,is_read,deleted,read_at,created_at,updated_at FROM notifications ORDER BY id"
    before=db.sql(state_query)
    for label,q,token,p,s,total,ids in (
        ("student-all","",student,1,20,5,[7,4,3,2,1]),
        ("short-type","?type=course&page=1&size=10",student,1,10,3,[4,2,1]),
        ("full-first","?type=course&page=1&size=2",student,1,2,3,[4,2]),
        ("exact-first","?type=course&page=1&size=3",student,1,3,3,[4,2,1]),
        ("short-later","?type=course&page=2&size=2",student,2,2,3,[1]),
        ("empty-later","?type=course&page=3&size=2",student,3,2,3,[]),
        ("empty-type","?type=unlisted",student,1,20,0,[]),
        ("blank-type","?type=",student,1,20,5,[7,4,3,2,1]),
        ("teacher-own","?type=grade",teacher,1,20,1,[5]),
        ("empty-recipient","",admin,1,20,0,[])):
        queries=[page_id]
        if side=="old" or p!=1 or len(ids)>=s:queries.append(total_id)
        data=get(label,"/notifications/my"+q,token,queries)
        assert (data["page"],data["size"],data["total"],data["totalPages"],data["hasNext"],data["hasPrevious"]) == (
                p,s,total,(total+s-1)//s,p<(total+s-1)//s,p>1)
        assert [r["id"] for r in data["items"]]==[961000+i for i in ids]
    for who,token,total,unread,types in (("student",student,5,3,{"course":3,"system":2}),
            ("teacher",teacher,1,1,{"grade":1}),("empty",admin,0,0,{})):
        for warm in (False,True):
            if side=="old": queries=[total_id]+([] if warm else [unread_id])+[group_id]
            else: queries=[group_id]+([] if warm else [unread_id])
            data=get(f"{who}-stats-{'warm' if warm else 'cold'}","/notifications/stats",token,queries)
            assert data=={"total":total,"unread":unread,"read":total-unread,"byType":types}
    assert db.sql(state_query)==before,"Normal list/stats fixture must not change notification rows"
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
    with tempfile.TemporaryDirectory(prefix="stucore-notification-reads-") as tmp:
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
                cfg.extend("--logging.level.com.noncore.assessment.mapper."+s+"=DEBUG" for s in ("NotificationMapper",))
                env = check.database_environment(check.clean_environment(folder), port, db.app_pass)
                env["SPRING_DATASOURCE_URL"] = env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong", "UTC")
                with check.application(java, ["-Duser.timezone=UTC", f"-Djava.io.tmpdir={jtmp}", "-jar", str(jar), *cfg], env, folder) as http:
                    rows_by_version.append(observe(http, db, folder / "app.log", v))
            finally:
                db.close()
    def differences(left,right,path=()):
        if type(left)!=type(right):
            yield (path,type(left).__name__,type(right).__name__)
        elif isinstance(left,dict):
            for key in sorted(left.keys()|right.keys()):
                if key not in left or key not in right:
                    yield (path+(key,), "present" if key in left else "missing", "present" if key in right else "missing")
                else:
                    yield from differences(left[key],right[key],path+(key,))
        elif isinstance(left,(list,tuple)):
            if len(left)!=len(right):
                yield (path+("length",),len(left),len(right))
            for i,(a,b) in enumerate(zip(left,right)):
                yield from differences(a,b,path+(i,))
        elif left!=right:
            # Fixture data are entirely synthetic. Report a path and bounded
            # values only; do not print authentication sessions, headers or logs.
            yield (path,str(left)[:120],str(right)[:120])
    mismatch=list(differences(*rows_by_version))
    assert not mismatch, ("Stable response parity, with age independently validated",mismatch[:12])
    print("PASS 16 equal stable ordinary notification HTTP pairs; every ageInMinutes/new value verified against wall time; ten lists, six stats, cold/warm independent recipient cache, no notification row edits")


if __name__ == "__main__":
    def stop(_sig, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
