package com.noncore.assessment.mapper;

import com.github.pagehelper.PageInterceptor;
import com.noncore.assessment.dto.response.StudentCourseResponse;
import com.noncore.assessment.service.impl.EnrollmentServiceImpl;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.Properties;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class StudentCourseDifficultyTest {
    @Test
    void pagedMapperAndServiceReturnStoredDifficultyOnlyForMatchingEnrollments() throws Exception {
        // Preserve the JDBC column labels (including our camel-case aliases) as MySQL does.
        var db = new UnpooledDataSource("org.h2.Driver", "jdbc:h2:mem:" + UUID.randomUUID()
                + ";MODE=MySQL;DATABASE_TO_UPPER=FALSE", "sa", "");
        try (var keeper = db.getConnection(); var sql = keeper.createStatement()) {
            createTables(sql);
            sql.execute("INSERT INTO courses(id,title,difficulty) VALUES (1,'Lab A','advanced'),(2,'Lab B',NULL),(3,'Lab C','beginner'),(4,'Lab D','intermediate')");
            sql.execute("INSERT INTO enrollments(student_id,course_id,progress,enrolled_at) VALUES (7,1,40,'2025-05-04'),(7,2,60,'2025-05-03'),(7,3,95,'2025-05-01'),(8,4,80,'2025-05-08')");

            try (var session = sessions(db).openSession()) {
                var service = new EnrollmentServiceImpl(session.getMapper(EnrollmentMapper.class), null, null, null, null, null);
                var page = service.getStudentCoursesPaged(7L, 1, 2, null);
                assertEquals(3L, page.getTotal());
                assertEquals(2, page.getTotalPages());
                assertEquals(List.of(1L, 2L), page.getItems().stream().map(StudentCourseResponse::getId).toList());
                assertEquals("advanced", page.getItems().get(0).getDifficulty());
                assertNull(page.getItems().get(1).getDifficulty());
                assertEquals(60.0, page.getItems().get(1).getProgress());
                var second = service.getStudentCoursesPaged(7L, 2, 2, null);
                assertEquals(3L, second.getItems().get(0).getId());
                assertEquals("beginner", second.getItems().get(0).getDifficulty());
                var filtered = service.getStudentCoursesPaged(7L, 1, 2, "  Lab B  ");
                assertEquals(1L, filtered.getTotal());
                assertEquals(2L, filtered.getItems().get(0).getId());
                assertTrue(service.getStudentCoursesPaged(7L, 1, 12, "Lab D").getItems().isEmpty());
                assertEquals("intermediate", service.getStudentCoursesPaged(8L, 1, 12, "Lab D").getItems().get(0).getDifficulty());
            }
        }
    }

    @Test
    void equalEnrollmentTimesHaveOneOrderAcrossPageBoundaries() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver", "jdbc:h2:mem:" + UUID.randomUUID()
                + ";MODE=MySQL;DATABASE_TO_UPPER=FALSE", "sa", "");
        try (var keeper = db.getConnection(); var sql = keeper.createStatement()) {
            createTables(sql);
            for (int n = 0; n < 27; n++) {
                long course = fixtureCourse(n);
                String stamp = n == 0 ? "'2025-05-04'" : n >= 25 ? "NULL" : "'2025-05-03'";
                sql.execute("INSERT INTO courses(id,title) VALUES (" + course + ",'"
                        + (n % 2 == 0 ? "even" : "odd") + " " + n + "')");
                sql.execute("INSERT INTO enrollments VALUES (" + (100+n) + ",7," + course + "," + n + "," + stamp + ")");
            }
            // Primary sort (newest time first; nulls last), descending unique enrollment ID within each tie.
            var order = new ArrayList<Integer>();
            order.add(0);
            for (int n = 24; n >= 1; n--) order.add(n);
            order.addAll(List.of(26, 25));
            try (var session = sessions(db).openSession()) {
                var service = new EnrollmentServiceImpl(session.getMapper(EnrollmentMapper.class), null, null, null, null, null);
                for (String keyword : List.of("", "  even  ")) {
                    var expected = order.stream().filter(n -> keyword.isEmpty() || n % 2 == 0).toList();
                    var actual = new ArrayList<Long>();
                    for (int offset = 0; offset < expected.size(); offset += 12) {
                        var page = service.getStudentCoursesPaged(7L, offset / 12 + 1, 12, keyword);
                        assertEquals(expected.size(), page.getTotal().intValue());
                        assertEquals((expected.size() + 11) / 12, page.getTotalPages());
                        for (var row : page.getItems()) {
                            actual.add(row.getId());
                            assertEquals(fixtureCourse(row.getProgress().intValue()), row.getId().longValue());
                        }
                    }
                    assertEquals(expected.size(), actual.stream().distinct().count(), "duplicates or missing enrollments");
                    assertEquals(expected.stream().map(StudentCourseDifficultyTest::fixtureCourse).toList(), actual);
                }
            }
        }
    }

    private static long fixtureCourse(int n) {
        return 101L + (17 * n % 27);
    }

    private static void createTables(Statement sql) throws Exception {
        sql.execute("CREATE TABLE users (id BIGINT PRIMARY KEY, last_name VARCHAR, first_name VARCHAR, nickname VARCHAR, username VARCHAR)");
        sql.execute("CREATE TABLE courses (id BIGINT PRIMARY KEY, title VARCHAR, description VARCHAR, category VARCHAR, difficulty VARCHAR, cover_image VARCHAR, teacher_id BIGINT)");
        sql.execute("CREATE TABLE enrollments (id BIGINT AUTO_INCREMENT PRIMARY KEY, student_id BIGINT, course_id BIGINT, progress DOUBLE, enrolled_at TIMESTAMP)");
    }

    private static SqlSessionFactory sessions(UnpooledDataSource db) throws Exception {
        var config = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
        var paging = new PageInterceptor();
        var props = new Properties();
        props.setProperty("helperDialect", "mysql");
        paging.setProperties(props);
        config.addInterceptor(paging);
        String resource = "mapper/EnrollmentMapper.xml";
        try (var stream = Resources.getResourceAsStream(resource)) {
            new XMLMapperBuilder(stream, config, resource, config.getSqlFragments()).parse();
        }
        return new SqlSessionFactoryBuilder().build(config);
    }
}
