package com.noncore.assessment.service;

import com.github.pagehelper.PageInterceptor;
import com.noncore.assessment.config.AiConfigProperties;
import com.noncore.assessment.dto.response.TeacherStudentActivityResponse.ActivityEventDto;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.mapper.*;
import com.noncore.assessment.mapper.projection.StudentCourseMembership;
import com.noncore.assessment.service.impl.AiConversationServiceImpl;
import com.noncore.assessment.service.impl.TeacherStudentServiceImpl;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.executor.statement.StatementHandler;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.plugin.*;
import org.apache.ibatis.session.*;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;

import javax.sql.DataSource;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.*;
import java.util.function.Function;

import static org.junit.jupiter.api.Assertions.*;

class TeacherActivityAiTest {
    DataSource database() {
        return new UnpooledDataSource("org.h2.Driver", "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL", "sa", "");
    }

    @Intercepts(@Signature(type=StatementHandler.class, method="prepare", args={Connection.class,Integer.class}))
    public static class Trace implements Interceptor {
        final List<String> sql = new ArrayList<>();
        public Object intercept(Invocation call) throws Throwable {
            sql.add(((StatementHandler)call.getTarget()).getBoundSql().getSql().strip()
                    .replaceAll("\\s+", " ").toLowerCase(Locale.ROOT));
            return call.proceed();
        }
        List<String> drain() { var copy = List.copyOf(sql); sql.clear(); return copy; }
    }

    private static <T> T stub(Class<T> type, Function<String,Object> action) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type}, (p,m,a)->action.apply(m.getName())));
    }

    private static TeacherStudentService timeline(AiConversationService ai) {
        return new TeacherStudentServiceImpl(null, stub(EnrollmentMapper.class,m->null), null,
                null,
                stub(LessonProgressMapper.class,m->m.equals("selectTeacherRecentLessons") ? List.of() : null),
                null, stub(SubmissionMapper.class,m->List.of()), ai, stub(CommunityService.class,m->null), null, null,
                stub(TeacherStudentMembershipMapper.class,m->List.of(new StudentCourseMembership(101L,71L))));
    }

    private static SqlSession openSession(DataSource source, Trace trace) throws Exception {
        var config = new Configuration(new Environment("fixture",new JdbcTransactionFactory(),source));
        config.setLocalCacheScope(LocalCacheScope.STATEMENT);
        config.addInterceptor(trace);
        var pages = new PageInterceptor();
        var props = new Properties();
        props.setProperty("helperDialect","mysql");
        props.setProperty("reasonable","true");
        props.setProperty("supportMethodsArguments","true");
        props.setProperty("params","count=countSql");
        pages.setProperties(props);
        config.addInterceptor(pages);
        for (String name : List.of("AiConversationMapper","AiMessageMapper")) {
            String path = "mapper/" + name + ".xml";
            try (var in = Resources.getResourceAsStream(path)) {
                new XMLMapperBuilder(in,config,path,config.getSqlFragments()).parse();
            }
        }
        return new SqlSessionFactoryBuilder().build(config).openSession(true);
    }

    private static void conversation(JdbcTemplate db, long id, long student, String title, boolean pinned, boolean archived,
                                     boolean deleted, LocalDateTime time, LocalDateTime updated) {
        db.update("INSERT INTO ai_conversations (id,user_id,title,model,pinned,archived,deleted,last_message_at,updated_at) VALUES (?,?,?,'glm-4.6',?,?,?,?,?)",
                id,student,title,pinned,archived,deleted,time == null ? null : Timestamp.valueOf(time),Timestamp.valueOf(updated));
    }

    private static void message(JdbcTemplate db, int id, long conv, long student, String role, String content, LocalDateTime time) {
        db.update("INSERT INTO ai_messages(id,conversation_id,user_id,role,content,created_at) VALUES(?,?,?,?,?,?)",
                id,conv,student,role,content,Timestamp.valueOf(time));
    }

    @Test
    void teacherUsesOriginalOrderedOwnerCheckedWindowsButNotTheirTotals() throws Exception {
        var source = database();
        try (var keepAlive = source.getConnection()) {
            var db = new JdbcTemplate(new SingleConnectionDataSource(keepAlive,true));
            db.execute("CREATE TABLE ai_conversations(id BIGINT PRIMARY KEY,user_id BIGINT,title VARCHAR(120),model VARCHAR(100),"
                    + "provider VARCHAR(40),pinned BOOLEAN,archived BOOLEAN,deleted BOOLEAN,last_message_at DATETIME,"
                    + "created_at DATETIME,updated_at DATETIME)");
            db.execute("CREATE TABLE ai_messages(id BIGINT PRIMARY KEY,conversation_id BIGINT,user_id BIGINT,"
                    + "role VARCHAR(40),content TEXT,attachments TEXT,created_at DATETIME)");
            var time = LocalDate.now().minusDays(1).atStartOfDay();
            var old = time.minusDays(20);
            for (int i=1; i<=200; i++) conversation(db,i,7,"old",false,false,false,old.plusSeconds(i),old);
            conversation(db,201,7,"pinned archived",true,true,false,time,time.plusMinutes(1));
            conversation(db,202,7,"newer but not pinned",false,false,false,time.plusHours(2),time.plusHours(2));
            conversation(db,203,7,"deleted",true,false,true,time.plusHours(3),time.plusHours(3));
            conversation(db,204,7,"older update on same last-message time",true,false,false,time,time);
            String question = "0123456789".repeat(4);
            for (int i=1; i<=104; i++) {
                String role = i==98 ? "UsEr" : i==99 || i>100 ? "user" : "assistant";
                String text = i==98 ? "  " + question + "  " : i==99 ? "   " : i>100 ? "outside first 100" : "fixture";
                message(db,i,201,7,role,text,time.plusSeconds(i));
            }
            conversation(db,205,9,"title without messages",false,false,false,time,time);
            conversation(db,206,10,"title without user content",false,false,false,time,time);
            message(db,105,206,10,"user",null,time);
            message(db,106,206,10,"assistant","not a user",time.plusSeconds(1));
            conversation(db,207,11,"no timestamp",false,false,false,null,time);
            conversation(db,208,12,"out of window",false,false,false,old,old);
            conversation(db,209,13,"alias fallback",false,false,false,time,time);
            db.update("UPDATE ai_conversations SET model='z-ai/glm-4.5-air' WHERE id=209");

            var trace = new Trace();
            try (var session = openSession(source,trace)) {
                var opts = new AiConfigProperties();
                var ai = new AiConversationServiceImpl(session.getMapper(AiConversationMapper.class),
                        session.getMapper(AiMessageMapper.class),null,opts,new AiModelRegistryService(opts,null));
                var teacher = timeline(ai);
                // Capture the actual row/ownership SQL and public totals before measuring the timeline.
                var conv = ai.listConversations(7L,null,null,null,1,1);
                assertEquals(203L,conv.getTotal());
                assertEquals(201L,conv.getItems().get(0).getId());
                var msgs = ai.listMessages(7L,201L,1,100);
                assertEquals(104L,msgs.getTotal());
                assertEquals(100,msgs.getItems().size());
                assertEquals(100L,msgs.getItems().get(99).getId());
                List<String> legacySql = trace.drain();
                assertEquals(5,legacySql.size());
                List<String> rows = legacySql.stream().filter(q -> !q.startsWith("select count")).toList();
                assertEquals(3,rows.size());
                assertTrue(rows.get(0).contains("order by pinned desc, last_message_at desc, updated_at desc"));
                assertTrue(rows.get(1).contains("where id = ? and user_id = ? and deleted = 0"));
                assertTrue(rows.get(2).contains("order by created_at asc"));
                assertEquals(101L,ai.listMessages(7L,201L,2,100).getItems().get(0).getId());
                trace.drain();

                record Case(long student, boolean hasConversation, String title) {}
                for (var c : List.of(new Case(7,true,question.substring(0,32)),new Case(8,false,null),
                        new Case(9,true,"title without messages"),new Case(10,true,"title without user content"),
                        new Case(11,true,null),new Case(12,true,null))) {
                    var events = teacher.getStudentActivity(71L,c.student,7,10).getRecentEvents();
                    var expected = c.title == null ? List.of() : List.of(c.title);
                    assertEquals(expected,events.stream().map(ActivityEventDto::getTitle).toList());
                    assertTrue(events.stream().allMatch(e -> e.getEventType().equals("ai") && e.getCourseId()==null
                            && e.getCourseTitle()==null && e.getDurationSeconds()==null && e.getLink()==null
                            && new Timestamp(e.getOccurredAt().getTime()).toLocalDateTime().equals(time)));
                    List<String> actual = trace.drain();
                    assertEquals(c.hasConversation ? rows : rows.subList(0,1),actual,"student="+c.student);
                }
                // The owned-message read retains the existing normalization update, not just the two SELECTs.
                assertEquals("alias fallback",teacher.getStudentActivity(71L,13L,7,10).getRecentEvents().get(0).getTitle());
                assertEquals("glm-4.5-air",db.queryForObject("SELECT model FROM ai_conversations WHERE id=209",String.class));
                assertEquals(1,trace.drain().stream().filter(q->q.startsWith("update ai_conversations")).count());
                assertThrows(BusinessException.class,()->teacher.getStudentActivity(72L,7L,7,10));
                assertTrue(trace.drain().isEmpty());
                assertThrows(BusinessException.class,()->ai.listFirstMessagesForActivity(9L,201L));
                assertEquals(List.of(rows.get(1)),trace.drain(),"ownership failure stops before any message read");
            }
        }
    }
}
