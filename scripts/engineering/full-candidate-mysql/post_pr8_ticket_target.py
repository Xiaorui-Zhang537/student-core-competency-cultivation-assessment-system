"""Read only the admin ticket mutation target; normal work flows and stored in-app messages on dual isolated MySQL."""
import argparse
from datetime import datetime
import json
from pathlib import Path
import re
import tempfile

import check
import journey


def observe(port,db,logfile,side):
    journey.BASE=f"http://127.0.0.1:{port}/api"
    admin=journey.login("fixtureadmin",101,"admin")
    db.sql(b"""INSERT INTO help_ticket(id,user_id,title,description,channel,priority,source_role,contact,
      is_anonymous,status,created_at,updated_at) VALUES
      (818100,2001,'Synthetic question',REPEAT('z',32000),'support','high','student','Fixture contact',1,'open','2026-01-01','2026-01-02'),
      (818101,9,'Other ticket','Other case','feedback','low','teacher',NULL,0,'open','2026-01-01','2026-01-02');
      INSERT INTO help_ticket_message(id,ticket_id,sender_id,sender_role,sender_side,content,created_at)
      VALUES (818100,818100,2001,'student','user','Original question','2026-01-01')""")
    full="selectTicketById"
    probe=full if side=="old" else "selectTicketTarget"
    answers={}
    unaffected=lambda:db.sql(b"SELECT * FROM help_ticket WHERE id=818101")
    other=unaffected()
    def stamp(row,key,raw):
        if raw=="NULL":
            assert row.get(key) is None,(key,row.get(key))
        else:
            assert datetime.fromisoformat(row[key])==datetime.fromisoformat(raw),(key,row[key],raw)
            row[key]="<verified against storage>"

    def request(label,tid,action,body,order,ok=True):
        pos=logfile.stat().st_size
        method={"status":"PUT","reply":"POST","":"GET"}[action]
        path=f"/admin/help/tickets/{tid}"+("/"+action if action else "")
        status,raw=journey.call(path,admin,body,method=method); pkt=json.loads(raw)
        assert (status==200 and pkt["code"]==200)==ok,(side,label,status,pkt["code"])
        with logfile.open("rb") as f:
            f.seek(pos); logs=f.read().decode(errors="replace")
        prefix=r"(?m)^com\.noncore\.assessment\.mapper\.HelpMapper\."
        names=re.findall(prefix+r"(\w+)\s+==>\s+Parameters:",logs)
        assert names==order,(side,label,names,order)
        if action:
            queries=re.findall(prefix+probe+r"\s+==>\s+Preparing:[ \t]*([^\r\n]+)",logs)
            binds=re.findall(prefix+probe+r"\s+==>\s+Parameters:[ \t]*([^\r\n]+)",logs)
            assert queries and binds==[f"{tid}(Long)"]*order.count(probe),(side,label,queries,binds)
            for q in queries:
                cols,tail=re.sub(r"\s+"," ",q.lower().strip()).removeprefix("select ").split(" from ",1)
                if side=="old":
                    assert len(cols.split(","))==19 and "ht.description" in cols and tail=="help_ticket ht left join users u on u.id = ht.user_id left join users admin_user on admin_user.id = ht.assignee_admin_id where ht.id = ?",(cols,tail)
                else:
                    assert (cols,tail)==("id, user_id as userid","help_ticket where id = ?"),(cols,tail)
        if ok:
            data=pkt["data"]; ticket=data.get("ticket",data)
            assert (ticket["id"],ticket["userId"],ticket["username"],ticket["title"],ticket["contact"],ticket["anonymous"])==(tid,2001,"fixturestudent","Synthetic question","Fixture contact",True)
            vals=db.sql(f"SELECT created_at,updated_at,last_reply_at,closed_at FROM help_ticket WHERE id={tid}".encode()).split("\t")
            for key,value in zip(("createdAt","updatedAt","lastReplyAt","closedAt"),vals,strict=True):
                stamp(ticket,key,value)
            if "messages" in data:
                for msg in data["messages"]:
                    stamp(msg,"createdAt",db.sql(f"SELECT created_at FROM help_ticket_message WHERE id={int(msg['id'])}".encode()))
        answers[label]=(status,pkt)
        print(f"PASS {side} {label}: HTTP {status}/{pkt['code']}, HelpMapper physical order {names}")
        return pkt.get("data")
    route=818100
    original=request("initial",route,"",None,[full,"listTicketMessages"])
    assert original["ticket"]["description"]=="z"*32000
    closed=request("close",route,"status",{"status":" closed "},[probe,"updateTicket",full])
    assert closed["closedAt"] and closed["status"]=="closed" and closed["assigneeName"]=="fixtureadmin"
    text="Synthetic reply "+("X"*80)
    reply=request("reply",route,"reply",{"content":"  "+text+"  "},[probe,"insertTicketMessage","updateTicket",full,"listTicketMessages"])
    t=reply["ticket"]
    assert t["status"]=="in_progress" and t.get("closedAt") is None and t["lastReplyAt"] and t["description"]==text
    msgs=reply["messages"]
    assert [(m["senderId"],m["senderSide"],m["content"]) for m in msgs]==[(2001,"user","Original question"),(101,"admin",text)]
    notice=db.sql(b"SELECT user_id,sender_id,title,content,related_type,related_id FROM notifications ORDER BY id")
    assert notice==f"2001\t101\t支持单有新回复\t{text[:80]}...\thelp_ticket\t818100",notice
    answers["notice"]=notice
    assert request("detail",route,"",None,[full,"listTicketMessages"])==reply
    request("blank-reply",route,"reply",{"content":"   "},[probe],False)
    request("unknown-status",route,"status",{"status":"not-a-status"},[probe],False)
    request("stale-reply",818199,"reply",{"content":"Fixture"},[probe],False)
    request("stale-status",818199,"status",{"status":"open"},[probe],False)
    assert db.sql(b"SELECT (SELECT COUNT(*) FROM notifications),(SELECT COUNT(*) FROM help_ticket_message)")=="1\t2"
    assert unaffected()==other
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
    with tempfile.TemporaryDirectory(prefix="stucore-ticket-target-") as tmp:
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
    assert results[0]==results[1], "Admin ticket responses or stored notifications differ"
    print("PASS admin ticket reply/status precheck 19 to 2 columns and two user joins removed; eight equivalent HTTP cases, verified original stored timestamps and complete responses")

if __name__=="__main__":
    main()
