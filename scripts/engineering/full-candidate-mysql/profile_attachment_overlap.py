"""Bounded full-JAR upload/submit/download/ZIP exercise on a new local MySQL fixture."""
import argparse
import base64
from concurrent.futures import ThreadPoolExecutor
import hashlib
import io
import json
import math
from pathlib import Path
import random
import re
import shutil
import signal
import statistics
import tempfile
import time
import zipfile

import check
import journey
import mixed_classroom as mixed
import mixed_waits

USERS = mixed.WRITERS[:24]
# One excluded warmup, then two trials of each payload/worker pair in ABBA order.
WAVES = ((256, 4),) + tuple((kb, n) for kb in (256, 1024) for n in (4, 8, 8, 4))
STAGES = ("upload", "submit", "download", "zip")
FILENAME = "answer.txt"
BOUNDARY = "fixture-attachment-100"


def specimen(assignment, uid, kib):
    # Identical names, different deterministic printable bytes across owners and waves.
    rng = random.Random(f"{assignment}:{uid}")
    return base64.b64encode(rng.randbytes(kib * 768))


def multipart(assignment, body):
    return (
        f'--{BOUNDARY}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\nsubmission\r\n'
        f'--{BOUNDARY}\r\nContent-Disposition: form-data; name="relatedId"\r\n\r\n{assignment}\r\n'
        f'--{BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="{FILENAME}"\r\n'
        'Content-Type: text/plain\r\n\r\n'
    ).encode() + body + f'\r\n--{BOUNDARY}--\r\n'.encode()


def verify_zip(blob, uid, assignment, submission, body):
    with zipfile.ZipFile(io.BytesIO(blob)) as archive:
        names = archive.namelist()
        check.require(sorted(names) == [f"files/{FILENAME}", "meta.json", "submission.txt"],
                      "Expected exactly one attachment and the two ungraded submission entries.")
        meta = json.loads(archive.read("meta.json"))
        check.require((meta["studentId"], meta["assignmentId"], meta["submissionId"]) ==
                      (uid, assignment, submission), "Unexpected ZIP owner or submission.")
        check.require(archive.read("submission.txt") == mixed.CONTENT.encode(), "ZIP submission text changed.")
        check.require(archive.read(f"files/{FILENAME}") == body, "ZIP attachment bytes changed.")


def exercise(uid, assignment, student, teacher, body, form):
    intervals = {}

    def request(stage, *args):
        start = time.perf_counter_ns()
        status, payload = journey.call(*args)
        intervals[stage] = (start, time.perf_counter_ns())
        check.require(status == 200, f"{stage} failed: HTTP {status}")
        if stage in ("upload", "submit"):
            parsed = json.loads(payload)
            check.require(parsed["code"] == 200, f"{stage} was rejected.")
            return parsed["data"]
        return payload

    uploaded = request("upload", "/files/upload", student, form, f"multipart/form-data; boundary={BOUNDARY}")
    file_id = int(uploaded["id"])
    check.require(file_id > 0 and uploaded["relatedId"] == assignment, "Pre-upload reference mismatch.")
    row = request("submit", f"/assignments/{assignment}/submit", student,
                  {"content": mixed.CONTENT, "fileIds": [file_id]})
    sub = int(row["id"])
    check.require(sub > 0 and row["assignmentId"] == assignment and row["studentId"] == uid and
                  row["status"] == "submitted" and row["submissionCount"] == 1 and row["content"] == mixed.CONTENT,
                  "Unexpected first submission.")
    check.require(request("download", f"/files/{file_id}/download", teacher) == body, "Download bytes changed.")
    verify_zip(request("zip", f"/submissions/{sub}/export", teacher), uid, assignment, sub, body)
    return (uid, sub, file_id), intervals


def timing(rows):
    writes = [r[s] for r in rows for s in ("upload", "submit")]
    reads = [r[s] for r in rows for s in ("download", "zip")]
    overlap = sum(any(left < end and start < right for left, right in writes) for start, end in reads)
    events = [(t, change) for start, end in writes + reads for t, change in ((start, 1), (end, -1))]
    peak = active = 0
    for _, change in sorted(events):
        active += change
        peak = max(peak, active)
    phases = {}
    for stage in STAGES:
        ms = sorted((r[stage][1] - r[stage][0]) / 1e6 for r in rows)
        phases[stage] = [round(t, 2) for t in (statistics.median(ms), mixed.p95(ms), ms[math.ceil(.99 * len(ms))-1])]
    return {"teacher_calls_overlapping_student_calls": overlap, "peak_client_inflight": peak,
            "phase_ms_p50_p95_p99": phases}


def verify_storage(db, uploads, expected):
    # Inspect all records in this owned fixture, including any unlinked pre-uploads.
    records = db.sql(b"""SELECT f.uploader_id,f.related_id,f.id,f.file_path,f.file_size,s.assignment_id
                         FROM file_records f JOIN submissions s ON s.id=f.related_id AND s.student_id=f.uploader_id
                         WHERE f.related_type='submission' AND f.original_name='answer.txt';""")
    check.require(int(db.sql(b"SELECT COUNT(*) FROM file_records;")) == len(expected), "Unexpected file count.")
    seen = set()
    disk = check.attachment_manifest(uploads)
    for line in records.splitlines():
        uid, sub, fid, path, size, assignment = line.split("\t")
        key = (int(uid), int(sub), int(fid))
        check.require(key in expected and key not in seen, "Stored owner, submission or file ID mismatch.")
        seen.add(key)
        relative = Path(path).relative_to(uploads).as_posix()
        check.require((int(assignment), int(size), disk.pop(relative, None)) == expected[key], "Disk or metadata mismatch.")
    check.require(seen == expected.keys() and not disk, "Missing link or unexpected stored file.")


def measure(db, root, port):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    tokens = {uid: mixed.login(uid) for uid in USERS}
    teacher = journey.login("fixtureteacher", 9, "teacher")
    expected = {}
    for wave, ((kib, workers), (assignment,)) in enumerate(zip(WAVES, mixed.WRITE_ASSIGNMENTS, strict=True)):
        users = USERS if wave else USERS[:4]
        bodies = {uid: specimen(assignment, uid, kib) for uid in users}
        forms = {uid: multipart(assignment, body) for uid, body in bodies.items()}
        locks = mixed_waits.mysql_locks(db)
        gc = root / "gc.log"
        before = gc.stat().st_size
        start = time.perf_counter()
        with ThreadPoolExecutor(max_workers=workers) as pool:
            jobs = [pool.submit(exercise, uid, assignment, tokens[uid], teacher, bodies[uid], forms[uid])
                    for uid in users]
            completed = [job.result() for job in jobs]
        wall = time.perf_counter() - start
        with gc.open("rb") as log:
            log.seek(before)
            pauses = re.findall(rb"GC\(\d+\) Pause .*?->(\d+)M\(", log.read())
        lock_delta = [b - a for a, b in zip(locks, mixed_waits.mysql_locks(db), strict=True)]
        check.require(min(lock_delta) >= 0, "Lock counters decreased.")
        for key, _ in completed:
            body = bodies[key[0]]
            expected[key] = (assignment, len(body), hashlib.sha256(body).hexdigest())
        mixed.persisted(db, assignment, users)
        verify_storage(db, root / "uploads", expected)
        result = timing([intervals for _, intervals in completed])
        result.update(wave=wave, warmup=not wave, payload_kib=kib, workers=workers, workflows=len(users),
                      wall_ms=round(wall * 1000, 1), workflows_per_s=round(len(users) / wall, 1),
                      gc_heap_pause_lines=len(pauses), max_observed_heap_after_pause_mib=max(map(int, pauses), default=None),
                      innodb_row_waits=lock_delta[0], innodb_row_wait_ms_sum=lock_delta[1])
        print("ATTACHMENT_OVERLAP=" + json.dumps(result, separators=(",", ":")))
    print(f"PASS {len(expected)} attachment workflows (including 4 warmup), HTTP, ZIP, database and disk parity.")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--jar", type=Path, required=True)
    p.add_argument("--sha", required=True)
    p.add_argument("--java", type=Path, required=True)
    p.add_argument("--image", required=True)
    args = p.parse_args()
    check.require(__debug__, "Use normal Python assertions.")
    with tempfile.TemporaryDirectory(prefix="stucore-attachment-overlap-") as tmp:
        root = Path(tmp)
        jar = root / "candidate.jar"
        shutil.copyfile(args.jar.resolve(strict=True), jar)
        schema = check.preflight(jar, args.sha)
        db = check.DisposableMySql(root, args.image)
        try:
            jdbc = db.create()
            check.initialize(db, *schema)
            mixed.fixture(db, mixed.WRITE_ASSIGNMENTS, USERS)
            java_tmp, cfg = check.app_options(root)
            cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver"]
            cmd = [f"-Djava.io.tmpdir={java_tmp}", f"-Xlog:gc:file={root / 'gc.log'}::filecount=0",
                   "-jar", str(jar), *cfg]
            env = check.database_environment(check.clean_environment(root), jdbc, db.app_pass)
            with check.application(args.java.resolve(strict=True), cmd, env, root) as port:
                measure(db, root, port)
        finally:
            db.close()


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, mixed.stop)
    main()
