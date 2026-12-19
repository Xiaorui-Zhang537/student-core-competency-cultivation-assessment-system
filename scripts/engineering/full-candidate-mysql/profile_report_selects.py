"""Profile normalized SELECTs from ordinary teacher reads on a freshly owned MySQL fixture."""
import argparse
from collections import defaultdict
from pathlib import Path
import re
import shutil
import signal
import statistics
import tempfile

import check
import compare_report_weekly
import course_report
import journey
import report_scale


def observe_sql(db, sql):
    db.verify_owner(db.cid)
    return db.docker(
        "exec", "-i", "-e", "MYSQL_PWD", db.cid, "mysql", "--protocol=socket",
        "--batch", "--skip-column-names", "-u", "root",
        env={"MYSQL_PWD": db.root_pass}, input_data=sql.encode(), timeout=20,
    )


def select_count(db):
    key, value = observe_sql(db, "SHOW GLOBAL STATUS LIKE 'Com_select';").split("\t")
    assert key == "Com_select"
    return int(value)


def snapshot(db):
    # The fixture's root account is only used for this read-only server statistic.
    # No default app schema for the observer; its own SELECT is excluded.
    sql = (
        "SELECT DIGEST, HEX(DIGEST_TEXT), COUNT_STAR, SUM_TIMER_WAIT, "
        "SUM_ROWS_EXAMINED, SUM_ROWS_SENT "
        "FROM performance_schema.events_statements_summary_by_digest "
        f"WHERE SCHEMA_NAME='{check.DB}' AND DIGEST_TEXT LIKE 'SELECT %';"
    )
    raw = observe_sql(db, sql)
    rows = {}
    for line in raw.splitlines():
        digest, query_hex, *counts = line.split("\t")
        if not re.fullmatch(r"[0-9a-f]{64}", digest) or len(counts) != 4 or digest in rows:
            raise ValueError("Invalid normalized statement statistics")
        rows[digest] = (bytes.fromhex(query_hex).decode(), tuple(map(int, counts)))
    return rows


def difference(before, after):
    assert set(before) <= set(after)
    changed = {}
    for key, (sql, vals) in after.items():
        old_sql, old_vals = before.get(key, (sql, (0, 0, 0, 0)))
        delta = tuple(a - b for a, b in zip(vals, old_vals))
        assert sql == old_sql and min(delta) >= 0
        if delta[0]:
            changed[key] = (sql, delta)
    return changed


def measure(db, read, name):
    expected = read()
    merged = defaultdict(list)
    native_counts = []
    for _ in range(3):
        before = snapshot(db)
        # The observer's first SELECT ran before the start counter and its
        # second SELECT runs after the end counter. SHOW is not Com_select.
        prior = select_count(db)
        assert read() == expected, f"{name} response changed between identical reads"
        count = select_count(db) - prior
        changes = difference(before, snapshot(db))
        captured = sum(row[1][0] for row in changes.values())
        # The schema-scoped digest and global command counter are distinct
        # instruments. One generic command may have no app-schema digest.
        assert 0 <= count - captured <= 1 and count > 0, (name, captured, count)
        native_counts.append(count)
        for sql, vals in changes.values():
            merged[sql].append(vals)
    assert all(len(vals) == 3 for vals in merged.values())
    stable = {}
    for sql, vals in merged.items():
        columns = tuple(zip(*vals))
        assert all(len(set(columns[i])) == 1 for i in (0, 2, 3))
        stable[sql] = tuple(statistics.median(c) for c in columns)
    order = sorted(stable, key=lambda k: (-stable[k][1], k))
    assert len(set(native_counts)) == 1
    observed = sum(stat[0] for stat in stable.values())
    print(f"{name}: {observed}/{native_counts[0]} native SELECTs attributed across {len(order)} SQL shapes")
    for sql in order[:10]:
        count, ps, examined, sent = stable[sql]
        print(f"  N={count} DB_ms={ps / 1e9:.2f} examined={examined} returned={sent} : {sql[:500]}")
    return expected


def profile(name, root, image, java, jar, schema):
    root.mkdir()
    env = check.clean_environment(root)
    db = check.DisposableMySql(root, image)
    try:
        jdbc = db.create()
        check.initialize(db, *schema)
        (compare_report_weekly.fixture if name == "boundary" else report_scale.fixture)(db)
        tmp, cfg = check.app_options(root)
        cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver"]
        with check.application(java, [f"-Djava.io.tmpdir={tmp}", "-jar", str(jar), *cfg],
                               check.database_environment(env, jdbc, db.app_pass), root) as http:
            journey.BASE = f"http://127.0.0.1:{http}/api"
            teacher = journey.login("fixtureteacher", 9, "teacher")
            route = report_scale.ROUTE
            page = measure(db, lambda: journey.api(route + "?page=1&size=20", teacher), f"{name}/page")
            assert page["total"] == (501 if name == "boundary" else 200) and len(page["items"]) == 20
            rows = measure(db, lambda: course_report.download(route + "/export", teacher), f"{name}/CSV")
            assert len(rows) == page["total"]
            if name == "graded":
                report_scale.assert_results(rows)
    finally:
        db.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("jar", type=Path)
    parser.add_argument("--sha", required=True)
    parser.add_argument("--java", required=True)
    parser.add_argument("--image", required=True)
    args = parser.parse_args()
    check.require(__debug__, "Run with assertions enabled.")
    with tempfile.TemporaryDirectory(prefix="stucore-report-profile-") as workdir:
        root = Path(workdir)
        jar = root / "candidate.jar"
        shutil.copyfile(args.jar.resolve(strict=True), jar)
        schema = check.preflight(jar, args.sha)
        for fixture in ("boundary", "graded"):
            profile(fixture, root / fixture, args.image, args.java, jar, schema)
    print("PASS: one exact candidate, two fixtures, repeated API and CSV parity; database timing only")


if __name__ == "__main__":
    def stop(_number, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
