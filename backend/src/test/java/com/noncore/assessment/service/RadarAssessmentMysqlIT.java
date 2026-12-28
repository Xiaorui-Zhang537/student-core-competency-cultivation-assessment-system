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

import static org.junit.jupiter.api.Assertions.assertEquals;

/** Explicit -Dtest=RadarAssessmentMysqlIT only, using a fresh disposable loopback MySQL 8 instance. */
class RadarAssessmentMysqlIT {
    private static List<Long> ids(List<Map<String, Object>> rows) {
        return rows.stream().map(row -> ((Number) row.get("assessmentId")).longValue()).sorted().toList();
    }

    @Test void resolveSourceBeforeFilteringByCourseOrAssignment() {
        try (var context = new AnnotationConfigApplicationContext(CourseWeightsMysqlIT.Config.class)) {
            var sql = new JdbcTemplate(context.getBean(DataSource.class));
            var mapper = context.getBean(AbilityAnalyticsMapper.class);
            sql.execute("CREATE TABLE assignments(id BIGINT PRIMARY KEY, course_id BIGINT, deleted BOOLEAN) ENGINE=InnoDB");
            sql.execute("CREATE TABLE enrollments(course_id BIGINT, student_id BIGINT, "
                    + "status ENUM('active','completed','dropped')) ENGINE=InnoDB");
            sql.execute("CREATE TABLE ability_dimensions(id BIGINT PRIMARY KEY, name VARCHAR(100), code VARCHAR(50))");
            sql.execute("CREATE TABLE grades(id BIGINT PRIMARY KEY, student_id BIGINT, assignment_id BIGINT, "
                    + "deleted BOOLEAN, status ENUM('draft','published','returned')) ENGINE=InnoDB");
            sql.execute("CREATE TABLE submissions(id BIGINT PRIMARY KEY, student_id BIGINT, assignment_id BIGINT, "
                    + "submitted_at TIMESTAMP NULL, status ENUM('draft','submitted','graded','late','rejected','returned'))");
            sql.execute("""
                    CREATE TABLE ability_assessments(id BIGINT PRIMARY KEY, student_id BIGINT, dimension_id BIGINT,
                        assessment_type ENUM('assignment','project','exam','peer','self','system'),
                        related_id BIGINT, score DECIMAL(5,2), max_score DECIMAL(10,2), assessed_at TIMESTAMP,
                        status ENUM('draft','completed','reviewed'), deleted BOOLEAN) ENGINE=InnoDB
                    """);
            sql.update("INSERT INTO assignments VALUES (11,1,0),(12,1,1),(21,2,0)");
            sql.update("INSERT INTO enrollments VALUES (1,7,'active'),(1,7,'active'),(1,8,'completed'),"
                    + "(1,9,'dropped'),(2,7,'active')");
            sql.update("INSERT INTO ability_dimensions VALUES (1,'学习态度','LEARNING_ATTITUDE'),"
                    + "(2,'grade','ACADEMIC_GRADE'),(3,'学习成绩','legacy')");
            sql.update("INSERT INTO grades VALUES (21,7,11,0,'published'),(22,7,11,0,'draft'),(23,8,11,0,'published')");
            sql.update("INSERT INTO submissions VALUES (21,8,11,'2026-01-01','graded'),"
                    + "(22,7,11,'2026-01-01','rejected'),(23,7,11,NULL,'submitted')");
            sql.update("""
                    INSERT INTO ability_assessments VALUES
                    (1,7,1,'assignment',11,4,5,'2026-01-01','completed',0),
                    (2,7,1,'assignment',21,3,5,'2026-01-02','completed',0),
                    (3,7,1,'self',11,5,5,'2026-01-01','completed',0),
                    (4,7,1,'assignment',11,5,5,'2026-01-01','draft',0),
                    (5,7,1,'assignment',11,5,5,'2026-01-01','completed',1),
                    (6,7,1,'assignment',12,5,5,'2026-01-01','completed',0),
                    (7,9,1,'assignment',11,5,5,'2026-01-01','completed',0),
                    (8,7,2,'assignment',11,5,5,'2026-01-01','completed',0),
                    (9,7,3,'assignment',11,5,5,'2026-01-01','completed',0)
                    """);
            assertEquals(List.of(1L), ids(mapper.selectStudentDimensionAvg(7L, 1L, null, null, null)));
            assertEquals(List.of(2L), ids(mapper.selectClassOrCourseDimensionAvg(2L, null, null, null)));
            assertEquals(List.of(), ids(mapper.selectClassOrCourseDimensionAvgWithAssignments(
                    2L, null, null, null, List.of(11L))));

            // Only the disposable fixture is extended. The repository schema writes assignment IDs.
            sql.execute("ALTER TABLE ability_assessments MODIFY assessment_type "
                    + "ENUM('assignment','project','exam','peer','self','system','grade','submission')");
            sql.update("""
                    INSERT INTO ability_assessments VALUES
                    (10,7,1,'grade',21,3,5,'2026-01-02','completed',0),
                    (11,7,1,'grade',22,4,5,'2026-01-02','completed',0),
                    (12,7,1,'grade',23,4,5,'2026-01-02','completed',0),
                    (13,8,1,'submission',21,5,5,'2026-01-02','completed',0),
                    (14,7,1,'submission',21,5,5,'2026-01-02','completed',0),
                    (15,7,1,'submission',22,5,5,'2026-01-02','completed',0),
                    (16,7,1,'submission',23,5,5,'2026-01-02','completed',0)
                    """);
            var day = LocalDateTime.of(2026, 1, 2, 0, 0);
            var personal = mapper.selectStudentDimensionAvgWithAssignments(7L, 1L, null, day, day, List.of(11L));
            assertEquals(List.of(10L), ids(personal));
            assertEquals(11L, ((Number) personal.get(0).get("relatedId")).longValue());
            assertEquals(List.of(2L), ids(mapper.selectClassOrCourseDimensionAvg(2L, null, null, null)));
            assertEquals(List.of(1L, 10L), ids(mapper.selectClassOrCourseDimensionAvg(1L, 4L, null, null)));

            var manager = context.getBean(DataSourceTransactionManager.class);
            var reader = new TransactionTemplate(manager);
            reader.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
            var writer = new TransactionTemplate(manager);
            writer.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
            reader.executeWithoutResult(tx -> {
                assertEquals(List.of(1L, 10L, 13L), ids(mapper.selectClassOrCourseDimensionAvg(1L, null, null, null)));
                writer.executeWithoutResult(other -> {
                    sql.update("UPDATE grades SET status='returned' WHERE id=21");
                    sql.update("UPDATE enrollments SET status='dropped' WHERE student_id=8");
                });
                assertEquals(List.of(1L, 10L, 13L), ids(mapper.selectClassOrCourseDimensionAvgWithAssignments(
                        1L, null, null, null, List.of(11L))));
            });
            assertEquals(List.of(1L), ids(mapper.selectClassOrCourseDimensionAvg(1L, null, null, null)));
        }
    }
}
