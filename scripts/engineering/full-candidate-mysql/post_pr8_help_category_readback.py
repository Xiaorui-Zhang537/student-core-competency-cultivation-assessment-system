"""Count rows returned by category creation on two disposable, native MySQL databases."""
import argparse
import datetime
import json
from pathlib import Path
import re
import tempfile

import check
import journey


def observe(port, db, logfile, side):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    admin = journey.login("fixtureadmin", 101, "admin")
    path = "/admin/help/categories"
    stable = {}
    assert db.sql(b"SELECT COUNT(*) FROM help_category") == "0"

    def created(label, body, expected_id, slug, sort, table_size):
        pos = logfile.stat().st_size
        status, raw = journey.call(path, admin, body)
        packet = json.loads(raw)
        assert status == packet["code"] == 200, (side, label, status, packet.get("code"))
        row = packet["data"]
        assert row["id"] == expected_id and row["slug"] == slug and row["sort"] == sort
        assert row["name"] == body["name"].strip()
        select = "listCategories" if side == "old" else "getCategoryById"
        with logfile.open("rb") as stream:
            stream.seek(pos)
            log = stream.read().decode(errors="replace")
        prefix = r"(?m)^com\.noncore\.assessment\.mapper\.HelpMapper\.(\w+)\s+"
        trace = re.findall(prefix + r"==>\s+Preparing:[ \t]*([^\r\n]+)", log)
        assert [name for name, sql in trace] == ["countCategorySlug", "insertCategory", select], (label, trace)
        query = trace[-1][1].lower()
        assert "from help_category" in query
        assert ("order by sort asc, id asc" if side == "old" else "where id = ?") in query
        returned = re.findall(prefix + r"<==\s+Total:\s*(\d+)", log)
        assert returned == [("countCategorySlug","1"), (select,str(table_size if side == "old" else 1))], (side, label, returned)
        stamp = db.sql(f"SELECT created_at,updated_at FROM help_category WHERE id={expected_id}".encode()).split("\t")
        assert len(stamp) == 2
        for key, value in zip(("createdAt","updatedAt"), stamp):
            assert datetime.datetime.fromisoformat(row[key]) == datetime.datetime.fromisoformat(value), (side, label, key)
        listed = journey.api("/help/categories", admin)
        assert len(listed) == table_size and listed == sorted(listed, key=lambda r:(r["sort"],r["id"]))
        assert [r for r in listed if r["id"] == expected_id] == [row]
        # Compare all response fields except each DB's independently verified NOW() timestamps.
        stable[label] = (status, {**packet, "data": {k:v for k,v in row.items() if k not in ("createdAt","updatedAt")}})
        stable[label+"_order"] = [r["id"] for r in listed]
        print(f"PASS {side} {label}: readback {returned[-1][1]} rows; same 2 SELECTs/1 INSERT, DB timestamps, complete normalized response and sorted public list")

    created("empty", {"name":"  First Fixture  "}, 1, "first-fixture", 0, 1)
    values = ",".join(f"({i},'Fixture {i}','fixture-{i}',{i%7})" for i in range(2,202))
    db.sql(("INSERT INTO help_category(id,name,slug,sort) VALUES "+values).encode())
    created("populated", {"name":"  More Material  ","slug":"  Weekly   Help  ","sort":3}, 202, "weekly-help", 3, 202)
    pos = logfile.stat().st_size
    status, raw = journey.call(path,admin,{"name":"Another title","slug":"weekly-help"})
    response = json.loads(raw)
    assert response["code"] != 200 and db.sql(b"SELECT COUNT(*) FROM help_category") == "202"
    with logfile.open("rb") as stream:
        stream.seek(pos)
        names = re.findall(r"(?m)^com\.noncore\.assessment\.mapper\.HelpMapper\.(\w+)\s+==>\s+Parameters:", stream.read().decode(errors="replace"))
    assert names == ["countCategorySlug"], names
    stable["duplicate"] = (status,response)
    print(f"PASS {side} duplicate slug: no insert and no readback; 202 stored categories unchanged")
    return stable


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
    with tempfile.TemporaryDirectory(prefix="stucore-help-category-") as tmp:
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
    assert results[0] == results[1], "Different public responses after checking generated timestamps separately"
    print("PASS 3 matching admin HTTP pairs: empty 1->1, populated 202->1 readback rows, duplicate no write; listing order intact")


if __name__ == "__main__":
    main()
