package com.noncore.assessment.mapper;

import org.junit.jupiter.api.Test;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;

import java.time.LocalDateTime;
import static org.junit.jupiter.api.Assertions.*;

class CourseEditBaselineTest {
    @Test
    void editBaselineReadsOnlyStoredTitleAndPreservedStateOfAnActiveCourse() throws Exception {
        var db = new EmbeddedDatabaseBuilder().setType(EmbeddedDatabaseType.H2).generateUniqueName(true).build();
        try {
            var sql = new JdbcTemplate(db);
            sql.execute("CREATE TABLE courses (id BIGINT PRIMARY KEY, title VARCHAR(80), enrollment_count INT, rating DECIMAL(2,1), review_count INT, created_at TIMESTAMP, deleted BOOLEAN)");
            sql.update("INSERT INTO courses VALUES (1,'Course A',23,4.7,6,TIMESTAMP '2026-01-01 10:20:30',FALSE), (2,'Legacy',NULL,NULL,NULL,NULL,FALSE), (3,'Removed',14,3.6,4,NULL,TRUE)");
            var factory = new SqlSessionFactoryBean();
            factory.setDataSource(db);
            factory.setMapperLocations(new ClassPathResource("mapper/CourseMapper.xml"));
            var mapper = new SqlSessionTemplate(factory.getObject()).getMapper(CourseMapper.class);
            var state = mapper.selectCourseEditBaseline(1L);
            assertEquals(1L, state.getId());
            assertEquals("Course A", state.getTitle());
            assertEquals(23, state.getEnrollmentCount());
            assertEquals(4.7, state.getRating());
            assertEquals(6, state.getReviewCount());
            assertEquals(LocalDateTime.of(2026,1,1,10,20,30), state.getCreatedAt());

            // Existing Course result mapping retains these Java defaults when SQL statistics are NULL.
            var legacy = mapper.selectCourseEditBaseline(2L);
            assertEquals(0, legacy.getEnrollmentCount());
            assertEquals(0.0, legacy.getRating());
            assertEquals(0, legacy.getReviewCount());
            assertNull(legacy.getCreatedAt());
            assertNull(mapper.selectCourseEditBaseline(3L));
            assertNull(mapper.selectCourseEditBaseline(4L));
        } finally {
            db.shutdown();
        }
    }
}
