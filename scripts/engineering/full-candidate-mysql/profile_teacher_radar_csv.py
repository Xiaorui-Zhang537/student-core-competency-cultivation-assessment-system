"""Profile ordinary teacher radar reads and exports on one owned, synthetic MySQL.

A fresh JVM is used for each ranked-list/single/all pair, not a cold DB.
Each CSV measurement includes target resolution; do not subtract the separate
ranked-list control as if it were a trace of the controller's internal calls.
"""
import argparse
from collections import Counter
import csv
from io import StringIO
from hashlib import sha256
import json
from pathlib import Path
import re
import shutil
import signal
import tempfile

import check
import course_report
import journey
import profile_report_selects as observer
import report_radar_history as fixture

RADAR = "/teachers/ability/radar"
CODES = course_report.DIMENSIONS
TARGET = 2004  # student snapshot plus a course-linked legacy report


def family(digest):
    """Match only known mapper shapes; never print queries, binds or response bodies."""
    sql = " ".join(digest.lower().replace("`", "").split())
    sql = re.sub(r"\s*([.=])\s*", r"\1", sql)
    if " from ability_reports r " in sql:
        # selectLatestReportByContext(courseId). A wide SELECT's tail can be
        # truncated by MySQL; require both student and course predicates in its prefix.
        if "r.achievements" in sql and "r.student_id=?" in sql and "r.course_id=?" in sql:
            return "latest"
        if "r.dimension_scores" not in sql or "r.trends_analysis" not in sql or "r.achievements" in sql:
            raise ValueError("Unrecognised report digest; review mapper shapes")
        name, alias = "reports", "r"
    elif " from ability_assessments aa " in sql:
        name, alias = "assessments", "aa"
    elif " from student_abilities sa " in sql:
        name, alias = "snapshots", "sa"
    elif " from grades g " in sql and "avgratio" in sql:
        name, alias = "grades", "g"
    elif " from course_ability_weights " in sql:
        return "weights"
    elif " from courses c " in sql and "where c.id=?" in sql:
        return "course_by_id"
    elif " from users where id=?" in sql:
        return "user_by_id"
    else:
        return "other"
    # Neither a projected student_id nor e.student_id=sa.student_id is a student filter.
    scope = "student" if f"{alias}.student_id=?" in sql else "class"
    return f"{scope}_{name}"


def summarize(changes, count):
    counts = Counter()
    hits = 0
    for sql, (calls, _ps, _examined, sent) in changes.values():
        key = family(sql)
        counts[key] += calls
        if key == "latest":
            # LIMIT 1: nonempty SQL results, not unique students or useful supplements.
            assert 0 <= sent <= calls
            hits += sent
    attributed = sum(counts.values())
    assert attributed > 0 and 0 <= count - attributed <= 1, (attributed, count)
    return {"com_select": count, "schema_selects": attributed, "families": dict(counts),
            "latest_calls": counts["latest"], "latest_hits": hits}


def counters(db):
    # A single SHOW in a session with no default database avoids adding a
    # SELECT DATABASE() to the measured bracket when opening an observer.
    raw = observer.observe_sql(db, "SHOW GLOBAL STATUS WHERE Variable_name IN ('Bytes_sent','Com_select');")
    values = {k: int(v) for k, v in (row.split("\t") for row in raw.splitlines())}
    return values["Com_select"], values["Bytes_sent"]


def observe(db, label, read):
    before = observer.snapshot(db)
    prior, start_bytes = counters(db)
    result = read()
    total, raw_bytes = counters(db)
    stats = summarize(observer.difference(before, observer.snapshot(db)), total - prior)
    stats.update(label=label, raw_bytes_sent=raw_bytes - start_bytes)
    print("TEACHER_RADAR_PROFILE=" + json.dumps(stats, sort_keys=True, separators=(",", ":")), flush=True)
    return result, stats


def download(token, scope):
    query = f"?courseId=7&scope={scope}" + (f"&studentId={TARGET}" if scope == "single" else "")
    request = journey.urllib.request.Request(journey.BASE + RADAR + "/export" + query,
                                             headers={"Authorization": "Bearer " + token})
    with journey.HTTP.open(request, timeout=65) as response:
        assert response.status == 200 and response.headers.get_content_type() == "text/csv"
        assert response.headers.get_content_charset() == "utf-8"
        assert response.headers.get("Content-Disposition") == f"attachment; filename=ability_radar_7_{scope}.csv"
        return response.read()


def parse(payload):
    reader = csv.DictReader(StringIO(payload.decode("utf-8"), newline=""), strict=True)
    fixed = ["studentId", "studentName", "studentNo", "radarArea", "radarClassification"]
    assert reader.fieldnames == fixed + [f"{d}_{s}" for d in CODES for s in ("score", "rating", "classAvg")]
    rows = list(reader)
    assert all(None not in row and None not in row.values() for row in rows)
    return rows


def controls(db, token):
    common = RADAR + "?courseId=7"
    course, baseline = observe(db, "class", lambda: journey.api(common, token))
    assert baseline["latest_calls"] == 0
    student, sample = observe(db, "student_after_class", lambda: journey.api(common + f"&studentId={TARGET}", token))
    assert sample["latest_calls"] == sample["latest_hits"] == 1
    assert student["studentScores"] == [0, 84, 0, 70, 0]
    assert student["classAvgScores"] == course["classAvgScores"]
    for name in ("assessments", "reports", "snapshots", "grades"):
        assert baseline["families"][f"class_{name}"] == sample["families"][f"student_{name}"] == 1
    query = {"courseId": 7, "studentId": 2001,
             "startDateA": "2026-01-01", "endDateA": "2026-01-01",
             "startDateB": "2026-01-02", "endDateB": "2026-01-02"}
    comparison, stats = observe(db, "compare_dates_after_student", lambda: journey.api(RADAR + "/compare", token, query))
    assert comparison["seriesA"]["studentScores"][:2] == [80, 71]
    assert comparison["seriesB"]["studentScores"][:2] == [100, 89]
    assert 1 <= stats["latest_calls"] == stats["latest_hits"] <= 2
    return course["classAvgScores"]


def reconcile(results):
    ranked = results["rank"]
    rows = parse(results["all"])
    assert ranked["total"] == len(ranked["items"]) == len(rows) == 11
    assert {int(row["studentId"]) for row in rows} == set(range(2001, 2012))
    assert parse(results["single"]) == [row for row in rows if int(row["studentId"]) == TARGET]
    expected = {2001: [90, 80, 0, 0, 75], 2002: [0, 0, 82, 0, 0], 2003: [0, 0, 0, 76, 0],
                2004: [0, 84, 0, 70, 0], 2005: [0, 0, 0, 0, 90]}
    for item, row in zip(ranked["items"], rows):
        for key in ("studentId", "studentName", "studentNo", "radarClassification"):
            assert row[key] == str(item[key]), key
        assert float(row["radarArea"]) == item["radarArea"]
        want = expected.get(item["studentId"], [0] * 5)
        assert [item["dimensionScores"][d] for d in CODES] == want
        assert [float(row[f"{d}_score"]) for d in CODES] == want
        assert [float(row[f"{d}_classAvg"]) for d in CODES] == results["controls"]
        for d, score in zip(CODES, want):
            assert row[f"{d}_rating"] == ("A" if score >= 85 else "B" if score >= 70 else "C" if score >= 60 else "D")


def verify_single_edges(port, db):
    """Teacher normal export behavior on fixed identities/scopes; no attack requests."""
    journey.BASE = f"http://127.0.0.1:{port}/api"
    token = journey.login("fixtureteacher", 9, "teacher")
    date_body = {"courseId": 7, "startDateA": "2026-01-01", "endDateA": "2026-01-01",
                 "startDateB": "2026-01-02", "endDateB": "2026-01-02", "includeClassAvg": "both"}

    def export(scope, sid, compare=False):
        suffix = "/compare/export" if compare else "/export"
        name = f"ability_radar{'_compare' if compare else ''}_7_{scope}.csv"
        base = journey.BASE + RADAR + suffix + f"?scope={scope}"
        data = None
        headers = {"Authorization": "Bearer " + token}
        if compare:
            body = date_body.copy()
            if sid is not None:
                body["studentId"] = sid
            headers["Content-Type"] = "application/json"
            data = json.dumps(body).encode()
        else:
            base += "&courseId=7"
            if sid is not None:
                base += f"&studentId={sid}"
        request = journey.urllib.request.Request(base, data=data, headers=headers)
        with journey.HTTP.open(request, timeout=65) as response:
            assert response.status == 200 and response.headers.get_content_type() == "text/csv"
            assert response.headers.get_content_charset() == "utf-8"
            assert response.headers.get("Content-Disposition") == f"attachment; filename={name}"
            raw = response.read()
        rows = list(csv.reader(StringIO(raw.decode("utf-8"), newline=""), strict=True))
        assert rows and rows[0][:3] == ["studentId", "studentName", "studentNo"]
        assert all(len(row) == len(rows[0]) for row in rows)
        return raw, rows

    # Same visible name, different faculty identifiers, and one completed enrollment.
    db.sql(b"""UPDATE users SET nickname='Same display name',student_no=CONCAT('FIX-', id)
        WHERE id IN (2003,2004);
        UPDATE enrollments SET status='completed' WHERE course_id=7 AND student_id=2004;
        INSERT INTO users(id,username,email,password,role,status)
        VALUES (2999,'other-radar-fixture','other-radar-fixture@example.test','unused','student','active');
        INSERT INTO enrollments(course_id,student_id,status) VALUES (8,2999,'active');""")
    signatures = {}
    for compare in (False, True):
        prefix = "compare" if compare else "radar"
        all_bytes, all_rows = export("all", None, compare)
        assert {int(row[0]) for row in all_rows[1:]} == set(range(2001, 2012))
        signatures[prefix + "_all"] = sha256(all_bytes).hexdigest()
        for sid in (2001, 2003, 2004, 2999, None, 10001):
            raw, rows = export("single", sid, compare)
            assert rows == [all_rows[0], *[row for row in all_rows[1:] if int(row[0]) == sid]]
            if sid in (2003, 2004):
                assert rows[1][1:3] == ["Same display name", f"FIX-{sid}"]
            signatures[f"{prefix}_single_{sid}"] = sha256(raw).hexdigest()
    print("RADAR_EXPORT_PARITY=" + json.dumps(signatures, sort_keys=True), flush=True)


def run(args, root):
    jar = root / "candidate.jar"
    shutil.copyfile(args.jar.resolve(strict=True), jar)
    schema = check.preflight(jar, args.sha)
    db = check.DisposableMySql(root, args.image)
    try:
        jdbc = db.create()
        check.initialize(db, *schema)
        fixture.seed(db)
        course_report.seed(db)  # escaped comma and quotes in one synthetic display name
        tmp, cfg = check.app_options(root)
        cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver"]
        cmd = [f"-Djava.io.tmpdir={tmp}", "-jar", str(jar), *cfg]
        env = check.database_environment(check.clean_environment(root), jdbc, db.app_pass)
        results = {}
        for mode in ("controls", "rank", "single", "all"):
            with check.application(args.java, cmd, env, root) as port:
                journey.BASE = f"http://127.0.0.1:{port}/api"
                token = journey.login("fixtureteacher", 9, "teacher")
                if mode == "controls":
                    count, start = counters(db)
                    end_count, end = counters(db)
                    print(f"EMPTY_BRACKET selects={end_count - count} bytes={end - start}")
                    results[mode] = controls(db, token)
                    continue

                def read():
                    if mode == "rank":
                        return journey.api(course_report.REPORT + "?page=1&size=100000&sortBy=radar", token)
                    return download(token, mode)

                first, cold = observe(db, mode + "_first", read)
                repeat, warm = observe(db, mode + "_repeat", read)
                assert first == repeat, mode
                assert cold["latest_hits"] > 0
                if mode in ("rank", "all"):
                    assert cold["latest_calls"] > cold["latest_hits"] >= 4
                    assert warm["latest_calls"] > 0  # zero-dimension students are re-read
                results[mode] = first
        reconcile(results)
        if args.single_followup:
            with check.application(args.java, cmd, env, root) as port:
                verify_single_edges(port, db)
    finally:
        db.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("jar", type=Path)
    parser.add_argument("--sha", required=True)
    parser.add_argument("--image", required=True)
    parser.add_argument("--java", required=True)
    parser.add_argument("--single-followup", action="store_true")
    args = parser.parse_args()
    check.require(__debug__, "Run with assertions enabled.")
    with tempfile.TemporaryDirectory(prefix="stucore-teacher-radar-") as tmp:
        run(args, Path(tmp))
    print("PASS owned MySQL teacher radar, comparison, rank and single/all CSV parity")


if __name__ == "__main__":
    def stop(_signum, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    main()
