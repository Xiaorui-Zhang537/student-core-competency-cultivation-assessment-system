"""Compare the authenticated teacher's lesson-page API on two local disposable MySQL databases."""
import argparse
import json
from pathlib import Path
import signal
import tempfile

import check
import course_lesson_page
import journey


BINDING = b"Invalid bound statement (not found): com.noncore.assessment.mapper.LessonMapper.selectLessonsWithPagination"
ROUTE = "/lessons/course/904001"
IDS = [904011, 904012, 904013]
# The two independent DBs would otherwise assign different initialization timestamps.
FIX_TIMES = b"""UPDATE lessons SET created_at='2026-01-02 03:04:05', updated_at='2026-01-02 03:04:05'
                WHERE id IN (904011,904012,904013,904014,904015);"""


def verify(port, db, directory, baseline):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    db.sql(course_lesson_page.SEED)
    db.sql(FIX_TIMES)
    teacher = journey.login("fixtureteacher", 9, "teacher")
    rows = sorted(journey.api(ROUTE, teacher), key=lambda row: row["id"])
    assert [r["id"] for r in rows] == IDS and all(r["courseId"] == 904001 for r in rows)
    assert [(r["orderIndex"], r["title"]) for r in rows] == [(1, "First"), (2, "Tied A"), (2, "Tied B")]
    log = directory / "app.log"
    if baseline:
        # Do not accept unrelated failures or a matching message from an earlier request.
        start = log.stat().st_size
        status, body = journey.call(ROUTE + "/page?page=1&size=2", teacher)
        assert (status, json.loads(body)["code"]) in ((400, 400), (500, 500)), status
        with log.open("rb") as stream:
            stream.seek(start)
            assert BINDING in stream.read(), "Failed request did not report the exact missing lesson mapper statement"
        print(f"PASS old: ordinary course list OK; paginated teacher read HTTP {status}, exact missing MyBatis binding")
    else:
        course_lesson_page.check_pages(teacher)
        for query in ("?page=-1", "?size=-1"):
            status, raw = journey.call(ROUTE + "/page" + query, teacher)
            assert status == 400 and json.loads(raw)["code"] == 1001
        # Also cover simultaneous maximum page and size; offset 4,611,686,011,984,936,962 is a Java long.
        data = journey.api(ROUTE + "/page?page=2147483647&size=2147483647", teacher)
        assert (data["items"], data["page"], data["size"], data["total"], data["totalPages"],
                data["hasNext"], data["hasPrevious"]) == ([], 2147483647, 2147483647, 3, 1, False, True)
        assert BINDING not in log.read_bytes()
        print("PASS app: field-identical teacher pages; tied order; deleted/outside excluded; defaults, empty, large and invalid")
    return rows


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
    with tempfile.TemporaryDirectory(prefix="stucore-lesson-page-pair-") as tmp:
        for v, jar, schema in zip(versions, archives, schemas):
            folder = Path(tmp) / v
            folder.mkdir()
            db = check.DisposableMySql(folder, args.image)
            try:
                port = db.create()
                check.initialize(db, *schema)
                jtmp, cfg = check.app_options(folder)
                cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver"]
                env = check.database_environment(check.clean_environment(folder), port, db.app_pass)
                with check.application(java, [f"-Djava.io.tmpdir={jtmp}", "-jar", str(jar), *cfg], env, folder) as http:
                    rows_by_version.append(verify(http, db, folder, baseline=v == "old"))
            finally:
                db.close()
    assert rows_by_version[0] == rows_by_version[1], "The two unpaged teacher responses must be field-identical"
    print("PASS paired response parity against unchanged unpaged teacher endpoint on independent native databases")


if __name__ == "__main__":
    def stop(_sig, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
