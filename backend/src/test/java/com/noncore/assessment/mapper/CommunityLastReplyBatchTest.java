package com.noncore.assessment.mapper;

import com.github.pagehelper.PageInterceptor;
import com.noncore.assessment.controller.CommunityController;
import com.noncore.assessment.entity.Post;
import com.noncore.assessment.service.impl.CommunityServiceImpl;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.executor.statement.StatementHandler;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.plugin.*;
import org.apache.ibatis.session.*;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.sql.Connection;
import java.util.List;
import java.util.Properties;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class CommunityLastReplyBatchTest {
    @Intercepts(@Signature(type = StatementHandler.class, method = "prepare", args = {Connection.class, Integer.class}))
    public static final class ReplyReads implements Interceptor {
        int count;
        public Object intercept(Invocation invocation) throws Throwable {
            var sql = ((StatementHandler) invocation.getTarget()).getBoundSql().getSql();
            if (sql.contains("post_comments")) count++;
            return invocation.proceed();
        }
    }

    @Test
    void readsOnlyLastVisibleRepliesForTheRequestedPage() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver", "jdbc:h2:mem:" + UUID.randomUUID()
                + ";MODE=MySQL;DATABASE_TO_UPPER=FALSE", "sa", "");
        try (var connection = db.getConnection(); var sql = connection.createStatement()) {
            sql.execute("""
                    CREATE TABLE posts(id BIGINT PRIMARY KEY, title VARCHAR, content VARCHAR, category VARCHAR,
                      author_id BIGINT, pinned BOOLEAN, anonymous BOOLEAN, allow_comments BOOLEAN, views INT,
                      likes_count INT, comments_count INT, status VARCHAR, created_at TIMESTAMP, updated_at TIMESTAMP, deleted BOOLEAN);
                    CREATE TABLE users(id BIGINT PRIMARY KEY, username VARCHAR, nickname VARCHAR, avatar VARCHAR);
                    CREATE TABLE post_comments(id BIGINT PRIMARY KEY, post_id BIGINT, author_id BIGINT, parent_id BIGINT,
                      content VARCHAR, likes_count INT, status VARCHAR, created_at TIMESTAMP, updated_at TIMESTAMP, deleted BOOLEAN);
                    CREATE INDEX idx_comments_post ON post_comments(post_id);
                    CREATE TABLE tags(id BIGINT PRIMARY KEY, name VARCHAR, description VARCHAR, color VARCHAR, posts_count INT, created_at TIMESTAMP);
                    CREATE TABLE post_tags(id BIGINT, post_id BIGINT, tag_id BIGINT);
                    CREATE TABLE post_likes(post_id BIGINT, user_id BIGINT);
                    INSERT INTO posts(id,title,status,deleted,views) SELECT X,'Post','published',FALSE,X FROM SYSTEM_RANGE(1,502);
                    INSERT INTO users VALUES(9,'reader','Reader','avatar');
                    INSERT INTO post_likes VALUES(502,9);
                    INSERT INTO post_comments(id,post_id,author_id,parent_id,content,likes_count,status,created_at,deleted) VALUES
                     (10,502,9,NULL,'older',4,'published','2026-02-01',FALSE),
                     (11,502,9,10,'latest nested reply',8,'published','2026-02-02',FALSE),
                     (12,502,9,NULL,'deleted',0,'published','2026-02-04',TRUE),
                     (13,502,9,NULL,'draft',0,'hidden','2026-02-05',FALSE),
                     (14,501,9,NULL,'A',0,'published','2026-02-03',FALSE),
                     (15,501,9,NULL,'B',0,'published','2026-02-03',FALSE),
                     (16,2,99,NULL,'missing user',0,'published',NULL,FALSE),
                     (17,1,9,NULL,'second page',0,'published','2026-02-01',FALSE);
                    """);
            var cfg = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
            var reads = new ReplyReads();
            var paging = new PageInterceptor();
            var props = new Properties();
            props.setProperty("helperDialect", "mysql");
            paging.setProperties(props);
            cfg.addInterceptor(paging);
            cfg.addInterceptor(reads);
            for (var name : List.of("PostMapper", "PostCommentMapper", "PostLikeMapper", "TagMapper")) {
                var resource = "mapper/" + name + ".xml";
                try (var in = Resources.getResourceAsStream(resource)) {
                    new XMLMapperBuilder(in, cfg, resource, cfg.getSqlFragments()).parse();
                }
            }
            try (var session = new SqlSessionFactoryBuilder().build(cfg).openSession()) {
                var comments = session.getMapper(PostCommentMapper.class);
                var service = new CommunityServiceImpl(session.getMapper(PostMapper.class), comments,
                        session.getMapper(PostLikeMapper.class), session.getMapper(TagMapper.class), null, null, null, null);
                var ctrl = new CommunityController(service, null, null) {
                    @Override protected Long getOptionalUserId() { return 9L; }
                };
                var first = ctrl.getPostList(1, 501, null, null, null, "views").getBody().getData();
                assertEquals(2, reads.count, "reply queries for 501 posts");
                assertEquals(502L, first.getTotal());
                assertEquals(2, first.getTotalPages());
                var rows = first.getItems();
                assertEquals(501, rows.size());
                assertEquals(502L, rows.get(0).getId());
                assertTrue(rows.get(0).getLiked());
                var latest = rows.get(0).getLastReply();
                assertEquals(11L, latest.getId());
                assertEquals(10L, latest.getParentId());
                assertEquals("latest nested reply", latest.getContent());
                assertEquals("Reader", latest.getAuthor().getNickname());
                assertEquals(comments.selectLastByPostId(502L), latest);
                // Equal timestamps never had a defined tie-breaker.
                assertTrue(Set.of(14L,15L).contains(rows.get(1).getLastReply().getId()));
                assertTrue(rows.subList(2, 500).stream().map(Post::getLastReply).allMatch(java.util.Objects::isNull));
                assertEquals(comments.selectLastByPostId(2L), rows.get(500).getLastReply());
                reads.count = 0;
                var second = ctrl.getPostList(2, 501, null, null, null, "views").getBody().getData();
                assertEquals(1, reads.count);
                assertEquals(17L, second.getItems().get(0).getLastReply().getId());
                reads.count = 0;
                assertTrue(ctrl.getPostList(1, 20, null, "absent", null, "views").getBody().getData().getItems().isEmpty());
                assertEquals(0, reads.count);
            }
        }
    }
}
