package com.noncore.assessment.service;

import com.noncore.assessment.entity.HelpTicket;
import com.noncore.assessment.mapper.HelpMapper;
import com.noncore.assessment.service.impl.HelpServiceImpl;
import com.noncore.assessment.util.PageResult;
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
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class AdminTicketPageTest {
    @Intercepts(@Signature(type = StatementHandler.class, method = "prepare", args = {Connection.class, Integer.class}))
    public static class Reads implements Interceptor {
        final List<String> statements = new ArrayList<>();
        public Object intercept(Invocation call) throws Throwable {
            statements.add(((StatementHandler) call.getTarget()).getBoundSql().getSql().strip());
            return call.proceed();
        }
    }

    private static void check(Reads reads, PageResult<HelpTicket> result, int page, int size, int total,
                              boolean counted, Long... ids) {
        assertEquals(List.of(ids), result.getItems().stream().map(HelpTicket::getId).toList());
        assertEquals(page, result.getPage());
        assertEquals(size, result.getSize());
        assertEquals(total, result.getTotal());
        int pages = (total + size - 1) / size;
        assertEquals(pages, result.getTotalPages());
        assertEquals(page < pages, result.isHasNext());
        assertEquals(page > 1, result.isHasPrevious());
        assertEquals(counted ? 2 : 1, reads.statements.size(), reads.statements.toString());
        assertTrue(reads.statements.get(0).contains("FROM help_ticket ht"));
        assertFalse(reads.statements.get(0).startsWith("SELECT COUNT"));
        if (counted) assertTrue(reads.statements.get(1).startsWith("SELECT COUNT"));
        reads.statements.clear();
    }

    @Test
    void onlyPartialFirstPagesHaveAnExactTotalWithoutCounting() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver",
                "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DATABASE_TO_UPPER=FALSE", "sa", "");
        try (var conn = db.getConnection(); var stmt = conn.createStatement()) {
            stmt.execute("CREATE TABLE users(id BIGINT PRIMARY KEY, username VARCHAR, role VARCHAR)");
            stmt.execute("""
                    CREATE TABLE help_ticket(id BIGINT PRIMARY KEY, user_id BIGINT, title VARCHAR, description VARCHAR,
                    channel VARCHAR, ticket_type VARCHAR, priority VARCHAR, source_role VARCHAR, contact VARCHAR,
                    is_anonymous BOOLEAN, status VARCHAR, assignee_admin_id BIGINT, last_reply_at TIMESTAMP,
                    closed_at TIMESTAMP, created_at TIMESTAMP, updated_at TIMESTAMP)
                    """);
            stmt.execute("INSERT INTO users VALUES (11,'fixture-owner','student'),(12,'helper','teacher'),(13,'agent','admin')");
            stmt.execute("""
                    INSERT INTO help_ticket (id,user_id,title,description,channel,priority,source_role,contact,
                    is_anonymous,status,assignee_admin_id,created_at) VALUES
                    (1,11,'title-hit','a','support','high','student','fixture-contact',TRUE,'open',13,'2025-02-01'),
                    (2,12,'b','description-hit','feedback','low','teacher',NULL,FALSE,'open',999,'2025-02-02'),
                    (3,999,'c','text','support','high','student',NULL,TRUE,'resolved',NULL,'2025-02-03')
                    """);
            var config = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
            config.setLocalCacheScope(LocalCacheScope.STATEMENT);
            var reads = new Reads();
            config.addInterceptor(reads);
            String xml = "mapper/HelpMapper.xml";
            try (var in = Resources.getResourceAsStream(xml)) {
                new XMLMapperBuilder(in, config, xml, config.getSqlFragments()).parse();
            }
            try (var session = new SqlSessionFactoryBuilder().build(config).openSession()) {
                var service = new HelpServiceImpl(session.getMapper(HelpMapper.class), null);
                var all = service.pageTicketsForAdmin(null,null," ",null,null,null,null);
                check(reads, all,1,20,3,false,2L,1L,3L);
                assertNull(all.getItems().get(0).getAssigneeName());
                assertEquals("agent", all.getItems().get(1).getAssigneeName());
                assertEquals("fixture-contact", all.getItems().get(1).getContact());
                assertTrue(all.getItems().get(1).getAnonymous());
                assertNull(all.getItems().get(2).getUsername());

                for (String keyword : List.of(" title-hit ", "fixture-owner"))
                    check(reads, service.pageTicketsForAdmin(0,-1," open ","support","high"," ROLE_STUDENT ",keyword),
                            1,20,1,false,1L);
                check(reads, service.pageTicketsForAdmin(1,101,"open","feedback","low","teacher","description-hit"),
                        1,100,1,false,2L);
                check(reads, service.pageTicketsForAdmin(1,3,null,null,null,"invalid",null),1,3,0,false);

                // A full first page is not proof of a later page, even when total == size.
                check(reads, service.pageTicketsForAdmin(1,3,null,null,null,null,null),1,3,3,true,2L,1L,3L);
                check(reads, service.pageTicketsForAdmin(1,2,null,null,null,null,null),1,2,3,true,2L,1L);
                check(reads, service.pageTicketsForAdmin(2,2,null,null,null,null,null),2,2,3,true,3L);
                check(reads, service.pageTicketsForAdmin(3,2,null,null,null,null,null),3,2,3,true);
            }
        }
    }
}
