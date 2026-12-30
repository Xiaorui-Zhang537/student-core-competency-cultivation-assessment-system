package com.noncore.assessment.service;

import com.noncore.assessment.entity.Assignment;
import com.noncore.assessment.entity.Submission;
import com.noncore.assessment.mapper.*;
import com.noncore.assessment.service.impl.StudentAnalysisServiceImpl;
import org.junit.jupiter.api.Test;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;

import java.lang.reflect.Proxy;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.function.BiFunction;

import static org.junit.jupiter.api.Assertions.*;

class StudentAnalysisAssignmentReadTest {

    @Test
    void joinRetainsEnrollmentMultiplicityAndFiveFieldProjection() throws Exception {
        var db = new EmbeddedDatabaseBuilder().setType(EmbeddedDatabaseType.H2).generateUniqueName(true).build();
        try {
            var sql = new JdbcTemplate(db);
            sql.execute("CREATE TABLE courses(id BIGINT PRIMARY KEY, deleted BOOLEAN)");
            sql.execute("CREATE TABLE enrollments(id BIGINT PRIMARY KEY, course_id BIGINT, student_id BIGINT, status VARCHAR(16), enrolled_at TIMESTAMP)");
            sql.execute("CREATE TABLE assignments(id BIGINT PRIMARY KEY, course_id BIGINT, status VARCHAR(16), deleted BOOLEAN, created_at TIMESTAMP, due_date TIMESTAMP)");
            sql.update("INSERT INTO courses VALUES (1,FALSE),(2,FALSE),(3,TRUE),(4,NULL)");
            sql.update("""
                INSERT INTO enrollments VALUES (1,1,42,'active','2026-11-05'),(2,1,42,'completed','2026-10-03'),
                (3,2,42,'active','2026-10-15'),(4,3,42,'active','2026-12-04'),(5,4,42,'active','2026-12-03'),
                (6,2,43,'active','2026-10-22'),(7,2,44,'dropped','2026-11-06'),(8,2,44,NULL,'2026-11-06')
                """);
            sql.update("""
                INSERT INTO assignments VALUES (11,1,'draft',FALSE,'2026-05-03',NULL),
                (12,1,'published',FALSE,'2026-05-04','2026-06-04'),(13,1,'published',TRUE,'2026-05-05',NULL),
                (14,1,'published',NULL,'2026-05-05',NULL),(21,2,'closed',FALSE,NULL,NULL),
                (31,3,'published',FALSE,NULL,NULL),(41,4,'published',FALSE,NULL,NULL)
                """);
            var f = new SqlSessionFactoryBean();
            f.setDataSource(db);
            f.setMapperLocations(new ClassPathResource("mapper/AssignmentMapper.xml"));
            var factory = f.getObject();
            factory.getConfiguration().addMapper(StudentAnalysisAssignmentMapper.class);
            var mapper = new SqlSessionTemplate(factory).getMapper(StudentAnalysisAssignmentMapper.class);
            var start = LocalDateTime.parse("2026-05-01T00:00");
            var end = LocalDateTime.parse("2026-06-05T00:00");
            var rows = mapper.selectForStudent(42L, start, end);
            assertEquals(List.of(12L,11L,21L,12L,11L), rows.stream().map(Assignment::getId).toList());
            var first = rows.get(0);
            assertEquals("published", first.getStatus());
            assertEquals(Boolean.FALSE, first.getDeleted());
            assertEquals(LocalDateTime.parse("2026-05-04T00:00"), first.getCreatedAt());
            assertEquals(LocalDateTime.parse("2026-06-04T00:00"), first.getDueDate());
            assertNull(rows.get(2).getCreatedAt());
            assertNull(rows.get(1).getDueDate());
            assertEquals(List.of(21L), mapper.selectForStudent(43L, start, end).stream().map(Assignment::getId).toList());
            assertTrue(mapper.selectForStudent(44L, start, end).isEmpty());
            assertTrue(mapper.selectForStudent(null, start, end).isEmpty());
        } finally {
            db.shutdown();
        }
    }

    @Test
    void dayWindowKeepsBoundaryRowsNullsAndRepeatedEnrollments() throws Exception {
        var db = new EmbeddedDatabaseBuilder().setType(EmbeddedDatabaseType.H2).generateUniqueName(true).build();
        try {
            var sql = new JdbcTemplate(db);
            sql.execute("CREATE TABLE courses(id BIGINT PRIMARY KEY, deleted BOOLEAN)");
            sql.execute("CREATE TABLE enrollments(id BIGINT PRIMARY KEY, course_id BIGINT, student_id BIGINT, status VARCHAR(16), enrolled_at TIMESTAMP)");
            sql.execute("CREATE TABLE assignments(id BIGINT PRIMARY KEY, course_id BIGINT, status VARCHAR(16), deleted BOOLEAN, created_at TIMESTAMP, due_date TIMESTAMP)");
            sql.update("INSERT INTO courses VALUES(1,FALSE)");
            sql.update("INSERT INTO enrollments VALUES(1,1,42,'active','2026-03-01'),(2,1,42,'completed','2026-02-01')");
            sql.update("""
                    INSERT INTO assignments VALUES
                    (1,1,'published',FALSE,NULL,NULL),
                    (2,1,'published',FALSE,'2026-12-30 23:59:59',NULL),
                    (3,1,'published',FALSE,'2026-12-31 00:00:00',NULL),
                    (4,1,'published',FALSE,NULL,'2026-12-23 00:00:00'),
                    (5,1,'published',FALSE,NULL,'2026-12-22 23:59:59'),
                    (6,1,'published',FALSE,NULL,'2026-11-30 00:00:00'),
                    (7,1,'published',FALSE,NULL,'2026-08-30 00:00:00'),
                    (8,1,'published',FALSE,NULL,'2026-08-29 23:59:59'),
                    (9,1,'draft',FALSE,'2026-12-30 23:59:59',NULL)
                    """);
            var f = new SqlSessionFactoryBean();
            f.setDataSource(db);
            f.setMapperLocations(new ClassPathResource("mapper/AssignmentMapper.xml"));
            var factory = f.getObject();
            factory.getConfiguration().addMapper(StudentAnalysisAssignmentMapper.class);
            var mapper = new SqlSessionTemplate(factory).getMapper(StudentAnalysisAssignmentMapper.class);
            var end = LocalDateTime.parse("2026-12-31T00:00");
            for (var window : List.of(
                    java.util.Map.entry("2026-12-23", List.of(2L,9L,1L,4L)),
                    java.util.Map.entry("2026-11-30", List.of(2L,9L,1L,4L,5L,6L)),
                    java.util.Map.entry("2026-08-30", List.of(2L,9L,1L,4L,5L,6L,7L)))) {
                var start = java.time.LocalDate.parse(window.getKey()).atStartOfDay();
                var expected = new ArrayList<>(window.getValue());
                expected.addAll(window.getValue()); // identical assignment ids once for each enrollment
                assertEquals(expected, mapper.selectForStudent(42L, start, end).stream()
                        .map(Assignment::getId).toList());
            }
        } finally {
            db.shutdown();
        }
    }

    private static <T> T proxy(Class<T> type, BiFunction<String,Object[],Object> fn) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type},
                (p, method, args) -> fn.apply(method.getName(), args)));
    }

    @Test
    void failedJoinPreservesPartialCourseReadAndStopsAtFirstFailure() {
        List<Long> lookedUp = new ArrayList<>();
        StudentAnalysisServiceImpl service = new StudentAnalysisServiceImpl(
                proxy(GradeMapper.class, (method, args) -> switch (method) {
                    case "calculateAverageScore" -> null;
                    case "selectGradesForExport", "selectDailyAvgScore" -> List.of();
                    default -> throw new AssertionError(method);
                }), proxy(LessonProgressMapper.class, (m, a) -> List.of()),
                proxy(SubmissionMapper.class, (m, a) -> List.of(Submission.builder().assignmentId(18L).build())),
                proxy(StudentAbilityMapper.class, (m, a) -> List.of()),
                proxy(AssignmentMapper.class, (method,args) -> {
                    assertEquals("selectAnalysisAssignmentsByCourseId", method);
                    lookedUp.add((Long) args[0]);
                    if (args[0].equals(2L)) throw new IllegalStateException("simulated partial read");
                    return List.of(Assignment.builder().id(18L).status("published").build());
                }), proxy(CourseMapper.class, (m,a) -> Arrays.asList(null,1L,2L,3L)),
                (id, start, end) -> { throw new IllegalStateException("simulated failed join"); });
        var response = service.getStudentAnalysis(42L, "7d");
        assertEquals(List.of(1L, 2L), lookedUp);
        assertEquals(100.0, response.getKpi().getCompletionRate());
        assertEquals(8, response.getTrends().getCompletion().size());
    }
}
