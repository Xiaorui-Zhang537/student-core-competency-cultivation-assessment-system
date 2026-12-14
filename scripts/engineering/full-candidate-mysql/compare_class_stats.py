#!/usr/bin/env python3
"""Compare the read-only class statistics endpoint of two exact local JARs on disposable MySQL."""
import argparse
import hashlib
import json
import math
from pathlib import Path
from decimal import Decimal, ROUND_HALF_UP
import re
import shutil
import signal
import statistics
import subprocess
import tempfile
import time
import zipfile

import check
import journey

DIMENSIONS = range(901, 906)
ACTIVE = range(2001, 2201)
OTHERS = [2201, *range(3000, 7000)]
ROUTE = "/ability/teacher/class/7/stats"
WARMUP = 10
SAMPLES = 30


def fixture(mysql):
    def insert(prefix, rows):
        for at in range(0, len(rows), 400):
            mysql.sql((prefix + ",\n".join(rows[at:at + 400]) + ";").encode())

    insert("INSERT INTO users(id,username,email,password) VALUES ",
           [f"({sid},'ability-fixture-{sid}','ability-{sid}@example.test','not-used-for-login')"
            for sid in [*ACTIVE[1:], *OTHERS]])
    insert("INSERT INTO enrollments(course_id,student_id,status) VALUES ",
           [*(f"(7,{sid},'active')" for sid in ACTIVE[1:]), "(7,2201,'completed')"])
    mysql.sql(b"INSERT INTO courses (id,title,teacher_id,status) VALUES (8,'Synthetic empty course',9,'published');")
    insert("INSERT INTO ability_dimensions(id,name,code,category,sort_order) VALUES ",
           [f"({d},'Synthetic dimension {d}','SYNTHETIC_{d}','academic',{d})" for d in DIMENSIONS])
    insert("INSERT INTO student_abilities(student_id,dimension_id,current_score,level) VALUES ",
           [f"({sid},{d},{'NULL' if sid % 17 == 0 else str((sid + d) % 101)},"
            f"'{('beginner','intermediate','advanced','expert')[sid % 4]}')"
            for d in DIMENSIONS for sid in ([*ACTIVE,*OTHERS] if d < 905 else OTHERS)])
    # These counts apply the two WHERE predicates (each mapper emits one row per match).
    counts = mysql.sql(b"""SELECT
      (SELECT COUNT(*) FROM enrollments WHERE course_id=7 AND status='active'),
      (SELECT COUNT(*) FROM student_abilities WHERE dimension_id BETWEEN 901 AND 905),
      (SELECT COUNT(*) FROM student_abilities a
       WHERE a.dimension_id BETWEEN 901 AND 905 AND a.student_id IN
       (SELECT student_id FROM enrollments WHERE course_id=7 AND status='active'));""")
    check.require(counts == "200\t20805\t800", "Unexpected synthetic enrollment or matched row counts.")
    print("Verified SQL result cardinality across five dimensions: 20805 earlier, 800 current (not rows scanned).")


def p95(samples):
    return sorted(samples)[math.ceil(.95 * len(samples)) - 1]


def normalize_numbers(x):
    if isinstance(x, float) and x.is_integer():
        return int(x)
    if isinstance(x, list):
        return [normalize_numbers(value) for value in x]
    if isinstance(x, dict):
        return {key: normalize_numbers(value) for key, value in x.items()}
    return x


def observe(port):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    teacher = journey.login("fixtureteacher", 9, "teacher")
    full = journey.api(ROUTE, teacher)
    one = journey.api(ROUTE + "?dimensionId=904", teacher)
    empty = journey.api("/ability/teacher/class/8/stats", teacher)
    check.require([r["dimensionId"] for r in full] == list(DIMENSIONS), "Wrong dimension set or order.")
    check.require(all(r["studentCount"] == len(ACTIVE) for r in full), "Active count differs.")
    # Both application mappings leave the entity's default zero when SQL NULL
    # doesn't call its setter. Preserve this established behavior, not the
    # alternate callSettersOnNulls=true used by a separate mapping unit test.
    counts = [r["assessedCount"] for r in full]
    print(f"Actual assessed counts {counts}; selected dimension matches={one == [full[3]]}; empty matches={empty == []}")
    check.require(counts == [len(ACTIVE)] * 4 + [0], "Default score handling or empty dimension differs.")
    check.require(one == [full[3]], "Dimension-filtered response differs from the matching all-dimension row.")
    check.require(empty == [], "Empty-class response differs.")
    for d, row in zip(DIMENSIONS, full, strict=True):
        scores = [0 if sid % 17 == 0 else (sid + d) % 101 for sid in ACTIVE] if d < 905 else []
        average = (Decimal(sum(scores)) / max(1, len(scores))).quantize(Decimal(".01"), rounding=ROUND_HALF_UP)
        check.require(Decimal(str(row["averageScore"])) == average and row["minScore"] == min(scores, default=0)
                      and row["maxScore"] == max(scores, default=0),
                      "Independent score aggregate differs.")
        labels = ("beginner", "intermediate", "advanced", "expert")
        expected_levels = {level: sum(sid % 4 == i for sid in ACTIVE) if scores else 0
                           for i, level in enumerate(labels)}
        check.require({part["level"]: part["count"] for part in row["distributions"]} == expected_levels,
                      "Independent level distribution differs.")
    data = [full, one, empty]
    samples = []
    for i in range(WARMUP + SAMPLES):
        start = time.perf_counter_ns()
        result = journey.api(ROUTE, teacher)
        elapsed = (time.perf_counter_ns() - start) / 1e6
        check.require(result == full, "A repeated response changed.")
        if i >= WARMUP:
            samples.append(elapsed)
    return data, samples


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ("current", "earlier"):
        p.add_argument("--" + arg, required=True, type=Path)
        p.add_argument("--" + arg + "-sha", required=True)
    p.add_argument("--image", required=True, help="Already loaded trusted local MySQL 8.4 image ID")
    p.add_argument("--java", required=True)
    args = p.parse_args()
    check.require(__debug__, "Do not run with assertions disabled.")
    with tempfile.TemporaryDirectory(prefix="stucore-class-stats-") as raw:
        root = Path(raw)
        jars = {}
        for key in ("earlier", "current"):
            jar = root / f"{key}.jar"
            shutil.copyfile(getattr(args, key).resolve(strict=True), jar)
            schema, count = check.preflight(jar, getattr(args, key + "_sha"))
            if key == "current":
                current_schema, tables = schema, count
            jars[key] = jar
        mapper = check.PREFIX + "mapper/StudentAbilityMapper.xml"
        with zipfile.ZipFile(jars["earlier"]) as a, zipfile.ZipFile(jars["current"]) as b:
            check.require(b'id="selectClassStatsRows"' not in a.read(mapper)
                          and b'id="selectClassStatsRows"' in b.read(mapper),
                          "Inputs are not the intended before/after class query builds.")
        env = check.clean_environment(root)
        java = Path(args.java).resolve(strict=True)
        version = subprocess.run([java, "-version"], env=env, text=True, capture_output=True, timeout=15, check=True)
        check.require(re.search(r'version "17[."]', version.stderr), "Expected JDK 17.")
        mysql = check.DisposableMySql(root, args.image)
        try:
            port = mysql.create()
            check.initialize(mysql, current_schema, tables)
            fixture(mysql)
            temp, opts = check.app_options(root)
            opts += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                     "--spring.datasource.hikari.connection-timeout=5000"]
            reference = None
            combined = {key: [] for key in jars}
            for block, key in enumerate(("earlier", "current", "current", "earlier"), 1):
                cfg = [f"-Djava.io.tmpdir={temp}", "-jar", str(jars[key]), *opts]
                credentials = check.database_environment(env, port, mysql.app_pass)
                try:
                    with check.application(java, cfg, credentials, root) as app_port:
                        data, batch = observe(app_port)
                except check.CheckError:
                    log = (root / "app.log").read_text(errors="replace")
                    kinds = sorted(set(re.findall(r"(?m)^\\s*(?:Caused by: )?([a-z][\\w.]*(?:Exception|Error)):", log)))
                    print("Diagnostic exception classes:", ", ".join(kinds) or "(none found)")
                    raise
                reference = data if reference is None else reference
                if data != reference:
                    for shape, new, old in zip(("all", "filtered", "empty"), data, reference, strict=True):
                        if new != old:
                            for i, (new_row, old_row) in enumerate(zip(new, old)):
                                keys = [key for key in new_row.keys() | old_row.keys() if new_row.get(key) != old_row.get(key)]
                                if keys:
                                    print("Semantic fields differ", shape, i, sorted(keys))
                    raise check.CheckError("Semantic difference across versions or phases.")
                for shape, new, old in zip(("all", "filtered", "empty"), data, reference, strict=True):
                    differences = [(r["dimensionId"], key, repr(r[key]), repr(old_row[key]))
                                   for r, old_row in zip(new, old, strict=True) for key in r if repr(r[key]) != repr(old_row[key])]
                    if differences:
                        print("Equivalent JSON number representation differences", shape, differences)
                combined[key].extend(batch)
                print(f"block={block} version={key} n={len(batch)} median_ms={statistics.median(batch):.2f} p95_ms={p95(batch):.2f}", flush=True)
            stable = json.dumps(normalize_numbers(reference), ensure_ascii=False, sort_keys=True, separators=(",", ":"))
            print("Canonical comparison SHA-256:", hashlib.sha256(stable.encode()).hexdigest())
            for key, samples in combined.items():
                print(f"pooled version={key} n={len(samples)} median_ms={statistics.median(samples):.2f} p95_ms={p95(samples):.2f}")
            print("PASS actual teacher endpoint equivalence and isolated serial latency sample")
        finally:
            mysql.close()


def stop(_signum, _frame):
    raise KeyboardInterrupt


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, stop)
    main()
