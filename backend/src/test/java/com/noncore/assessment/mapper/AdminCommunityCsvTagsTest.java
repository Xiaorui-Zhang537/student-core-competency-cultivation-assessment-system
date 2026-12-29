package com.noncore.assessment.mapper;

import com.noncore.assessment.controller.admin.AdminExportsController;
import com.noncore.assessment.service.admin.AdminAuditLogService;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.executor.statement.StatementHandler;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.plugin.*;
import org.apache.ibatis.session.*;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.Connection;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

class AdminCommunityCsvTagsTest {
    @Intercepts(@Signature(type = StatementHandler.class, method = "prepare", args = {Connection.class, Integer.class}))
    public static final class TagReads implements Interceptor {
        int count;
        public Object intercept(Invocation invocation) throws Throwable {
            if (((StatementHandler) invocation.getTarget()).getBoundSql().getSql().contains("FROM tags t")) count++;
            return invocation.proceed();
        }
    }

    @Test
    void csvOrderEscapingAndAuditStayStableAcrossTagBatches() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver", "jdbc:h2:mem:" + UUID.randomUUID()
                + ";MODE=MySQL;DATABASE_TO_UPPER=FALSE", "sa", "");
        try (var connection = db.getConnection(); var sql = connection.createStatement()) {
            sql.execute("""
                    CREATE TABLE posts(id BIGINT PRIMARY KEY, title VARCHAR, content VARCHAR, category VARCHAR,
                      author_id BIGINT, pinned BOOLEAN, anonymous BOOLEAN, allow_comments BOOLEAN, views INT,
                      likes_count INT, comments_count INT, status VARCHAR, created_at TIMESTAMP, updated_at TIMESTAMP, deleted BOOLEAN);
                    CREATE TABLE users(id BIGINT PRIMARY KEY, username VARCHAR, nickname VARCHAR, avatar VARCHAR, email VARCHAR, role VARCHAR);
                    CREATE TABLE post_comments(id BIGINT PRIMARY KEY, post_id BIGINT, author_id BIGINT, parent_id BIGINT,
                      content VARCHAR, likes_count INT, status VARCHAR, created_at TIMESTAMP, updated_at TIMESTAMP, deleted BOOLEAN);
                    CREATE TABLE tags(id BIGINT PRIMARY KEY, name VARCHAR, description VARCHAR, color VARCHAR, posts_count INT, created_at TIMESTAMP);
                    CREATE TABLE post_tags(id BIGINT PRIMARY KEY, post_id BIGINT, tag_id BIGINT);
                    INSERT INTO users VALUES (9,'teacher','Teacher',NULL,'fixture@example.test','teacher');
                    INSERT INTO tags(id,name) VALUES (1,'Zeta'),(2,'Alpha'),(3,'Quoted,"tag"'),(4,NULL);
                    INSERT INTO post_tags VALUES (1,501,1),(2,501,2),(3,501,2),(4,2,3),(5,1,1),(6,1,4),(7,999,3);
                    """);
            var cfg = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
            var reads = new TagReads();
            cfg.addInterceptor(reads);
            for (String name : List.of("AdminCommunityMapper", "TagMapper")) {
                String resource = "mapper/" + name + ".xml";
                try (var in = Resources.getResourceAsStream(resource)) {
                    new XMLMapperBuilder(in, cfg, resource, cfg.getSqlFragments()).parse();
                }
            }
            try (var session = new SqlSessionFactoryBuilder().build(cfg).openSession()) {
                var audits = new ArrayList<Map<String,Object>>();
                AdminAuditLogService audit = (actor, action, target, id, detail, req) -> {
                    assertEquals(101L, actor);
                    assertEquals("admin.export.community.csv", action);
                    assertEquals("export", target);
                    audits.add(detail);
                };
                var ctrl = new AdminExportsController(null,null,audit,null,null,null,null,null,null,null,
                        session.getMapper(AdminCommunityMapper.class),session.getMapper(TagMapper.class),null) {
                    @Override protected Long getCurrentUserId() { return 101L; }
                };
                var empty = ctrl.exportCommunityCsv(null);
                assertEquals(1, new String(empty.getBody(), StandardCharsets.UTF_8).lines().count());
                assertEquals(0, reads.count);
                assertEquals(Map.of("rows",0,"posts",0,"comments",0), audits.get(0));
                sql.execute("""
                        INSERT INTO posts(id,title,content,category,author_id,created_at,deleted,status)
                          SELECT X, CONCAT('Post ',X),'Text, "quoted"','other',9,
                            DATEADD('SECOND',X,TIMESTAMP '2026-01-01 00:00:00'),MOD(X,2)=0,'draft'
                            FROM SYSTEM_RANGE(1,501);
                        INSERT INTO post_comments(id,post_id,author_id,parent_id,content,deleted,created_at) VALUES
                          (10,501,9,NULL,'one',FALSE,'2026-01-01'),(11,501,9,10,'two',TRUE,'2026-01-02');
                        """);
                session.clearCache();
                var csv = ctrl.exportCommunityCsv(null);
                var lines = new String(csv.getBody(), StandardCharsets.UTF_8).lines().toList();
                assertEquals(503,lines.size());
                assertTrue(lines.get(1).startsWith("501,Post 501,"));
                assertTrue(lines.get(1).contains(",Alpha|Alpha|Zeta,"));
                assertTrue(lines.get(2).contains(",Alpha|Alpha|Zeta,"));
                assertTrue(lines.get(501).contains("\"Quoted,\"\"tag\"\"\""));
                assertTrue(lines.get(502).startsWith("1,Post 1,"));
                assertEquals("attachment; filename=community_posts_comments.csv", csv.getHeaders().getFirst("Content-Disposition"));
                assertEquals(Map.of("rows",502,"posts",501,"comments",2), audits.get(1));
                String digest = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(csv.getBody()));
                System.out.println("CSV bytes: " + csv.getBody().length + ", sha: " + digest + ", tag reads: " + reads.count);
                // Golden bytes from the same deterministic fixture before batching.
                assertEquals("d581fe70d7bae52293045ac5de7639d24cd6bf7a90658ac24bf474ad8ba5f762", digest);
                assertEquals(2, reads.count);

                sql.execute("DELETE FROM posts WHERE id <> 1");
                session.clearCache();
                reads.count = 0;
                var single = new String(ctrl.exportCommunityCsv(null).getBody(), StandardCharsets.UTF_8).lines().toList();
                assertEquals(List.of(lines.get(0), lines.get(502)), single);
                assertEquals(1, reads.count);
            }
        }
    }
}
