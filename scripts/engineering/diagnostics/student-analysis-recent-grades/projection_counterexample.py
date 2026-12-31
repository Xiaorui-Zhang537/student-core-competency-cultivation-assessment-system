#!/usr/bin/env python3
"""Evidence only: can removing unused columns change native ordering of tied grades?"""
import argparse
import json
import os
from pathlib import Path
import signal
import subprocess
import tempfile
import zipfile
import check
import recent_grade_native as frozen


def compile_probe(jar, java, folder, env):
    classes=folder/"probe"
    classes.mkdir()
    with zipfile.ZipFile(jar) as z:
        for e in z.infolist():
            if e.filename.startswith(("BOOT-INF/classes/","BOOT-INF/lib/")):
                assert (classes/e.filename).resolve().is_relative_to(classes)
                z.extract(e,classes)
    cp=os.pathsep.join(str(p) for p in (classes,classes/"BOOT-INF/classes",classes/"BOOT-INF/lib/*"))
    java_src=Path(__file__).resolve().with_name("GradeWidthProbe.java")
    subprocess.run([str(java.with_name("javac")),"-cp",cp,"-d",str(classes),str(java_src)],
                   env=env,cwd=folder,check=True,timeout=60)
    return cp


def observe(java,cp,env,folder,layout):
    run=subprocess.run([str(java),"-Duser.timezone=UTC","-cp",cp,"GradeWidthProbe",*[str(i) for _,i,_ in frozen.CASES]],
                       env=env,cwd=folder,check=True,stdout=subprocess.PIPE,text=True,timeout=120)
    payload=[l.removeprefix("WIDTH_JSON ") for l in run.stdout.splitlines() if l.startswith("WIDTH_JSON ")]
    assert len(payload)==1
    entries=json.loads(payload[0])
    assert [e["student"] for e in entries]==[i for _,i,_ in frozen.CASES]
    bad=[]
    for e,(_,i,n) in zip(entries,frozen.CASES):
        print("NATIVE narrow projection experiment",layout,json.dumps(e,separators=(",",":")))
        assert e["rowsBefore"]==n and e["rowsWhatIf"]==n and e["allValuesAndMultiplicity"], (layout,i,"row set/shape")
        if not (e["sameAllRowOrder"] and e["sameVisibleFirstTen"]): bad.append((layout,i,e.get("firstDifferentOffset")))
    return bad


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--jar",type=Path,required=True);p.add_argument("--sha256",required=True)
    p.add_argument("--java",type=Path,required=True);p.add_argument("--image",required=True)
    args=p.parse_args();jar=args.jar.resolve(strict=True);java=args.java.resolve(strict=True)
    assert __debug__
    schema=check.preflight(jar,args.sha256);assert schema[1]==46
    with tempfile.TemporaryDirectory(prefix="recent-grade-counterexample-only-") as work:
        folder=Path(work);db=check.DisposableMySql(folder,args.image)
        try:
            port=db.create();check.initialize(db,*schema);frozen.seed(db)
            env=check.database_environment(check.clean_environment(folder),port,db.app_pass)
            env["SPRING_DATASOURCE_URL"]=env["SPRING_DATASOURCE_URL"].replace("Asia/Hong_Kong","UTC")
            cp=compile_probe(jar,java,folder,env)
            bad=observe(java,cp,env,folder,"original")
            # Synthetic-only, disjoint new IDs. Same logical rows, changed primary-key order.
            db.sql(b"""UPDATE grades SET id=1934000+(934999-id) WHERE student_id=4812 AND id BETWEEN 934000 AND 934999;
                ANALYZE TABLE grades,courses,assignments,users;""")
            assert db.sql(b"SELECT COUNT(*) FROM grades WHERE student_id=4812 AND id BETWEEN 1934000 AND 1934999")=="1000"
            bad+=observe(java,cp,env,folder,"reversed-grade-ids-reanalyzed")
        finally:db.close()
    if bad: raise AssertionError(("STOP: tied rows changed, do not alter product read",bad))
    print("PASS two native layouts x three students: matching row set, exact order, and visible first ten. Not a product HTTP pair; not a guarantee for all tie plans.")


if __name__=="__main__":
    def stop(_sig,_frame):raise KeyboardInterrupt
    signal.signal(signal.SIGTERM,stop)
    main()
