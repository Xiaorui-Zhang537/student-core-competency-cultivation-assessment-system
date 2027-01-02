package com.noncore.assessment.mapper;

import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.util.Arrays;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class CourseRosterEnrollmentTest {
    @Test
    void projectedFieldsFollowFullRosterIncludingDuplicateMissingUserAndJdbcNull() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver", "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL", "sa", "");
        try (var keeper = db.getConnection(); var sql = keeper.createStatement()) {
            sql.execute("CREATE TABLE users (id BIGINT PRIMARY KEY, nickname VARCHAR, username VARCHAR)");
            sql.execute("CREATE TABLE enrollments (id BIGINT PRIMARY KEY, student_id BIGINT, course_id BIGINT, status VARCHAR, enrolled_at TIMESTAMP, progress DECIMAL(5,2))");
            sql.execute("INSERT INTO users VALUES (11,'Nickname','student')");
            sql.execute("""
                    INSERT INTO enrollments VALUES
                       (1,11,7,'active','2026-01-01',52.5),
                       (2,11,7,'dropped','2026-01-04',NULL),
                       (3,12,7,'completed','2026-01-03',85.0),
                       (4,NULL,7,'active','2026-01-02',NULL),
                       (5,11,8,'active','2026-01-05',99.0)
                    """);
            for (boolean settersOnNull : new boolean[]{false,true}) {
                var config = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
                config.setCallSettersOnNulls(settersOnNull);
                String xml = "mapper/EnrollmentMapper.xml";
                try (var stream = Resources.getResourceAsStream(xml)) {
                    new XMLMapperBuilder(stream, config, xml, config.getSqlFragments()).parse();
                }
                try (var session = new SqlSessionFactoryBuilder().build(config).openSession()) {
                    var mapper = session.getMapper(EnrollmentMapper.class);
                    var full = mapper.selectEnrollmentsByCourseId(7L);
                    var projected = mapper.selectCourseRosterEnrollments(7L);
                    assertEquals(4, projected.size());
                    for (int i = 0; i < full.size(); i++) {
                        assertEquals(full.get(i).getId(), projected.get(i).getId());
                        assertEquals(full.get(i).getStudentId(), projected.get(i).getStudentId());
                        assertEquals(full.get(i).getProgress(), projected.get(i).getProgress());
                    }
                    assertEquals(Arrays.asList(11L,12L,null,11L), projected.stream().map(row -> row.getStudentId()).toList());
                    assertEquals(settersOnNull ? null : 0.0, projected.get(0).getProgress());
                    assertTrue(mapper.selectCourseRosterEnrollments(99L).isEmpty());
                }
            }
        }
    }
}
