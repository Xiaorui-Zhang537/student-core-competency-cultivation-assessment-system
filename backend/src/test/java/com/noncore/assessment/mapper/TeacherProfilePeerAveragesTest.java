package com.noncore.assessment.mapper;

import com.noncore.assessment.controller.TeacherStudentController;
import com.noncore.assessment.entity.*;
import com.noncore.assessment.mapper.projection.StudentCourseMembership;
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

import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.util.*;
import java.util.function.Function;

import static org.junit.jupiter.api.Assertions.*;

class TeacherProfilePeerAveragesTest {
    @Intercepts(@Signature(type=StatementHandler.class, method="prepare", args={Connection.class, Integer.class}))
    public static class Reads implements Interceptor {
        int count;
        public Object intercept(Invocation call) throws Throwable { count++; return call.proceed(); }
    }

    private static <T> T stub(Class<T> type, Function<String,Object> responses) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(),new Class<?>[]{type},
                (proxy, method, args) -> responses.apply(method.getName())));
    }

    @Test
    void ranksDistinctActivePeersWithBoundedGradeReads() throws Exception {
        var ds = new UnpooledDataSource("org.h2.Driver", "jdbc:h2:mem:"+UUID.randomUUID()+";MODE=MySQL","sa","");
        try (var keeper = ds.getConnection(); var sql = keeper.createStatement()) {
            sql.execute("CREATE TABLE grades(student_id BIGINT, score DECIMAL(10,2), status VARCHAR, deleted BOOLEAN)");
            sql.execute("""
                    INSERT INTO grades VALUES (1,60,'published',false),(1,80,'published',false),
                    (2,70,'published',false),(3,80,'published',false),(4,0,'published',false),
                    (4,100,'draft',false),(5,100,'published',true),(6,NULL,'published',false),
                    (901,100,'published',false)
                    """);
            var config = new Configuration(new Environment("test",new JdbcTransactionFactory(),ds));
            config.setLocalCacheScope(LocalCacheScope.STATEMENT);
            var reads = new Reads();
            config.addInterceptor(reads);
            String xml = "mapper/GradeMapper.xml";
            try (var in = Resources.getResourceAsStream(xml)) {
                new XMLMapperBuilder(in,config,xml,config.getSqlFragments()).parse();
            }
            try (var session = new SqlSessionFactoryBuilder().build(config).openSession()) {
                List<Long> peers = new ArrayList<>();
                // 500 other members, a duplicate active enrollment and an absent ID.
                for (long i=2; i<=501; i++) peers.add(i);
                peers.add(3L); peers.add(null);
                var user = User.builder().id(1L).username("fixture").build();
                var courses = stub(CourseMapper.class, m -> switch(m) {
                    case "selectStudentCourseMemberships" -> List.of(new StudentCourseMembership(1L,7L));
                    default -> throw new AssertionError(m);
                });
                var service = new TeacherStudentServiceImpl(stub(UserMapper.class,m -> user),
                        stub(EnrollmentMapper.class,m -> "selectActivePeerIdsByTeacher".equals(m)? peers:null),
                        session.getMapper(GradeMapper.class), courses, stub(LessonProgressMapper.class,m -> null),
                        null,null,null,null,null);
                var controller = new TeacherStudentController(service,null) {
                    @Override protected Long getCurrentUserId() { return 7L; }
                };
                var data = controller.getStudentProfile(1L).getBody().getData();
                assertEquals(70.0,data.getAverageScore());
                assertEquals(2,data.getRank()); // equal scores are not ahead
                assertEquals(99.8,data.getPercentile()); // includes peers with no published score
                int populatedReads = reads.count;
                peers.clear();
                reads.count = 0;
                var solo = controller.getStudentProfile(1L).getBody().getData();
                assertEquals(1,solo.getRank());
                assertEquals(100.0,solo.getPercentile());
                assertEquals(2,reads.count,"subject plus single peer average batch");
                // No published rows still count as zero. This must hold on either side of zero.
                peers.addAll(List.of(2L, 4L, 5L));
                sql.execute("UPDATE grades SET score=-1 WHERE student_id=1");
                var negative = controller.getStudentProfile(1L).getBody().getData();
                assertEquals(4,negative.getRank());
                assertEquals(0.0,negative.getPercentile());
                sql.execute("UPDATE grades SET status='draft' WHERE student_id=1");
                var noGrades = controller.getStudentProfile(1L).getBody().getData();
                assertEquals(0.0,noGrades.getAverageScore());
                assertEquals(2,noGrades.getRank());
                assertEquals(66.67,noGrades.getPercentile());
                assertEquals(3,populatedReads,"subject plus two bounded peer average batches");
            }
        }
    }
}
