package com.noncore.assessment.service;

import com.noncore.assessment.controller.NotificationController;
import com.noncore.assessment.entity.Notification;
import com.noncore.assessment.mapper.NotificationMapper;
import com.noncore.assessment.service.impl.NotificationServiceImpl;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class NotificationListFilterTest {
    @Test
    void listAndTotalApplySameFiltersBeforePagingAndKeepExistingDefaults() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver", "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL", "sa", "");
        try (var conn = db.getConnection(); var sql = conn.createStatement()) {
            sql.execute("""
                    CREATE TABLE notifications (id BIGINT PRIMARY KEY, user_id BIGINT, sender_id BIGINT, title VARCHAR,
                    content VARCHAR, type VARCHAR, priority VARCHAR, is_read BOOLEAN, related_type VARCHAR, related_id BIGINT,
                    expired_at TIMESTAMP, created_at TIMESTAMP, category VARCHAR, read_at TIMESTAMP, updated_at TIMESTAMP,
                    deleted INT, data VARCHAR, icon VARCHAR, action_url VARCHAR, conversation_id BIGINT)
                    """);
            sql.execute("""
                    INSERT INTO notifications(id,user_id,type,priority,is_read,created_at,deleted) VALUES
                    (1,7,'course','high',FALSE,'2026-01-01',0),(2,7,'course','high',TRUE,'2026-01-02',0),
                    (3,7,'system','normal',FALSE,'2026-01-03',0),(4,7,'course','high',FALSE,'2026-01-04',0),
                    (5,8,'course','high',FALSE,'2026-01-05',0),(6,7,'course','high',FALSE,'2026-01-06',1),
                    (7,7,'system',NULL,NULL,'2026-01-07',0)
                    """);
            var cfg = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
            String file = "mapper/NotificationMapper.xml";
            try (var in = Resources.getResourceAsStream(file)) {
                new XMLMapperBuilder(in, cfg, file, cfg.getSqlFragments()).parse();
            }
            try (var session = new SqlSessionFactoryBuilder().build(cfg).openSession()) {
                var service = new NotificationServiceImpl(session.getMapper(NotificationMapper.class),
                        null, null, null, null, null, null, null, null);
                var synced = new ArrayList<Long>();
                var reminders = (AbilityService) Proxy.newProxyInstance(AbilityService.class.getClassLoader(),
                        new Class<?>[]{AbilityService.class}, (proxy, method, args) -> {
                            assertEquals("syncGoalReminderNotifications", method.getName());
                            synced.add((Long) args[0]); return null;
                        });
                var controller = new NotificationController(service, reminders, null) {
                    @Override protected Long getCurrentUserId() { return 7L; }
                };
                record Case(String type, Boolean read, String priority, int page, int size, long total, List<Long> ids) {}
                var cases = List.of(
                        new Case(null,null,null,1,10,5,List.of(7L,4L,3L,2L,1L)),
                        new Case("course",null,null,1,10,3,List.of(4L,2L,1L)),
                        new Case(null,true,null,1,10,1,List.of(2L)),
                        new Case(null,false,null,1,10,4,List.of(7L,4L,3L,1L)),
                        new Case(null,null,"high",1,10,3,List.of(4L,2L,1L)),
                        new Case("system",false,"normal",1,10,2,List.of(7L,3L)),
                        new Case("course",false,"high",1,1,2,List.of(4L)),
                        new Case("course",false,"high",2,1,2,List.of(1L)),
                        new Case("course",false,"high",3,1,2,List.of()),
                        new Case("course",true,"low",1,10,0,List.of()),
                        new Case("",null,"",1,10,5,List.of(7L,4L,3L,2L,1L)));
                for (var c : cases) {
                    var result = controller.getMyNotifications(c.type(), c.read(), c.priority(), c.page(), c.size()).getBody().getData();
                    assertEquals(c.total(), result.getTotal(), c.toString());
                    assertEquals(c.ids(), result.getItems().stream().map(Notification::getId).toList());
                    assertEquals((c.total()+c.size()-1)/c.size(), result.getTotalPages().longValue());
                    assertEquals(c.page(), result.getPage());
                    assertEquals(c.size(), result.getSize());
                    if (c.ids().contains(7L)) {
                        var legacy = result.getItems().stream().filter(n -> n.getId()==7L).findFirst().orElseThrow();
                        assertEquals(false, legacy.getIsRead()); assertEquals("normal", legacy.getPriority());
                    }
                }
                assertEquals(java.util.Collections.nCopies(cases.size(), 7L), synced);
            }
        }
    }
}
