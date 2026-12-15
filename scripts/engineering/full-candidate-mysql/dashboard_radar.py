"""Normal synthetic administrator radar and exact packaged mapper diagnostics."""
import re
import xml.etree.ElementTree as ET
import zipfile

import journey

ROUTE = "/admin/dashboard/ability-radar-overview"
CODES = ["MORAL_COGNITION", "LEARNING_ATTITUDE", "LEARNING_ABILITY", "LEARNING_METHOD", "ACADEMIC_GRADE"]


def mapper_query(jar, days):
    with zipfile.ZipFile(jar) as bundle:
        mapper = ET.fromstring(bundle.read("BOOT-INF/classes/mapper/AdminDashboardMapper.xml"))
    statement = mapper.find("./select[@id='abilityRadarOverview']")
    assert statement is not None and not list(statement)
    return "".join(statement.itertext()).replace("#{days}", str(days)).strip().encode("utf-8")


def observe_prior(port, mysql, jar, check_error, root, label):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    admin = journey.login("fixtureadmin", 101, "admin")
    for days in (0, 180):
        status, _ = journey.call(f"{ROUTE}?days={days}", admin)
        print(f"RADAR_HTTP {label} days={days} status={status}")
        if status != 200:
            # Print exception classes only, never stack traces, requests or data.
            log = (root / "app.log").read_text(errors="replace")
            causes = re.findall(r"(?m)(?:Caused by: |\b)([a-zA-Z.0-9_$]+(?:SQLException|DataAccessException|IllegalArgumentException|SQLSyntaxErrorException|InvalidDataAccessResourceUsageException)):", log)
            print("RADAR_EXCEPTION_CLASSES", " ".join(sorted(set(causes))))
        query = mapper_query(jar, days)
        paths_quoted = re.sub(rb"'\$\.([^'\x00-\x7f]+)'", rb"""'$."\1"'""", query)
        for key, statement in (("exact", query), ("quoted_paths", paths_quoted)):
            try:
                rows = mysql.sql(statement)
            except check_error as error:
                print(f"RADAR_SQL {label} days={days} {key}: {error}")
            else:
                assert [r.split("\t")[0] for r in rows.splitlines()] == CODES
                print(f"RADAR_SQL {label} days={days} {key}: five dimensions")


def seed_history(mysql):
    mysql.sql("""INSERT INTO ability_reports
        (student_id,report_type,title,overall_score,report_period_start,report_period_end,dimension_scores,created_at)
        VALUES
        (2001,'ai','Synthetic radar A',80,CURRENT_DATE,CURRENT_DATE,
          JSON_OBJECT('moral_reasoning',4,'MORAL_COGNITION',1,'道德认知',1,'LEARNING_ATTITUDE',65,'学习能力',3.5,'strategy',4),NOW()),
        (2002,'ai','Synthetic radar B',80,CURRENT_DATE,CURRENT_DATE,
          JSON_OBJECT('道德认知',90,'attitude',4,'LEARNING_ABILITY',86,'学习方法',70),NOW()),
        (2003,'ai','Synthetic archived radar',20,CURRENT_DATE,CURRENT_DATE,
          JSON_OBJECT('道德认知',20,'学习态度',20,'学习能力',20,'学习方法',20),DATE_SUB(NOW(),INTERVAL 220 DAY)),
        (2004,'monthly','Synthetic excluded monthly radar',100,CURRENT_DATE,CURRENT_DATE,
          JSON_OBJECT('道德认知',100,'学习态度',100,'学习能力',100,'学习方法',100),NOW()),
        (2012,'ai','Synthetic excluded deleted-student radar',100,CURRENT_DATE,CURRENT_DATE,
          JSON_OBJECT('道德认知',100,'学习态度',100,'学习能力',100,'学习方法',100),NOW());""".encode())
