package com.noncore.assessment.service;

import com.noncore.assessment.entity.Course;
import com.noncore.assessment.entity.User;
import com.noncore.assessment.mapper.*;
import com.noncore.assessment.service.impl.TeacherStudentServiceImpl;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;

import java.lang.reflect.Proxy;
import java.math.BigDecimal;
import java.util.List;
import java.util.function.Function;

import static org.junit.jupiter.api.Assertions.*;

class TeacherProfileRankReadTest {
    private static <T> T stub(Class<T> type, Function<String,Object> result) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type},
                (p, method, args) -> result.apply(method.getName())));
    }

    @Test
    void preservesDistinctMembershipAndRereadsTargetInRankingSnapshot() {
        var db = new EmbeddedDatabaseBuilder().setType(EmbeddedDatabaseType.H2).generateUniqueName(true).build();
        try {
            var sql = new JdbcTemplate(db);
            sql.execute("CREATE TABLE courses(id BIGINT PRIMARY KEY, teacher_id BIGINT, deleted BOOLEAN)");
            sql.execute("CREATE TABLE enrollments(course_id BIGINT, student_id BIGINT, status VARCHAR(16))");
            sql.execute("CREATE TABLE grades(student_id BIGINT, score DECIMAL(6,2), status VARCHAR(16), deleted BOOLEAN)");
            sql.update("INSERT INTO courses VALUES(1,9,FALSE),(2,9,FALSE),(3,9,TRUE),(4,10,FALSE)");
            sql.update("""
                INSERT INTO enrollments VALUES (1,11,'completed'),(1,12,'active'),(2,12,'active'),
                (2,13,'active'),(1,14,'active'),(1,15,'dropped'),(3,16,'active'),(4,17,'active')
                """);
            sql.update("""
                INSERT INTO grades VALUES (11,80.01,'published',FALSE),(12,80.01,'published',FALSE),
                (13,80.01,'published',FALSE),(13,80.02,'published',FALSE),(14,99,'draft',FALSE),
                (14,99,'published',TRUE),(14,NULL,'published',FALSE),(15,99,'published',FALSE),
                (16,99,'published',FALSE),(17,99,'published',FALSE)
                """);
            var config = new Configuration(new Environment("rank",new JdbcTransactionFactory(),db));
            config.setLocalCacheScope(org.apache.ibatis.session.LocalCacheScope.STATEMENT);
            config.addMapper(TeacherProfileRankMapper.class);
            try (var session = new SqlSessionFactoryBuilder().build(config).openSession()) {
                var mapper = session.getMapper(TeacherProfileRankMapper.class);
                var decimals = mapper.selectAverages(9L,11L).stream().sorted().map(BigDecimal::stripTrailingZeros).toList();
                assertEquals(List.of(BigDecimal.ZERO, new BigDecimal("80.01"), new BigDecimal("80.01"),
                        new BigDecimal("80.015")), decimals);
                var service = new TeacherStudentServiceImpl(
                        stub(UserMapper.class, m -> User.builder().id(11L).username("synthetic").build()),
                        stub(EnrollmentMapper.class, m -> null),
                        stub(GradeMapper.class, m -> {
                            assertEquals("calculateAverageScore", m);
                            return new BigDecimal("80.01");
                        }),
                        stub(CourseMapper.class, m -> {
                            assertEquals("findCoursesByStudentId",m);
                            return List.of(Course.builder().teacherId(9L).build());
                        }), stub(LessonProgressMapper.class, m -> null),null,null,null,null,null,
                        (teacher, target) -> {
                            // 独立连接在档案平均分读取之后发布新成绩，第二次读取不能复用旧均分。
                            sql.update("UPDATE grades SET score=90 WHERE student_id=11");
                            return mapper.selectAverages(teacher,target);
                        });
                var profile = service.getStudentProfile(9L,11L);
                assertEquals(80.01,profile.getAverageScore());
                assertEquals(3,profile.getRank());
                assertEquals(33.33,profile.getPercentile());
                assertEquals(List.of(BigDecimal.ZERO),mapper.selectAverages(123L,18L).stream()
                        .map(BigDecimal::stripTrailingZeros).toList());
            }
        } finally {
            db.shutdown();
        }
    }
}
