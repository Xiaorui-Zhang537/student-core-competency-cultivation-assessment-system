package com.noncore.assessment.service;

import com.noncore.assessment.entity.FileRecord;
import com.noncore.assessment.entity.Submission;
import com.noncore.assessment.mapper.AbilityReportMapper;
import com.noncore.assessment.mapper.GradeMapper;
import com.noncore.assessment.mapper.SubmissionMapper;
import com.noncore.assessment.service.impl.SubmissionServiceImpl;
import com.zaxxer.hikari.HikariDataSource;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.io.ByteArrayInputStream;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.zip.ZipInputStream;

import static org.junit.jupiter.api.Assertions.*;

class SubmissionZipTransactionTest {
    private final List<String> calls = new ArrayList<>();

    private <T> T reader(Class<T> type, String expected, Object answer, JdbcTemplate jdbc) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type}, (proxy, method, args) -> {
            assertEquals(expected, method.getName());
            assertTrue(TransactionSynchronizationManager.isActualTransactionActive());
            assertTrue(TransactionSynchronizationManager.isCurrentTransactionReadOnly());
            assertEquals(Integer.valueOf(Connection.TRANSACTION_REPEATABLE_READ),
                    TransactionSynchronizationManager.getCurrentTransactionIsolationLevel());
            assertEquals(Integer.valueOf(1), jdbc.queryForObject("SELECT 1", Integer.class));
            calls.add(expected);
            return answer;
        }));
    }

    @Test
    void releasesTheOnlyConnectionBeforeReadingFiles(@TempDir Path dir) throws Exception {
        try (var pool = new HikariDataSource()) {
            pool.setMaximumPoolSize(1);
            pool.setConnectionTimeout(2000);
            String port = System.getenv("SCOPE_TEST_PORT");
            if (port == null) {
                pool.setJdbcUrl("jdbc:h2:mem:" + UUID.randomUUID());
            } else {
                assertEquals("true", System.getenv("CI"));
                assertTrue(port.matches("[1-9][0-9]{0,4}") && Integer.parseInt(port) <= 65535);
                pool.setJdbcUrl("jdbc:mysql://127.0.0.1:" + port + "/scope_test?sslMode=DISABLED&allowPublicKeyRetrieval=true");
                pool.setUsername("scope_fixture");
                pool.setPassword(System.getenv("SCOPE_TEST_PASSWORD"));
            }
            var jdbc = new JdbcTemplate(pool);
            var work = new Submission();
            work.setId(1L);
            work.setStudentId(2L);
            work.setAssignmentId(3L);
            work.setSubmissionCount(1);
            var file = new FileRecord() {
                @Override public String getFilePath() {
                    assertFalse(TransactionSynchronizationManager.isActualTransactionActive());
                    assertEquals(0, pool.getHikariPoolMXBean().getActiveConnections());
                    assertEquals(Integer.valueOf(1), jdbc.queryForObject("SELECT 1", Integer.class));
                    return dir.resolve("fixture.txt").toString();
                }
            };
            file.setOriginalName("fixture.txt");
            var service = new SubmissionServiceImpl(
                    reader(SubmissionMapper.class, "selectStaffSubmission", work, jdbc), null,
                    reader(FileStorageService.class, "getRelatedFiles", List.of(file), jdbc),
                    reader(GradeMapper.class, "selectSubmissionExportGrade", null, jdbc),
                    reader(AbilityReportMapper.class, "selectLatestReportByContext", null, jdbc), null, null);
            var factory = new ProxyFactory(service);
            factory.addAdvice(new TransactionInterceptor(new DataSourceTransactionManager(pool),
                    new AnnotationTransactionAttributeSource()));
            var proxied = (SubmissionService) factory.getProxy();
            var prepared = proxied.prepareSubmissionZip(1L, 9L, false);
            assertEquals(4, calls.size());
            assertEquals(0, pool.getHikariPoolMXBean().getActiveConnections());
            Files.writeString(dir.resolve("fixture.txt"), "synthetic");
            try (var zip = new ZipInputStream(new ByteArrayInputStream(prepared.compress()))) {
                assertEquals("meta.json", zip.getNextEntry().getName());
                assertEquals("submission.txt", zip.getNextEntry().getName());
                assertEquals("files/fixture.txt", zip.getNextEntry().getName());
                assertEquals("synthetic", new String(zip.readAllBytes(), StandardCharsets.UTF_8));
                assertNull(zip.getNextEntry());
            }
            assertEquals(4, calls.size());
        }
    }
}
