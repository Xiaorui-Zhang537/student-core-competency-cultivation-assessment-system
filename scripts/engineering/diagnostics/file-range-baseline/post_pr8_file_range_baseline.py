#!/usr/bin/env python3
"""Pinned normal student audio-stream GET baseline on disposable MySQL; JFR measures file-read bytes, not HTTP bytes."""
import argparse
import hashlib
from email.message import Message
import io
import json
import os
from pathlib import Path
import random
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import urllib.request
import wave

import check
import journey

SIZE = 8 * 1024 * 1024
CHUNK = 64 * 1024
CASES = (("full", None, 0, SIZE), ("first", f"bytes=0-{CHUNK - 1}", 0, CHUNK),
         ("interior", f"bytes={3 * 1024 * 1024}-{3 * 1024 * 1024 + CHUNK - 1}",
          3 * 1024 * 1024, 3 * 1024 * 1024 + CHUNK),
         ("tail", f"bytes={SIZE - CHUNK}-", SIZE - CHUNK, SIZE))
JFC = """<?xml version="1.0" encoding="UTF-8"?>
<configuration version="2.0" label="Fixture FileRead only" description="JDK file-read accounting" provider="Synthetic fixture">
  <event name="jdk.FileRead">
    <setting name="enabled">true</setting>
    <setting name="threshold">0 ns</setting>
    <setting name="stackTrace">true</setting>
  </event>
</configuration>
"""

def media():
    """Valid, deterministic mono PCM WAV with noise data, no music/records."""
    file = io.BytesIO()
    with wave.open(file, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(16000)
        wav.writeframes(random.Random(31791).randbytes(SIZE - 44))
    data = file.getvalue()
    assert len(data) == SIZE
    return data


def body_hash(data):
    return hashlib.sha256(data).hexdigest()


def upload(student, case, data, root, mysql):
    # Separate, byte-identical uploads, each read by exactly one stream request:
    # aggregate JFR bytes by exact fixture file path, without clock-window ambiguity.
    boundary = "synthetic-range-917a4"
    payload = (
        f'--{boundary}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\nsubmission\r\n'
        f'--{boundary}\r\nContent-Disposition: form-data; name="relatedId"\r\n\r\n1058\r\n'
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="synthetic-{case}.wav"\r\n'
        'Content-Type: audio/wav\r\n\r\n'
    ).encode() + data + f"\r\n--{boundary}--\r\n".encode()
    status, raw = journey.call("/files/upload", student, payload, "multipart/form-data; boundary=" + boundary)
    result = json.loads(raw)
    assert status == 200 and result.get("code") == 200, ("upload", case, status, result.get("code"))
    file_id = int(result["data"]["id"])
    assert file_id > 0
    row = mysql.sql(f"""SELECT file_path, file_size, mime_type, uploader_id, download_count, original_name
                  FROM file_records WHERE id={file_id};""".encode()).split("\t")
    assert len(row) == 6 and row[1:] == [str(SIZE), "audio/wav", "2001", "0", f"synthetic-{case}.wav"], case
    file = Path(row[0]).resolve(strict=True)
    assert file.is_relative_to(root / "uploads") and file.is_file(), "Expected owned fixture upload path"
    assert file.stat().st_size == SIZE and check.digest(file) == body_hash(data), "Uploaded on-disk file mismatch"
    return file_id, file


def snapshot(mysql, file_id):
    # The exact documented stream event, not arbitrary preexisting student rows.
    q = f"""SELECT download_count,
       (SELECT COUNT(*) FROM behavior_events WHERE student_id=2001
         AND event_type='resource_view' AND related_type='file_stream' AND related_id={file_id})
       FROM file_records WHERE id={file_id};"""
    row = mysql.sql(q.encode()).split("\t")
    assert len(row) == 2
    return [int(x) for x in row]


def stream(student, mysql, name, range_header, start, end, fixture, data):
    file_id, path = fixture
    assert snapshot(mysql, file_id) == [0, 0], (name, "pre-request counters")
    headers = {"Authorization": "Bearer " + student, "Accept-Encoding": "identity"}
    if range_header is not None:
        headers["Range"] = range_header
    request = urllib.request.Request(journey.BASE + f"/files/{file_id}/stream", headers=headers, method="GET")
    with journey.HTTP.open(request, timeout=65) as response:
        status = response.status
        accept_ranges = response.headers.get("Accept-Ranges")
        content_type = response.headers.get("Content-Type")
        content_range = response.headers.get("Content-Range")
        content_length = response.headers.get("Content-Length")
        transfer_encoding = response.headers.get("Transfer-Encoding")
        content_encoding = response.headers.get("Content-Encoding")
        content = response.read(SIZE + 1)
    expected_range = None if range_header is None else f"bytes {start}-{end - 1}/{SIZE}"
    expected_status = 200 if range_header is None else 206
    # application.yml forces UTF-8 servlet response encoding. Tomcat may append
    # charset=UTF-8 even for the explicitly selected binary audio/wav media type.
    # Record the exact raw value for future before/after equality; accept only
    # this source-established parameter (or no parameter), not other MIME values.
    actual_headers = {"status": status, "acceptRanges": accept_ranges,
                      "contentType": content_type, "contentLength": content_length,
                      "contentRange": content_range, "transferEncoding": transfer_encoding,
                      "contentEncoding": content_encoding}
    expected_headers = {"status": expected_status, "acceptRanges": "bytes",
                        "contentType": "audio/wav (optional charset=UTF-8)",
                        "contentLength": str(end - start), "contentRange": expected_range}
    print(json.dumps({"case": name, "observedHeaders": actual_headers,
                      "expectedHeaders": expected_headers}, sort_keys=True), flush=True)
    parsed_mime = Message()
    if content_type is not None:
        parsed_mime["Content-Type"] = content_type
    params = parsed_mime.get_params() or []
    mime_ok = (parsed_mime.get_content_type() == "audio/wav" and len(params) in (1, 2)
               and (len(params) == 1 or (params[1][0].lower() == "charset"
                    and isinstance(params[1][1], str) and params[1][1].lower() == "utf-8")))
    assert status == expected_status, (name, status)
    assert (accept_ranges, content_length, content_range) == (
        "bytes", str(end - start), expected_range) and mime_ok, (name, "response headers", actual_headers)
    assert content == data[start:end], (name, "exact HTTP body bytes")
    assert snapshot(mysql, file_id) == [1, 1], (name, "one download increment and one resource_view required")
    metadata = mysql.sql(f"""SELECT JSON_UNQUOTE(JSON_EXTRACT(metadata,'$.mimeType')),
      JSON_UNQUOTE(JSON_EXTRACT(metadata,'$.resourceType')),
      JSON_UNQUOTE(JSON_EXTRACT(metadata,'$.relatedType')),
      JSON_UNQUOTE(JSON_EXTRACT(metadata,'$.relatedId')), IFNULL(CAST(course_id AS CHAR),'NULL')
      FROM behavior_events WHERE student_id=2001 AND event_type='resource_view'
      AND related_type='file_stream' AND related_id={file_id};""".encode()).split("\t")
    assert metadata == ["audio/wav", "audio", "submission", "1058", "NULL"], (name, "resource_view metadata")
    return {"case": name, "range": range_header, "status": status, "acceptRanges": accept_ranges,
            "contentType": content_type, "contentLength": int(content_length), "contentRange": content_range,
            "httpBodySha256": body_hash(content), "httpBodyBytes": len(content),
            "downloadCount": [0, 1], "studentResourceViewCount": [0, 1],
            "resourceMetadata": metadata}


def aggregate(events, files):
    """Include only JFR FileRead events for the four exact owned destination files."""
    sums = {name: {"jdkFileReadBytes": 0, "jdkFileReadEvents": 0, "streamStackEvents": 0} for name in files}
    paths = {str(path): name for name, path in files.items()}
    for event in events:
        assert event["type"] == "jdk.FileRead"
        values = event["values"]
        if values.get("path") not in paths:
            continue
        name = paths[values["path"]]
        size = values.get("bytesRead")
        assert isinstance(size, int) and size >= 0, "JFR FileRead includes nonnegative byte counts"
        sums[name]["jdkFileReadBytes"] += size
        sums[name]["jdkFileReadEvents"] += 1
        frames = (values.get("stackTrace") or {}).get("frames", [])
        if any(f.get("method", {}).get("type", {}).get("name", "").replace("/", ".") ==
               "com.noncore.assessment.controller.FileController" and f["method"].get("name") == "stream" for f in frames):
            sums[name]["streamStackEvents"] += 1
    return sums


def execute(args):
    check.require(__debug__, "Don't run with python -O.")
    java = Path(args.java).resolve(strict=True)
    jfr = java.with_name("jfr").resolve(strict=True)
    check.require(os.access(java, os.X_OK) and os.access(jfr, os.X_OK), "Use a complete JDK 17 (java and jfr).")
    jar = args.jar.resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix="stucore-range-fixture-") as raw:
        root = Path(raw)
        pinned = root / "candidate.jar"
        shutil.copyfile(jar, pinned)
        schema, table_count = check.preflight(pinned, args.sha256)
        env = check.clean_environment(root)
        version = subprocess.run([str(java), "-version"], env=env, capture_output=True, text=True, timeout=15, check=True)
        check.require(re.search(r'version "17[."]', version.stderr), "Expected supported JDK 17.")
        data = media()
        print("Synthetic audio file bytes:", len(data), "SHA256:", body_hash(data), flush=True)
        mysql = check.DisposableMySql(root, args.mysql_image)
        try:
            db_port = mysql.create()
            check.initialize(mysql, schema, table_count)
            temp, cfg = check.app_options(root)
            cfg += ["--spring.sql.init.mode=never", "--spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
                    "--spring.datasource.hikari.connection-timeout=5000"]
            jfc = root / "file-read.jfc"
            jfc.write_text(JFC, encoding="utf-8")
            recording = root / "file-read.jfr"
            java_args = [f"-Djava.io.tmpdir={temp}", "-XX:FlightRecorderOptions=stackdepth=128",
                         f"-XX:StartFlightRecording=name=fixture,settings={jfc},filename={recording},dumponexit=true,disk=true,maxsize=256m",
                         "-jar", str(pinned), *cfg]
            with check.application(str(java), java_args, check.database_environment(env, db_port, mysql.app_pass), root) as app_port:
                journey.BASE = f"http://127.0.0.1:{app_port}/api"
                student = journey.login("fixturestudent", 2001, "student")
                fixtures = {name: upload(student, name, data, root, mysql) for name, *_ in CASES}
                assert len({file_id for file_id, path in fixtures.values()}) == len(CASES)
                assert len({path for file_id, path in fixtures.values()}) == len(CASES)
                results = [stream(student, mysql, name, spec, start, end, fixtures[name], data)
                           for name, spec, start, end in CASES]
                print("PASS authenticated synthetic student GET full/first/interior/open-tail ranges, headers, exact bodies and events", flush=True)
            # The owned app's graceful shutdown finalizes the scoped recording; never query another process.
            check.require(recording.is_file() and recording.stat().st_size > 0, "No finalized JFR recording; byte measurement not verified.")
            with (root / "reads.json").open("wb") as output:
                subprocess.run([str(jfr), "print", "--json", "--stack-depth", "128", "--events", "jdk.FileRead", str(recording)],
                               env=env, cwd=root, stdout=output, stderr=subprocess.PIPE, timeout=90, check=True)
            capture = json.loads((root / "reads.json").read_text())["recording"]["events"]
            observed = aggregate(capture, {n: path for n, (_, path) in fixtures.items()})
            for row in results:
                row.update(observed[row["case"]])
                # The baseline diagnosis requires full-file JDK reads even on each 64KiB HTTP payload.
                assert row["jdkFileReadEvents"] > 0 and row["streamStackEvents"] > 0, (row["case"], "missing exact fixture stream read evidence")
                assert row["jdkFileReadBytes"] == SIZE, (row["case"], "unexpected JDK read total", row["jdkFileReadBytes"])
                print(json.dumps(row, sort_keys=True), flush=True)
            total_http = sum(r["httpBodyBytes"] for r in results)
            total_read = sum(r["jdkFileReadBytes"] for r in results)
            print(json.dumps({"verdict": "BASELINE_REPRODUCED", "jarSha256": args.sha256,
                              "fixtureFileBytes": SIZE, "fullRequests": 1, "rangeRequests": 3,
                              "jdkFileReadTotalBytes": total_read, "httpBodyTotalBytes": total_http,
                              "rangeReadAmplification": SIZE // CHUNK,
                              "measurement": "JDK FileRead bytes at exact fixture paths; not OS physical disk IO or heap allocation"}))
        finally:
            mysql.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--java", required=True)
    parser.add_argument("--jar", required=True, type=Path)
    parser.add_argument("--sha256", required=True)
    parser.add_argument("--mysql-image", required=True)
    args = parser.parse_args()
    signal.signal(signal.SIGTERM, lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    try:
        execute(args)
    except (check.CheckError, OSError, ValueError, subprocess.SubprocessError, AssertionError, KeyboardInterrupt) as error:
        print("NOT PASSED: " + str(error), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
