package com.noncore.assessment.service.ability;

import com.noncore.assessment.entity.Grade;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.exception.ErrorCode;
import com.noncore.assessment.mapper.GradeMapper;
import com.noncore.assessment.mapper.GradePublicationMapper;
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
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;

/** Runs only on ProfileMapperTest's disposable MySQL schema. */
final class GradeCreationRaceCheck {
    static void verify(JdbcTemplate sql, SqlSessionFactory factory) throws Exception {
        var db = sql.getDataSource();
        factory.getConfiguration().setEnvironment(new Environment("review-race",
                new SpringManagedTransactionFactory(), db));
        var sessions = new SqlSessionTemplate(factory);
        sql.execute("ALTER TABLE grades MODIFY id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,"
                + " ADD INDEX by_student(student_id), ADD INDEX by_assignment(assignment_id)");
        sql.update("UPDATE submissions SET submitted_at=NOW() WHERE id=1");
        sql.execute("CREATE INDEX idx_grade_student_assignment ON grades(student_id,assignment_id)");
        checkBothLevels(sql, sessions);
        sql.execute("DROP INDEX idx_grade_student_assignment ON grades");
        checkBothLevels(sql, sessions);
    }

    private static void checkBothLevels(JdbcTemplate sql, SqlSessionTemplate sessions) {
        assertAll(() -> race(sql, sessions, TransactionDefinition.ISOLATION_READ_COMMITTED),
                () -> race(sql, sessions, TransactionDefinition.ISOLATION_REPEATABLE_READ));
    }

    private static void race(JdbcTemplate sql, SqlSessionTemplate sessions, int isolation) throws Exception {
        sql.update("DELETE FROM grades WHERE assignment_id=1");
        var tx = new TransactionTemplate(new DataSourceTransactionManager(sql.getDataSource()));
        tx.setIsolationLevel(isolation);
        tx.setTimeout(20);
        var bothAbsent = new CyclicBarrier(2);
        var delegate = sessions.getMapper(GradePublicationMapper.class);
        var mapper = (GradePublicationMapper) Proxy.newProxyInstance(GradePublicationMapper.class.getClassLoader(),
                new Class<?>[]{GradePublicationMapper.class}, (proxy, method, args) -> {
                    try {
                        Object result = method.invoke(delegate, args);
                        if (method.getName().equals("lockGradeId")) {
                            assertNull(result);
                            bothAbsent.await(10, TimeUnit.SECONDS);
                        }
                        return result;
                    } catch (InvocationTargetException e) {
                        throw e.getCause();
                    }
                });
        var service = new GradeServiceImpl(sessions.getMapper(GradeMapper.class), null, null, null, null, mapper);
        var pool = Executors.newFixedThreadPool(2);
        try {
            var one = pool.submit(() -> save(tx, service, 7));
            var two = pool.submit(() -> save(tx, service, 8));
            int a = one.get(30, TimeUnit.SECONDS);
            int b = two.get(30, TimeUnit.SECONDS);
            assertEquals(1, sql.queryForObject("SELECT COUNT(*) FROM grades WHERE assignment_id=1", Integer.class));
            assertTrue((a == 7 && b == 0) || (a == 0 && b == 8));
            assertEquals(a + b, sql.queryForObject("SELECT score FROM grades WHERE assignment_id=1", Integer.class));
            System.out.println("PASS concurrent first review, isolation=" + isolation);
        } finally {
            pool.shutdownNow();
            assertTrue(pool.awaitTermination(30, TimeUnit.SECONDS));
        }
    }

    private static int save(TransactionTemplate tx, GradeServiceImpl service, int score) {
        var g = new Grade();
        g.setStudentId(11L);
        g.setAssignmentId(1L);
        g.setSubmissionId(1L);
        g.setSubmissionCount(1);
        g.setScore(BigDecimal.valueOf(score));
        g.setStatus("draft");
        try {
            return tx.execute(t -> service.upsertGradeAndMaybePublish(g, false, 9L, false).getScore().intValueExact());
        } catch (BusinessException changed) {
            assertEquals(ErrorCode.GRADE_REVIEW_CHANGED.getCode(), changed.getCode());
            return 0;
        }
    }
}
