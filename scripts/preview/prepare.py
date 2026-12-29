"""Adapt the development fixtures for the disposable local H2 preview."""
from pathlib import Path
import re
import shutil

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SOURCE = ROOT / 'backend/src/main/resources'
DEST = ROOT / 'build/stucore-preview'


def schema():
    sql = (SOURCE / 'schema.sql').read_text().replace('student_assessment_system.', '')
    sql = re.sub('(?m)^--.*', '', sql)
    for statement in sql.split(';'):
        table = statement.strip()
        # MySQL declares these separately. H2 needs the same keys for idempotent upserts.
        if re.fullmatch(r'alter\s+table\s+\w+\s+add\s+constraint\s+\w+\s+unique\s*\([\w,\s]+\)', table, re.I):
            yield table
            continue
        if not re.match('create table', table, re.I):
            continue
        table = table[:table.rfind(')') + 1]
        table = re.sub(r"(?i)comment\s*'(?:[^']|'')*'", "", table)
        table = re.sub(r'(?i)\benum\s*\([^)]+\)', 'varchar(100)', table)
        table = re.sub(r'(?i)\bjson\b', 'longtext', table)
        table = re.sub(r'(?i)\bunsigned\b|on update CURRENT_TIMESTAMP', '', table)
        table = re.sub(r'(?im)^\s*(?:index|key)\s+.*$', '', table)
        yield re.sub(r',\s*\)$', '\n)', table)


def mapper(text):
    text = text.replace("a.status = 1)", "a.status = '1')").replace("'SUBMITTED',1", "'SUBMITTED','1'")
    text = re.sub(r'(?i)\bDATE_SUB\((NOW\(\)|CURDATE\(\)),\s*INTERVAL\s+(\d+|#\{\w+\})\s+(\w+)\)',
                  r"DATEADD('\3',-(\2),\1)", text)
    text = re.sub(r'(?i)\bIF\(([^,()]+),\s*1,\s*0\)', r'CASE WHEN \1 THEN 1 ELSE 0 END', text)
    text = text.replace('DATE_FORMAT(', 'FORMATDATETIME(').replace('%Y-%m-%d %H:%i:%s', 'yyyy-MM-dd HH:mm:ss')
    return text.replace('%Y-%m', 'yyyy-MM').replace('FOR UPDATE OF c FOR SHARE OF u', 'FOR UPDATE').replace(
        'FOR UPDATE OF g, s FOR SHARE OF a, c, u, e', 'FOR UPDATE')


if __name__ == '__main__':
    (DEST / 'mapper').mkdir(parents=True, exist_ok=True)
    for path in (SOURCE / 'mapper').glob('*.xml'):
        (DEST / 'mapper' / path.name).write_text(mapper(path.read_text()))
    data = (SOURCE / 'data.sql').read_text()
    rows = re.sub(r'(?m)^--.*', '', data[data.index('INSERT INTO users'):])
    (DEST / 'seed.sql').write_text(';\n'.join(schema()) + ';\n' + rows + '\n' + (HERE / 'fixtures.sql').read_text())
    for filename in ['application-preview.properties', 'start.mjs']:
        shutil.copyfile(HERE / filename, DEST / filename)
