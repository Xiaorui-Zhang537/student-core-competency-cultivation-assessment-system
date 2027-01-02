"""Check the admin usage summary against the former predicates on the disposable DB."""
import journey
from profile_report_selects import difference, snapshot


def verify(port, db):
    journey.BASE = f"http://127.0.0.1:{port}/api"
    admin = journey.login("fixtureadmin", 101, "admin")
    # Seed metadata and inert required message strings only. No provider or message-content reads.
    db.sql(b"""INSERT INTO ai_conversations(id,user_id,created_at,updated_at,deleted) VALUES
        (940001,2001,NOW()-INTERVAL 1 DAY,NULL,0),
        (940002,2001,NOW()-INTERVAL 2 DAY,NOW()-INTERVAL 90 DAY,0),
        (940003,2002,NOW()-INTERVAL 90 DAY,NOW()-INTERVAL 2 DAY,0),
        (940004,2003,NULL,NOW()-INTERVAL 2 DAY,0),
        (940005,2004,NOW()-INTERVAL 1 DAY,NOW()-INTERVAL 1 DAY,1),
        (940006,2005,NOW()-INTERVAL 1 DAY,NULL,NULL),
        (940007,2006,NULL,NULL,0);
        INSERT INTO ai_messages(id,conversation_id,user_id,role,content,created_at) VALUES
        (940011,940001,2001,'user','fixture',NOW()-INTERVAL 1 DAY),
        (940012,940003,2002,'user','fixture',NOW()-INTERVAL 1 DAY),
        (940013,940004,2003,'user','fixture',NOW()-INTERVAL 1 DAY),
        (940014,940005,2004,'user','fixture',NOW()-INTERVAL 1 DAY),
        (940015,940002,2001,'user','fixture',NOW()-INTERVAL 90 DAY);""")
    # These are the three original independent counting predicates. The global
    # message count deliberately includes messages for a removed conversation.
    for days, limit in [(30, 2), (7, 100)]:
        cutoff = f"NOW()-INTERVAL {days} DAY"
        sql = f"""SELECT COUNT(*) FROM ai_conversations WHERE deleted=0 AND created_at >= {cutoff};
            SELECT COUNT(*) FROM ai_messages WHERE created_at >= {cutoff};
            SELECT COUNT(DISTINCT user_id) FROM ai_conversations WHERE deleted=0
            AND (updated_at >= {cutoff} OR created_at >= {cutoff});"""
        expected = dict(zip(("conversationCount", "messageCount", "activeUsers"),
                            map(int, db.sql(sql.encode()).splitlines())))
        sql = f"""SELECT u.id, COUNT(DISTINCT c.id) AS cc, COUNT(m.id) AS mc FROM users u
            LEFT JOIN ai_conversations c ON c.user_id=u.id AND c.deleted=0
            AND (c.updated_at >= {cutoff} OR c.created_at >= {cutoff})
            LEFT JOIN ai_messages m ON m.conversation_id=c.id AND m.created_at >= {cutoff}
            WHERE u.deleted=0 GROUP BY u.id HAVING cc>0 OR mc>0
            ORDER BY mc DESC,cc DESC,u.id ASC LIMIT {limit};"""
        ranking = [tuple(map(int, line.split("\t"))) for line in db.sql(sql.encode()).splitlines()]
        before = snapshot(db)
        result = journey.api(f"/admin/dashboard/ai-usage-overview?days={days}&limit={limit}", admin)
        changes = difference(before, snapshot(db))
        assert set(result) == {"days", "limit", "summary", "users"}
        assert result["days"] == days and result["limit"] == limit
        assert result["summary"] == expected, (result["summary"], expected)
        assert [(r["userId"], r["conversationCount"], r["messageCount"]) for r in result["users"]] == ranking
        reads = [(" ".join(sql.replace("`", "").upper().split()), vals[0]) for sql, vals in changes.values()]
        subsets = [[(sql, n) for sql, n in reads if needle in sql]
                   for needle in (" FROM AI_CONVERSATIONS ", " FROM AI_MESSAGES ", " JOIN AI_CONVERSATIONS ")]
        assert all(sum(n for _, n in subset) == 1 for subset in subsets), subsets
        assert "CASE WHEN" in subsets[0][0][0], subsets[0]
    print("PASS native AI usage overview: 4 to 3 business SELECTs, original summary and ranking parity")
