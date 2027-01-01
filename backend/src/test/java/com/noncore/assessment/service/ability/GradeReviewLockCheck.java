package com.noncore.assessment.service.ability;

import com.noncore.assessment.entity.Grade;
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

import java.lang.reflect.Proxy;
import java.math.BigDecimal;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

/** Two overlapping Spring transactions on ProfileMapperTest's disposable MySQL database. */
final class GradeReviewLockCheck {
    static void verify(JdbcTemplate sql, SqlSessionFactory factory) {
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
        assertAll(() -> overlap(sql, sessions, TransactionDefinition.ISOLATION_READ_COMMITTED),
                () -> overlap(sql, sessions, TransactionDefinition.ISOLATION_REPEATABLE_READ));
    }

    private static void overlap(JdbcTemplate sql, SqlSessionTemplate sessions, int isolation) {
        sql.update("UPDATE grades SET status='draft',published_at=NULL WHERE id=4");
        sql.update("UPDATE submissions SET status='submitted' WHERE id=4");
        var notices = new ArrayList<Long>();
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
        var service = new GradeServiceImpl(sessions.getMapper(GradeMapper.class), null, sync, notify, null,
                sessions.getMapper(GradePublicationMapper.class));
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
