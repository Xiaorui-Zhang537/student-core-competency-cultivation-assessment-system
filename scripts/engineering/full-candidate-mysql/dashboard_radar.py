"""Reconcile the normal administrator dashboard API on disposable native data."""
import journey

ROUTE = "/admin/dashboard/ability-radar-overview"
CODES = ["MORAL_COGNITION", "LEARNING_ATTITUDE", "LEARNING_ABILITY", "LEARNING_METHOD", "ACADEMIC_GRADE"]
LABELS = ["道德认知", "学习态度", "学习能力", "学习方法", "学业成绩"]


def read_radar(port, days):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    admin = journey.login("fixtureadmin", 101, "admin")
    radar = journey.api(f"{ROUTE}?days={days}", admin)
    assert radar["days"] == days
    dimensions = radar["dimensions"]
    assert [row["code"] for row in dimensions] == CODES
    assert [row["name"] for row in dimensions] == LABELS
    return [(float(row["value"]), row["sampleSize"]) for row in dimensions]


def verify_empty(port):
    assert read_radar(port, 180) == [(0.0, 0)] * 5
    print("PASS native administrator radar returns five ordered zero-sample dimensions on empty data")


def seed_history(mysql):
    mysql.sql(b"""INSERT INTO users(id,username,email,password,role,status,deleted) VALUES
        (2002,'radar_two','radar-two@example.test','unused','student','active',FALSE),
        (2003,'radar_three','radar-three@example.test','unused','student','active',FALSE),
        (2004,'radar_four','radar-four@example.test','unused','student','active',FALSE),
        (2012,'radar_deleted','radar-deleted@example.test','unused','student','active',TRUE);
        INSERT INTO grades(student_id,assignment_id,score,max_score,status)
        VALUES (2001,1058,89,100,'published');""")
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


def verify_history(port):
    assert read_radar(port, 180) == [(85, 2), (72.5, 2), (78, 2), (75, 2), (89, 1)]
    # The dashboard currently asks for all dates (days=0).
    assert read_radar(port, 0) == [(63.33, 3), (55, 3), (58.67, 3), (56.67, 3), (89, 1)]
    print("PASS dashboard radar aliases, precedence, sample sizes, normalisation, time-window and academic native readback")
