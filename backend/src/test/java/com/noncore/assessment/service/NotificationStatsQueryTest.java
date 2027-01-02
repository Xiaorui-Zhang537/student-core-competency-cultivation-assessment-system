package com.noncore.assessment.service;

import com.noncore.assessment.mapper.NotificationMapper;
import com.noncore.assessment.service.impl.NotificationServiceImpl;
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
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

class NotificationStatsQueryTest {
    @Intercepts(@Signature(type = StatementHandler.class, method = "prepare", args = {Connection.class, Integer.class}))
    public static class Reads implements Interceptor {
        int count;
        public Object intercept(Invocation invocation) throws Throwable {
            count++;
            return invocation.proceed();
        }
    }

    @Test
    void groupedRowsSupplyTotalWithoutChangingUnreadCacheOrTypeBreakdown() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver",
                "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DATABASE_TO_LOWER=TRUE", "sa", "");
        try (var connection = db.getConnection(); var sql = connection.createStatement()) {
            sql.execute("CREATE TABLE notifications(user_id BIGINT, type VARCHAR, is_read BOOLEAN, deleted INT)");
            sql.execute("""
                    INSERT INTO notifications VALUES
                    (7,'course',false,0),(7,'course',true,0),(7,'system',null,0),(7,null,false,0),
                    (7,'grade',false,1),(7,'grade',false,null),(8,'grade',false,0),(7,'legacy-type',true,0)
                    """);
            var config = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
            config.setLocalCacheScope(LocalCacheScope.STATEMENT);
            var reads = new Reads();
            config.addInterceptor(reads);
            String xml = "mapper/NotificationMapper.xml";
            try (var in = Resources.getResourceAsStream(xml)) {
                new XMLMapperBuilder(in, config, xml, config.getSqlFragments()).parse();
            }
            var values = new HashMap<String, Object>();
            CacheService cache = new CacheService() {
                public <T> Optional<T> get(String key, Class<T> clazz) { return Optional.ofNullable(clazz.cast(values.get(key))); }
                public void set(String key, Object value, long ttl) { assertEquals(300L, ttl); values.put(key, value); }
                public void delete(String key) { fail("stats should not invalidate the cache"); }
            };
            try (var session = new SqlSessionFactoryBuilder().build(config).openSession()) {
                var service = new NotificationServiceImpl(session.getMapper(NotificationMapper.class),
                        null, null, null, null, cache, null, null, null);
                for (long user : List.of(7L, 8L, 9L)) {
                    int total = user == 7 ? 5 : user == 8 ? 1 : 0;
                    int unread = user == 7 ? 2 : user == 8 ? 1 : 0;
                    var byType = user == 7 ? Map.of("course", 2L, "system", 1L, "legacy-type", 1L) :
                            user == 8 ? Map.of("grade", 1L) : Map.of();
                    var expected = Map.of("total", total, "unread", unread, "read", total - unread, "byType", byType);
                    reads.count = 0;
                    assertEquals(expected, service.getNotificationStats(user));
                    assertEquals(2, reads.count, "cold reads");
                    assertEquals(unread, values.get("notification:unread_count:" + user));
                    reads.count = 0;
                    assertEquals(expected, service.getNotificationStats(user));
                    assertEquals(1, reads.count, "warm reads");
                }
                // A previously cached count can outlive the rows; retain the original subtraction.
                values.put("notification:unread_count:7", 6);
                assertEquals(Map.of("total", 5, "unread", 6, "read", -1, "byType", Map.of("course", 2L, "system", 1L, "legacy-type", 1L)),
                        service.getNotificationStats(7L));
            }
        }
    }
}
