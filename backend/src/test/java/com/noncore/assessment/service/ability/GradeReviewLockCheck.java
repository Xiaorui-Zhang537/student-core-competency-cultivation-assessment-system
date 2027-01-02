package com.noncore.assessment.service.ability;

import com.noncore.assessment.entity.Grade;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.exception.ErrorCode;
import com.noncore.assessment.mapper.GradeMapper;
import com.noncore.assessment.mapper.GradePublicationMapper;
import com.noncore.assessment.service.NotificationService;
import com.noncore.assessment.service.SubmissionService;
import com.noncore.assessment.service.impl.GradeServiceImpl;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.SqlSessionFactory;
import org.mybatis.spring.SqlSessionTemplate;
import org.mybatis.spring.transaction.SpringManagedTransactionFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.math.BigDecimal;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.junit.jupiter.api.Assertions.*;

/** Two overlapping Spring transactions on ProfileMapperTest's disposable MySQL database. */
final class GradeReviewLockCheck {
    private static SqlSessionTemplate fixture(JdbcTemplate sql, SqlSessionFactory factory) {
        var db = sql.getDataSource();
        factory.getConfiguration().setEnvironment(new Environment("review-locks",
                new SpringManagedTransactionFactory(), db));
        var sessions = new SqlSessionTemplate(factory);
        for (String table : List.of("courses", "assignments", "users", "submissions")) {
            sql.execute("ALTER TABLE " + table + " ADD PRIMARY KEY(id)");
        }
        sql.execute("CREATE UNIQUE INDEX enrolled ON enrollments(student_id,course_id)");
        sql.execute("CREATE UNIQUE INDEX submitted ON submissions(assignment_id,student_id)");
        sql.execute("ALTER TABLE grades MODIFY id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,"
                + " ADD INDEX idx_grade_student_assignment(student_id,assignment_id)");
        sql.update("INSERT INTO users(id,role,deleted) VALUES (12,'student',0),(14,'student',0)");
        sql.update("INSERT INTO enrollments(student_id,course_id,status) VALUES (14,7,'active')");
        sql.update("UPDATE submissions SET submitted_at=NOW() WHERE id=1");
        sql.update("INSERT INTO submissions(id,student_id,assignment_id,status,submitted_at,submission_count)"
                + " VALUES (4,12,1,'submitted',NOW(),1)");
        sql.update("INSERT INTO grades(id,student_id,assignment_id,submission_id,score,max_score,deleted,status,"
                + "reviewed_submission_count) VALUES (4,12,1,4,8,10,0,'draft',1)");
        return sessions;
    }

    static void verifyOrder() {
        var calls = new ArrayList<String>();
        var mapper = (GradePublicationMapper) Proxy.newProxyInstance(GradePublicationMapper.class.getClassLoader(),
                new Class<?>[]{GradePublicationMapper.class}, (proxy, method, args) -> {
                    switch (method.getName()) {
                        case "findGradeId" -> {
                            calls.add(method.getName() + ":" + args[0] + "/" + args[1]);
                            return args[1];
                        }
                        case "lockReviewMaxScore" -> {
                            var grade = (Grade) args[0];
                            assertEquals(9L, grade.getGraderId());
                            assertEquals(false, args[1]);
                            calls.add("scope:" + grade.getStudentId());
                            return BigDecimal.TEN;
                        }
                        case "lockReviewGrade" -> {
                            var student = (Long) args[0];
                            var assignment = (Long) args[1];
                            calls.add("lockReviewGrade:" + student + "/" + assignment);
                            var current = Grade.builder().id(assignment).studentId(student).assignmentId(assignment)
                                    .submissionId(student == 12L ? 4L : assignment).status("draft").build();
                            current.setSubmissionCount(1);
                            return current;
                        }
                        case "replaceReview" -> {
                            var grade = (Grade) args[0];
                            assertEquals("draft", grade.getStatus());
                            calls.add("write:" + grade.getStudentId() + "/" + grade.getAssignmentId());
                            return 1;
                        }
                        default -> throw new AssertionError(method.getName());
                    }
                });
        var service = new GradeServiceImpl(null, null, null, null, null, mapper);
        var a = draft(11, 1, 1, 7);
        var b = draft(11, 2, 2, 8);
        var c = draft(12, 1, 4, 9);
        var duplicate = draft(12, 1, 4, 6);
        var failure = assertThrows(BusinessException.class,
                () -> service.batchGrading(List.of(c, b, a, duplicate), 9L, false));
        assertEquals(ErrorCode.INVALID_PARAMETER.getCode(), failure.getCode());
        assertTrue(calls.isEmpty());
        service.batchGrading(List.of(c, b, a), 9L, false);
        assertEquals(List.of("findGradeId:11/1", "lockReviewGrade:11/1", "findGradeId:11/2", "lockReviewGrade:11/2",
                "scope:11", "write:11/1", "scope:11", "write:11/2",
                "findGradeId:12/1", "lockReviewGrade:12/1", "scope:12", "write:12/1"), calls);
    }

    static void sharedGrade(JdbcTemplate sql, SqlSessionFactory factory) {
        var sessions = fixture(sql, factory);
        sql.update("UPDATE submissions SET submitted_at=NOW() WHERE id=2");
        assertAll(() -> sharedGrade(sql, sessions, TransactionDefinition.ISOLATION_READ_COMMITTED),
                () -> sharedGrade(sql, sessions, TransactionDefinition.ISOLATION_REPEATABLE_READ));
    }

    private static void sharedGrade(JdbcTemplate sql, SqlSessionTemplate sessions, int isolation) throws Exception {
        sql.update("UPDATE grades SET score=0, status='draft', published_at=NULL WHERE id IN (1,2)");
        var tx = new TransactionTemplate(new DataSourceTransactionManager(sql.getDataSource()));
        tx.setIsolationLevel(isolation);
        tx.setTimeout(20);
        var delegate = sessions.getMapper(GradePublicationMapper.class);
        var grades = sessions.getMapper(GradeMapper.class);
        var secondHeld = new CountDownLatch(1);
        var secondRequested = new CountDownLatch(1);
        var intercept = (GradePublicationMapper) Proxy.newProxyInstance(GradePublicationMapper.class.getClassLoader(),
                new Class<?>[]{GradePublicationMapper.class}, (proxy, method, args) -> {
                    if (method.getName().equals("lockReviewGrade") && Long.valueOf(2).equals(args[1])) {
                        secondRequested.countDown();
                    }
                    try {
                        return method.invoke(delegate, args);
                    } catch (InvocationTargetException e) {
                        throw e.getCause();
                    }
                });
        var batch = new GradeServiceImpl(grades, null, null, null, null, intercept);
        var single = new GradeServiceImpl(grades, null, null, null, null, delegate);
        var pool = Executors.newSingleThreadExecutor();
        try {
            // Pause the single reviewer holding grade 2 until the batch requests that same row.
            var other = pool.submit(() -> tx.execute(t -> {
                assertEquals(2L, delegate.lockGradeId(11L, 2L));
                secondHeld.countDown();
                try {
                    assertTrue(secondRequested.await(10, TimeUnit.SECONDS));
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new AssertionError(e);
                }
                return single.batchGrading(List.of(draft(11, 2, 2, 8)), 9L, false);
            }));
            assertTrue(secondHeld.await(10, TimeUnit.SECONDS));
            var stale = draft(11, 2, 2, 9);
            stale.setSubmissionCount(2);
            var failure = assertThrows(BusinessException.class, () -> tx.execute(t ->
                    batch.batchGrading(List.of(stale, draft(11, 1, 1, 7)), 9L, false)));
            assertEquals(ErrorCode.GRADE_REVIEW_CHANGED.getCode(), failure.getCode());
            assertEquals(1, other.get(30, TimeUnit.SECONDS).get("successCount"));
        } finally {
            pool.shutdownNow();
            assertTrue(pool.awaitTermination(30, TimeUnit.SECONDS));
        }
        String scores = "SELECT score FROM grades WHERE id IN (1,2) ORDER BY id";
        assertEquals(List.of(0, 8), sql.queryForList(scores, Integer.class));
        tx.execute(t -> batch.batchGrading(List.of(draft(11, 2, 2, 9), draft(11, 1, 1, 7)), 9L, false));
        assertEquals(List.of(7, 9), sql.queryForList(scores, Integer.class));
        System.out.println("PASS shared grade, stale rollback and retry, isolation=" + isolation);
    }

    static void crossedBatches(JdbcTemplate sql, SqlSessionFactory factory) {
        var sessions = fixture(sql, factory);
        sql.update("UPDATE submissions SET submitted_at=NOW() WHERE id=2");
        sql.update("INSERT INTO submissions(id,student_id,assignment_id,status,submitted_at,submission_count)"
                + " VALUES (5,12,2,'submitted',NOW(),1)");
        sql.update("INSERT INTO grades(id,student_id,assignment_id,submission_id,score,max_score,deleted,status,"
                + "reviewed_submission_count) VALUES (5,12,2,5,8,10,0,'draft',1)");
        assertAll(() -> cross(sql, sessions, TransactionDefinition.ISOLATION_READ_COMMITTED),
                () -> cross(sql, sessions, TransactionDefinition.ISOLATION_REPEATABLE_READ));
    }

    private static Grade draft(long student, long assignment, long submission, int score) {
        var row = Grade.builder().studentId(student).assignmentId(assignment).submissionId(submission)
                .score(BigDecimal.valueOf(score)).status("draft").build();
        row.setSubmissionCount(1);
        return row;
    }

    private static void cross(JdbcTemplate sql, SqlSessionTemplate sessions, int isolation) throws Exception {
        sql.update("UPDATE grades SET score=0, status='draft', published_at=NULL WHERE assignment_id IN (1,2)");
        var tx = new TransactionTemplate(new DataSourceTransactionManager(sql.getDataSource()));
        tx.setIsolationLevel(isolation);
        tx.setTimeout(20);
        var start = new CyclicBarrier(2);
        var targets = ConcurrentHashMap.<Long>newKeySet();
        var pool = Executors.newFixedThreadPool(2);
        try {
            // The two batches share students, but never edit the same grade.
            var left = pool.submit(() -> runBatch(tx, sessions, start, targets,
                    List.of(draft(12, 2, 5, 7), draft(11, 1, 1, 7))));
            var right = pool.submit(() -> runBatch(tx, sessions, start, targets,
                    List.of(draft(12, 1, 4, 8), draft(11, 2, 2, 8))));
            assertAll(() -> assertEquals(2, left.get(30, TimeUnit.SECONDS)),
                    () -> assertEquals(2, right.get(30, TimeUnit.SECONDS)));
        } finally {
            pool.shutdownNow();
            assertTrue(pool.awaitTermination(30, TimeUnit.SECONDS));
        }
        assertEquals(Set.of(11L), targets);
        String scores = "SELECT score FROM grades WHERE assignment_id IN (1,2) ORDER BY id";
        assertEquals(List.of(7, 8, 8, 7), sql.queryForList(scores, Integer.class));

        // A stale second item must roll back the first edit.
        var service = new GradeServiceImpl(sessions.getMapper(GradeMapper.class), null, null, null, null,
                sessions.getMapper(GradePublicationMapper.class));
        var stale = draft(12, 2, 5, 9);
        stale.setSubmissionCount(2);
        var failure = assertThrows(BusinessException.class, () -> tx.execute(t ->
                service.batchGrading(List.of(stale, draft(11, 1, 1, 9)), 9L, false)));
        assertEquals(ErrorCode.GRADE_REVIEW_CHANGED.getCode(), failure.getCode());
        assertEquals(List.of(7, 8, 8, 7), sql.queryForList(scores, Integer.class));
        System.out.println("PASS crossed batches and stale rollback, isolation=" + isolation);
    }

    private static int runBatch(TransactionTemplate tx, SqlSessionTemplate sessions, CyclicBarrier start,
                                Set<Long> targets, List<Grade> rows) {
        var first = new AtomicBoolean(true);
        var delegate = sessions.getMapper(GradePublicationMapper.class);
        var mapper = (GradePublicationMapper) Proxy.newProxyInstance(GradePublicationMapper.class.getClassLoader(),
                new Class<?>[]{GradePublicationMapper.class}, (proxy, method, args) -> {
                    boolean sync = method.getName().equals("lockReviewMaxScore") && first.getAndSet(false);
                    if (sync) {
                        targets.add(((Grade) args[0]).getStudentId());
                        start.await(10, TimeUnit.SECONDS);
                    }
                    try {
                        Object result = method.invoke(delegate, args);
                        // Only distinct first locks can both be held before proceeding to the second.
                        if (sync && targets.size() == 2) start.await(10, TimeUnit.SECONDS);
                        return result;
                    } catch (InvocationTargetException e) {
                        throw e.getCause();
                    }
                });
        var service = new GradeServiceImpl(sessions.getMapper(GradeMapper.class), null, null, null, null, mapper);
        return tx.execute(t -> (Integer) service.batchGrading(rows, 9L, false).get("successCount"));
    }

    static void publicationConflict(JdbcTemplate sql, SqlSessionFactory factory) {
        var sessions = fixture(sql, factory);
        // Grade 4 belongs to student 12, grade 5 to student 11. Publication and review
        // therefore start at opposite ends of the same two rows.
        sql.update("UPDATE grades SET id=5, reviewed_submission_count=1 WHERE id=1");
        assertAll(() -> conflict(sql, sessions, TransactionDefinition.ISOLATION_READ_COMMITTED),
                () -> conflict(sql, sessions, TransactionDefinition.ISOLATION_REPEATABLE_READ));
    }

    private static void conflict(JdbcTemplate sql, SqlSessionTemplate sessions, int isolation) throws Exception {
        sql.update("UPDATE grades SET score=0, status='draft', published_at=NULL WHERE id IN (4,5)");
        sql.update("UPDATE submissions SET status='submitted' WHERE id IN (1,4)");
        var tx = new TransactionTemplate(new DataSourceTransactionManager(sql.getDataSource()));
        tx.setIsolationLevel(isolation);
        tx.setTimeout(20);
        var notices = new ArrayList<Long>();
        var service = publishingService(sql, sessions, notices);
        var locks = sessions.getMapper(GradePublicationMapper.class);
        var start = new CyclicBarrier(2);
        var pool = Executors.newSingleThreadExecutor();
        try {
            var review = pool.submit(() -> tx.execute(t -> {
                assertEquals(5L, locks.lockGradeId(11L, 1L));
                rendezvous(start);
                return service.batchGrading(List.of(draft(11, 1, 1, 7), draft(12, 1, 4, 8)), 9L, false);
            }));
            assertAll(() -> {
                var busy = assertThrows(BusinessException.class, () -> tx.execute(t -> {
                    // Model the first row already read by the publisher before the next lock.
                    assertEquals(4L, locks.lockGradeId(12L, 1L));
                    rendezvous(start);
                    return service.batchPublishGrades(List.of(4L, 5L), 9L);
                }));
                assertEquals(ErrorCode.GRADE_PUBLICATION_BUSY.getCode(), busy.getCode());
            }, () -> assertEquals(2, review.get(30, TimeUnit.SECONDS).get("successCount")));
        } finally {
            pool.shutdownNow();
            assertTrue(pool.awaitTermination(30, TimeUnit.SECONDS));
        }
        assertTrue(notices.isEmpty());
        assertEquals(List.of(8, 7), sql.queryForList(
                "SELECT score FROM grades WHERE id IN (4,5) AND status='draft' ORDER BY id", Integer.class));
        assertEquals(2, sql.queryForObject(
                "SELECT COUNT(*) FROM submissions WHERE id IN (1,4) AND status='submitted'", Integer.class));
        assertEquals(2, tx.execute(t -> service.batchPublishGrades(List.of(5L, 4L), 9L)).get("successCount"));
        assertEquals(List.of(4L, 5L), notices);
        assertEquals(2, sql.queryForObject(
                "SELECT COUNT(*) FROM grades WHERE id IN (4,5) AND status='published'", Integer.class));
        System.out.println("PASS publication conflict, no partial writes, retry, isolation=" + isolation);
    }

    private static void rendezvous(CyclicBarrier start) {
        try {
            start.await(10, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new AssertionError(e);
        } catch (java.util.concurrent.BrokenBarrierException | java.util.concurrent.TimeoutException e) {
            throw new AssertionError(e);
        }
    }

    static void verify(JdbcTemplate sql, SqlSessionFactory factory) {
        var sessions = fixture(sql, factory);
        assertAll(() -> overlap(sql, sessions, TransactionDefinition.ISOLATION_READ_COMMITTED),
                () -> overlap(sql, sessions, TransactionDefinition.ISOLATION_REPEATABLE_READ));
    }

    private static GradeServiceImpl publishingService(JdbcTemplate sql, SqlSessionTemplate sessions,
                                                      List<Long> notices) {
        var sync = (SubmissionService) Proxy.newProxyInstance(SubmissionService.class.getClassLoader(),
                new Class<?>[]{SubmissionService.class}, (proxy, method, args) -> {
                    assertEquals("updateSubmissionStatus", method.getName());
                    assertEquals(1, sql.update("UPDATE submissions SET status=? WHERE id=?", args[1], args[0]));
                    return null;
                });
        var notify = (NotificationService) Proxy.newProxyInstance(NotificationService.class.getClassLoader(),
                new Class<?>[]{NotificationService.class}, (proxy, method, args) -> {
                    assertEquals("sendGradeNotification", method.getName());
                    notices.add((Long) args[0]);
                    return null;
                });
        return new GradeServiceImpl(sessions.getMapper(GradeMapper.class), null, sync, notify, null,
                sessions.getMapper(GradePublicationMapper.class));
    }

    private static void overlap(JdbcTemplate sql, SqlSessionTemplate sessions, int isolation) {
        sql.update("UPDATE grades SET status='draft',published_at=NULL WHERE id IN (1,4)");
        sql.update("UPDATE submissions SET status='submitted' WHERE id=4");
        var notices = new ArrayList<Long>();
        var service = publishingService(sql, sessions, notices);
        var tx = new TransactionTemplate(new DataSourceTransactionManager(sql.getDataSource()));
        tx.setIsolationLevel(isolation);
        tx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        tx.executeWithoutResult(outer -> {
            var edit = Grade.builder().studentId(11L).assignmentId(1L).submissionId(1L)
                    .score(BigDecimal.TEN).status("draft").build();
            var first = Grade.builder().studentId(14L).assignmentId(1L).score(BigDecimal.ONE).status("draft").build();
            assertEquals(2, service.batchGrading(List.of(first, edit), 9L, false).get("successCount"));
            assertEquals(10, sql.queryForObject("SELECT score FROM grades WHERE id=1", Integer.class));
            assertEquals(1, sql.queryForObject("SELECT COUNT(*) FROM grades WHERE student_id=14", Integer.class));
            // A separate connection must not change ownership, eligibility, or the reviewed version.
            for (String target : List.of("courses WHERE id=7", "assignments WHERE id=1", "users WHERE id=14",
                    "enrollments WHERE course_id=7 AND student_id=11", "submissions WHERE id=1", "grades WHERE id=1")) {
                var conflict = assertThrows(SQLException.class, () -> {
                    try (var other = sql.getDataSource().getConnection(); var stmt = other.createStatement()) {
                        stmt.executeQuery("SELECT 1 FROM " + target + " FOR UPDATE NOWAIT");
                    }
                }, target);
                assertEquals(3572, conflict.getErrorCode(), target);
            }
            tx.executeWithoutResult(inner -> {
                sql.execute("SET SESSION innodb_lock_wait_timeout=2");
                assertEquals(1, service.batchPublishGrades(List.of(4L), 9L).get("successCount"));
            });
            outer.setRollbackOnly();
        });
        assertEquals(0, sql.queryForObject("SELECT score FROM grades WHERE id=1", Integer.class));
        assertEquals(0, sql.queryForObject("SELECT COUNT(*) FROM grades WHERE student_id=14", Integer.class));
        assertEquals("published", sql.queryForObject("SELECT status FROM grades WHERE id=4", String.class));
        assertEquals("graded", sql.queryForObject("SELECT status FROM submissions WHERE id=4", String.class));
        assertEquals(List.of(4L), notices);
        System.out.println("PASS independent publication and review rollback, isolation=" + isolation);
    }
}
