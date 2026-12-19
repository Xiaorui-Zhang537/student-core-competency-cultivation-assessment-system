"""Offline native MySQL replay: latest community replies, statement snapshots and ties.
Usage: python3 replay.py MYSQL_DISTRIBUTION BACKEND_DIR
Uses temporary synthetic rows only. No listener, installations, or deployment.
"""
from pathlib import Path
import argparse, sys, subprocess, tempfile, re
from xml.etree import ElementTree as ET

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('mysql_dist',type=Path);p.add_argument('backend',type=Path);args=p.parse_args()
    resources=args.backend/'src/main/resources'
    schema=(resources/'schema.sql').read_text()
    ddl=re.search(r'create table if not exists student_assessment_system\.post_comments\s*\(.*?;',schema,re.S).group()
    idx=re.findall(r'create index \w+\s+on student_assessment_system\.post_comments\s*\([^;]+;',schema,re.S)
    assert len(idx)==4
    xml=ET.parse(resources/'mapper/PostCommentMapper.xml')
    def render(node):
        parts=[node.text or '']
        for child in node:
            assert child.tag=='include'
            parts.extend([render(xml.find("sql[@id='%s']"%child.get('refid'))),child.tail or ''])
        return ' '.join(''.join(parts).split())
    old=render(xml.find("select[@id='selectLastByPostId']"))
    cols,_,tail=old.removeprefix('SELECT ').partition(' FROM ')
    shared,_,fil=tail.partition(' WHERE ')
    assert fil=="c.post_id = #{postId} AND c.deleted = false AND c.status = 'published' ORDER BY c.created_at DESC LIMIT 1"
    with tempfile.TemporaryDirectory(prefix='community-last-reply-') as tmp:
        td=Path(tmp); out=td/'rows';out.mkdir()
        lines=['CREATE DATABASE replay;', 'USE replay;', ddl, *idx,
               'CREATE TABLE users(id BIGINT PRIMARY KEY,username VARCHAR(50),nickname VARCHAR(50),avatar VARCHAR(128)) ENGINE=InnoDB;',
               "INSERT INTO users VALUES(41,'a','A',NULL),(42,'b','B','b.png');"]
        ids=[1,2,3,4,5,6,7,8,9,10]
        rows=[]
        def row(cid,pid,dt,deleted=0,status='published'):
            ts="NULL" if dt is None else "TIMESTAMPADD(SECOND,%d,TIMESTAMP '2025-01-01 00:00:00')"%dt
            return f"({cid},{pid},{41+cid%2},NULL,'Synthetic reply {cid}',{cid%4},'{status}',{ts},'2025-01-01 00:00:00',{deleted})"
        def insert(rs):
            return "INSERT INTO post_comments(id,post_id,author_id,parent_id,content,likes_count,status,created_at,updated_at,deleted) VALUES "+','.join(rs)+';'
        for pid,size,buckets in [(1,10,1),(2,1,1),(3,17,17),(4,45,1),(5,10,None),(6,200,7),(7,1,None),(8,400,3),(9,0,1),(10,950,1),(99,1500,11)]:
            for i in range(size):
                rows.append(row(pid*10000+i,pid,None if buckets is None else i%buckets))
            rows.extend([row(pid*10000+9500,pid,9999,1),row(pid*10000+9501,pid,9999,0,'draft')])
        lines.extend(insert(rows[i:i+45]) for i in range(0,len(rows),45))
        def query(name,sql):
            lines.append(sql+f" INTO OUTFILE '{out/name}';")
        def original(name,i):query(name,old.replace('#{postId}',str(i)))
        colnames=[e.split(' as ')[-1].split('.')[-1] if ' as ' not in e else e.split(' as ')[-1] for e in cols.replace('COALESCE(u.nickname, u.username)','author_display').split(', ')]
        assert len(colnames)==14
        ids_sql=','.join(map(str,ids))
        window=f"SELECT {','.join(colnames)} FROM (SELECT {cols}, ROW_NUMBER() OVER (PARTITION BY c.post_id ORDER BY c.created_at DESC) AS rank_no FROM {shared} WHERE c.post_id IN ({ids_sql}) AND c.deleted = false AND c.status = 'published') w WHERE rank_no=1 ORDER BY post_id"
        for buf in (32768,262144):
            lines.append(f'SET SESSION sort_buffer_size={buf};')
            for i in ids: original(f'{buf}-{i}',i)
            query(f'{buf}-batch',window)
        # Original performs ten independent operations. At this boundary it has read
        # post 1, not post 2. Batch counterfactual has already read the whole page.
        original('interleaved-1',1);query('batched-before',window)
        lines.append(insert([row(29999,2,12000)]));original('interleaved-2',2)
        init=td/'init.sql';init.write_text('\n'.join(' '.join(s.replace('student_assessment_system.','').split()) for s in lines)+'\n')
        mysql=args.mysql_dist.resolve();log=td/'init.log'
        res=subprocess.run([str(mysql/'bin/mysqld'),'--no-defaults','--initialize-insecure',f'--basedir={mysql}',f'--datadir={td/"data"}',f'--secure-file-priv={out}',f'--init-file={init}',f'--log-error={log}'])
        if res.returncode or '[ERROR]' in log.read_text():raise RuntimeError(log.read_text()[-2500:])
        def read(name):
            return [line.split('\t') for line in (out/name).read_text().splitlines()]
        print('sort_buffer,post,legacy_last_id,window_last_id,equal_full_record')
        for buf in (32768,262144):
            batch={int(r[1]):r for r in read(f'{buf}-batch')}
            for i in ids:
                rr=read(f'{buf}-{i}'); assert len(rr)<=1
                a=rr[0] if rr else None;b=batch.get(i)
                print(f"{buf},{i},{a[0] if a else ''},{b[0] if b else ''},{a==b}")
                if i in (2,3,7,9):assert a==b
        legacy=read('interleaved-2')[0][0]
        batched=next(r[0] for r in read('batched-before') if r[1]=='2')
        assert (legacy,batched)==('29999','20000')
        print(f'after_commit,2,{legacy},{batched},False')
if __name__=='__main__':main()
