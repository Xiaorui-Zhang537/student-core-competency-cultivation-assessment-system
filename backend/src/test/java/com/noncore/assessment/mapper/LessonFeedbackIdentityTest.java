package com.noncore.assessment.mapper;

import org.junit.jupiter.api.Test;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;

import static org.junit.jupiter.api.Assertions.*;

class LessonFeedbackIdentityTest {
    @Test
    void projectionDistinguishesAnExistingLessonWithNoCourseFromAnAbsentLesson() throws Exception {
        var db = new EmbeddedDatabaseBuilder().setType(EmbeddedDatabaseType.H2).generateUniqueName(true).build();
        try {
            var sql = new JdbcTemplate(db);
            // A nullable legacy shape exercises the service contract beyond the current NOT NULL schema.
            sql.execute("CREATE TABLE lessons (id BIGINT PRIMARY KEY, course_id BIGINT, deleted BOOLEAN)");
            sql.update("INSERT INTO lessons VALUES (1, 7, false), (2, NULL, false), (3, 7, true)");
            var factory = new SqlSessionFactoryBean();
            factory.setDataSource(db);
            factory.setMapperLocations(new ClassPathResource("mapper/LessonMapper.xml"));
            var mapper = new SqlSessionTemplate(factory.getObject()).getMapper(LessonMapper.class);

            var linked = mapper.selectIdentityForRating(1L);
            assertEquals(Long.valueOf(1L), linked.getId());
            assertEquals(Long.valueOf(7L), linked.getCourseId());
            var unlinked = mapper.selectIdentityForRating(2L);
            assertNotNull(unlinked);
            assertEquals(Long.valueOf(2L), unlinked.getId());
            assertNull(unlinked.getCourseId());
            assertNull(mapper.selectIdentityForRating(3L));
            assertNull(mapper.selectIdentityForRating(4L));

            assertEquals(Long.valueOf(1L), mapper.selectActiveLessonId(1L));
            assertEquals(Long.valueOf(2L), mapper.selectActiveLessonId(2L));
            assertNull(mapper.selectActiveLessonId(3L));
            assertNull(mapper.selectActiveLessonId(4L));
        } finally {
            db.shutdown();
        }
    }
}
