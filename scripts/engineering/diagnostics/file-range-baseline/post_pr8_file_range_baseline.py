#!/usr/bin/env python3
"""Pinned normal student audio-stream GET baseline on disposable MySQL; JFR measures file-read bytes, not HTTP bytes."""
import argparse
import hashlib
from contextlib import contextmanager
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
import time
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
    # Pin the exact raw MIME observed on this exact product and JDK.
    actual_headers = {"status": status, "acceptRanges": accept_ranges,
                      "contentType": content_type, "contentLength": content_length,
                      "contentRange": content_range, "transferEncoding": transfer_encoding,
                      "contentEncoding": content_encoding}
    expected_headers = {"status": expected_status, "acceptRanges": "bytes",
                        "contentType": "audio/wav;charset=UTF-8",
                        "contentLength": str(end - start), "contentRange": expected_range}
    print(json.dumps({"case": name, "observedHeaders": actual_headers,
                      "expectedHeaders": expected_headers}, sort_keys=True), flush=True)
    assert status == expected_status, (name, status)
    assert (accept_ranges, content_length, content_range) == (
        "bytes", str(end - start), expected_range) and content_type == "audio/wav;charset=UTF-8" and transfer_encoding is None and content_encoding is None, (name, "response headers", actual_headers)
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


@contextmanager
def owned_app(java, argv, env, root):
    """Yield only the authenticated loopback port and the exact child we started."""
    log = root / "app.log"
    with log.open("wb") as output:
        p = subprocess.Popen([str(java), *argv], env=env, cwd=root, stdout=output, stderr=subprocess.STDOUT)
        try:
            deadline = time.monotonic() + 120
            while time.monotonic() < deadline:
                check.require(p.poll() is None, "Owned Spring Boot JVM exited before startup.")
                current = log.read_text(errors="replace")
                port = re.search(r"Tomcat started on port ([1-9][0-9]*)", current)
                if port and "Started AssessmentApplication" in current:
                    yield int(port[1]), p
                    return
                time.sleep(0.5)
            raise check.CheckError("Timed out waiting for complete Spring Boot startup.")
        finally:
            if p.poll() is None:
                p.terminate()
                try:
                    p.wait(timeout=12)
                except subprocess.TimeoutExpired:
                    p.kill()
                    p.wait(timeout=5)


def jcmd_own(jcmd, p, env, root, *cmd):
    check.require(p.poll() is None, "Owned Spring Boot JVM exited before JFR command.")
    out = subprocess.run([str(jcmd), str(p.pid), *cmd], env=env, cwd=root,
                         stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                         timeout=30, check=True)
    return out.stdout


# Parse sequentially with JDK RecordingFile; discard non-selected paths before
# inspecting stacks. No full jfr print JSON or all-event list in memory.
READER = """
import java.nio.file.Path;
import java.util.*;
import jdk.jfr.consumer.*;
class FixtureReads {
    public static void main(String[] args) throws Exception {
        var selected = new HashMap<String,Integer>();
        for (int i=1; i<args.length; i++) {
            if(selected.put(args[i], i-1)!=null) throw new IllegalArgumentException("duplicate fixture");
        }
        long[][] total = new long[selected.size()][4];
        try (var reader = new RecordingFile(Path.of(args[0]))) {
            while (reader.hasMoreEvents()) {
                var e = reader.readEvent();
                if(!"jdk.FileRead".equals(e.getEventType().getName())) continue;
                Integer i = selected.get(e.getString("path")); if(i==null) continue;
                long bytes=e.getLong("bytesRead");
                if(bytes<0) throw new IllegalStateException("negative JFR bytesRead");
                long[] v = total[i]; v[0]+=bytes; v[1]++;
                var stack=e.getStackTrace();
                if(stack!=null && stack.getFrames().stream().anyMatch(f ->
                    f.isJavaFrame() && "com.noncore.assessment.controller.FileController".equals(
                    f.getMethod().getType().getName().replace('/','.')) && "stream".equals(f.getMethod().getName()))) {
                    v[2]++; v[3]+=bytes;
                }
            }
        }
        for (var v : total) System.out.println(v[0]+" "+v[1]+" "+v[2]+" "+v[3]);
    }
}
"""


def read_owned(javac, java, root, recording, files, env):
    source = root / "FixtureReads.java"
    source.write_text(READER, encoding="utf-8")
    subprocess.run([str(javac), "-J-Xmx128m", "-d", str(root), str(source)],
                   cwd=root, env=env, check=True, timeout=30)
    out = subprocess.run([str(java), "-Xmx128m", "-cp", str(root), "FixtureReads",
                          str(recording), *(str(p) for p in files.values())],
                         cwd=root, env=env, check=True, timeout=35, text=True,
                         stdout=subprocess.PIPE)
    rows = out.stdout.splitlines()
    check.require(len(rows) == len(files), "Expected one count line per exact fixture.")
    result = {}
    for name, row in zip(files, rows):
        check.require(re.fullmatch(r"[0-9]+ [0-9]+ [0-9]+ [0-9]+", row), "Unexpected JFR reader output.")
        result[name] = dict(zip(("jdkFileReadBytes", "jdkFileReadEvents", "streamStackEvents", "streamStackBytes"),
                                 map(int, row.split())))
    return result


def execute(args):
    check.require(__debug__, "Don't run with python -O.")
    java = Path(args.java).resolve(strict=True)
    jcmd = java.with_name("jcmd").resolve(strict=True)
    javac = java.with_name("javac").resolve(strict=True)
    check.require(all(os.access(x, os.X_OK) for x in (java, jcmd, javac)), "Use a complete JDK 17.")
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
                         "-jar", str(pinned), *cfg]
            with owned_app(java, java_args, check.database_environment(env, db_port, mysql.app_pass), root) as (app_port, p):
                journey.BASE = f"http://127.0.0.1:{app_port}/api"
                student = journey.login("fixturestudent", 2001, "student")
                fixtures = {name: upload(student, name, data, root, mysql) for name, *_ in CASES}
                assert len({file_id for file_id, path in fixtures.values()}) == len(CASES)
                assert len({path for file_id, path in fixtures.values()}) == len(CASES)
                print("Starting bounded JFR on the owned application child after all four uploads", flush=True)
                started = jcmd_own(jcmd, p, env, root, "JFR.start", "name=fixture", f"settings={jfc}",
                                   "disk=true", "maxsize=32m", "dumponexit=false")
                check.require("Started recording" in started, "Failed to start scoped JFR: " + started[-300:])
                try:
                    results = [stream(student, mysql, name, spec, start, end, fixtures[name], data)
                               for name, spec, start, end in CASES]
                    print("PASS authenticated synthetic student GET full/first/interior/open-tail ranges, headers, exact bodies and events", flush=True)
                finally:
                    stopped = jcmd_own(jcmd, p, env, root, "JFR.stop", "name=fixture", f"filename={recording}")
                    check.require("Stopped recording" in stopped, "Failed to finalize scoped JFR: " + stopped[-300:])
                check.require(recording.is_file() and 0 < recording.stat().st_size <= 48 * 1024**2,
                              "Missing, empty or oversized finalized recording.")
                print("PASS bounded fixture JFR finalized before owned app teardown; bytes=",
                      recording.stat().st_size, flush=True)
            observed = read_owned(javac, java, root, recording, {n: path for n, (_, path) in fixtures.items()}, env)
            for row in results:
                row.update(observed[row["case"]])
                # The baseline diagnosis requires full-file JDK reads even on each 64KiB HTTP payload.
                assert row["jdkFileReadEvents"] > 0 and row["streamStackEvents"] > 0, (row["case"], "missing exact fixture stream read evidence")
                assert row["streamStackBytes"] == row["jdkFileReadBytes"], (row["case"], "non-stream fixture read")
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
