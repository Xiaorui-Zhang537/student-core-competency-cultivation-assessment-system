package com.noncore.assessment.mapper;

import com.noncore.assessment.controller.admin.AdminPeopleController;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.exception.ErrorCode;
import com.noncore.assessment.service.admin.impl.AdminPeopleServiceImpl;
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
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class AdminTeacherDetailCountsTest {
    @Intercepts(@Signature(type = StatementHandler.class, method = "prepare", args = {Connection.class, Integer.class}))
    public static class Reads implements Interceptor {
        int count;
        public Object intercept(Invocation invocation) throws Throwable {
            count++;
            return invocation.proceed();
        }
    }

    @Test
    void ordinaryDetailKeepsIndependentCountsAndLoadsThemTogether() throws Exception {
        var ds = new UnpooledDataSource("org.h2.Driver", "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL", "sa", "");
        try (var keeper = ds.getConnection(); var sql = keeper.createStatement()) {
            sql.execute("""
                    CREATE TABLE users(id BIGINT PRIMARY KEY, username VARCHAR, email VARCHAR, password VARCHAR, role VARCHAR,
                    status VARCHAR, avatar VARCHAR, nickname VARCHAR, first_name VARCHAR, last_name VARCHAR, student_no VARCHAR,
                    teacher_no VARCHAR, gender VARCHAR, mbti VARCHAR, bio VARCHAR, birthday DATE, country VARCHAR, province VARCHAR,
                    city VARCHAR, phone VARCHAR, school VARCHAR, subject VARCHAR, grade VARCHAR, email_verified BOOLEAN,
                    deleted BOOLEAN, created_at TIMESTAMP, updated_at TIMESTAMP)
                    """);
            sql.execute("INSERT INTO users(id, role, nickname, password, deleted) VALUES (7,'teacher','Mixed','fixture',false), (8,'teacher','Empty','fixture',false), (9,'student','Student','fixture',false), (10,'teacher','Deleted','fixture',true)");
            sql.execute("CREATE TABLE courses(id BIGINT PRIMARY KEY, teacher_id BIGINT, deleted BOOLEAN)");
            sql.execute("CREATE TABLE assignments(id BIGINT PRIMARY KEY, teacher_id BIGINT, course_id BIGINT, deleted BOOLEAN)");
            sql.execute("CREATE TABLE enrollments(course_id BIGINT, student_id BIGINT, status VARCHAR)");
            sql.execute("INSERT INTO courses VALUES (1,7,false),(2,7,false),(3,7,true),(4,7,null),(5,20,false)");
            // Author ownership differs from course ownership; even an assignment on a deleted course still counts for its author.
            sql.execute("INSERT INTO assignments VALUES (1,7,1,false),(2,7,5,false),(3,7,3,false),(4,20,1,false),(5,7,1,true),(6,7,1,null)");
            sql.execute("INSERT INTO enrollments VALUES (1,41,'active'),(1,42,'active'),(2,41,'active'),(2,43,'active'),(1,44,'completed'),(2,45,'dropped'),(2,46,null),(3,47,'active'),(4,48,'active'),(5,49,'active')");

            var config = new Configuration(new Environment("test", new JdbcTransactionFactory(), ds));
            config.setLocalCacheScope(LocalCacheScope.STATEMENT);
            var reads = new Reads();
            config.addInterceptor(reads);
            for (String xml : List.of("mapper/UserMapper.xml", "mapper/AdminPeopleMapper.xml")) {
                try (var in = Resources.getResourceAsStream(xml)) {
                    new XMLMapperBuilder(in, config, xml, config.getSqlFragments()).parse();
                }
            }
            try (var session = new SqlSessionFactoryBuilder().build(config).openSession()) {
                var service = new AdminPeopleServiceImpl(session.getMapper(UserMapper.class), session.getMapper(AdminPeopleMapper.class));
                var controller = new AdminPeopleController(service, null);
                for (long teacher : List.of(7L, 8L)) {
                    reads.count = 0;
                    var response = controller.getTeacher(teacher);
                    assertEquals(200, response.getStatusCode().value());
                    var envelope = response.getBody();
                    assertNotNull(envelope);
                    assertEquals(200, envelope.getCode());
                    var detail = envelope.getData();
                    assertEquals(teacher, detail.getTeacher().getId());
                    assertEquals(teacher == 7 ? "Mixed" : "Empty", detail.getTeacher().getNickname());
                    assertNull(detail.getTeacher().getPassword());
                    assertEquals(teacher == 7 ? 2L : 0L, detail.getCourses());
                    assertEquals(teacher == 7 ? 3L : 0L, detail.getAssignments());
                    assertEquals(teacher == 7 ? 4L : 0L, detail.getActiveEnrollments());
                    assertEquals(2, reads.count, "profile plus independent statistics");
                }
                for (long id : List.of(9L, 10L, 11L)) {
                    reads.count = 0;
                    var error = assertThrows(BusinessException.class, () -> service.getTeacherDetail(id));
                    assertEquals((id == 9 ? ErrorCode.INVALID_PARAMETER : ErrorCode.USER_NOT_FOUND).getCode(), error.getCode());
                    assertEquals(1, reads.count, "invalid teachers never load statistics");
                }
            }
        }
    }
}
