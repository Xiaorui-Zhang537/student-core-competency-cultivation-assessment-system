package com.noncore.assessment.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.noncore.assessment.controller.AbilityController;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.mapper.AbilityReportMapper;
import com.noncore.assessment.service.impl.AbilityServiceImpl;
import org.junit.jupiter.api.Test;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.lang.reflect.Proxy;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.junit.jupiter.api.Assertions.*;

class ReportWriteVersionTest {
    @Test
    void rechecksTheSubmissionInsideTheWriteTransaction() throws Exception {
        var db = new DriverManagerDataSource();
        String port = System.getenv("REPORT_WRITE_TEST_PORT");
        if (port == null) {
            db.setUrl("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DATABASE_TO_UPPER=false;DB_CLOSE_DELAY=-1");
        } else {
            assertEquals("true", System.getenv("CI"));
            assertTrue(port.matches("[1-9][0-9]{0,4}") && Integer.parseInt(port) <= 65535);
            db.setUrl("jdbc:mysql://127.0.0.1:" + port + "/report_write_test?sslMode=DISABLED&allowPublicKeyRetrieval=true");
            db.setUsername("report_write_fixture");
            db.setPassword(System.getenv("REPORT_WRITE_TEST_PASSWORD"));
        }
        var sql = new JdbcTemplate(db);
        sql.execute("CREATE TABLE courses(id BIGINT PRIMARY KEY, teacher_id BIGINT, deleted BOOLEAN)");
        sql.execute("CREATE TABLE enrollments(course_id BIGINT, student_id BIGINT, status VARCHAR(32))");
        sql.execute("CREATE TABLE assignments(id BIGINT PRIMARY KEY, teacher_id BIGINT, course_id BIGINT, deleted BOOLEAN)");
        sql.execute("CREATE TABLE submissions(id BIGINT PRIMARY KEY, student_id BIGINT, assignment_id BIGINT,"
                + "status VARCHAR(32), submission_count INT, submitted_at DATETIME)");
        sql.execute("CREATE TABLE ability_reports(id BIGINT AUTO_INCREMENT PRIMARY KEY, student_id BIGINT, assignment_id BIGINT,"
                + "course_id BIGINT, submission_id BIGINT, report_type VARCHAR(32), is_published BOOLEAN, created_at DATETIME,"
                + "title TEXT, overall_score DECIMAL, report_period_start DATE, report_period_end DATE,"
                + "dimension_scores TEXT, trends_analysis TEXT, achievements TEXT, improvement_areas TEXT,"
                + "recommendations TEXT, ai_history_id BIGINT, generated_by VARCHAR(32), published_at DATETIME)");
        sql.execute("INSERT INTO courses VALUES(1,20,false)");
        sql.execute("INSERT INTO enrollments VALUES(1,7,'active')");
        sql.execute("INSERT INTO assignments VALUES(10,20,1,false),(11,20,1,false)");
        sql.execute("INSERT INTO submissions VALUES(100,7,10,'submitted',1,'2026-01-01 10:00:00')");
        var factory = new SqlSessionFactoryBean();
        factory.setDataSource(db);
        factory.setMapperLocations(new ClassPathResource("mapper/AbilityReportMapper.xml"));
        var mapper = new SqlSessionTemplate(factory.getObject()).getMapper(AbilityReportMapper.class);

        // The second transaction reuses the ID and timestamp after the initial permission check.
        var race = new AtomicBoolean(true);
        var reports = (AbilityReportMapper) Proxy.newProxyInstance(AbilityReportMapper.class.getClassLoader(),
                new Class<?>[]{AbilityReportMapper.class}, (proxy, method, args) -> {
                    assertTrue(TransactionSynchronizationManager.isActualTransactionActive());
                    if ("lockReportSubmission".equals(method.getName()) && race.getAndSet(false)) {
                        CompletableFuture.runAsync(() -> sql.update("UPDATE submissions SET submission_count=2 WHERE id=100"))
                                .get(5, TimeUnit.SECONDS);
                    }
                    return method.invoke(mapper, args);
                });
        var service = new AbilityServiceImpl(null, null, null, reports, null, null, null, null, null, new ObjectMapper());
        var proxy = new ProxyFactory(service);
        proxy.addAdvice(new TransactionInterceptor(new DataSourceTransactionManager(db),
                new AnnotationTransactionAttributeSource()));
        var api = new AbilityController((AbilityService) proxy.getProxy(), null, null, null) {
            @Override protected Long getCurrentUserId() { return 20L; }
        };
        assertThrows(BusinessException.class, () -> api.createReportFromAi(7L, "{}", null, 1L, 10L, 100L, 1, null));
        assertFalse(race.get());
        assertThrows(BusinessException.class, () -> api.createReportFromAi(7L, "{}", null, 1L, 10L, 100L, null, null));
        assertThrows(BusinessException.class, () -> api.createReportFromAi(7L, "{}", null, 1L, 10L, null, null, null));
        assertThrows(BusinessException.class, () -> api.createReportFromAiJson(Map.of("studentId", 7, "submissionCount", "x")));
        assertEquals(0, sql.queryForObject("SELECT COUNT(*) FROM ability_reports", Integer.class));
        var body = Map.<String,Object>of("studentId", 7, "normalizedJson", "{}", "courseId", 1,
                "assignmentId", 10, "submissionId", 100, "submissionCount", 2);
        var saved = api.createReportFromAiJson(body).getBody().getData();
        assertNotNull(saved.getId());
        assertEquals(100L, saved.getSubmissionId());
        assertNotNull(api.createReportFromAi(7L, "{}", null, 1L, 11L, null, null, null).getBody().getData().getId());
        sql.update("UPDATE submissions SET status='draft'");
        assertThrows(BusinessException.class, () -> api.createReportFromAiJson(body));
        sql.update("UPDATE submissions SET status='submitted'");
        sql.update("UPDATE assignments SET teacher_id=21");
        assertThrows(BusinessException.class, () -> api.createReportFromAiJson(body));
        sql.update("UPDATE enrollments SET status='dropped'");
        assertThrows(BusinessException.class, () -> api.createReportFromAiJson(body));
        assertEquals(2, sql.queryForObject("SELECT COUNT(*) FROM ability_reports", Integer.class));
        assertEquals(0, sql.queryForObject("SELECT COUNT(*) FROM ability_reports WHERE is_published=true", Integer.class));
    }
}
