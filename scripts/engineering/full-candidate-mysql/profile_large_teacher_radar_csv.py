"""Ranked-list and all-class CSV equivalence/physical-query profile at two synthetic scales."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import signal
import tempfile

import check
import course_report
import journey
import profile_report_selects as observer
import profile_teacher_radar_csv as radar
import report_radar_history as history


def extend_fixture(db, size):
    assert size in (200, 501)
    # A deterministic mixture, not an estimate of any classroom's history density.
    for start in range(2012, 2001 + size, 100):
        ids = range(start, min(start + 100, 2001 + size))
        users = ",".join(
            f"({sid},'radarscale{sid}','radarscale{sid}@example.test','unused','student','active')"
            for sid in ids
        )
        rows = ",".join(f"(7,{sid},'{ 'completed' if sid % 9 == 0 else 'active' }')" for sid in ids)
        db.sql(("INSERT INTO users(id,username,email,password,role,status) VALUES " + users + ";"
                + "INSERT INTO enrollments(course_id,student_id,status) VALUES " + rows + ";").encode())
        db.sql(f"""INSERT INTO grades(student_id,assignment_id,score,max_score,status)
            SELECT id,1058,55+MOD(id,41),100,'published'
            FROM users WHERE id BETWEEN {ids.start} AND {ids.stop - 1} AND MOD(id,5)<>0;
            INSERT INTO ability_reports(student_id,report_type,title,overall_score,
                report_period_start,report_period_end,dimension_scores,trends_analysis,course_id,assignment_id,created_at)
            SELECT id,'ai','Synthetic scale history',80,'2026-01-01','2026-01-01',
                JSON_OBJECT('moral_reasoning',60+MOD(id,25),'attitude',75,'ability',80,'strategy',70),
                NULL,7,1058,'2026-01-02 12:00:00'
            FROM users WHERE id BETWEEN {ids.start} AND {ids.stop - 1} AND MOD(id,3)=0;
            """.encode())
    db.sql(f"UPDATE courses SET enrollment_count={size} WHERE id=7;".encode())


def reconcile(rank, raw_csv, size):
    rows = radar.parse(raw_csv)
    items = rank["items"]
    assert rank["total"] == len(items) == len(rows) == size
    assert {int(row["studentId"]) for row in rows} == set(range(2001, 2001 + size))
    class_avg = None
    for item, row in zip(items, rows):
        assert [row[k] for k in ("studentId", "studentName", "studentNo", "radarClassification")] == [
            str(item[k]) for k in ("studentId", "studentName", "studentNo", "radarClassification")
        ]
        assert float(row["radarArea"]) == item["radarArea"]
        assert [float(row[f"{code}_score"]) for code in radar.CODES] == [item["dimensionScores"][code] for code in radar.CODES]
        row_avg = [float(row[f"{code}_classAvg"]) for code in radar.CODES]
        if class_avg is None:
            class_avg = row_avg
        assert class_avg == row_avg
    return sha256(raw_csv).hexdigest()


def observe_export(db, token, label):
    # Same bracket as radar.observe; reuse its accounting without an extra observer SELECT.
    before = observer.snapshot(db)
    prior, start_bytes = radar.counters(db)
    payload = radar.download(token, "all")
    total, raw_bytes = radar.counters(db)
    changes = observer.difference(before, observer.snapshot(db))
    stats = radar.summarize(changes, total - prior)
    # Sum integer Performance Schema statement times, not HTTP latency or CPU time.
    # Retain only the existing family labels; never log digests, SQL or CSV content.
    costs = {}
    for sql, (_, ps, examined, sent) in changes.values():
        cost = costs.setdefault(radar.family(sql), {"sum_timer_wait_ps": 0, "rows_examined": 0, "rows_sent": 0})
        cost["sum_timer_wait_ps"] += ps
        cost["rows_examined"] += examined
        cost["rows_sent"] += sent
    assert any(cost["sum_timer_wait_ps"] for cost in costs.values()), "No statement timings captured"
    stats.update(label=label, raw_bytes_sent=raw_bytes - start_bytes, family_costs=costs)
    print("TEACHER_RADAR_PROFILE=" + json.dumps(stats, sort_keys=True, separators=(",", ":")), flush=True)
    return payload


def profile(args, size):
    with tempfile.TemporaryDirectory(prefix=f"stucore-radar-{size}-") as directory:
        root = Path(directory)
        startup = check.preflight(args.jar.resolve(strict=True), args.sha)
        db = check.DisposableMySql(root, args.image)
        try:
            jdbc = db.create()
            check.initialize(db, *startup)
            history.seed(db)
            course_report.seed(db)
            extend_fixture(db, size)
            tmp, cfg = check.app_options(root)
            cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver"]
            command = [f"-Djava.io.tmpdir={tmp}", "-jar", str(args.jar.resolve(strict=True)), *cfg]
            env = check.database_environment(check.clean_environment(root), jdbc, db.app_pass)
            with check.application(args.java, command, env, root) as port:
                journey.BASE = f"http://127.0.0.1:{port}/api"
                token = journey.login("fixtureteacher", 9, "teacher")
                rank = journey.api(course_report.REPORT + f"?page=1&size={size}&sortBy=radar", token)
            with check.application(args.java, command, env, root) as port:
                journey.BASE = f"http://127.0.0.1:{port}/api"
                token = journey.login("fixtureteacher", 9, "teacher")
                first = observe_export(db, token, f"large_all_{size}_first")
                repeat = observe_export(db, token, f"large_all_{size}_repeat")
                assert first == repeat
            return reconcile(rank, first, size)
        finally:
            db.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("jar", type=Path)
    parser.add_argument("--sha", required=True)
    parser.add_argument("--image", required=True)
    parser.add_argument("--java", required=True)
    args = parser.parse_args()
    check.require(__debug__, "Run with assertions enabled.")
    print("RADAR_LARGE_PARITY=" + json.dumps({size: profile(args, size) for size in (200, 501)}, sort_keys=True))
    print("PASS owned 200/501-student MySQL rank and all CSV parity, first and repeat", flush=True)


if __name__ == "__main__":
    def stop(_signum, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
