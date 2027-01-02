package com.noncore.assessment.service;

import com.noncore.assessment.mapper.AdminDashboardMapper;
import com.noncore.assessment.mapper.AdminOverviewCountsMapper;
import com.noncore.assessment.service.admin.impl.AdminDashboardServiceImpl;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.executor.statement.StatementHandler;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.plugin.*;
import org.apache.ibatis.session.*;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.sql.Connection;
import java.time.LocalDateTime;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class AdminOverviewCountsTest {
    @Intercepts(@Signature(type = StatementHandler.class, method = "prepare", args = {Connection.class, Integer.class}))
    public static class Reads implements Interceptor {
        int count;
        int gradeCount;
        public Object intercept(Invocation invocation) throws Throwable {
            count++;
            var sql = ((StatementHandler) invocation.getTarget()).getBoundSql().getSql();
            if (sql.contains("FROM grades g")) gradeCount++;
            return invocation.proceed();
        }
    }

    @Test
    void overviewCountsRetainShapeScopeAndDatabaseEquality() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver",
                "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DATABASE_TO_LOWER=TRUE", "sa", "");
        try (var connection = db.getConnection(); var sql = connection.createStatement()) {
            sql.execute("CREATE TABLE users(id BIGINT, role VARCHAR_IGNORECASE, deleted INT)");
            sql.execute("CREATE TABLE courses(status VARCHAR_IGNORECASE, deleted INT)");
            sql.execute("CREATE TABLE posts(deleted INT)");
            sql.execute("CREATE TABLE post_comments(deleted INT)");
            sql.execute("CREATE TABLE behavior_events(student_id BIGINT, occurred_at TIMESTAMP)");
            sql.execute("CREATE TABLE grades(student_id BIGINT, grade_level VARCHAR, deleted INT)");
            var config = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
            config.setLocalCacheScope(LocalCacheScope.STATEMENT);
            config.addMapper(AdminOverviewCountsMapper.class);
            var reads = new Reads();
            config.addInterceptor(reads);
            for (String xml : java.util.List.of("mapper/AbilityReportMapper.xml", "mapper/AdminDashboardMapper.xml")) {
                try (var in = Resources.getResourceAsStream(xml)) {
                    new XMLMapperBuilder(in, config, xml, config.getSqlFragments()).parse();
                }
            }
            try (var session = new SqlSessionFactoryBuilder().build(config).openSession()) {
                var service = new AdminDashboardServiceImpl(session.getMapper(AdminDashboardMapper.class),
                        session.getMapper(AdminOverviewCountsMapper.class));
                for (boolean seeded : new boolean[]{false, true}) {
                    if (seeded) {
                        sql.execute("INSERT INTO users VALUES (1,'Student',0),(2,'student',0),(3,'TEACHER',0),"
                                + "(4,'admin',0),(5,null,0),(6,'guest',0),(7,'student',1),(8,'teacher',null)");
                        sql.execute("INSERT INTO courses VALUES ('DRAFT',0),('published',0),('published',0),"
                                + "('archived',0),(null,0),('pending',0),('draft',1),('draft',null)");
                        sql.execute("INSERT INTO posts VALUES (0),(1),(null)");
                        sql.execute("INSERT INTO post_comments VALUES (0),(0),(1),(null)");
                        sql.execute("INSERT INTO behavior_events VALUES (1,CURRENT_TIMESTAMP),(1,CURRENT_TIMESTAMP)");
                        sql.execute("INSERT INTO grades VALUES (3,'A',0),(7,'C',0),(99,'D',0),"
                                + "(1,'e',1),(1,'F',null),(2,null,0),(1,'',0),(2,'A+',0)");
                        // Distinct totals expose swapped buckets; multiple rows per student count separately.
                        String[] levels = {"a", " b ", "C", " d", "e ", "F"};
                        try (var insert = connection.prepareStatement("INSERT INTO grades VALUES (1,?,0)")) {
                            for (int i = 0; i < levels.length; i++) {
                                insert.setString(1, levels[i]);
                                for (int copies = 0; copies <= i; copies++) insert.addBatch();
                            }
                            insert.executeBatch();
                        }
                    }
                    reads.count = 0;
                    reads.gradeCount = 0;
                    var result = service.getOverview(0);
                    assertEquals(5, reads.count);
                    assertEquals(1, reads.gradeCount);
                    assertEquals(7, result.get("daysActiveWindow"));
                    assertEquals(Map.of("total", seeded ? 6L : 0L, "students", seeded ? 2L : 0L,
                            "teachers", seeded ? 1L : 0L, "admins", seeded ? 1L : 0L), result.get("users"));
                    assertEquals(Map.of("total", seeded ? 6L : 0L, "draft", seeded ? 1L : 0L,
                            "published", seeded ? 2L : 0L, "archived", seeded ? 1L : 0L), result.get("courses"));
                    assertEquals(Map.of("posts", seeded ? 1L : 0L, "comments", seeded ? 2L : 0L), result.get("community"));
                    var activity = (Map<?, ?>) result.get("activity");
                    assertEquals(seeded ? 1L : 0L, activity.get("activeUsers"));
                    assertDoesNotThrow(() -> LocalDateTime.parse((String) activity.get("since")));
                    assertEquals(Map.of("A", seeded ? 1L : 0L, "B", seeded ? 2L : 0L,
                            "C", seeded ? 3L : 0L, "D", seeded ? 4L : 0L,
                            "E", seeded ? 5L : 0L, "F", seeded ? 6L : 0L),
                            result.get("grades"));
                }
            }
        }
    }
}
