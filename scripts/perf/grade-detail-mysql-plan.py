#!/usr/bin/env python3
"""Generate and check a disposable MySQL A/B run for one synthetic grade detail."""
import argparse
import re
import statistics
from decimal import Decimal
from pathlib import Path
from xml.etree import ElementTree as ET

TARGET = 800001
FIXTURE = Path("scripts/backend/submission-jdbc-fixture.sql")
SQL_FILE = Path("backend/src/main/resources/mapper/SubmissionMapper.xml")
ENROLLMENT_JOIN = re.compile(
    r"\s+LEFT JOIN \(\s*SELECT e\.course_id, COUNT\(e\.student_id\) AS total_students"
    r"\s+FROM enrollments e\s+WHERE e\.status IN \('active','completed'\)"
    r"\s+GROUP BY e\.course_id\s*\) ec ON ec\.course_id = a\.course_id"
)
COURSE_COUNT = """(
                SELECT NULLIF(COUNT(CASE WHEN e.status IN ('active','completed') THEN e.student_id END), 0)
                FROM enrollments e
                WHERE e.course_id = a.course_id
            ) AS total_students"""
RANK_JOIN = re.compile(r"\s+LEFT JOIN \(\s*SELECT gx\.assignment_id, gx\.student_id,"
                       r"[\s\S]*?\) rnk ON rnk\.assignment_id = a\.id AND rnk\.student_id = s\.student_id")
RANK_VALUE = """CASE WHEN gx.id IS NOT NULL THEN 1 + (
                SELECT COUNT(*) FROM grades gy
                WHERE gy.assignment_id = gx.assignment_id AND gy.score IS NOT NULL AND gy.score > gx.score
            ) END AS student_rank"""
RANK_DIRECT_JOIN = """
                 LEFT JOIN grades gx ON gx.assignment_id = a.id AND gx.student_id = s.student_id"""
VARIANTS = ("base", "candidate", "ranked")
MEASURE = re.compile(r"actual time=([\d.]+)\.\.([\d.]+) rows=([\d.e+.-]+) loops=(\d+)")
CASES = {"small": "200", "unrelated": "200", "dropped_only": "NULL", "empty": "NULL", "no_grade": "NULL", "duplicate_grade": "200"}


def mapper_sql(path):
    statement = ET.parse(path).getroot().find("./select[@id='selectSubmissionGrade']")
    if statement is None or len(statement):
        raise ValueError("expected one plain mapper statement")
    sql = statement.text.strip()
    if sql.count("#{submissionId}") != 1 or ";" in sql:
        raise ValueError("unexpected submission parameter or statement separator")
    return sql


def queries(pinned, current):
    base = mapper_sql(pinned)
    removed, count = ENROLLMENT_JOIN.subn("", base)
    if count != 1 or removed.count("ec.total_students") != 1:
        raise ValueError("pinned enrollment expression no longer matches")
    candidate = removed.replace("ec.total_students", COURSE_COUNT)
    ranked, count = RANK_JOIN.subn(RANK_DIRECT_JOIN, candidate)
    if count != 1 or ranked.count("rnk.student_rank") != 1:
        raise ValueError("pinned rank expression no longer matches")
    ranked = ranked.replace("rnk.student_rank", RANK_VALUE)
    normalize = lambda sql: " ".join(sql.split())
    current_sql = mapper_sql(current)
    variants = (base, candidate, ranked)
    if normalize(current_sql) not in {normalize(sql) for sql in variants}:
        raise ValueError("checked-out mapper matches no tested query; update the experiment explicitly")
    return dict(zip(VARIANTS, (sql.replace("#{submissionId}", str(TARGET)) for sql in variants)))


def insert(table, cols, rows):
    for i in range(0, len(rows), 200):
        values = ",\n".join(rows[i:i + 200])
        print(f"INSERT INTO {table} ({cols}) VALUES\n{values};")


def presence_rows(course, group, size):
    rows = []
    for i in range(size):
        student = 30000 + group * 200 + i
        status = ("active", "completed")[i % 2]
        rows.append(f"({course},{student},'{status}')")
    return rows


def grade_rows(groups):
    submissions = []
    grades = []
    for course, assignment, group, size in groups:
        for i in range(size):
            sid = TARGET + group * 200 + i
            student = 2002 if group == 0 and i == 0 else 30000 + group * 200 + i
            score = 84 if group == 0 and i == 0 else 60 + (i % 30)
            submissions.append(f"({sid},{assignment},{student},'Synthetic answer','graded',1)")
            grades.append(f"({sid},{sid},{student},{assignment},{score},100,'Published fixture','published',FALSE)")
    insert("submissions", "id,assignment_id,student_id,content,status,submission_count", submissions)
    insert("grades", "id,submission_id,student_id,assignment_id,score,max_score,feedback,status,deleted", grades)


def emit_compare(label, queries):
    for variant, sql in queries.items():
        print(f"SELECT '@@case {label} {variant}';\n{sql};")
    print("SELECT '@@end';")


def emit_plan(label, queries):
    # Warm all SELECTs and rotate measurement order on the same fixture.
    print("SELECT '@@warm';")
    for sql in queries.values():
        print(f"{sql};")
    variants = list(queries.items())
    for repeat in range(1, 8):
        offset = (repeat - 1) % len(variants)
        for variant, sql in variants[offset:] + variants[:offset]:
            print(f"SELECT '@@plan {label} {variant} {repeat}';\nEXPLAIN ANALYZE {sql};")
    print("SELECT '@@end';")


def generate(pinned, current):
    variants = queries(pinned, current)
    print(FIXTURE.read_text(encoding="utf-8"))
    # Match relevant index families from the checked-in schema, not the deployed DB.
    print("""
CREATE INDEX perf_grades_assignment ON grades (assignment_id);
CREATE INDEX perf_grades_status ON grades (status);
CREATE INDEX perf_grades_student_created ON grades (student_id, created_at);
CREATE INDEX perf_grades_score ON grades (score);
CREATE INDEX perf_enrollments_course_student ON enrollments (course_id, student_id);
CREATE INDEX perf_enrollments_student_course ON enrollments (student_id, course_id);
CREATE INDEX perf_enrollments_student_course_status ON enrollments (student_id, course_id, status);
CREATE INDEX perf_enrollments_status ON enrollments (status);
""")
    insert("enrollments", "course_id,student_id,status", presence_rows(7, 0, 200)[1:] + ["(7,39999,'dropped')"])
    grade_rows([(7, 1071, 0, 200)])
    print("ANALYZE TABLE grades, enrollments;")
    emit_compare("small", variants)
    emit_plan("small", variants)
    groups = [(3000 + i, 3100 + i, i, 200) for i in range(1, 21)]
    insert("courses", "id,title", [f"({course},'Other synthetic course')" for course, _, _, _ in groups])
    insert("assignments", "id,course_id,teacher_id,title,status", [
        f"({assignment},{course},9,'Other synthetic assignment','published')" for course, assignment, _, _ in groups
    ])
    for course, _, group, size in groups:
        insert("enrollments", "course_id,student_id,status", presence_rows(course, group, size))
    grade_rows(groups)
    print("ANALYZE TABLE grades, enrollments;")
    emit_compare("unrelated", variants)
    emit_plan("unrelated", variants)
    print("INSERT INTO grades (id,student_id,assignment_id,score,max_score,status,deleted)"
          " VALUES (990001,2002,1071,70,100,'published',FALSE);")
    emit_compare("duplicate_grade", variants)
    print("DELETE FROM grades WHERE id=990001;")
    print("UPDATE enrollments SET status='dropped' WHERE course_id=7;")
    emit_compare("dropped_only", variants)
    print("DELETE FROM enrollments WHERE course_id=7;")
    emit_compare("empty", variants)
    print(f"DELETE FROM grades WHERE id={TARGET};")
    emit_compare("no_grade", variants)


def report(path):
    sections = {}
    marker = None
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.startswith("@@"):
            marker = line if line.startswith(("@@case ", "@@plan ")) else None
            if marker is not None:
                if marker in sections:
                    raise ValueError(f"duplicate output marker: {marker}")
                sections[marker] = []
        elif marker is not None:
            sections[marker].append(line)
    for label, enrollment in CASES.items():
        base = sections[f"@@case {label} base"]
        duplicates = 2 if label == "duplicate_grade" else 1
        if len(base) != duplicates or any(
            sorted(base) != sorted(sections[f"@@case {label} {variant}"]) for variant in VARIANTS[1:]
        ):
            raise ValueError(f"row mismatch in {label}")
        for result in base:
            row = result.split("\t")
            if len(row) != 23 or int(row[0]) != TARGET or row[20].upper() != enrollment:
                raise ValueError(f"unexpected detail shape or enrollment for {label}")
            if label == "no_grade" and row[12].upper() != "NULL":
                raise ValueError("expected no grade for the no-grade case")
            if label != "no_grade" and (Decimal(row[12]) != 84 or row[16] != "Published fixture"):
                raise ValueError(f"score or feedback changed in {label}")
            if label in ("small", "unrelated") and result != sections["@@case small base"][0]:
                raise ValueError("unrelated data changed the selected grade")
        print(f"PASS equivalence {label}: {duplicates} row(s), all 23 columns, enrollment={enrollment}")
    for label in ("small", "unrelated"):
        for variant in VARIANTS:
            plans = [sections[f"@@plan {label} {variant} {i}"] for i in range(1, 8)]
            roots = []
            for plan in plans:
                measured = MEASURE.search("\n".join(plan))
                if measured is None:
                    raise ValueError(f"missing EXPLAIN ANALYZE runtime for {label} {variant}")
                roots.append(float(measured.group(2)))
            print(f"PLAN {label} {variant}: n=7, median root={statistics.median(roots):.4f} ms "
                  f"(range {min(roots):.4f}–{max(roots):.4f})")
            for line in "\n".join(plans[1]).replace(r"\n", "\n").splitlines():
                if MEASURE.search(line) and any(term in line for term in ("enrollments", " on e ", " on g ", " on gx ", " on gy ", " on rnk")):
                    print(line.strip())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", type=Path)
    parser.add_argument("--mapper", type=Path, default=SQL_FILE)
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    if bool(args.report) == bool(args.baseline):
        parser.error("use exactly one of --baseline or --report")
    if args.report:
        report(args.report)
    else:
        generate(args.baseline, args.mapper)


if __name__ == "__main__":
    main()
