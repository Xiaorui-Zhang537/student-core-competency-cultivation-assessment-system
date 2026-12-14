#!/usr/bin/env python3
"""Bounded mixed teacher/classroom workload; only an owned disposable loopback fixture."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import math
from pathlib import Path
import random
import re
import shutil
import signal
import statistics
import subprocess
import tempfile
from threading import Barrier
import time

import check
import journey
import mixed_waits

READERS = tuple(range(30001, 30021))
WRITERS = tuple(range(31001, 31271))
GRADE_ASSIGNMENT = 2400
WRITE_ASSIGNMENTS = tuple((2411 + 10 * i,) for i in range(9))
FEEDBACK = "Synthetic published grade for mixed classroom comparison"
CONTENT = "Synthetic first submission"
PACE = .010
COUNT = 100
WRITES = 30


def fixture(mysql, layout, writers):
    # Copy only the existing disposable student's seeded test hash, not any production record.
    for cohort in (READERS, writers):
        sql = " UNION ALL ".join(
            f"SELECT {i},'mixed-fixture-{i}','mixed-{i}@example.test',password,'student','active',TRUE FROM users WHERE id=2001"
            for i in cohort)
        mysql.sql(("INSERT INTO users(id,username,email,password,role,status,email_verified) " + sql + ";").encode())
        ids = ",".join(map(str, cohort))
        mysql.sql(f"INSERT INTO enrollments(course_id,student_id,status) SELECT 7,id,'active' FROM users WHERE id IN ({ids});".encode())
    rows = ",".join(f"({i},7,9,'Synthetic mixed fixture {i}','published','normal')" for i in (GRADE_ASSIGNMENT, *(key for row in layout for key in row)))
    mysql.sql(f"INSERT INTO assignments(id,course_id,teacher_id,title,status,assignment_type) VALUES {rows};".encode())
    # Coherent read fixture: real enrolled owner, graded submission, published score.
    mysql.sql((f"INSERT INTO submissions(assignment_id,student_id,content,status,submitted_at) "
               f"SELECT {GRADE_ASSIGNMENT},id,'Synthetic pre-existing graded submission','graded',NOW() FROM users "
               f"WHERE id BETWEEN {READERS[0]} AND {READERS[-1]};").encode())
    mysql.sql(f"UPDATE assignments SET submission_count={len(READERS)} WHERE id={GRADE_ASSIGNMENT};".encode())
    mysql.sql((f"INSERT INTO grades(student_id,assignment_id,submission_id,grader_id,score,max_score,status,feedback,published_at) "
               f"SELECT student_id,assignment_id,id,9,88,100,'published','{FEEDBACK}',NOW() FROM submissions "
               f"WHERE assignment_id={GRADE_ASSIGNMENT};").encode())


def login(uid):
    return journey.login(f"mixed-fixture-{uid}", uid, "student")


def read(uid, token):
    r = journey.api(f"/grades/student/{uid}/assignment/{GRADE_ASSIGNMENT}", token)
    check.require(r["studentId"] == uid and r["assignmentId"] == GRADE_ASSIGNMENT and
                  r["status"] == "published" and r["score"] == 88 and r["feedback"] == FEEDBACK,
                  "Published grade read differs from the synthetic fixture.")


def write(uid, token, assignment):
    r = journey.api(f"/assignments/{assignment}/submit", token, {"content": CONTENT})
    check.require(r["studentId"] == uid and r["assignmentId"] == assignment and r["id"] > 0 and
                  r["status"] == "submitted" and r["submissionCount"] == 1 and r["content"] == CONTENT,
                  "First submission differs from the synthetic request.")


def p95(samples):
    return sorted(samples)[math.ceil(.95 * len(samples)) - 1]


def wave(tokens, number, profile, assignments):
    paced = profile == "paced"
    writers = WRITERS[number * WRITES:(number + 1) * WRITES]
    readers = [READERS[i % len(READERS)] for i in range(COUNT - WRITES)]
    targets = {assignment: [] for assignment in assignments}
    jobs = []
    for i, uid in enumerate(writers):
        assignment = assignments[i % len(assignments)]
        targets[assignment].append(uid)
        jobs.append(("write", uid, assignment))
    jobs += [("read", uid, None) for uid in readers]
    # Keep the read/write sequence and synthetic data shape fixed across all four waves.
    random.Random(2114).shuffle(jobs)
    barrier = Barrier(COUNT, timeout=20)
    def perform(arg):
        i, (kind, uid, assignment) = arg
        barrier.wait()
        if paced:
            time.sleep(i * PACE)
        start = time.perf_counter()
        if kind == "read":
            read(uid, tokens[uid])
        else:
            write(uid, tokens[uid], assignment)
        return kind, start, time.perf_counter()

    with ThreadPoolExecutor(max_workers=COUNT) as pool:
        rows = list(pool.map(perform, enumerate(jobs)))
    check.require(len(rows) == COUNT, "Incomplete request wave.")
    starts = [start for _, start, _ in rows]
    first = min(starts)
    span = max(starts) - first
    wall = max(end for _, _, end in rows) - first
    check.require((.85 <= span <= 1.25) if paced else span < .18, "Actual emission span did not match intended shape.")
    active = peak = 0
    for _, delta in sorted([(start, 1) for _, start, _ in rows] + [(end, -1) for _, _, end in rows]):
        active += delta
        peak = max(peak, active)
    print(f"wave={number+1} profile={profile} n={len(rows)} emission_ms={span*1000:.1f} wall_ms={wall*1000:.1f} peak_client_inflight={peak}")
    for kind in ("read", "write"):
        times = [(end - start) * 1000 for k, start, end in rows if k == kind]
        print(f"profile={profile} wave={number+1} kind={kind} n={len(times)} p50_ms={statistics.median(times):.1f} p95_ms={p95(times):.1f}")
    return targets, first, first + wall


def persisted(mysql, assignment, writers):
    ids = ",".join(map(str, writers))
    values = mysql.sql(f"""SELECT
        (SELECT submission_count FROM assignments WHERE id={assignment}),
        (SELECT COUNT(*) FROM submissions WHERE assignment_id={assignment}),
        (SELECT COUNT(DISTINCT student_id) FROM submissions WHERE assignment_id={assignment}
         AND student_id IN ({ids}) AND status='submitted' AND submission_count=1 AND content='{CONTENT}'),
        (SELECT COUNT(*) FROM grades WHERE assignment_id={assignment});""".encode())
    check.require(values == f"{len(writers)}\t{len(writers)}\t{len(writers)}\t0", "Persisted first submission state differs.")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--jar", type=Path, required=True)
    p.add_argument("--sha", required=True)
    p.add_argument("--image", required=True)
    p.add_argument("--java", type=Path, required=True)
    p.add_argument("--test-pool-size", choices=(10, 16), type=int,
                   help="Opt-in local diagnostic override; never persists to the application configuration")
    p.add_argument("--profile-waits", action="store_true", help="Add scoped fixture-only wait counters and JDK recording")
    p.add_argument("--compare-layout", action="store_true", help="One warmup and eight matched bursts; vary write assignment grouping")
    args = p.parse_args()
    check.require(__debug__, "Do not run with Python assertions disabled.")
    check.require(args.test_pool_size is None or args.profile_waits and args.compare_layout,
                  "The pool override is only for disposable profiled assignment-layout comparisons.")
    with tempfile.TemporaryDirectory(prefix="stucore-mixed-native-") as raw:
        root = Path(raw)
        jar = root / "candidate.jar"
        shutil.copyfile(args.jar.resolve(strict=True), jar)
        schema, count = check.preflight(jar, args.sha)
        env = check.clean_environment(root)
        java = args.java.resolve(strict=True)
        version = subprocess.run([java, "-version"], env=env, text=True, capture_output=True, timeout=15, check=True)
        check.require(re.search(r'version "17[."]', version.stderr), "Expected JDK 17.")
        mysql = check.DisposableMySql(root, args.image)
        try:
            port = mysql.create()
            check.initialize(mysql, schema, count)
            profiles = ("burst", "paced", "paced", "burst")
            layout = WRITE_ASSIGNMENTS[:len(profiles)]
            if args.compare_layout:
                # Exclude the first mixed burst from comparison. Counterbalance both
                # orderings after warmup so connection/JIT warm state is less directional.
                profiles = ("warmup", "single-assignment", "five-assignments", "five-assignments",
                            "single-assignment", "five-assignments", "single-assignment",
                            "single-assignment", "five-assignments")
                layout = tuple(tuple(r[0] + x for x in range(5)) if profile == "five-assignments" else r
                               for r, profile in zip(WRITE_ASSIGNMENTS, profiles, strict=True))
            writers = WRITERS[:len(layout) * WRITES]
            fixture(mysql, layout, writers)
            temp, opts = check.app_options(root)
            opts += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver"]
            if args.test_pool_size is not None:
                opts.append(f"--spring.datasource.hikari.maximum-pool-size={args.test_pool_size}")
                print(f"Isolated CLI Hikari maximum-pool-size={args.test_pool_size}; no saved config edited")
            cfg = [f"-Djava.io.tmpdir={temp}", "-jar", str(jar), *opts]
            windows = []
            if args.profile_waits:
                opt, recording = mixed_waits.configure(root)
                cfg.insert(0, opt)
                jfr = java.with_name("jfr")
                check.require(jfr.is_file(), "Use a JDK 17 distribution with jfr.")
            with check.application(java, cfg, check.database_environment(env, port, mysql.app_pass), root) as app_port:
                journey.BASE = f"http://127.0.0.1:{app_port}/api"
                users = (*READERS, *writers)
                # Sequence setup logins: the release question is read/write latency,
                # not concurrent bcrypt/session creation, and auth is outside the measurements.
                ids = ",".join(map(str, users))
                account_count = mysql.sql(f"SELECT COUNT(*) FROM users WHERE id IN ({ids}) AND role='student' AND status='active';".encode())
                check.require(account_count == str(len(users)), "Synthetic user fixture count differs.")
                print(f"Preparing {len(users)} ordinary fixture sessions; layout={args.compare_layout}")
                tokens = {}
                for at, uid in enumerate(users, 1):
                    try:
                        tokens[uid] = login(uid)
                    except AssertionError as error:
                        print(f"Ordinary login failure at fixture position {at} of {len(users)}")
                        raise error
                print("PASS ordinary fixture sessions before timing")
                for uid in READERS:
                    read(uid, tokens[uid])
                first = journey.login("fixturestudent", 2001, "student")
                write(2001, first, 1058)
                for number, profile in enumerate(profiles):
                    before = mixed_waits.mysql_locks(mysql) if args.profile_waits else None
                    offset = time.time() - time.perf_counter()
                    targets, first, finish = wave(tokens, number, profile, layout[number])
                    if before is not None:
                        after = mixed_waits.mysql_locks(mysql)
                        delta = tuple(y - x for x, y in zip(before, after, strict=True))
                        check.require(min(delta) >= 0, "Native lock counters reset within a wave.")
                        windows.append((number + 1, profile, first + offset, finish + offset, delta))
                    for assignment, writers in targets.items():
                        persisted(mysql, assignment, writers)
                    time.sleep(.25)
                final = mysql.sql(f"SELECT COUNT(*) FROM grades WHERE assignment_id={GRADE_ASSIGNMENT} AND status='published' AND score=88;".encode())
                check.require(final == str(len(READERS)), "Published grade fixture changed unexpectedly.")
                total = COUNT * len(layout)
                warmup = COUNT if args.compare_layout else 0
                print(f"PASS {total} normal mixed HTTP requests ({warmup} warmup), "
                      f"{WRITES * len(layout)} uniquely persisted first submissions, original grades unchanged.")
            if args.profile_waits:
                mixed_waits.report(jfr, recording, windows, env)
                if args.test_pool_size is not None:
                    peak_connections = mysql.sql(b"SHOW GLOBAL STATUS LIKE 'Max_used_connections';")
                    print("Native server peak simultaneous connections (includes fixture observers):", peak_connections)
        finally:
            mysql.close()


def stop(_signum, _frame):
    raise KeyboardInterrupt


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, stop)
    main()
