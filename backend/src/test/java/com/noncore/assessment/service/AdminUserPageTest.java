package com.noncore.assessment.service;

import com.noncore.assessment.dto.response.admin.AdminUserListItemResponse;
import com.noncore.assessment.mapper.AdminUserMapper;
import com.noncore.assessment.service.admin.impl.AdminUserServiceImpl;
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
import java.util.function.Function;

import static org.junit.jupiter.api.Assertions.*;

class AdminUserPageTest {
    @Intercepts(@Signature(type = StatementHandler.class, method = "prepare", args = {Connection.class, Integer.class}))
    public static class Reads implements Interceptor {
        final List<String> sql = new ArrayList<>();
        public Object intercept(Invocation call) throws Throwable {
            sql.add(((StatementHandler) call.getTarget()).getBoundSql().getSql().strip());
            return call.proceed();
        }
    }

    private static <T> void check(Reads reads, PageResult<T> result, Function<T, Long> id,
                                  int p, int s, int total, boolean count, Long... ids) {
        assertEquals(List.of(ids), result.getItems().stream().map(id).toList());
        assertEquals(p, result.getPage());
        assertEquals(s, result.getSize());
        assertEquals(total, result.getTotal());
        int pages = (total + s - 1) / s;
        assertEquals(pages, result.getTotalPages());
        assertEquals(p < pages, result.isHasNext());
        assertEquals(p > 1, result.isHasPrevious());
        assertEquals(count ? 2 : 1, reads.sql.size(), reads.sql.toString());
        assertTrue(reads.sql.get(0).contains("ORDER BY"));
        if (count) assertTrue(reads.sql.get(1).startsWith("SELECT COUNT"));
        reads.sql.clear();
    }

    @Test void unknownListDoesNotInferATotal() {
        var calls = new ArrayList<String>();
        var mapper = (AdminUserMapper) java.lang.reflect.Proxy.newProxyInstance(
                AdminUserMapper.class.getClassLoader(), new Class<?>[]{AdminUserMapper.class},
                (proxy, method, args) -> {
                    calls.add(method.getName());
                    Object[] expected = switch (method.getName()) {
                        case "pageUsers" -> new Object[]{null, null, null, false, 0, 20};
                        case "countUsers" -> new Object[]{null, null, null, false};
                        default -> throw new AssertionError(method);
                    };
                    assertArrayEquals(expected, args);
                    return null;
                });
        var page = new AdminUserServiceImpl(mapper, null, null, null).pageUsers(1,20,null,null,null,false);
        assertEquals(List.of("pageUsers", "countUsers"), calls);
        assertNull(page.getItems());
        assertEquals(0L, page.getTotal());
    }

    @Test void inferOnlyShortFirstPagesForTheExactUserFilter() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver",
                "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DATABASE_TO_UPPER=FALSE", "sa", "");
        try (var conn = db.getConnection(); var stmt = conn.createStatement()) {
            stmt.execute("""
                CREATE TABLE users(id BIGINT PRIMARY KEY, username VARCHAR, email VARCHAR, password VARCHAR,
                role VARCHAR, status VARCHAR, avatar VARCHAR, nickname VARCHAR, mbti VARCHAR, first_name VARCHAR,
                last_name VARCHAR, student_no VARCHAR, teacher_no VARCHAR, email_verified BOOLEAN, deleted BOOLEAN,
                created_at TIMESTAMP, updated_at TIMESTAMP)
                """);
            stmt.execute("""
                INSERT INTO users(id,username,email,password,role,status,nickname,first_name,last_name,student_no,
                                  teacher_no,email_verified,deleted,created_at) VALUES
                (11,'d26u-one','box1@example.test','unused','student','active','NickOne','FirstOne','LastOne',
                 'snum01',NULL,TRUE,FALSE,'2025-01-01'),
                (12,'d26u-two','box2@example.test','unused','teacher','disabled','NickTwo',NULL,NULL,
                 NULL,'tnum02',FALSE,FALSE,'2025-01-03'),
                (13,'d26u-three','box3@example.test','unused','student','active',NULL,NULL,NULL,
                 'snum03',NULL,FALSE,TRUE,'2025-01-02')
                """);
            var config = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
            config.setLocalCacheScope(LocalCacheScope.STATEMENT);
            config.setMapUnderscoreToCamelCase(true);
            var reads = new Reads();
            config.addInterceptor(reads);
            String xml = "mapper/AdminUserMapper.xml";
            try (var in = Resources.getResourceAsStream(xml)) {
                new XMLMapperBuilder(in, config, xml, config.getSqlFragments()).parse();
            }
            try (var session = new SqlSessionFactoryBuilder().build(config).openSession()) {
                var svc = new AdminUserServiceImpl(session.getMapper(AdminUserMapper.class), null, null, null);
                Function<AdminUserListItemResponse, Long> id = AdminUserListItemResponse::getId;
                var page = svc.pageUsers(0,101,null,null,null,false);
                check(reads,page,id,1,100,2,false,12L,11L);
                assertEquals("teacher", page.getItems().get(0).getRole());
                assertEquals("tnum02", page.getItems().get(0).getTeacherNo());
                assertTrue(page.getItems().get(1).isEmailVerified());
                assertFalse(new com.fasterxml.jackson.databind.ObjectMapper().valueToTree(page.getItems().get(0)).has("password"));
                for (String keyword : List.of("d26u-one","box1","NickOne","FirstOne","LastOne","FirstOneLastOne","LastOneFirstOne","snum01")) {
                    check(reads, svc.pageUsers(1,20,keyword,null,null,false),id,1,20,1,false,11L);
                }
                check(reads,svc.pageUsers(1,20,"tnum02","teacher","disabled",false),id,1,20,1,false,12L);
                check(reads,svc.pageUsers(1,20,"snum03","student","active",true),id,1,20,1,false,13L);
                check(reads,svc.pageUsers(1,1,"snum03",null,null,false),id,1,1,0,false);
                check(reads,svc.pageUsers(1,20,"d26u","teacher","active",false),id,1,20,0,false);
                check(reads,svc.pageUsers(1,2,"d26u",null,null,false),id,1,2,2,true,12L,11L);
                check(reads,svc.pageUsers(1,0,"d26u",null,null,true),id,1,1,3,true,12L);
                check(reads,svc.pageUsers(2,2,"d26u",null,null,true),id,2,2,3,true,11L);
                check(reads,svc.pageUsers(3,2,"d26u",null,null,true),id,3,2,3,true);
            }
        }
    }
}
