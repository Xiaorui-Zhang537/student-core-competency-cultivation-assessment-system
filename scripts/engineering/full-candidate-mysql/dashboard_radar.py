"""Normal synthetic administrator radar and exact packaged mapper diagnostics."""
import json
import re
import xml.etree.ElementTree as ET
import zipfile

import journey

ROUTE = "/admin/dashboard/ability-radar-overview"
CODES = ["MORAL_COGNITION", "LEARNING_ATTITUDE", "LEARNING_ABILITY", "LEARNING_METHOD", "ACADEMIC_GRADE"]


def mapper_query(jar):
    with zipfile.ZipFile(jar) as bundle:
        mapper = ET.fromstring(bundle.read("BOOT-INF/classes/mapper/AdminDashboardMapper.xml"))
    statement = mapper.find("./select[@id='abilityRadarOverview']")
    assert statement is not None and not list(statement)
    return "".join(statement.itertext()).replace("#{days}", "180").strip().encode("utf-8")


def observe_prior(port, mysql, jar, check_error):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    admin = journey.login("fixtureadmin", 101, "admin")
    status, _ = journey.call(ROUTE + "?days=180", admin)
    assert status == 500, f"Expected previously observed radar HTTP 500, got {status}"
    query = mapper_query(jar)
    try:
        mysql.sql(query)
    except check_error as error:
        match = re.fullmatch(r"MySQL SQL error (\d+) \(SQLSTATE ([A-Z0-9]{5})(?:, input line \d+)?\)\.", str(error))
        assert match is not None, "Expected sanitized MySQL diagnostic"
        print(f"RADAR_BASELINE HTTP={status} MYSQL_CODE={match[1]} SQLSTATE={match[2]}")
    else:
        raise AssertionError("Expected exact packaged SQL to surface the backend error")
    paths_quoted = re.sub(rb"'\$\.([^'\x00-\x7f]+)'", rb"""'$."\1"'""", query)
    attempts = {"quoted_paths": paths_quoted,
                "quoted_alias": query.replace(b"AS value,", b"AS `value`,"),
                "both": paths_quoted.replace(b"AS value,", b"AS `value`,")}
    for key, candidate in attempts.items():
        try:
            rows = mysql.sql(candidate)
        except check_error as error:
            print(f"RADAR_CONTROL {key}: {error}")
        else:
            assert [r.split("\t")[0] for r in rows.splitlines()] == CODES
            print(f"RADAR_CONTROL {key}: five empty-fixture dimensions returned")
