package com.noncore.assessment.service;

import com.noncore.assessment.dto.request.UpdateAbilityWeightsRequest;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.mapper.AbilityAnalyticsMapper;
import com.noncore.assessment.service.impl.AbilityAnalyticsServiceImpl;
import org.junit.jupiter.api.*;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.context.annotation.*;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.annotation.EnableTransactionManagement;
import org.springframework.transaction.support.TransactionTemplate;

import javax.sql.DataSource;
import java.sql.SQLException;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Explicit Maven -Dtest=CourseWeightsMysqlIT only. Requires an empty, disposable
 * MySQL 8 instance on loopback. No application configuration or model providers.
 */
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CourseWeightsMysqlIT {
    @Configuration
    @EnableTransactionManagement
    static class Config {
        @Bean DataSource dataSource() {
            String ciPort = System.getenv("STUCORE_PROFILE_MYSQL_PORT");
            if (ciPort != null) return DisposableMysql.create(ciPort);
            int port = Integer.parseInt(System.getenv("WEIGHT_TEST_PORT"));
            return new DriverManagerDataSource("jdbc:mysql://127.0.0.1:" + port
                    + "/weight_test?allowPublicKeyRetrieval=true&sslMode=DISABLED&socketTimeout=15000",
                    "weight_fixture", System.getenv("WEIGHT_TEST_PASSWORD"));
        }

        @Bean DataSourceTransactionManager transactionManager(DataSource ds) {
            return new DataSourceTransactionManager(ds);
        }

        @Bean AbilityAnalyticsMapper mapper(DataSource ds) throws Exception {
            var factory = new SqlSessionFactoryBean();
            factory.setDataSource(ds);
            factory.setMapperLocations(new ClassPathResource("mapper/AbilityAnalyticsMapper.xml"));
            return new SqlSessionTemplate(factory.getObject()).getMapper(AbilityAnalyticsMapper.class);
        }

        @Bean AbilityAnalyticsService service(AbilityAnalyticsMapper mapper) {
            return new AbilityAnalyticsServiceImpl(mapper, null, null, null, null, null, null);
        }
    }

    private AnnotationConfigApplicationContext context;
    private DataSource ds;
    private JdbcTemplate sql;
    private AbilityAnalyticsService service;
    private TransactionTemplate tx;

    @BeforeAll void init() {
        context = new AnnotationConfigApplicationContext(Config.class);
        ds = context.getBean(DataSource.class);
        sql = new JdbcTemplate(ds);
        service = context.getBean(AbilityAnalyticsService.class);
        tx = new TransactionTemplate(context.getBean(DataSourceTransactionManager.class));
        sql.execute("CREATE TABLE users(id BIGINT PRIMARY KEY, role VARCHAR(20), status VARCHAR(20), deleted BOOLEAN DEFAULT 0) ENGINE=InnoDB");
        sql.execute("CREATE TABLE courses(id BIGINT PRIMARY KEY, teacher_id BIGINT NOT NULL, deleted BOOLEAN DEFAULT 0) ENGINE=InnoDB");
        sql.execute("""
            CREATE TABLE course_ability_weights(
              id BIGINT AUTO_INCREMENT PRIMARY KEY, course_id BIGINT NOT NULL,
              dimension_code VARCHAR(50) NOT NULL, weight DECIMAL(5,2) NOT NULL,
              updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
              UNIQUE(course_id,dimension_code), FOREIGN KEY(course_id) REFERENCES courses(id)
            ) ENGINE=InnoDB
            """);
        sql.update("INSERT INTO users(id,role,status) VALUES (9,'teacher','active'),(10,'admin','active'),"
                + "(11,'teacher','active'),(12,'student','active'),(13,'admin','disabled')");
        sql.update("INSERT INTO courses(id,teacher_id) VALUES (7,9),(8,9),(15,12),(16,9),(17,9)");
    }

    @AfterAll void close() {
        if (context != null) context.close();
    }

    private Map<String, Double> patch(long course, long actor, Map<String, Double> changes) {
        var req = new UpdateAbilityWeightsRequest();
        req.setCourseId(course);
        req.setWeights(changes);
        return service.updateWeights(req, actor).getWeights();
    }

    @Test void validatesScopeAndReadsDatabasePrecision() {
        assertEquals(1., service.getWeights(16L, 9L).getWeights().get("LEARNING_METHOD"));
        for (long actor : new long[]{11,12,13,99}) {
            assertThrows(BusinessException.class, () -> service.getWeights(16L, actor));
            assertThrows(BusinessException.class, () -> patch(16, actor, Map.of("LEARNING_METHOD", 2.)));
        }
        assertThrows(BusinessException.class, () -> patch(15, 12, Map.of("LEARNING_METHOD", 2.)));
        sql.update("INSERT INTO course_ability_weights(course_id,dimension_code,weight) VALUES(16,'ACADEMIC_GRADE',8)");
        var weights = patch(16, 10, Map.of("LEARNING_METHOD", 1.234, "MORAL_COGNITION", 0., "ACADEMIC_GRADE", 3.));
        assertEquals(1.23, weights.get("LEARNING_METHOD"));
        assertEquals(0., weights.get("MORAL_COGNITION"));
        assertEquals(0., weights.get("ACADEMIC_GRADE"));
        assertEquals(8., sql.queryForObject("SELECT weight FROM course_ability_weights WHERE course_id=16 AND dimension_code='ACADEMIC_GRADE'", Double.class));
        sql.update("UPDATE courses SET teacher_id=11 WHERE id=16");
        assertThrows(BusinessException.class, () -> patch(16, 9, Map.of("LEARNING_METHOD", 8.)));
        assertEquals(weights, service.getWeights(16L, 11L).getWeights());
        sql.update("UPDATE courses SET deleted=1 WHERE id=16");
        assertThrows(BusinessException.class, () -> patch(16, 10, Map.of("LEARNING_METHOD", 8.)));
    }

    @Test void rollsBackTheWholePatch() {
        tx.executeWithoutResult(status -> {
            var w = patch(17, 9, Map.of("LEARNING_METHOD", 2., "LEARNING_ATTITUDE", 5.));
            assertEquals(5., w.get("LEARNING_ATTITUDE"));
            status.setRollbackOnly();
        });
        assertEquals(0, sql.queryForObject("SELECT COUNT(*) FROM course_ability_weights WHERE course_id=17", Integer.class));
    }

    @Test void locksCourseExclusivelyButAllowsOtherCoursesForSameTeacher() throws Exception {
        var worker = Executors.newSingleThreadExecutor();
        try {
            tx.executeWithoutResult(status -> {
                patch(7, 9, Map.of("LEARNING_ATTITUDE", 6.));
                try (var other = ds.getConnection(); var st = other.createStatement()) {
                    other.setAutoCommit(false);
                    for (String row : new String[]{"users WHERE id=9", "courses WHERE id=7"}) {
                        var error = assertThrows(SQLException.class, () ->
                                st.executeQuery("SELECT id FROM " + row + " FOR UPDATE NOWAIT"));
                        assertEquals(3572, error.getErrorCode());
                    }
                    other.rollback();
                    var different = worker.submit(() -> patch(8, 9, Map.of("LEARNING_METHOD", 4.)));
                    assertEquals(4., different.get(5, TimeUnit.SECONDS).get("LEARNING_METHOD"));
                } catch (Exception e) {
                    throw new AssertionError(e);
                }
            });
            var same = worker.submit(() -> patch(7, 9, Map.of("LEARNING_ABILITY", 2.)));
            assertEquals(6., same.get(5, TimeUnit.SECONDS).get("LEARNING_ATTITUDE"));
        } finally {
            worker.shutdownNow();
        }
    }
}
