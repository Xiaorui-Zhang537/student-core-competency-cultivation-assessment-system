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
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class AdminAiUsageCountsTest {
    @Intercepts(@Signature(type = StatementHandler.class, method = "prepare", args = {Connection.class, Integer.class}))
    public static class Reads implements Interceptor {
        int total, conversationCounts;
        public Object intercept(Invocation call) throws Throwable {
            String sql = ((StatementHandler) call.getTarget()).getBoundSql().getSql();
            total++;
            if (sql.contains("FROM ai_conversations")) conversationCounts++;
            return call.proceed();
        }
    }

    @Test
    void separateCreationAndActivityWindowsWithoutChangingRankingOrGlobalMessageCount() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver",
                "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DATABASE_TO_UPPER=FALSE", "sa", "");
        try (var conn = db.getConnection(); var stmt = conn.createStatement()) {
            stmt.execute("CREATE TABLE users(id BIGINT,username VARCHAR,nickname VARCHAR,first_name VARCHAR,last_name VARCHAR,role VARCHAR,deleted INT)");
            stmt.execute("CREATE TABLE ai_conversations(id BIGINT,user_id BIGINT,created_at TIMESTAMP,updated_at TIMESTAMP,deleted INT)");
            stmt.execute("CREATE TABLE ai_messages(id BIGINT,conversation_id BIGINT,created_at TIMESTAMP)");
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
                var mapper = session.getMapper(AdminDashboardMapper.class);
                var overview = session.getMapper(AdminOverviewCountsMapper.class);
                var service = new AdminDashboardServiceImpl(mapper, overview);
                var empty = service.getAiUsageOverview(-1, 0);
                assertEquals(Map.of("days",30,"limit",20,"summary",
                        Map.of("conversationCount",0L,"activeUsers",0L,"messageCount",0L),"users",List.of()), empty);
                assertEquals(2, reads.total);
                var cutoff = LocalDateTime.now().minusDays(1).withNano(0);
                String recent = "'" + cutoff + "'", old = "'" + cutoff.minusYears(4) + "'";
                // The global message total does not require any qualifying conversation or owner.
                stmt.execute("INSERT INTO ai_messages VALUES (6,NULL," + recent + "),(7,NULL,NULL)");
                var messagesOnly = service.getAiUsageOverview(7, 1);
                assertEquals(Map.of("conversationCount",0L,"activeUsers",0L,"messageCount",1L),messagesOnly.get("summary"));
                assertEquals(List.of(),messagesOnly.get("users"));
                stmt.execute("INSERT INTO users VALUES (1,'u1',NULL,NULL,NULL,'student',0),(2,'u2',NULL,NULL,NULL,'teacher',0)");
                // Separate totals: repeated owner, updated-only, created-only, null owner/times and deleted rows.
                stmt.execute(("INSERT INTO ai_conversations VALUES (1,1,%s,NULL,0),(2,1,%s,%s,0),(3,2,NULL,%s,0),"
                        + "(4,NULL,%s,NULL,0),(5,1,%s,%s,1),(6,2,%s,NULL,NULL),(7,1,NULL,NULL,0),(8,3,%s,%s,0)")
                        .formatted(recent,recent,old,recent,recent,recent,recent,recent,old,old));
                stmt.execute(("INSERT INTO ai_messages VALUES (1,1,%s),(2,3,%s),(3,5,%s),(4,99,%s),(5,2,%s)")
                        .formatted(recent,recent,recent,recent,old));
                reads.total = reads.conversationCounts = 0;
                var result = service.getAiUsageOverview(999, 999);
                assertEquals(Set.of("days","limit","summary","users"),result.keySet());
                assertEquals(365,result.get("days"));
                assertEquals(100,result.get("limit"));
                assertEquals(Map.of("conversationCount",3L,"activeUsers",2L,"messageCount",5L),result.get("summary"));
                var ranked = (List<?>) result.get("users");
                assertEquals(2,ranked.size());
                assertEquals(1L,((Map<?,?>)ranked.get(0)).get("userId"));
                assertEquals(2L,((Map<?,?>)ranked.get(1)).get("userId"));
                assertEquals(2,reads.total);
                assertEquals(1,reads.conversationCounts);
                assertEquals(new AdminOverviewCountsMapper.AiUsageCounts(3L,2L,5L), overview.countAiUsageSince(cutoff));
                assertEquals(new AdminOverviewCountsMapper.AiUsageCounts(0L,0L,0L), overview.countAiUsageSince(cutoff.plusSeconds(1)));
            }
        }
    }
}
