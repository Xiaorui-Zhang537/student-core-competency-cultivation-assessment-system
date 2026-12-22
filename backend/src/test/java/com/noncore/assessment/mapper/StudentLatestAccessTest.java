package com.noncore.assessment.mapper;

import com.noncore.assessment.entity.Enrollment;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.Objects;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class StudentLatestAccessTest {
    @Test
    void latestAccessSpansAllEnrollmentsAndIgnoresNullsAndOtherStudents() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver", "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL", "sa", "");
        try (var keeper = db.getConnection(); var sql = keeper.createStatement()) {
            sql.execute("CREATE TABLE users (id BIGINT PRIMARY KEY, nickname VARCHAR, username VARCHAR)");
            sql.execute("CREATE TABLE courses (id BIGINT PRIMARY KEY, teacher_id BIGINT, title VARCHAR, deleted BOOLEAN)");
            sql.execute("CREATE TABLE enrollments (id BIGINT PRIMARY KEY, student_id BIGINT, course_id BIGINT, status VARCHAR, enrolled_at TIMESTAMP, last_access_time TIMESTAMP)");
            sql.execute("INSERT INTO courses VALUES (1,7,'active course',false),(2,8,'older course',true)");
            sql.execute("""
                    INSERT INTO enrollments VALUES
                        (1,7,1,'active','2025-12-03','2025-12-01 07:08:09'),
                        (2,7,2,'dropped','2025-11-01','2025-12-02 07:08:09'),
                        (3,7,2,'completed','2025-11-01','2025-12-02 07:08:09'),
                        (4,7,1,'active','2025-12-04',NULL),
                        (5,8,1,'active','2025-12-05','2025-12-05 07:08:09'),
                        (6,9,1,'active','2025-12-05',NULL)
                    """);
            var config = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
            String xml = "mapper/EnrollmentMapper.xml";
            try (var stream = Resources.getResourceAsStream(xml)) {
                new XMLMapperBuilder(stream, config, xml, config.getSqlFragments()).parse();
            }
            try (var session = new SqlSessionFactoryBuilder().build(config).openSession()) {
                var mapper = session.getMapper(EnrollmentMapper.class);
                assertEquals(LocalDateTime.of(2025, 12, 2, 7, 8, 9), mapper.selectLatestAccessTimeByStudentId(7L));
                assertNull(mapper.selectLatestAccessTimeByStudentId(9L));
                assertNull(mapper.selectLatestAccessTimeByStudentId(10L));
                for (long studentId : new long[]{7, 8, 9, 10}) {
                    var full = mapper.selectEnrollmentsByStudentId(studentId);
                    assertEquals(full.stream().map(Enrollment::getLastAccessAt).filter(Objects::nonNull)
                            .max(LocalDateTime::compareTo).orElse(null), mapper.selectLatestAccessTimeByStudentId(studentId));
                }
            }
        }
    }
}
