package com.noncore.assessment.service;

import com.github.pagehelper.PageInterceptor;
import com.noncore.assessment.dto.response.TeacherStudentActivityResponse.ActivityEventDto;
import com.noncore.assessment.mapper.*;
import com.noncore.assessment.mapper.projection.StudentCourseMembership;
import com.noncore.assessment.service.impl.CommunityServiceImpl;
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

class TeacherActivityCommunityTest {
    DataSource database() {
        return new UnpooledDataSource("org.h2.Driver", "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL", "sa", "");
    }

    @Intercepts(@Signature(type=StatementHandler.class, method="prepare", args={Connection.class,Integer.class}))
    public static class Trace implements Interceptor {
        private final List<String> sql = new ArrayList<>();
        public Object intercept(Invocation call) throws Throwable {
            sql.add(((StatementHandler)call.getTarget()).getBoundSql().getSql().strip()
                    .replaceAll("\\s+", " ").toLowerCase(Locale.ROOT));
            return call.proceed();
        }
        List<String> drain() { var copy = List.copyOf(sql); sql.clear(); return copy; }
    }

    private static boolean isCount(String sql) { return sql.matches("^select count\\s*\\(.*"); }

    private static <T> T stub(Class<T> type, Function<String,Object> action) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(),new Class<?>[]{type},(p,m,a)->action.apply(m.getName())));
    }

    private static TeacherStudentService timeline(CommunityService community) {
        return new TeacherStudentServiceImpl(null, stub(EnrollmentMapper.class,m->null), null,
                null,
                stub(LessonProgressMapper.class,m->m.equals("selectTeacherRecentLessons") ? List.of() : null),
                null, stub(SubmissionMapper.class,m->List.of()), stub(AiConversationService.class,m->null), community, null, null,
                student -> List.of(new StudentCourseMembership(101L,71L)));
    }

    private static void post(JdbcTemplate db, int id, long student, String status, boolean deleted, String title, LocalDateTime time) {
        db.update("INSERT INTO posts(id, author_id, status, deleted, title, created_at) VALUES(?,?,?,?,?,?)",
                id, student, status, deleted, title, Timestamp.valueOf(time));
    }
    private static void comment(JdbcTemplate db, int id, long student, String status, boolean deleted, String content, LocalDateTime time) {
        db.update("INSERT INTO post_comments(id, author_id, status, deleted, content, created_at) VALUES(?,?,?,?,?,?)",
                id, student, status, deleted, content, Timestamp.valueOf(time));
    }

    @Test
    void timelineReadsTheSameTwoFirstRowsWithoutComputingUnusedTotals() throws Exception {
        var dataSource = database();
        try (var keepAlive = dataSource.getConnection()) {
            var db = new JdbcTemplate(new SingleConnectionDataSource(keepAlive, true));
            db.execute("CREATE TABLE users(id BIGINT PRIMARY KEY,username VARCHAR(40),nickname VARCHAR(40),avatar VARCHAR(60))");
            db.execute("CREATE TABLE posts(id BIGINT PRIMARY KEY,title VARCHAR(80),content TEXT,category VARCHAR(20),"
                    + "author_id BIGINT,pinned BOOLEAN,anonymous BOOLEAN,allow_comments BOOLEAN,views INT,likes_count INT,"
                    + "comments_count INT,status VARCHAR(20),created_at DATETIME,updated_at DATETIME,deleted BOOLEAN)");
            db.execute("CREATE TABLE post_comments(id BIGINT PRIMARY KEY,post_id BIGINT,author_id BIGINT,parent_id BIGINT,"
                    + "content TEXT,likes_count INT,status VARCHAR(20),created_at DATETIME,updated_at DATETIME,deleted BOOLEAN)");
            db.update("INSERT INTO users(id,username,nickname) VALUES(7,'fixture','Fixture'),(12,'tie','Tied rows')");
            var recent = LocalDate.now().minusDays(1).atStartOfDay();
            var old = recent.minusDays(20);
            // Distinct times for the top rows. Legacy ties deliberately have no new ID ordering.
            for (int id = 1; id <= 200; id++) {
                post(db,id,7,"published",false,"old post",old.plusSeconds(id));
                comment(db,id,7,"published",false,"old reply",old.plusSeconds(id));
            }
            String longReply = "答".repeat(31) + "🧪extra"; // 第 32 个 Java 字符单元位于代理对中。
            String longBody = "S".repeat(32768);
            post(db,201,7,"published",false,"visible",recent);
            db.update("UPDATE posts SET content=? WHERE id=201",longBody);
            post(db,202,7,"draft",false,"not published",recent.plusHours(1));
            post(db,203,7,"published",true,"deleted",recent.plusHours(2));
            comment(db,201,7,"hidden",false,longReply,recent.plusMinutes(3));
            comment(db,202,7,"published",true,"deleted",recent.plusHours(2));
            post(db,204,9,"published",false,"post only",recent.plusHours(3));
            comment(db,203,10,"published",false,"reply only",recent.plusHours(3));
            post(db,205,11,"published",false,"out of window",old);
            comment(db,204,11,"published",false,"out of window",old);
            post(db,206,12,"published",false,"tie",recent);
            post(db,207,12,"published",false,"tie",recent);
            comment(db,205,12,"published",false,"same time",recent);

            var config = new Configuration(new Environment("fixture",new JdbcTransactionFactory(),dataSource));
            config.setLocalCacheScope(LocalCacheScope.STATEMENT);
            var trace = new Trace();
            config.addInterceptor(trace);
            var pages = new PageInterceptor();
            var props = new Properties();
            props.setProperty("helperDialect","mysql");
            props.setProperty("reasonable","true");
            props.setProperty("supportMethodsArguments","true");
            props.setProperty("params","count=countSql");
            pages.setProperties(props);
            config.addInterceptor(pages);
            for (String name : List.of("PostMapper","PostCommentMapper")) {
                String path = "mapper/" + name + ".xml";
                try (var in = Resources.getResourceAsStream(path)) {
                    new XMLMapperBuilder(in,config,path,config.getSqlFragments()).parse();
                }
            }
            try (var session = new SqlSessionFactoryBuilder().build(config).openSession()) {
                var community = new CommunityServiceImpl(session.getMapper(PostMapper.class),
                        session.getMapper(PostCommentMapper.class),null,null,null,null,null,null);
                var teacher = timeline(community);
                // Keep the old paginated lists as an executable reference and verify their real totals.
                var firstP = community.getUserPosts(7L,1,1);
                var firstC = community.getUserComments(7L,1,1);
                assertEquals(201L,firstP.getTotal());
                assertEquals(201L,firstC.getTotal());
                assertEquals("visible",firstP.getItems().get(0).getTitle());
                assertEquals(longReply,firstC.getItems().get(0).getContent());
                assertEquals(longBody,firstP.getItems().get(0).getContent());
                var paged = trace.drain();
                assertEquals(4,paged.size(),paged.toString());
                var rowSql = paged.stream().filter(q -> !isCount(q)).toList();
                assertEquals(2,rowSql.size());
                assertTrue(rowSql.stream().allMatch(q -> q.contains("order by") && q.contains("limit")));

                record Case(long student, List<String> types, List<String> titles, List<LocalDateTime> times, int legacyQueries) {}
                for (var c : List.of(
                        new Case(7,List.of("community_answer","community_ask"),List.of(longReply.substring(0,32),"visible"),
                                List.of(recent.plusMinutes(3),recent),4),
                        new Case(8,List.of(),List.of(),List.of(),2),
                        new Case(9,List.of("community_ask"),List.of("post only"),List.of(recent.plusHours(3)),3),
                        new Case(10,List.of("community_answer"),List.of("reply only"),List.of(recent.plusHours(3)),3),
                        new Case(11,List.of(),List.of(),List.of(),4),
                        new Case(12,List.of("community_ask","community_answer"),List.of("tie","same time"),List.of(recent,recent),4))) {
                    community.getUserPosts(c.student,1,1);
                    community.getUserComments(c.student,1,1);
                    var legacy = trace.drain();
                    assertEquals(c.legacyQueries,legacy.size());
                    assertEquals(2,legacy.stream().filter(TeacherActivityCommunityTest::isCount).count());

                    var events = teacher.getStudentActivity(71L,c.student,7,10).getRecentEvents();
                    assertEquals(c.types,events.stream().map(ActivityEventDto::getEventType).toList());
                    assertEquals(c.titles,events.stream().map(ActivityEventDto::getTitle).toList());
                    assertEquals(c.times,events.stream().map(e -> new Timestamp(e.getOccurredAt().getTime()).toLocalDateTime()).toList());
                    assertTrue(events.stream().allMatch(e -> e.getLink()==null && e.getCourseId()==null
                            && e.getCourseTitle()==null && e.getDurationSeconds()==null));
                    assertEquals(List.of(
                            "select p.title as eventtext, p.created_at as createdat from posts p where p.author_id = ? and p.deleted = false and p.status = 'published' order by p.created_at desc limit 1",
                            "select c.content as eventtext, c.created_at as createdat from post_comments c where c.author_id = ? and c.deleted = false order by c.created_at desc limit 1"
                    ),trace.drain(), "same first rows/count policy; only two timeline fields, student=" + c.student);
                }
            }
        }
    }
}
