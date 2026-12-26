package com.noncore.assessment.service;

import com.noncore.assessment.entity.Post;
import com.noncore.assessment.entity.PostComment;
import com.noncore.assessment.mapper.AdminCommunityMapper;
import com.noncore.assessment.service.admin.impl.AdminCommunityModerationServiceImpl;
import com.noncore.assessment.util.PageResult;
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
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.function.Function;

import static org.junit.jupiter.api.Assertions.*;

class AdminModerationPageTest {
    @Intercepts(@Signature(type = StatementHandler.class, method = "prepare", args = {Connection.class, Integer.class}))
    public static class Reads implements Interceptor {
        final List<String> sql = new ArrayList<>();
        public Object intercept(Invocation call) throws Throwable {
            sql.add(((StatementHandler) call.getTarget()).getBoundSql().getSql().strip());
            return call.proceed();
        }
    }

    private static <T> void check(Reads reads, PageResult<T> result, Function<T, Long> id,
                                  int p, int s, int total, boolean count, Long... ids) {
        assertEquals(List.of(ids), result.getItems().stream().map(id).toList());
        assertEquals(p, result.getPage());
        assertEquals(s, result.getSize());
        assertEquals(total, result.getTotal());
        int pages = (total + s - 1) / s;
        assertEquals(pages, result.getTotalPages());
        assertEquals(p < pages, result.isHasNext());
        assertEquals(p > 1, result.isHasPrevious());
        assertEquals(count ? 2 : 1, reads.sql.size(), reads.sql.toString());
        assertTrue(reads.sql.get(0).contains("ORDER BY"));
        if (count) assertTrue(reads.sql.get(1).startsWith("SELECT COUNT"));
        reads.sql.clear();
    }

    @Test void inferOnlyShortFirstPagesForTheExactFilter() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver",
                "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DATABASE_TO_UPPER=FALSE", "sa", "");
        try (var conn = db.getConnection(); var stmt = conn.createStatement()) {
            stmt.execute("CREATE TABLE users(id BIGINT PRIMARY KEY, username VARCHAR, nickname VARCHAR, avatar VARCHAR, email VARCHAR, role VARCHAR)");
            stmt.execute("""
                    CREATE TABLE posts(id BIGINT PRIMARY KEY, title VARCHAR, content VARCHAR, category VARCHAR,
                    author_id BIGINT, pinned BOOLEAN, anonymous BOOLEAN, allow_comments BOOLEAN, views INT,
                    likes_count INT, comments_count INT, status VARCHAR, created_at TIMESTAMP, updated_at TIMESTAMP, deleted BOOLEAN)
                    """);
            stmt.execute("""
                    CREATE TABLE post_comments(id BIGINT PRIMARY KEY, post_id BIGINT, author_id BIGINT, parent_id BIGINT,
                    content VARCHAR, likes_count INT, status VARCHAR, created_at TIMESTAMP, updated_at TIMESTAMP, deleted BOOLEAN)
                    """);
            stmt.execute("INSERT INTO users VALUES(1,'fixture','Fixture',NULL,NULL,'student')");
            stmt.execute("""
                    INSERT INTO posts(id,title,content,category,author_id,pinned,status,created_at,deleted) VALUES
                    (11,'match title','A','study',1,TRUE,'published','2025-01-01',FALSE),
                    (12,'body','match body','qa',1,FALSE,'draft','2025-01-03',FALSE),
                    (13,'match archived','B','qa',1,FALSE,'published','2025-01-02',TRUE)
                    """);
            stmt.execute("""
                    INSERT INTO post_comments(id,post_id,author_id,parent_id,content,status,created_at,deleted) VALUES
                    (21,11,1,NULL,'match parent','published','2025-01-01',FALSE),
                    (22,11,1,21,'match child','published','2025-01-03',FALSE),
                    (23,12,1,NULL,'match archived','published','2025-01-02',TRUE)
                    """);
            var config = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
            config.setLocalCacheScope(LocalCacheScope.STATEMENT);
            var reads = new Reads();
            config.addInterceptor(reads);
            String xml = "mapper/AdminCommunityMapper.xml";
            try (var in = Resources.getResourceAsStream(xml)) {
                new XMLMapperBuilder(in, config, xml, config.getSqlFragments()).parse();
            }
            try (var session = new SqlSessionFactoryBuilder().build(config).openSession()) {
                var svc = new AdminCommunityModerationServiceImpl(session.getMapper(AdminCommunityMapper.class), null, null);
                var posts = svc.pagePosts(0,101,"match",null,null,null,false);
                check(reads, posts, Post::getId,1,100,2,false,11L,12L);
                assertEquals("Fixture", posts.getItems().get(0).getAuthor().getNickname());
                check(reads, svc.pagePosts(1,20,"match","qa","published",false,true), Post::getId,1,20,1,false,13L);
                check(reads, svc.pagePosts(1,1,"absent",null,null,null,true), Post::getId,1,1,0,false);
                check(reads, svc.pagePosts(1,2,"match",null,null,null,false), Post::getId,1,2,2,true,11L,12L);
                check(reads, svc.pagePosts(1,0,"match",null,null,null,true), Post::getId,1,1,3,true,11L);
                check(reads, svc.pagePosts(2,2,"match",null,null,null,true), Post::getId,2,2,3,true,13L);
                check(reads, svc.pagePosts(3,2,"match",null,null,null,true), Post::getId,3,2,3,true);

                var comments = svc.pageComments(0,101,11L,"match","published",false);
                check(reads, comments, PostComment::getId,1,100,2,false,22L,21L);
                assertEquals(21L, comments.getItems().get(0).getParentId());
                assertEquals("match title", comments.getItems().get(0).getPostTitle());
                assertEquals("Fixture", comments.getItems().get(0).getPostAuthorName());
                check(reads, svc.pageComments(1,20,12L,"archived","published",true), PostComment::getId,1,20,1,false,23L);
                check(reads, svc.pageComments(1,1,12L,"archived","published",false), PostComment::getId,1,1,0,false);
                check(reads, svc.pageComments(1,2,null,"match",null,false), PostComment::getId,1,2,2,true,22L,21L);
                check(reads, svc.pageComments(1,0,null,"match",null,true), PostComment::getId,1,1,3,true,22L);
                check(reads, svc.pageComments(2,2,null,"match",null,true), PostComment::getId,2,2,3,true,21L);
                check(reads, svc.pageComments(3,2,null,"match",null,true), PostComment::getId,3,2,3,true);
            }
        }
    }
}
