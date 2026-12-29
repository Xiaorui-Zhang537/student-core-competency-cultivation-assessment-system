package com.noncore.assessment.service;

import com.noncore.assessment.entity.Grade;
import com.noncore.assessment.dto.request.GradeRegradeRequest;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.exception.ErrorCode;
import com.noncore.assessment.mapper.AssignmentMapper;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.stream.LongStream;

import static org.junit.jupiter.api.Assertions.*;

class ReviewGradeBatchPublishTest {
    private static <T> T recording(Class<T> type, String expected, List<Long> events) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type},
                (proxy, method, args) -> {
                    assertEquals(expected, method.getName());
                    events.add((Long) args[0]);
                    return null;
                }));
    }

    @Test
    void checksEveryChunkBeforeWritesAndDeduplicatesSideEffects() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver",
                "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL", "sa", "");
        var config = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
        config.setDatabaseId("h2");
        for (String resource : List.of("mapper/ReviewMapperProbe.xml")) {
            try (var xml = Resources.getResourceAsStream(resource)) {
                new XMLMapperBuilder(xml, config, resource, config.getSqlFragments()).parse();
            }
        }
        try (var session = new SqlSessionFactoryBuilder().build(config).openSession(false);
             var sql = session.getConnection().createStatement()) {
            sql.execute("CREATE TABLE assignments(id BIGINT PRIMARY KEY, teacher_id BIGINT, deleted BOOLEAN,"
                    + " course_id BIGINT DEFAULT 1, max_score INT DEFAULT 100)");
            sql.execute("CREATE TABLE submissions(id BIGINT PRIMARY KEY, assignment_id BIGINT, student_id BIGINT,"
                    + " submission_count INT, submitted_at TIMESTAMP, status VARCHAR(20))");
            sql.execute("CREATE TABLE enrollments(course_id BIGINT, student_id BIGINT, status VARCHAR(20))");
            sql.execute("CREATE TABLE courses(id BIGINT PRIMARY KEY, teacher_id BIGINT, deleted BOOLEAN)");
            sql.execute("CREATE TABLE users(id BIGINT PRIMARY KEY, deleted BOOLEAN)");
            sql.execute("INSERT INTO courses VALUES(1,7,FALSE)");
            sql.execute("INSERT INTO users SELECT 1000+X,FALSE FROM SYSTEM_RANGE(1,500)");
            sql.execute("INSERT INTO enrollments SELECT 1,1000+X,'active' FROM SYSTEM_RANGE(1,500)");
            sql.execute("CREATE TABLE grades(id BIGINT PRIMARY KEY, assignment_id BIGINT, student_id BIGINT,"
                    + " submission_id BIGINT, deleted BOOLEAN, status VARCHAR(20), updated_at TIMESTAMP,"
                    + " published_at TIMESTAMP, reviewed_submission_count INT, score INT, max_score INT)");
            sql.execute("INSERT INTO assignments(id, teacher_id, deleted) VALUES (10,7,FALSE),(20,8,FALSE),(30,7,TRUE)");
            sql.execute("INSERT INTO grades SELECT X,10,1000+X,2000+X,FALSE,'draft',NULL,NULL,1,75,100"
                    + " FROM SYSTEM_RANGE(1,500)");
            sql.execute("INSERT INTO grades VALUES (501,20,1,2,FALSE,'draft',NULL,NULL,1,75,100),"
                    + "(502,30,1,2,FALSE,'draft',NULL,NULL,1,75,100),(503,10,1,2,TRUE,'draft',NULL,NULL,1,75,100)");
            sql.execute("INSERT INTO submissions SELECT 2000+X,10,1000+X,1,CURRENT_TIMESTAMP,'submitted'"
                    + " FROM SYSTEM_RANGE(1,500)");
            sql.execute("ALTER TABLE grades ADD COLUMN percentage DECIMAL(10,4)");
            sql.execute("ALTER TABLE grades ADD COLUMN grade_level VARCHAR(10)");
            sql.execute("ALTER TABLE grades ADD COLUMN regrade_reason VARCHAR(200)");
            var notices = new ArrayList<Long>();
            var synced = new ArrayList<Long>();
            var checked = new ArrayList<Long>();
            var service = new ReviewServiceProbe(session.getMapper(ReviewMapperProbe.class),
                    recording(AssignmentMapper.class, "selectAssignmentById", checked),
                    recording(SubmissionService.class, "updateSubmissionStatus", synced),
                    recording(NotificationService.class, "sendGradeNotification", notices), null);
            for (var ids : List.of(LongStream.rangeClosed(1, 501).boxed().toList(),
                    List.of(1L, 502L), List.of(1L, 503L), List.of(1L, 504L))) {
                var denied = assertThrows(BusinessException.class, () -> service.batchPublishGrades(ids, 7L));
                assertEquals(ErrorCode.PERMISSION_DENIED.getCode(), denied.getCode());
            }
            sql.execute("UPDATE submissions SET submission_count=2 WHERE id=2002");
            var stale = assertThrows(BusinessException.class, () -> service.batchPublishGrades(List.of(1L, 2L), 7L));
            assertEquals(ErrorCode.GRADE_REVIEW_CHANGED.getCode(), stale.getCode());
            assertThrows(BusinessException.class, () -> service.publishGrade(2L, 7L));
            assertThrows(BusinessException.class, () -> service.publishGrade(2L, 9L, true));
            sql.execute("UPDATE grades SET reviewed_submission_count=2 WHERE id=2");
            assertTrue(notices.isEmpty() && synced.isEmpty() && checked.isEmpty());
            try (var rows = sql.executeQuery("SELECT COUNT(*) FROM grades WHERE status <> 'draft'")) {
                assertTrue(rows.next());
                assertEquals(0, rows.getInt(1));
            }
            sql.execute("INSERT INTO enrollments VALUES(1,1001,'completed')");
            var result = service.batchPublishGrades(List.of(2L, 1L, 2L), 7L);
            assertEquals(2, result.get("successCount"));
            assertEquals(0, result.get("failCount"));
            // The recording service only records the call. Reflect its committed state in SQL.
            sql.execute("UPDATE submissions SET status='graded' WHERE id IN (2001,2002)");
            assertTrue(service.publishGrade(1L, 7L));
            assertEquals(2, service.batchPublishGrades(List.of(1L, 2L), 7L).get("successCount"));
            assertEquals(List.of(1L, 2L), notices);
            assertEquals(List.of(2001L, 2002L), synced);
            assertTrue(checked.isEmpty(), "发布时不应逐条重查作业并回填能力");
            try (var rows = sql.executeQuery("SELECT COUNT(*) FROM grades WHERE status = 'published' AND published_at IS NOT NULL")) {
                assertTrue(rows.next());
                assertEquals(2, rows.getInt(1));
            }
            var request = new GradeRegradeRequest(1001L, 10L, 2001L, 1, "published",
                    BigDecimal.valueOf(75), BigDecimal.valueOf(85), "synthetic");
            service.regrade(1L, 7L, request);
            assertThrows(BusinessException.class, () -> service.regrade(1L, 7L, request));
            sql.execute("UPDATE submissions SET submission_count=2 WHERE id=2001");
            var outdated = new GradeRegradeRequest(1001L, 10L, 2001L, 1, "published",
                    BigDecimal.valueOf(85), BigDecimal.valueOf(95), "late");
            assertThrows(BusinessException.class, () -> service.regrade(1L, 7L, outdated));
            try (var rows = sql.executeQuery("SELECT score, grade_level, status, reviewed_submission_count FROM grades WHERE id=1")) {
                assertTrue(rows.next());
                assertEquals(85, rows.getInt(1));
                assertEquals("B", rows.getString(2));
                assertEquals("published", rows.getString(3));
                assertEquals(1, rows.getInt(4));
            }
            assertEquals(List.of(1L, 2L), notices);
            assertEquals(List.of(2001L, 2002L), synced);
            session.rollback();
        }
    }

    @Test
    void regradingPublishedWorkLocksTheReviewAndOnlyWritesScoringFields() {
        var events = new ArrayList<String>();
        var request = new GradeRegradeRequest(7L, 11L, 101L, 2, "published",
                BigDecimal.TEN, BigDecimal.valueOf(85), "synthetic review");
        var mapper = (ReviewMapperProbe) Proxy.newProxyInstance(ReviewMapperProbe.class.getClassLoader(),
                new Class<?>[]{ReviewMapperProbe.class}, (proxy, method, args) -> {
                    events.add(method.getName());
                    return switch (method.getName()) {
                        case "lockReviewMaxScore" -> {
                            assertArrayEquals(new Object[]{9L, 7L, 11L, 101L, 2}, args);
                            yield BigDecimal.valueOf(100);
                        }
                        case "regradeReviewed" -> {
                            Grade grade = (Grade) args[0];
                            assertEquals(1L, grade.getId().longValue());
                            assertEquals(2, grade.getReviewedSubmissionCount().intValue());
                            assertEquals("published", grade.getStatus());
                            assertEquals(BigDecimal.TEN, args[1]);
                            assertEquals(request.newScore(), grade.getScore());
                            assertEquals(0, BigDecimal.valueOf(85).compareTo(grade.getPercentage()));
                            assertEquals("B", grade.getGradeLevel());
                            assertEquals(request.reason(), grade.getRegradeReason());
                            yield events.size() == 2 ? 1 : 0;
                        }
                        default -> throw new AssertionError(method.getName());
                    };
                });
        var service = new ReviewServiceProbe(mapper, null, null, null, null);
        service.regrade(1L, 9L, request);
        var stale = assertThrows(BusinessException.class, () -> service.regrade(1L, 9L, request));
        assertEquals(ErrorCode.GRADE_REVIEW_CHANGED.getCode(), stale.getCode());
        assertEquals(List.of("lockReviewMaxScore", "regradeReviewed", "lockReviewMaxScore", "regradeReviewed"), events);
    }

    @Test
    void rejectsInvalidRegradesBeforeWriting() {
        var mapper = (ReviewMapperProbe) Proxy.newProxyInstance(ReviewMapperProbe.class.getClassLoader(),
                new Class<?>[]{ReviewMapperProbe.class}, (proxy, method, args) -> {
                    assertEquals("lockReviewMaxScore", method.getName());
                    return Long.valueOf(9).equals(args[0]) ? BigDecimal.valueOf(100) : null;
                });
        var service = new ReviewServiceProbe(mapper, null, null, null, null);
        for (String score : List.of("-1", "100.01", "12.345")) {
            var request = new GradeRegradeRequest(7L, 11L, 101L, 2, "draft",
                    BigDecimal.TEN, new BigDecimal(score), null);
            var ex = assertThrows(BusinessException.class, () -> service.regrade(1L, 9L, request));
            assertEquals(ErrorCode.INVALID_PARAMETER.getCode(), ex.getCode());
        }
        var missingVersion = new GradeRegradeRequest(7L, 11L, 101L, null, "published",
                BigDecimal.TEN, BigDecimal.ONE, null);
        assertThrows(BusinessException.class, () -> service.regrade(1L, 9L, missingVersion));
        var request = new GradeRegradeRequest(7L, 11L, 101L, 2, "published",
                BigDecimal.TEN, BigDecimal.ONE, null);
        assertThrows(BusinessException.class, () -> service.regrade(1L, null, request));
        assertThrows(BusinessException.class, () -> service.regrade(1L, 8L, request));
    }
}
