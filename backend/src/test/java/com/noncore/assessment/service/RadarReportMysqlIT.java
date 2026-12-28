package com.noncore.assessment.service;

import com.noncore.assessment.mapper.AbilityReportMapper;
import org.junit.jupiter.api.Test;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import javax.sql.DataSource;
import java.time.LocalDateTime;
import java.util.List;
import java.util.function.Supplier;

import static org.junit.jupiter.api.Assertions.*;

/** Run -Dtest=RadarReportMysqlIT alone in a fresh disposable loopback MySQL 8 database. */
class RadarReportMysqlIT {
    @Test void publishedOnlyWithinTheRequestedCourseAndPeriod() throws Exception {
        try (var context = new AnnotationConfigApplicationContext(CourseWeightsMysqlIT.Config.class)) {
            var ds = context.getBean(DataSource.class);
            var sql = new JdbcTemplate(ds);
            var factory = new SqlSessionFactoryBean();
            factory.setDataSource(ds);
            factory.setMapperLocations(new ClassPathResource("mapper/AbilityReportMapper.xml"));
            var mapper = new SqlSessionTemplate(factory.getObject()).getMapper(AbilityReportMapper.class);
            sql.execute("CREATE TABLE courses(id BIGINT PRIMARY KEY, deleted BOOLEAN) ENGINE=InnoDB");
            sql.execute("CREATE TABLE assignments(id BIGINT PRIMARY KEY, course_id BIGINT, deleted BOOLEAN) ENGINE=InnoDB");
            sql.execute("CREATE TABLE submissions(id BIGINT PRIMARY KEY, student_id BIGINT, assignment_id BIGINT,"
                    + " submission_count INT) ENGINE=InnoDB");
            sql.execute("CREATE TABLE enrollments(course_id BIGINT, student_id BIGINT, "
                    + "status ENUM('active','completed','dropped')) ENGINE=InnoDB");
            sql.execute("""
                    CREATE TABLE ability_reports(id BIGINT PRIMARY KEY, student_id BIGINT, course_id BIGINT,
                        assignment_id BIGINT, submission_id BIGINT, report_type ENUM('monthly','ai'),
                        is_published BOOLEAN, created_at TIMESTAMP, dimension_scores JSON, trends_analysis TEXT)
                        ENGINE=InnoDB
                    """);
            sql.update("INSERT INTO courses VALUES (1,0),(2,0),(3,1)");
            sql.update("INSERT INTO assignments VALUES (11,1,0),(12,1,0),(13,1,1),(21,2,0)");
            sql.update("INSERT INTO enrollments VALUES (1,7,'active'),(1,7,'active'),(1,8,'completed'),"
                    + "(1,9,'dropped'),(3,7,'active')");
            sql.update("INSERT INTO submissions VALUES (31,7,11,1),(32,8,11,1),(33,7,12,1)");
            sql.update("""
                    INSERT INTO ability_reports VALUES
                    (1,7,1,11,31,'ai',1,'2026-01-01',JSON_OBJECT('attitude',80),NULL),
                    (2,8,1,NULL,32,'ai',1,'2026-01-02',NULL,'trend'),
                    (3,7,1,11,31,'ai',0,'2026-01-02',NULL,'draft'),
                    (4,7,1,11,32,'ai',1,'2026-01-02',NULL,'other student'),
                    (5,7,1,11,33,'ai',1,'2026-01-02',NULL,'other assignment'),
                    (6,7,1,21,NULL,'ai',1,'2026-01-02',NULL,'other course'),
                    (7,7,1,13,NULL,'ai',1,'2026-01-02',NULL,'deleted'),
                    (8,9,1,NULL,NULL,'ai',1,'2026-01-02',NULL,'dropped'),
                    (9,7,1,NULL,NULL,'ai',NULL,'2026-01-02',NULL,'unknown'),
                    (10,7,1,NULL,NULL,'monthly',1,'2026-01-02',NULL,'monthly'),
                    (11,7,3,NULL,NULL,'ai',1,'2026-01-02',NULL,'deleted course'),
                    (12,7,1,NULL,NULL,'ai',1,'2026-01-02',NULL,NULL)
                    """);
            Supplier<List<AbilityReportMapper.RadarReportPayload>> read =
                    () -> mapper.selectPublishedRadarReports(null, 1L, null, null, null, null);
            var rows = read.get();
            assertEquals(List.of(2L, 1L), rows.stream().map(AbilityReportMapper.RadarReportPayload::id).toList());
            assertEquals(8L, rows.get(0).studentId());
            assertEquals("trend", rows.get(0).trendsAnalysis());
            assertTrue(rows.get(1).dimensionScores().contains("attitude"));
            assertTrue(mapper.selectPublishedRadarReports(null, 3L, null, null, null, null).isEmpty());
            assertTrue(mapper.selectPublishedRadarReports(null, 1L, null, null, null, List.of()).isEmpty());
            assertTrue(mapper.selectPublishedRadarReports(null, 1L, null, null, List.of(12L), null).isEmpty());
            assertEquals(1, mapper.selectPublishedRadarReports(4L, 1L, null, null, null, null).size());
            var day = LocalDateTime.of(2026, 1, 2, 0, 0);
            assertEquals(List.of(rows.get(0)), mapper.selectPublishedRadarReports(
                    null, 1L, day, day, List.of(11L), List.of(8L)));

            var manager = context.getBean(DataSourceTransactionManager.class);
            var reader = new TransactionTemplate(manager);
            reader.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
            var writer = new TransactionTemplate(manager);
            writer.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
            reader.executeWithoutResult(tx -> {
                assertEquals(rows, read.get());
                writer.executeWithoutResult(other -> {
                    sql.update("UPDATE submissions SET submission_count=2 WHERE id=31");
                    sql.update("UPDATE ability_reports SET is_published=0 WHERE id=1");
                });
                assertEquals(rows, mapper.selectPublishedRadarReports(null, 1L, null, null, List.of(11L), null));
            });
            assertEquals(List.of(rows.get(0)), read.get());
        }
    }
}
