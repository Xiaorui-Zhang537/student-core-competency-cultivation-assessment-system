#!/usr/bin/env python3
"""Compare two exact app images on separate disposable MySQL/owned upload roots. No data or credentials retained."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import signal
import struct
import subprocess
import sys
import tempfile
import urllib.request
import zlib

import post_pr8_file_range_baseline as b
import check
import journey

WIDE = 1024 * 1024 + 1
CASES = (*b.CASES, ("wide", f"bytes=1234-{1234 + WIDE - 1}", 1234, 1234 + WIDE),
         ("whole", "bytes=0-", 0, b.SIZE))
NARROW = frozenset(("first", "interior", "tail"))


def png_fixture(mysql, student, root):
    """Generate a valid one-pixel synthetic image for the separate ordinary preview control."""
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))
    data = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">2I5B", 1, 1, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(b"\x00\xad\x7c\x30")) + chunk(b"IEND", b""))
    boundary = "owned-png-f6a971"
    payload = (f'--{boundary}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\nsubmission\r\n'
               f'--{boundary}\r\nContent-Disposition: form-data; name="relatedId"\r\n\r\n1058\r\n'
               f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="synthetic-preview.png"\r\n'
               'Content-Type: image/png\r\n\r\n').encode() + data + f"\r\n--{boundary}--\r\n".encode()
    status, raw = journey.call("/files/upload", student, payload, "multipart/form-data; boundary=" + boundary)
    result = json.loads(raw)
    assert status == 200 and result.get("code") == 200, "synthetic image upload"
    fid = int(result["data"]["id"])
    assert fid > 0
    row = mysql.sql(f"SELECT file_path,file_size,mime_type,uploader_id,download_count,original_name FROM file_records WHERE id={fid}".encode()).split("\t")
    assert row[1:] == [str(len(data)), "image/png", "2001", "0", "synthetic-preview.png"]
    path = Path(row[0]).resolve(strict=True)
    assert path.is_relative_to(root / "uploads") and path.is_file() and check.digest(path) == b.body_hash(data)
    return fid, data


def direct_control(student, mysql, name, fid, body, event_type, mime, resource):
    def state():
        sql = f"""SELECT download_count,
            (SELECT COUNT(*) FROM behavior_events WHERE student_id=2001 AND event_type='resource_view'
              AND related_type='{event_type}' AND related_id={fid})
            FROM file_records WHERE id={fid}"""
        return list(map(int, mysql.sql(sql.encode()).split("\t")))
    assert state() == [0, 0], name
    req = urllib.request.Request(journey.BASE + f"/files/{fid}/{name}",
            headers={"Authorization": "Bearer " + student, "Accept-Encoding": "identity"})
    with journey.HTTP.open(req, timeout=60) as response:
        status = response.status
        headers = {k: response.headers.get(k) for k in ("Content-Type", "Content-Length", "Content-Range",
                    "Accept-Ranges", "Content-Disposition", "Content-Encoding", "Transfer-Encoding")}
        raw = response.read(len(body) + 1)
    assert status == 200 and raw == body and headers["Content-Length"] == str(len(body))
    assert headers["Content-Type"].split(";")[0] == mime and headers["Content-Range"] is None
    if name == "download":
        assert headers["Content-Disposition"].startswith("inline;")
    assert state() == [1, 1]
    metadata = mysql.sql(f"""SELECT JSON_UNQUOTE(JSON_EXTRACT(metadata,'$.mimeType')),
           JSON_UNQUOTE(JSON_EXTRACT(metadata,'$.resourceType')),JSON_UNQUOTE(JSON_EXTRACT(metadata,'$.relatedType')),
           JSON_UNQUOTE(JSON_EXTRACT(metadata,'$.relatedId')),IFNULL(CAST(course_id AS CHAR),'NULL')
           FROM behavior_events WHERE student_id=2001 AND event_type='resource_view'
             AND related_type='{event_type}' AND related_id={fid}""".encode()).split("\t")
    assert metadata == [mime, resource, "submission", "1058", "NULL"], (name, metadata)
    return dict(case=name, status=status, headers=headers, bodySha256=b.body_hash(raw), bodyBytes=len(raw),
                downloadCount=[0, 1], studentEvent=[0, 1], eventType=event_type, resourceMetadata=metadata)


def execute(a):
    assert __debug__, "No python -O"
    java = a.java.resolve(strict=True)
    jcmd = java.with_name("jcmd").resolve(strict=True)
    javac = java.with_name("javac").resolve(strict=True)
    assert all(os.access(x, os.X_OK) for x in (java, jcmd, javac))
    with tempfile.TemporaryDirectory(prefix="student-file-range-pair-") as raw:
        root = Path(raw)
        jar = root / "owned.jar"
        shutil.copyfile(a.jar.resolve(strict=True), jar)
        schema, n = check.preflight(jar, a.sha256)
        env = check.clean_environment(root)
        ver = subprocess.run([str(java), "-version"], env=env, timeout=15, capture_output=True, text=True, check=True)
        assert re.search(r'version "17[."]', ver.stderr), "Expected JDK 17."
        mysql = check.DisposableMySql(root, a.mysql_image)
        try:
            db = mysql.create()
            check.initialize(mysql, schema, n)
            tmp, cfg = check.app_options(root)
            cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                    "--spring.datasource.hikari.connection-timeout=5000"]
            jfc = root / "files.jfc"
            jfc.write_text(b.JFC, encoding="utf-8")
            recording = root / "reads.jfr"
            argv = [f"-Djava.io.tmpdir={tmp}", "-XX:FlightRecorderOptions=stackdepth=128", "-jar", str(jar), *cfg]
            with b.owned_app(java, argv, check.database_environment(env, db, mysql.app_pass), root) as (port, proc):
                journey.BASE = f"http://127.0.0.1:{port}/api"
                student = journey.login("fixturestudent", 2001, "student")
                data = b.media()
                files = {name: b.upload(student, name, data, root, mysql) for name, *_ in CASES}
                direct, direct_path = b.upload(student, "download", data, root, mysql)
                preview, png = png_fixture(mysql, student, root)
                assert len({fid for fid, _ in files.values()} | {direct, preview}) == len(CASES) + 2
                assert len({path for _, path in files.values()} | {direct_path}) == len(CASES) + 1
                # Direct controls run outside the scoped capture, on distinct uploads.
                controls = [direct_control(student, mysql, "download", direct, data, "file", "audio/wav", "audio"),
                            direct_control(student, mysql, "preview", preview, png, "file_preview", "image/png", "image")]
                print("PASS normal direct download + inline PNG preview controls", flush=True)
                assert "Started recording" in b.jcmd_own(jcmd, proc, env, root, "JFR.start", "name=fixture",
                                                     f"settings={jfc}", "disk=true", "maxsize=32m", "dumponexit=false")
                try:
                    streams = [b.stream(student, mysql, name, header, start, end, files[name], data)
                               for name, header, start, end in CASES]
                finally:
                    assert "Stopped recording" in b.jcmd_own(jcmd, proc, env, root, "JFR.stop",
                                                             "name=fixture", f"filename={recording}")
                assert 0 < recording.stat().st_size <= 48 * 1024**2
                print("PASS bounded exact-app JFR saved before teardown", recording.stat().st_size, flush=True)
            counts = b.read_owned(javac, java, root, recording, {k: path for k, (_, path) in files.items()}, env)
            for row in streams:
                name = row["case"]
                stat = counts[name]
                expect = b.CHUNK if name in NARROW and a.mode == "candidate" else b.SIZE
                assert stat["streamStackBytes"] == stat["jdkFileReadBytes"] == expect, (a.mode, name, stat, expect)
                assert stat["jdkFileReadEvents"] >= stat["streamStackEvents"] > 0
                print(json.dumps(dict(mode=a.mode, **row, **stat), sort_keys=True), flush=True)
            for control in controls:
                print(json.dumps(dict(mode=a.mode, **control), sort_keys=True), flush=True)
            # Sanitize: exact selected file read counts and reproducible business contract only.
            report = dict(mode=a.mode, jarSha256=a.sha256, streams=streams, controls=controls, counts=counts)
            with a.out.open("x", encoding="utf-8") as f:
                json.dump(report, f, sort_keys=True)
        finally:
            mysql.close()


def compare(base_path, cand_path):
    base, cand = (json.loads(p.read_text(encoding="utf-8")) for p in (base_path, cand_path))
    assert (base["mode"], cand["mode"]) == ("baseline", "candidate")
    assert base["streams"] == cand["streams"] and base["controls"] == cand["controls"], "HTTP/DB contract differs"
    assert [r["case"] for r in cand["streams"]] == [n for n,*_ in CASES]
    assert [r["case"] for r in cand["controls"]] == ["download", "preview"]
    for name,*_ in CASES:
        before, after = (r["counts"][name]["streamStackBytes"] for r in (base, cand))
        assert before == b.SIZE and after == (b.CHUNK if name in NARROW else b.SIZE)
    for names in ([n for n,*_ in b.CASES], [n for n,*_ in CASES]):
        totals = [sum(r["counts"][n]["jdkFileReadBytes"] for n in names) for r in (base, cand)]
        print("Actual JDK fixture file bytes for", names, "baseline/candidate:", totals)
    print("PASS_RANGE_PAIR: 6 identical stream contracts and 2 direct controls; three 65536-byte ranges read 8388608 -> 65536; full/wide/whole unchanged. JDK FileRead only, not disk I/O/heap.")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    subs = p.add_subparsers(dest="command", required=True)
    run = subs.add_parser("run")
    run.add_argument("--java", required=True, type=Path)
    run.add_argument("--jar", required=True, type=Path)
    run.add_argument("--sha256", required=True)
    run.add_argument("--mysql-image", required=True)
    run.add_argument("--mode", choices=("baseline","candidate"), required=True)
    run.add_argument("--out", required=True, type=Path)
    cmp = subs.add_parser("compare")
    cmp.add_argument("baseline", type=Path)
    cmp.add_argument("candidate", type=Path)
    a = p.parse_args()
    signal.signal(signal.SIGTERM, lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    if a.command == "compare":
        compare(a.baseline, a.candidate)
    else:
        execute(a)


if __name__ == "__main__":
    main()
