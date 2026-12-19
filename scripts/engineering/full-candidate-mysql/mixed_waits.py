"""Aggregate only fixture-owned JFR parks and native row lock counters."""
from datetime import datetime
from pathlib import Path
import json
import re
import subprocess
from statistics import median

import check

LOCKS = ("Innodb_row_lock_waits", "Innodb_row_lock_time")
JFC = """<?xml version="1.0" encoding="UTF-8"?>
<configuration version="2.0" label="Disposable classroom pool diagnostic">
  <event name="jdk.ThreadPark">
    <setting name="enabled">true</setting>
    <setting name="stackTrace">true</setting>
    <setting name="threshold">1 ms</setting>
  </event>
</configuration>
"""


def mysql_locks(mysql):
    # Instance-wide status on this task's newly created single-app container.
    names = ",".join(f"'{key}'" for key in LOCKS)
    rows = mysql.sql(f"SHOW GLOBAL STATUS WHERE Variable_name IN ({names});".encode())
    counters = {key: int(value) for key, value in (row.split("\t") for row in rows.splitlines())}
    check.require(counters.keys() == set(LOCKS), "Expected two native InnoDB counters.")
    return tuple(counters[name] for name in LOCKS)


def classified_park(event):
    if event.get("type") != "jdk.ThreadPark":
        return None
    v = event["values"]
    if not ((v.get("eventThread") or {}).get("javaName") or "").startswith("http-nio-"):
        return None
    frames = (v.get("stackTrace") or {}).get("frames", [])
    for frame in frames:
        method = frame.get("method", {})
        classname = (method.get("type") or {}).get("name", "") or ""
        if method.get("name") == "borrow" and classname.replace("/", ".") == "com.zaxxer.hikari.util.ConcurrentBag":
            break
    else:
        return None
    ms = re.fullmatch(r"PT(?:(\d+)M)?(\d+(?:\.\d+)?)S", v["duration"])
    check.require(ms is not None, "Unexpected JFR duration encoding.")
    time_ms = ((int(ms[1]) * 60 if ms[1] else 0) + float(ms[2])) * 1000
    return datetime.fromisoformat(v["startTime"]).timestamp(), time_ms


def configure(root):
    settings = root / "classroom-park.jfc"
    settings.write_text(JFC)
    out = root / "classroom-park.jfr"
    return f"-XX:StartFlightRecording=settings={settings},filename={out},dumponexit=true,maxsize=16m", out


def report(jfr, recording, windows, env):
    check.require(recording.is_file() and recording.stat().st_size > 0, "Missing disposable JFR recording.")
    readout = subprocess.run(
        [jfr, "print", "--json", "--events", "jdk.ThreadPark", "--stack-depth", "48", recording],
        capture_output=True, text=True, env=env, timeout=30, check=True,
    )
    events = json.loads(readout.stdout)["recording"]["events"]
    check.require(bool(events), "No ThreadPark events captured; result is not usable.")
    parks = tuple(p for event in events if (p := classified_park(event)) is not None)
    print(f"JFR recorded {len(events)} thread parks globally; {len(parks)} HTTP/Hikari stack matches before wave filter.")
    for number, profile, first, end, delta_locks in windows:
        samples = [ms for start, ms in parks if first <= start <= end]
        p50 = median(samples) if samples else 0
        high = max(samples, default=0)
        print(f"wait_profile wave={number} profile={profile} pool_park_events_ge_1ms={len(samples)} "
              f"pool_park_p50_ms={p50:.1f} pool_park_max_ms={high:.1f} "
              f"innodb_row_waits_delta={delta_locks[0]} innodb_row_wait_ms_sum_delta={delta_locks[1]}")
    print("PASS aggregates from disposable JFR and native MySQL counters; raw recording discarded.")
