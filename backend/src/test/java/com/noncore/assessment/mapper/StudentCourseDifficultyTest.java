package com.noncore.assessment.mapper;

import com.github.pagehelper.PageInterceptor;
import com.noncore.assessment.dto.response.StudentCourseResponse;
import com.noncore.assessment.service.impl.EnrollmentServiceImpl;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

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
            sql.execute("CREATE TABLE users (id BIGINT PRIMARY KEY, last_name VARCHAR, first_name VARCHAR, nickname VARCHAR, username VARCHAR)");
            sql.execute("CREATE TABLE courses (id BIGINT PRIMARY KEY, title VARCHAR, description VARCHAR, category VARCHAR, difficulty VARCHAR, cover_image VARCHAR, teacher_id BIGINT)");
            sql.execute("CREATE TABLE enrollments (student_id BIGINT, course_id BIGINT, progress DOUBLE, enrolled_at TIMESTAMP)");
            sql.execute("INSERT INTO courses(id,title,difficulty) VALUES (1,'Lab A','advanced'),(2,'Lab B',NULL),(3,'Lab C','beginner'),(4,'Lab D','intermediate')");
            sql.execute("INSERT INTO enrollments VALUES (7,1,40,'2025-05-04'),(7,2,60,'2025-05-03'),(7,3,95,'2025-05-01'),(8,4,80,'2025-05-08')");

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
            try (var session = new SqlSessionFactoryBuilder().build(config).openSession()) {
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
}
