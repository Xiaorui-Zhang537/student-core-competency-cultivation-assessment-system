package com.noncore.assessment.mapper;

import com.noncore.assessment.controller.TeacherStudentController;
import com.noncore.assessment.entity.User;
import com.noncore.assessment.service.impl.TeacherStudentServiceImpl;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.*;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.math.BigDecimal;
import java.util.*;
import java.util.function.BiFunction;

import static org.junit.jupiter.api.Assertions.*;

class TeacherProfileMembershipTest {
    private static <T> T stub(Class<T> type, BiFunction<String,Object[],Object> fn) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(),new Class<?>[]{type},
                (proxy,method,args) -> fn.apply(method.getName(),args)));
    }

    @Test
    void readsTheSameDistinctActivePeersAcrossOwnedCoursesInOneQuery() throws Exception {
        var ds = new UnpooledDataSource("org.h2.Driver", "jdbc:h2:mem:"+UUID.randomUUID()+";MODE=MySQL","sa","");
        try (var connection=ds.getConnection(); var sql=connection.createStatement()) {
            sql.execute("CREATE TABLE courses(id BIGINT PRIMARY KEY, teacher_id BIGINT, deleted BOOLEAN, created_at TIMESTAMP)");
            sql.execute("CREATE TABLE enrollments(student_id BIGINT, course_id BIGINT, status VARCHAR, enrolled_at TIMESTAMP, last_access_time TIMESTAMP)");
            sql.execute("INSERT INTO courses SELECT X,7,FALSE,CURRENT_TIMESTAMP FROM SYSTEM_RANGE(1,201)");
            sql.execute("INSERT INTO courses VALUES (202,7,TRUE,CURRENT_TIMESTAMP),(203,8,FALSE,CURRENT_TIMESTAMP)");
            sql.execute("""
                    INSERT INTO enrollments(student_id,course_id,status) VALUES
                    (1,1,'completed'),(2,1,'active'),(2,201,'active'),(3,201,'active'),
                    (4,2,'completed'),(5,202,'active'),(6,203,'active')
                    """);
            var config=new Configuration(new Environment("test",new JdbcTransactionFactory(),ds));
            config.setLocalCacheScope(LocalCacheScope.STATEMENT);
            var reads=new TeacherProfilePeerAveragesTest.Reads();
            config.addInterceptor(reads);
            for (String xml: List.of("mapper/CourseMapper.xml","mapper/EnrollmentMapper.xml")) {
                try (var in=Resources.getResourceAsStream(xml)) {
                    new XMLMapperBuilder(in,config,xml,config.getSqlFragments()).parse();
                }
            }
            try (var session=new SqlSessionFactoryBuilder().build(config).openSession()) {
                var rankedIds=new ArrayList<Long>();
                var grades=stub(GradeMapper.class,(method,args) -> switch(method) {
                    case "calculateAverageScore" -> BigDecimal.TEN;
                    case "selectPeerAverageScores" -> {
                        for (Object id : (List<?>)args[0]) rankedIds.add((Long)id);
                        yield List.of(BigDecimal.TEN);
                    }
                    default -> throw new AssertionError(method);
                });
                var service=new TeacherStudentServiceImpl(
                        stub(UserMapper.class,(m,a) -> User.builder().id(1L).username("fixture").build()),
                        session.getMapper(EnrollmentMapper.class),grades,session.getMapper(CourseMapper.class),
                        stub(LessonProgressMapper.class,(m,a) -> null),null,null,null,null,null);
                var controller=new TeacherStudentController(service,null) {
                    @Override protected Long getCurrentUserId() { return 7L; }
                };
                var profile=controller.getStudentProfile(1L).getBody().getData();
                assertEquals(Set.of(1L,2L,3L),new HashSet<>(rankedIds));
                assertEquals(3,rankedIds.size());
                assertEquals(1,profile.getRank());
                int many=reads.count;
                // A completed target keeps its own profile even with no active peers.
                sql.execute("DELETE FROM courses WHERE id BETWEEN 2 AND 201");
                sql.execute("DELETE FROM enrollments WHERE student_id=2 AND course_id=1");
                rankedIds.clear();
                reads.count=0;
                var solo=controller.getStudentProfile(1L).getBody().getData();
                assertEquals(List.of(1L),rankedIds);
                assertEquals(100.0,solo.getPercentile());
                // Includes unchanged target-course intersection and latest-access reads.
                assertAll(() -> assertEquals(3,many,"201 owned courses"), () -> assertEquals(3,reads.count,"one owned course"));
            }
        }
    }
}
