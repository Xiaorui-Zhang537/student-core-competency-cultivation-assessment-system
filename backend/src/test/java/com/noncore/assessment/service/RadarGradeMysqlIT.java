package com.noncore.assessment.service;

import com.noncore.assessment.mapper.AbilityAnalyticsMapper;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import javax.sql.DataSource;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

/** Run -Dtest=RadarGradeMysqlIT in a fresh disposable loopback database using the weight fixture. */
class RadarGradeMysqlIT {
    private static void check(Map<String, Object> row, double group, double student) {
        assertNotNull(row);
        assertEquals(group, ((Number) row.get("classRatio")).doubleValue(), 1e-6);
        assertEquals(student, ((Number) row.get("studentRatio")).doubleValue(), 1e-6);
    }

    @Test void publishedGradesAndEnrollmentShareOneSnapshot() {
        try (var context = new AnnotationConfigApplicationContext(CourseWeightsMysqlIT.Config.class)) {
            var ds = context.getBean(DataSource.class);
            var sql = new JdbcTemplate(ds);
            var mapper = context.getBean(AbilityAnalyticsMapper.class);
            sql.execute("CREATE TABLE courses(id BIGINT PRIMARY KEY, deleted BOOLEAN) ENGINE=InnoDB");
            sql.execute("CREATE TABLE assignments(id BIGINT PRIMARY KEY, course_id BIGINT, deleted BOOLEAN) ENGINE=InnoDB");
            sql.execute("CREATE TABLE enrollments(course_id BIGINT, student_id BIGINT, "
                    + "status ENUM('active','completed','dropped')) ENGINE=InnoDB");
            sql.execute("""
                    CREATE TABLE grades(id BIGINT PRIMARY KEY, student_id BIGINT, assignment_id BIGINT,
                        score DECIMAL(5,2), max_score DECIMAL(5,2), deleted BOOLEAN,
                        status ENUM('draft','published','returned'), created_at DATETIME) ENGINE=InnoDB
                    """);
            sql.update("INSERT INTO courses VALUES (1,0),(2,0),(3,1)");
            sql.update("INSERT INTO assignments VALUES (11,1,0),(12,1,0),(13,1,1),(21,2,0)");
            sql.update("INSERT INTO enrollments VALUES (1,7,'active'),(1,7,'active'),(1,8,'completed'),"
                    + "(1,9,'dropped'),(2,10,'active'),(1,15,'active')");
            sql.update("""
                    INSERT INTO grades VALUES
                    (1,7,11,35,50,0,'published','2026-01-01'), (2,8,12,80,100,0,'published','2026-01-02'),
                    (3,7,12,1,100,0,'draft','2026-01-01'), (4,7,12,2,100,0,'returned','2026-01-01'),
                    (5,7,13,3,100,0,'published','2026-01-01'), (6,7,21,4,100,0,'published','2026-01-01'),
                    (7,9,11,5,100,0,'published','2026-01-01'), (8,10,11,6,100,0,'published','2026-01-01'),
                    (9,7,11,1,0,0,'published','2026-01-01'), (10,7,11,8,100,1,'published','2026-01-01')
                    """);
            // MySQL compares ENUM to a number by its index. The old predicate admitted drafts.
            assertEquals(1, sql.queryForObject("SELECT COUNT(*) FROM grades WHERE status=1 AND status='draft'", Integer.class));
            check(mapper.selectRadarGradeRatios(1L, null, 7L, null, null, null), .75, .7);
            check(mapper.selectRadarGradeRatios(1L, null, null, null, null, List.of()), .75, 0);
            check(mapper.selectRadarGradeRatios(1L, 4L, 7L, null, null, null), .7, .7);
            check(mapper.selectRadarGradeRatios(1L, null, 15L, null, null, List.of(21L)), 0, 0);
            var day = LocalDateTime.of(2026, 1, 2, 0, 0);
            check(mapper.selectRadarGradeRatios(1L, null, 8L, day, day, List.of(11L, 12L)), .8, .8);
            assertNull(mapper.selectRadarGradeRatios(1L, null, 9L, null, null, null));
            assertNull(mapper.selectRadarGradeRatios(1L, null, 10L, null, null, null));
            assertNull(mapper.selectRadarGradeRatios(3L, null, null, null, null, null));

            var manager = context.getBean(DataSourceTransactionManager.class);
            var reader = new TransactionTemplate(manager);
            reader.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
            var writer = new TransactionTemplate(manager);
            writer.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
            reader.executeWithoutResult(ignored -> {
                check(mapper.selectRadarGradeRatios(1L, null, 7L, null, null, null), .75, .7);
                writer.executeWithoutResult(other -> {
                    assertEquals(1, sql.update("UPDATE grades SET status='returned' WHERE id=1"));
                    assertEquals(2, sql.update("UPDATE enrollments SET status='dropped' WHERE student_id=7"));
                });
                // Different bind values force a new statement even with MyBatis session caching.
                check(mapper.selectRadarGradeRatios(1L, null, 7L, null, null, List.of(11L, 12L)), .75, .7);
            });
            assertNull(mapper.selectRadarGradeRatios(1L, null, 7L, null, null, null));
            check(mapper.selectRadarGradeRatios(1L, null, 8L, null, null, null), .8, .8);
        }
    }
}
