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
            s.execute("CREATE TABLE enrollments(course_id BIGINT, student_id BIGINT, status VARCHAR, enrolled_at DATETIME)");
            for(int i=1;i<=201;i++) s.execute("INSERT INTO courses VALUES("+i+",'Course "+i+"',7,FALSE,"+i+")");
            s.execute("INSERT INTO courses VALUES(202,'Other',8,FALSE,202),(203,'Deleted',7,TRUE,203)");
            s.execute("INSERT INTO users VALUES (1,'a','Alex','a.png','S01',NULL,FALSE),(2,'b','  ',NULL,NULL,'T02',FALSE),(3,'deleted','Bad',NULL,NULL,NULL,TRUE),(4,'c','Alex',NULL,NULL,NULL,FALSE)");
            s.execute("INSERT INTO enrollments VALUES(1,1,'active','2025-01-01 00:00:11'),(1,2,'completed','2025-01-01 00:00:10'),(1,1,'active','2025-01-01 00:00:09'),(201,2,'active','2025-01-01 00:00:20'),(201,1,'active','2025-01-01 00:00:12'),(201,4,'active','2025-01-01 00:00:12'),(1,3,'active','2025-01-01 00:00:30'),(1,4,'dropped','2025-01-01 00:00:50'),(202,1,'active','2025-01-01 00:00:40'),(203,2,'completed','2025-01-01 00:00:40'),(201,2,'completed',NULL),(201,1,'active',NULL)");
            var cfg = new Configuration(new Environment("fixture",new JdbcTransactionFactory(),ds));
            var count = new ReadCounter();
            cfg.addInterceptor(count);
            for (String name:List.of("CourseMapper","UserMapper")) {
                var f="mapper/"+name+".xml";
                try(var in=Resources.getResourceAsStream(f)){new XMLMapperBuilder(in,cfg,f,cfg.getSqlFragments()).parse();}
            }
            cfg.addMapper(TeacherContactEnrollmentMapper.class);
            var factory=new SqlSessionFactoryBuilder().build(cfg);
            for (String kw:Arrays.asList(null,"  ","  S01 ","T02","A_ex","absent")) {
                try(var session=factory.openSession()) {
                    var ctrl=controller(session,7L);
                    count.sql.clear();
                    var actual=Objects.requireNonNull(ctrl.getContacts(kw).getBody()).getData();
                    long actualQueries=count.sql.size();
                    // One header, two batches; only a tied visible course uses the legacy read.
                    assertEquals(kw==null || kw.isBlank() || kw.equals("A_ex") ? 4 : 3, actualQueries);
                    var courses=session.getMapper(CourseMapper.class).selectTeacherContactCourses(7L);
                    String keyword=kw==null || kw.isBlank()?null:"%"+kw.trim()+"%";
                    List<TeacherContactsResponse.Group> expected=new ArrayList<>();
                    for(var course:courses){
                        var rows=session.getMapper(UserMapper.class).selectTeacherContactStudents(course.id(),keyword);
                        if(rows.isEmpty())continue;
                        var people=rows.stream().map(u->TeacherContactsResponse.Person.builder()
                            .id(u.id()).username(u.username()).nickname(u.nickname()).avatar(u.avatar())
                            .displayName(u.nickname()!=null&&!u.nickname().isBlank()?u.nickname():u.username()).build()).toList();
                        expected.add(TeacherContactsResponse.Group.builder().courseId(course.id()).courseTitle(course.title()).students(people).build());
                    }
                    var mapper=new com.fasterxml.jackson.databind.ObjectMapper();
                    assertEquals(mapper.valueToTree(TeacherContactsResponse.builder().groups(expected).build()),mapper.valueToTree(actual));
                }
            }
            try(var session=factory.openSession()) {
                var service = new TeacherContactsServiceImpl(session.getMapper(CourseMapper.class), session.getMapper(UserMapper.class),
                    (ids, keyword) -> { throw new IllegalStateException("fixture unavailable batch"); });
                count.sql.clear();
                var fallback = service.listContactsByCourses(7L, "S01");
                assertEquals(List.of(201L, 1L), fallback.getGroups().stream().map(TeacherContactsResponse.Group::getCourseId).toList());
                assertEquals(202, count.sql.size(), "failed batch preserves the existing per-course reads");
            }
            try(var session=factory.openSession()) {
                count.sql.clear();
                assertTrue(Objects.requireNonNull(controller(session,9L).getContacts(null).getBody()).getData().getGroups().isEmpty());
                assertEquals(1,count.sql.size(),"no owned courses: no enrollment query");
            }
        }
    }

    private static TeacherController controller(SqlSession session,Long id) {
        var service=new TeacherContactsServiceImpl(session.getMapper(CourseMapper.class),session.getMapper(UserMapper.class),session.getMapper(TeacherContactEnrollmentMapper.class));
        return new TeacherController(null,null,null,null,service) {
            @Override protected Long getCurrentUserId(){return id;}
        };
    }
}
