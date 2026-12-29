package com.noncore.assessment.service;

import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.dto.request.GradeRegradeRequest;
import com.noncore.assessment.dto.request.GradeReviewRequest;
import org.junit.jupiter.api.Test;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import javax.sql.DataSource;
import java.lang.reflect.Proxy;
import java.math.BigDecimal;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;



import static org.junit.jupiter.api.Assertions.*;

/** Run -Dtest=ReviewGradeIsolationMysqlIT alone on a disposable loopback MySQL 8 instance. */
class ReviewGradeIsolationMysqlIT {
    @Test void permissionsRollbackAndReportIsolation() throws Exception {
        try (var context = new AnnotationConfigApplicationContext(CourseWeightsMysqlIT.Config.class)) {
            var ds = context.getBean(DataSource.class);
            var sql = new JdbcTemplate(ds);
            var tx = new TransactionTemplate(context.getBean(DataSourceTransactionManager.class));
            var factory = new SqlSessionFactoryBean();
            factory.setDataSource(ds);
            factory.setMapperLocations(new ClassPathResource("mapper/ReviewMapperProbe.xml"));
            var sessions = new SqlSessionTemplate(factory.getObject());
            sql.execute("CREATE TABLE courses(id BIGINT PRIMARY KEY, teacher_id BIGINT, deleted BOOLEAN)");
            sql.execute("CREATE TABLE users(id BIGINT PRIMARY KEY, deleted BOOLEAN)");
            sql.execute("CREATE TABLE assignments(id BIGINT PRIMARY KEY, course_id BIGINT, teacher_id BIGINT,"
                    + " max_score INT, deleted BOOLEAN)");
            sql.execute("CREATE TABLE enrollments(course_id BIGINT, student_id BIGINT, status VARCHAR(20))");
            sql.execute("CREATE TABLE submissions(id BIGINT PRIMARY KEY, assignment_id BIGINT, student_id BIGINT,"
                    + " submission_count INT, submitted_at DATETIME, status VARCHAR(20))");
            sql.execute("""
                    CREATE TABLE grades(id BIGINT PRIMARY KEY, student_id BIGINT, assignment_id BIGINT,
                        submission_id BIGINT, grader_id BIGINT, score DECIMAL(5,2), max_score DECIMAL(5,2),
                        percentage DECIMAL(6,2), grade_level VARCHAR(4), feedback TEXT, status VARCHAR(20),
                        strengths TEXT, improvements TEXT, allow_resubmit BOOLEAN, resubmit_until DATETIME,
                        rubric_json JSON, regrade_reason TEXT, created_at DATETIME, updated_at DATETIME,
                        published_at DATETIME, deleted BOOLEAN DEFAULT FALSE, reviewed_submission_count INT DEFAULT 1)
                    """);
            sql.update("INSERT INTO courses VALUES (1,7,0),(2,8,0)");
            sql.update("INSERT INTO users VALUES (11,0),(12,0)");
            sql.update("INSERT INTO assignments VALUES (21,1,7,100,0),(22,2,8,100,0)");
            sql.update("INSERT INTO enrollments VALUES (1,11,'active'),(1,11,'active'),(1,12,'active'),(2,12,'active')");
            sql.update("INSERT INTO submissions VALUES (31,21,11,1,'2026-01-01','submitted'),"
                    + "(32,21,12,1,'2026-01-01','submitted'),(33,22,12,1,'2026-01-01','submitted')");
            sql.update("INSERT INTO grades(id,student_id,assignment_id,submission_id,score,max_score,status,updated_at)"
                    + " VALUES (1,11,21,31,75,100,'draft','2026-01-02'),(2,12,21,32,80,100,'draft','2026-01-02'),"
                    + "(3,12,22,33,85,100,'draft','2026-01-02')");
            var notices = java.util.Collections.synchronizedList(new ArrayList<Long>());
            var fail = new AtomicBoolean(true);
            var sync = (SubmissionService) Proxy.newProxyInstance(getClass().getClassLoader(),
                    new Class<?>[]{SubmissionService.class}, (p, method, args) -> {
                        assertEquals("updateSubmissionStatus", method.getName());
                        if (fail.get() && Long.valueOf(32).equals(args[0])) throw new IllegalStateException("sync");
                        assertEquals(1, sql.update("UPDATE submissions SET status=? WHERE id=?", args[1], args[0]));
                        return null;
                    });
            var notify = (NotificationService) Proxy.newProxyInstance(getClass().getClassLoader(),
                    new Class<?>[]{NotificationService.class}, (p, method, args) -> {
                        assertEquals("sendGradeNotification", method.getName());
                        notices.add((Long) args[0]);
                        return null;
                    });
            var service = new ReviewServiceProbe(sessions.getMapper(ReviewMapperProbe.class), null, sync, notify, null);
            var batch = List.of(2L, 1L, 2L);
            // The last ID is missing in the second chunk. No updates or notices from the first chunk.
            sql.update("INSERT INTO assignments VALUES (23,1,7,100,0)");
            sql.update("INSERT INTO grades(id,student_id,assignment_id,score,max_score,status,updated_at,reviewed_submission_count)"
                    + " WITH RECURSIVE seq(n) AS (SELECT 100 UNION ALL SELECT n+1 FROM seq WHERE n<599)"
                    + " SELECT n,11,23,75,100,'draft','2026-01-02',0 FROM seq");
            var oversized = java.util.stream.LongStream.rangeClosed(100, 600).boxed().toList();
            assertThrows(BusinessException.class, () -> tx.execute(t -> service.batchPublishGrades(oversized, 7L)));
            assertEquals(500, sql.queryForObject("SELECT COUNT(*) FROM grades WHERE id>=100 AND status='draft'", Integer.class));
            assertTrue(notices.isEmpty());
            assertEquals(500, sql.update("DELETE FROM grades WHERE id>=100"));
            assertThrows(BusinessException.class, () -> tx.execute(t -> service.batchPublishGrades(List.of(1L, 3L), 7L)));
            assertThrows(BusinessException.class, () -> tx.execute(t -> service.batchPublishGrades(batch, 8L)));
            sql.update("UPDATE submissions SET submitted_at='2026-01-03',submission_count=2 WHERE id=32");
            assertThrows(BusinessException.class, () -> tx.execute(t -> service.batchPublishGrades(batch, 7L)));
            sql.update("UPDATE submissions SET submitted_at='2026-01-01',submission_count=1 WHERE id=32");
            assertThrows(IllegalStateException.class, () -> tx.execute(t -> service.batchPublishGrades(batch, 7L)));
            assertTrue(notices.isEmpty());
            assertEquals(3, sql.queryForObject("SELECT COUNT(*) FROM grades WHERE status='draft'", Integer.class));
            assertEquals(3, sql.queryForObject("SELECT COUNT(*) FROM submissions WHERE status='submitted'", Integer.class));
            fail.set(false);
            tx.executeWithoutResult(t -> {
                assertEquals(2, service.batchPublishGrades(batch, 7L).get("successCount"));
                for (String table : List.of("grades", "assignments", "submissions")) {
                    var error = assertThrows(SQLException.class, () -> {
                        try (var connection = ds.getConnection(); var lock = connection.createStatement()) {
                            lock.executeQuery("SELECT id FROM " + table + " ORDER BY id LIMIT 1 FOR UPDATE NOWAIT");
                        }
                    });
                    assertEquals(3572, error.getErrorCode());
                }
            });
            assertEquals(2, tx.execute(t -> service.batchPublishGrades(batch, 7L)).get("successCount"));
            assertEquals(List.of(1L, 2L), notices);
            assertEquals(2, sql.queryForObject("SELECT COUNT(*) FROM submissions WHERE status='graded'", Integer.class));
            tx.executeWithoutResult(t -> service.regrade(1L, 7L, new GradeRegradeRequest(
                    11L, 21L, 31L, 1, "published", BigDecimal.valueOf(75), BigDecimal.valueOf(91), "synthetic")));
            assertEquals(91, sql.queryForObject("SELECT score FROM grades WHERE id=1 AND status='published'", Integer.class));
            assertEquals("draft", sql.queryForObject("SELECT status FROM grades WHERE id=3", String.class));
            // A single request must recheck ownership and submission freshness while holding the lock.
            assertThrows(BusinessException.class, () -> tx.execute(t -> service.publishGrade(3L, 7L, false)));
            assertThrows(BusinessException.class, () -> tx.execute(t -> service.publishGrade(3L, null, true)));
            sql.update("UPDATE submissions SET submitted_at='2026-01-03',submission_count=2 WHERE id=33");
            assertThrows(BusinessException.class, () -> tx.execute(t -> service.publishGrade(3L, 8L, false)));
            assertThrows(BusinessException.class, () -> tx.execute(t -> service.publishGrade(3L, 9L, true)));
            sql.update("UPDATE grades SET updated_at='2026-01-04' WHERE id=3");
            sql.update("UPDATE submissions SET status='returned' WHERE id=33");
            assertThrows(BusinessException.class, () -> tx.execute(t -> service.publishGrade(3L, 8L, false)));
            assertEquals("draft", sql.queryForObject("SELECT status FROM grades WHERE id=3", String.class));
            assertEquals(List.of(1L, 2L), notices);
            var invalidated = new GradeReviewRequest(12L, 22L, 33L, 2, BigDecimal.valueOf(86), BigDecimal.valueOf(100),
                    "returned", null, null, false, "published", true);
            assertThrows(BusinessException.class, () -> tx.execute(t -> service.reviewGrade(invalidated, 8L)));
            sql.update("UPDATE submissions SET status='submitted' WHERE id=33");

            // Same ID and second, even after an edit. Only a fresh review may bind the new version.
            sql.update("UPDATE grades SET updated_at='2026-01-03' WHERE id=3");
            assertThrows(BusinessException.class, () -> tx.execute(t -> service.publishGrade(3L, 8L, false)));
            assertThrows(BusinessException.class, () -> tx.execute(t -> service.publishGrade(3L, 9L, true)));
            assertThrows(BusinessException.class, () -> tx.execute(t -> service.batchPublishGrades(List.of(3L), 8L)));
            var old = new GradeReviewRequest(12L, 22L, 33L, 1, BigDecimal.valueOf(86), BigDecimal.valueOf(100),
                    "stale", null, null, false, "draft", false);
            assertThrows(BusinessException.class, () -> tx.execute(t -> service.reviewGrade(old, 8L)));
            sql.update("UPDATE grades SET strengths='old', improvements='old', feedback='old', "
                    + "rubric_json=JSON_OBJECT('old',1), regrade_reason='revise', resubmit_until='2026-02-01' WHERE id=3");
            var fresh = new GradeReviewRequest(12L, 22L, 33L, 2, BigDecimal.valueOf(86), BigDecimal.valueOf(100),
                    "new", null, null, false, "draft", false);
            assertThrows(BusinessException.class, () -> tx.execute(t -> service.reviewGrade(fresh, 7L)));
            tx.executeWithoutResult(t -> assertEquals(3L, service.reviewGrade(fresh, 8L).getId()));
            assertEquals(1, sql.queryForObject("SELECT COUNT(*) FROM grades WHERE id=3 AND reviewed_submission_count=2"
                    + " AND status='draft' AND score=86 AND feedback='new' AND strengths IS NULL AND improvements IS NULL"
                    + " AND rubric_json IS NULL AND regrade_reason IS NULL AND resubmit_until IS NULL AND published_at IS NULL",
                    Integer.class));
            assertEquals(List.of(1L, 2L), notices);

            var start = new CountDownLatch(1);
            var ready = new CountDownLatch(8);
            var pool = Executors.newFixedThreadPool(8);
            try {
                var results = new ArrayList<Future<Boolean>>();
                for (int i = 0; i < 8; i++) {
                    boolean single = i % 2 == 0;
                    results.add(pool.submit(() -> {
                        ready.countDown();
                        assertTrue(start.await(10, TimeUnit.SECONDS));
                        return tx.execute(t -> single ? service.publishGrade(3L, 8L, false)
                                : Integer.valueOf(1).equals(service.batchPublishGrades(List.of(3L), 8L).get("successCount")));
                    }));
                }
                assertTrue(ready.await(10, TimeUnit.SECONDS));
                start.countDown();
                for (var result : results) assertTrue(result.get(30, TimeUnit.SECONDS));
            } finally {
                start.countDown();
                pool.shutdownNow();
                assertTrue(pool.awaitTermination(15, TimeUnit.SECONDS));
            }
            assertEquals(List.of(1L, 2L, 3L), notices);
            var stamp = sql.queryForObject("SELECT published_at FROM grades WHERE id=3", java.sql.Timestamp.class);
            assertNotNull(stamp);
            sql.update("UPDATE grades SET published_at='2026-01-05' WHERE id=3");
            tx.executeWithoutResult(t -> {
                assertTrue(service.publishGrade(3L, 9L, true));
                var error = assertThrows(SQLException.class, () -> {
                    try (var connection = ds.getConnection(); var lock = connection.createStatement()) {
                        lock.executeQuery("SELECT id FROM submissions WHERE id=33 FOR UPDATE NOWAIT");
                    }
                });
                assertEquals(3572, error.getErrorCode());
            });
            assertEquals(java.sql.Timestamp.valueOf("2026-01-05 00:00:00"),
                    sql.queryForObject("SELECT published_at FROM grades WHERE id=3", java.sql.Timestamp.class));
            assertEquals(List.of(1L, 2L, 3L), notices);
        }
    }
}
