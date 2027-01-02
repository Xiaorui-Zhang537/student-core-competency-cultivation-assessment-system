"""Compare the basic-roster SQL projection on an offline disposable MySQL 8.4 datadir.

Usage: python replay.py /path/to/mysql-distribution /path/to/checked-out-backend
No network, running MySQL instance, credentials, external Python packages, or permanent database.
Set LD_LIBRARY_PATH as required by the MySQL distribution.
"""
import argparse
from collections import Counter
from pathlib import Path
import subprocess
import tempfile
from xml.etree import ElementTree

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mysql_dist", type=Path)
    parser.add_argument("backend", type=Path)
    args = parser.parse_args()
    mysql = args.mysql_dist.resolve()
    resources = args.backend / "src/main/resources"
    schema = (resources / "schema.sql").read_text()
    base_table = "student_assessment_system.enrollments"
    start = schema.index("create table if not exists " + base_table)
    end = schema.index("alter table " + base_table, start)
    ddl = schema[start:end].replace("student_assessment_system.", "")
    xml = ElementTree.parse(resources / "mapper/EnrollmentMapper.xml")
    legacy = xml.find("select[@id='selectEnrollmentsByCourseId']").text.strip()
    _, from_clause = legacy.split("FROM enrollments e", 1)
    narrow = "SELECT e.student_id AS studentId, e.progress FROM enrollments e" + from_clause
    with tempfile.TemporaryDirectory(prefix="roster-order-") as tmp:
        td = Path(tmp); out = td / "rows"; out.mkdir()
        lines = []
        for unique in [False, True]:
            label = "unique" if unique else "legacy"
            lines += [f"CREATE DATABASE {label}_fixture;", f"USE {label}_fixture;"]
            lines += [" ".join(x.split()) + ";" for x in ddl.split(";") if x.strip()]
            if unique:
                lines += ["ALTER TABLE enrollments ADD UNIQUE KEY uk_student_course (student_id, course_id);"]
            lines += ["CREATE TABLE users (id BIGINT PRIMARY KEY,nickname VARCHAR(255),username VARCHAR(255)) ENGINE=InnoDB;"]
            for course, count, buckets in [(7,201,1),(8,503,7),(9,1001,97),(10,4001,97),(99,2000,2000)]:
                students, rows = {}, []
                for i in range(count):
                    k = i if unique else i // 2
                    sid = course * 10000 + k + 1
                    students[sid] = f"({sid},'u{sid}_{'x'*200}','user{sid}')"
                    progress = "NULL" if i % 5 == 0 else str(i % 101)
                    status = ("active","completed","dropped")[i % 3]
                    rows.append(f"({sid},{course},TIMESTAMPADD(SECOND,{i%buckets},TIMESTAMP '2025-01-01 00:00:00'),{progress},'{status}')")
                for prefix, vals in [("INSERT INTO users VALUES ", list(students.values())),
                        ("INSERT INTO enrollments(student_id,course_id,enrolled_at,progress,status) VALUES ", rows)]:
                    lines += [prefix + ",".join(vals[i:i+30]) + ";" for i in range(0,len(vals),30)]
            for buf in [32768,262144]:
                lines += [f"SET SESSION sort_buffer_size={buf};"]
                for c in [7,8,9,10]:
                    for name,q in [("full",legacy),("two",narrow)]:
                        dest = out / f"{label}-{buf}-{c}-{name}"
                        qry = " ".join(q.replace("#{courseId}",str(c)).split())
                        lines += [qry + f" INTO OUTFILE '{dest}';"]
        init = td / "init.sql"; init.write_text("\n".join(lines)+"\n")
        log = td / "init.log"
        proc = subprocess.run([str(mysql/"bin/mysqld"), "--no-defaults", "--initialize-insecure",
                f"--basedir={mysql}", f"--datadir={td/'data'}", f"--secure-file-priv={out}",
                f"--init-file={init}", f"--log-error={log}"], check=False)
        if proc.returncode or "[ERROR]" in log.read_text():
            raise RuntimeError(log.read_text()[-2500:])
        print("fixture,sort_buffer,course,rows,columns_full,columns_two,unequal_positions,first_page10_equal,first_page10_members_equal")
        for label in ["legacy","unique"]:
            for buf in [32768,262144]:
                for c in [7,8,9,10]:
                    def read(name):
                        return [s.split("\t") for s in (out/f"{label}-{buf}-{c}-{name}").read_text().splitlines()]
                    a,b = read("full"),read("two")
                    full = [(row[1],row[4]) for row in a]
                    two = [tuple(row) for row in b]
                    assert Counter(full)==Counter(two)
                    differences = sum(x!=y for x,y in zip(full,two))
                    print(f"{label},{buf},{c},{len(full)},{len(a[0])},{len(b[0])},{differences},{full[:10]==two[:10]},{Counter(full[:10])==Counter(two[:10])}")
if __name__ == "__main__":
    main()
