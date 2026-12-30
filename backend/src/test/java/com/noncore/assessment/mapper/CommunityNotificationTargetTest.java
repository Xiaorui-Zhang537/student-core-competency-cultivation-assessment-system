package com.noncore.assessment.mapper;

import com.noncore.assessment.mapper.projection.PostNotificationTarget;
import org.junit.jupiter.api.Test;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;

import static org.junit.jupiter.api.Assertions.*;

class CommunityNotificationTargetTest {
    @Test
    void readsOnlyLiveAuthorIdentitiesAndDistinguishesAnAuthorlessPostFromNoPost() throws Exception {
        var db = new EmbeddedDatabaseBuilder().setType(EmbeddedDatabaseType.H2).generateUniqueName(true).build();
        try {
            var sql = new JdbcTemplate(db);
            for (String table : new String[]{"posts", "post_comments"}) {
                sql.execute("CREATE TABLE " + table + " (id BIGINT PRIMARY KEY, author_id BIGINT, deleted BOOLEAN)");
                sql.execute("INSERT INTO " + table + " VALUES (1,10,FALSE),(2,NULL,FALSE),(3,20,TRUE)");
            }
            var factory = new SqlSessionFactoryBean();
            factory.setDataSource(db);
            factory.setMapperLocations(new ClassPathResource("mapper/PostMapper.xml"), new ClassPathResource("mapper/PostCommentMapper.xml"));
            var session = new SqlSessionTemplate(factory.getObject());
            var posts = session.getMapper(PostMapper.class);
            var comments = session.getMapper(PostCommentMapper.class);
            assertEquals(new PostNotificationTarget(1L,10L), posts.selectCommentNotificationTarget(1L));
            assertEquals(new PostNotificationTarget(2L,null), posts.selectCommentNotificationTarget(2L));
            assertNull(posts.selectCommentNotificationTarget(3L));
            assertNull(posts.selectCommentNotificationTarget(4L));
            assertEquals(10L, comments.selectReplyNotificationAuthor(1L));
            assertNull(comments.selectReplyNotificationAuthor(2L));
            assertNull(comments.selectReplyNotificationAuthor(3L));
            assertNull(comments.selectReplyNotificationAuthor(4L));
        } finally {
            db.shutdown();
        }
    }
}
