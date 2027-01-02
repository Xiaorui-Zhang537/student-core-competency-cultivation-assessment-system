#!/usr/bin/env python3
"""Exact native student progress map representation pair and legacy HTTP contract regression."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import signal
import subprocess
import tempfile

import check
import journey
from post_pr8_study_duration_pair import seed
# Previous hosted baseline is pinned by this workflow and uniquely local to diagnostics.
import importlib.util
spec=importlib.util.spec_from_file_location("read_shape",Path(__file__).with_name("read-shape.py"))
shape=importlib.util.module_from_spec(spec)
spec.loader.exec_module(shape)


def observe(port,logfile,db,source,node,expected,mode):
    journey.BASE=f"http://127.0.0.1:{port}/api"
    before=shape.db_state(db)
    token=journey.login("progresslist",2005,"student")
    empty_token=journey.login("durationempty",2002,"student")
    teacher=journey.login("fixtureteacher",9,"teacher")
    result={"legacy":[], "optIn":[], "docs":None}
    def get(route,auth,rows,narrow):
        pos=logfile.stat().st_size
        status,raw=journey.call(route,auth)
        with logfile.open("rb") as f:
            f.seek(pos); delta=f.read().decode(errors="replace")
        data=json.loads(raw)
        assert status==200 and data["code"]==200,(status,data)
        arr=data["data"]
        assert len(arr)==len(rows)
        assert [x["lessonId"] for x in arr]==[x["lessonId"] for x in rows]
        assert all((x.get("progress") in (None,0) if r["progress"] is None else x.get("progress")==r["progress"])
                   for x,r in zip(arr,rows))
        if narrow:
            assert all(set(x)=={"lessonId","progress"} and x["progress"] is not None for x in arr)
        else:
            assert [x.get("notes") for x in arr]==[r["notes"] for r in rows]
            assert all(x["studentId"]==2005 and x["studyDuration"]==61 and x["lastPosition"]==20 for x in arr)
        q=re.findall(r"(?m)^com\.noncore\.assessment\.mapper\.LessonProgressMapper\.(\w+)\s+==>\s+Preparing:\s+([^\r\n]+)",delta)
        m="selectStudentCourseProgressSummary" if narrow else "selectByStudentAndCourse"
        assert len(q)==1 and q[0][0]==m,q
        sql=" ".join(q[0][1].split())
        columns=[x.strip() for x in re.search(r"SELECT (.+?) FROM lesson_progress",sql,re.I).group(1).split(",")]
        assert columns==(["lesson_id","progress"] if narrow else shape.SQL_COLUMNS),sql
        assert "WHERE student_id = ? AND course_id = ? ORDER BY lesson_id" in sql,sql
        totals=re.findall(rf"(?m)^com\.noncore\.assessment\.mapper\.LessonProgressMapper\.{m}\s+<==\s+Total:\s+(\d+)",delta)
        assert totals==[str(len(rows))],totals
        ui=shape.ui_transform(source,raw,node)
        print(json.dumps({"mode":mode,"route":route,"rows":len(rows),"columns":len(columns),"mapper":m,
                          "bodyBytes":len(raw),"bodySHA":hashlib.sha256(raw).hexdigest(),"uiMapSHA":ui["mapSha256"],
                          "bins":ui["bins"]},sort_keys=True),flush=True)
        # Persist only deterministic synthetic raw contract evidence; full UI digest and bytes for comparison.
        return {"body":raw.decode(),"bytes":len(raw),"uiMapSHA":ui["mapSha256"],"bins":ui["bins"]}
    for course,auth,rows in ((7,token,expected[7]),(8,token,expected[8]),(7,empty_token,[])):
        route=f"/lessons/course/{course}/student-progress"
        full=get(route,auth,rows,False)
        opted=get(route+"?view=map",auth,rows,mode=="candidate")
        assert opted["uiMapSHA"]==full["uiMapSHA"] and opted["bins"]==full["bins"]
        if mode=="baseline":
            assert opted==full,"Old backend must ignore query opt-in and return full body"
        elif rows:
            assert opted["bytes"]<full["bytes"],(len(rows),opted["bytes"],full["bytes"])
        else:
            assert opted==full
        result["legacy"].append(full); result["optIn"].append(opted)
    # Legitimate teacher read for own course/enrolled student, including explicitly supplied studentId.
    # Even with the opt-in flag, query discrimination must leave the full handler selected.
    route="/lessons/course/7/student-progress?studentId=2005"
    full=get(route,teacher,expected[7],False)
    opted=get(route+"&view=map",teacher,expected[7],False)
    assert full==opted==result["legacy"][0]
    result["legacy"].extend([full,opted])
    # Public API docs are an ordinary read; exact legacy operation must not be replaced by hidden handler.
    status,raw=journey.call("/v3/api-docs",token)
    if status==200:
        paths=json.loads(raw)["paths"]
        ops=[item["get"] for path,item in paths.items() if path.endswith("/lessons/course/{courseId}/student-progress")]
        assert len(ops)==1 and ops[0].get("operationId")=="getStudentCourseProgress",ops
        assert any(x.get("name")=="studentId" for x in ops[0]["parameters"])
        assert not any(x.get("name")=="view" for x in ops[0]["parameters"])
        result["docs"]=ops[0]
        print("PASS native public OpenAPI legacy operation retained",flush=True)
    else:
        result["docs"]={"unavailableStatus":status}
        print(f"OpenAPI not available in fixture (status {status}); hidden annotation source-check only",flush=True)
    assert shape.db_state(db)==before
    print(f"PASS {mode} ordinary authenticated native progress maps and teacher explicit-ID full contract",flush=True)
    return result


def run(a):
    assert __debug__
    with tempfile.TemporaryDirectory(prefix="stucore-progress-list-pair-") as raw:
        root=Path(raw)
        jar=a.jar.resolve(strict=True)
        schema,n=check.preflight(jar,a.sha256)
        env=check.clean_environment(root)
        v=subprocess.run([a.java,"-version"],env=env,check=True,text=True,capture_output=True,timeout=10)
        assert re.search(r'version "17[."]',v.stderr)
        db=check.DisposableMySql(root,a.mysql_image)
        try:
            port=db.create()
            check.initialize(db,schema,n)
            ref=datetime(2026,12,30,12,0,tzinfo=timezone.utc)
            seed(db,ref)
            expected=shape.seed_progress(db,ref)
            tmp,cfg=check.app_options(root)
            cfg=[s for s in cfg if not s.startswith("--mybatis.configuration.log-impl=")]
            cfg.extend(["--spring.sql.init.mode=never","--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                        "--spring.datasource.hikari.connection-timeout=5000",
                        "--mybatis.configuration.log-impl=org.apache.ibatis.logging.slf4j.Slf4jImpl",
                        "--spring.output.ansi.enabled=never","--logging.pattern.console=%logger %msg%n",
                        "--logging.level.com.noncore.assessment.mapper.LessonProgressMapper=DEBUG"])
            with check.application(a.java,[f"-Djava.io.tmpdir={tmp}","-jar",str(jar),*cfg],
                                   check.database_environment(env,port,db.app_pass),root) as app_port:
                a.out.write_text(json.dumps(observe(app_port,root/"app.log",db,a.source,a.node,expected,a.mode),sort_keys=True))
        finally:
            db.close()


def compare(a):
    old,new=[json.loads(path.read_text()) for path in (a.baseline,a.candidate)]
    assert old["legacy"]==new["legacy"],"Default full responses changed"
    assert old["docs"]==new["docs"],"Legacy OpenAPI changed"
    for b,c in zip(old["optIn"],new["optIn"]):
        assert b["uiMapSHA"]==c["uiMapSHA"] and b["bins"]==c["bins"]
    print("PASS cross-build five exact legacy raw HTTP bodies incl. teacher explicit-ID, opt-in maps and docs evidence.",flush=True)
    print("Actual full→opt-in uncompressed HTTP body bytes:", [(b["bytes"],c["bytes"]) for b,c in zip(old["optIn"],new["optIn"])],flush=True)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    cmd=p.add_subparsers(dest="command",required=True)
    r=cmd.add_parser("run")
    r.add_argument("--mode",choices=("baseline","candidate"),required=True)
    r.add_argument("--jar",type=Path,required=True)
    r.add_argument("--sha256",required=True)
    r.add_argument("--java",required=True)
    r.add_argument("--mysql-image",required=True)
    r.add_argument("--source",type=Path,required=True)
    r.add_argument("--node",required=True)
    r.add_argument("--out",type=Path,required=True)
    c=cmd.add_parser("compare")
    c.add_argument("baseline",type=Path)
    c.add_argument("candidate",type=Path)
    a=p.parse_args()
    signal.signal(signal.SIGTERM,lambda *_:(_ for _ in ()).throw(KeyboardInterrupt()))
    (run if a.command=="run" else compare)(a)
