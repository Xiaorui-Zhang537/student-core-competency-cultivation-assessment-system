package com.noncore.assessment.mapper;

import com.noncore.assessment.controller.TeacherController;
import com.noncore.assessment.dto.response.TeacherContactsResponse;
import com.noncore.assessment.service.impl.TeacherContactsServiceImpl;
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

class TeacherContactsBatchTest {
    @Intercepts(@Signature(type=StatementHandler.class, method="prepare", args={Connection.class,Integer.class}))
    public static final class ReadCounter implements Interceptor {
        final List<String> sql = new ArrayList<>();
        public Object intercept(Invocation i) throws Throwable {
            sql.add(((StatementHandler)i.getTarget()).getBoundSql().getSql());
            return i.proceed();
        }
    }

    @Test
    void batchesOnlyOwnedCoursesWithoutChangingContactGroups() throws Exception {
        var ds = new UnpooledDataSource("org.h2.Driver","jdbc:h2:mem:"+UUID.randomUUID()+";MODE=MySQL","sa","");
        try (var c=ds.getConnection(); var s=c.createStatement()) {
            s.execute("CREATE TABLE courses(id BIGINT PRIMARY KEY, title VARCHAR, teacher_id BIGINT, deleted BOOLEAN, created_at INT)");
            s.execute("CREATE TABLE users(id BIGINT PRIMARY KEY, username VARCHAR, nickname VARCHAR, avatar VARCHAR, student_no VARCHAR, teacher_no VARCHAR, deleted BOOLEAN)");
            s.execute("CREATE TABLE enrollments(course_id BIGINT, student_id BIGINT, status VARCHAR, enrolled_at INT)");
            for(int i=1;i<=201;i++) s.execute("INSERT INTO courses VALUES("+i+",'Course "+i+"',7,FALSE,"+i+")");
            s.execute("INSERT INTO courses VALUES(202,'Other',8,FALSE,202),(203,'Deleted',7,TRUE,203)");
            s.execute("INSERT INTO users VALUES (1,'a','Alex','a.png','S01',NULL,FALSE),(2,'b','  ',NULL,NULL,'T02',FALSE),(3,'deleted','Bad',NULL,NULL,NULL,TRUE),(4,'c','Alex',NULL,NULL,NULL,FALSE)");
            s.execute("INSERT INTO enrollments VALUES(1,1,'active',11),(1,2,'completed',10),(1,1,'active',9),(201,2,'active',20),(201,1,'active',12),(201,4,'active',12),(1,3,'active',30),(1,4,'dropped',50),(202,1,'active',40),(203,2,'completed',40)");
            var cfg = new Configuration(new Environment("fixture",new JdbcTransactionFactory(),ds));
            var count = new ReadCounter();
            cfg.addInterceptor(count);
            for (String name:List.of("CourseMapper","UserMapper")) {
                var f="mapper/"+name+".xml";
                try(var in=Resources.getResourceAsStream(f)){new XMLMapperBuilder(in,cfg,f,cfg.getSqlFragments()).parse();}
            }
            var factory=new SqlSessionFactoryBuilder().build(cfg);
            for (String kw:Arrays.asList(null,"  ","  S01 ","T02","A_ex","absent")) {
                try(var session=factory.openSession()) {
                    var ctrl=controller(session,7L);
                    count.sql.clear();
                    var groups=Objects.requireNonNull(ctrl.getContacts(kw).getBody()).getData().getGroups();
                    var ids=groups.stream().map(TeacherContactsResponse.Group::getCourseId).toList();
                    if ("absent".equals(kw)) assertTrue(groups.isEmpty());
                    else {
                        assertEquals(List.of(201L,1L),ids);
                        var first=groups.get(0);
                        assertEquals("Course 201",first.getCourseTitle());
                        var people=groups.get(1).getStudents();
                        if (kw==null || kw.isBlank()) {
                            assertEquals(List.of(1L,2L,1L),people.stream().map(TeacherContactsResponse.Person::getId).toList());
                            assertEquals(List.of("Alex","b","Alex"),people.stream().map(TeacherContactsResponse.Person::getDisplayName).toList());
                            assertEquals("a.png",people.get(0).getAvatar());
                            assertEquals("  ",people.get(1).getNickname());
                            assertEquals(2L,first.getStudents().get(0).getId());
                            // Equal enrollment timestamps have no ordering contract.
                            assertEquals(List.of(1L,4L),first.getStudents().subList(1,3).stream().map(TeacherContactsResponse.Person::getId).sorted().toList());
                        } else if (kw.equals("T02")) assertEquals(List.of(2L),people.stream().map(TeacherContactsResponse.Person::getId).toList());
                        else assertEquals(List.of(1L,1L),people.stream().map(TeacherContactsResponse.Person::getId).toList());
                    }
                    assertEquals(3,count.sql.size(),"201 owned courses: 1 header and 2 student batches");
                }
            }
            try(var session=factory.openSession()) {
                count.sql.clear();
                assertTrue(Objects.requireNonNull(controller(session,9L).getContacts(null).getBody()).getData().getGroups().isEmpty());
                assertEquals(1,count.sql.size(),"no owned courses: no enrollment query");
            }
        }
    }

    private static TeacherController controller(SqlSession session,Long id) {
        var service=new TeacherContactsServiceImpl(session.getMapper(CourseMapper.class),session.getMapper(UserMapper.class));
        return new TeacherController(null,null,null,null,service) {
            @Override protected Long getCurrentUserId(){return id;}
        };
    }
}
