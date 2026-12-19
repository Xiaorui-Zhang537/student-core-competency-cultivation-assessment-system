package com.noncore.assessment.mapper;

import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class AnalysisAssignmentFieldsTest {
    @Test
    void keepsCourseRowsAndDateFieldsWithoutLoadingDescriptionsOrRequirements() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver",
                "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL", "sa", "");
        try (var keeper = db.getConnection(); var sql = keeper.createStatement()) {
            sql.execute("CREATE TABLE courses (id BIGINT PRIMARY KEY, title VARCHAR)");
            sql.execute("CREATE TABLE users (id BIGINT PRIMARY KEY, nickname VARCHAR, username VARCHAR)");
            sql.execute("""
                    CREATE TABLE assignments (id BIGINT PRIMARY KEY, course_id BIGINT, teacher_id BIGINT,
                        title VARCHAR, description VARCHAR, requirements VARCHAR, max_score DECIMAL(8,2),
                        due_date TIMESTAMP, allow_late BOOLEAN, max_attempts INT, file_types VARCHAR,
                        status VARCHAR, assignment_type VARCHAR, lesson_id BIGINT, submission_count INT,
                        created_at TIMESTAMP, updated_at TIMESTAMP, deleted BOOLEAN)
                    """);
            sql.execute("INSERT INTO courses VALUES (20, 'course')");
            sql.execute("INSERT INTO users VALUES (7, 'teacher', 'user')");
            sql.execute("""
                    INSERT INTO assignments (id, course_id, teacher_id, title, status, deleted, created_at,
                        due_date, description, requirements)
                    SELECT X, 20, CASE WHEN MOD(X,5)=0 THEN 8 ELSE 7 END, 'repeated title',
                        CASE WHEN MOD(X,2)=0 THEN 'published' ELSE 'draft' END, FALSE,
                        CASE WHEN X=1 THEN NULL ELSE DATEADD('DAY', X, DATE '2020-01-01') END,
                        CASE WHEN MOD(X,3)=0 THEN NULL ELSE TIMESTAMP '2020-09-01 08:30:00' END,
                        REPEAT('x',4096), REPEAT('y',2048)
                    FROM SYSTEM_RANGE(1,200)
                    """);
            sql.execute("INSERT INTO assignments (id,course_id,deleted) VALUES (201,21,FALSE),(202,20,TRUE)");
            var config = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
            String xml = "mapper/AssignmentMapper.xml";
            try (var stream = Resources.getResourceAsStream(xml)) {
                new XMLMapperBuilder(stream, config, xml, config.getSqlFragments()).parse();
            }
            try (var session = new SqlSessionFactoryBuilder().build(config).openSession()) {
                var mapper = session.getMapper(AssignmentMapper.class);
                var before = mapper.selectAssignmentsByCourseId(20L);
                var after = mapper.selectAnalysisAssignmentsByCourseId(20L);
                assertEquals(200, before.size());
                assertEquals(before.size(), after.size());
                long textChars = 0;
                for (int i = 0; i < before.size(); i++) {
                    var a = before.get(i);
                    var b = after.get(i);
                    textChars += a.getDescription().length() + a.getRequirements().length();
                    assertEquals(a.getId(), b.getId());
                    assertEquals(a.getStatus(), b.getStatus());
                    assertEquals(a.getDeleted(), b.getDeleted());
                    assertEquals(a.getCreatedAt(), b.getCreatedAt());
                    assertEquals(a.getDueDate(), b.getDueDate());
                    assertNull(b.getDescription());
                    assertNull(b.getRequirements());
                    assertNull(b.getTitle());
                    assertNull(b.getCourseName());
                    assertNull(b.getTeacherName());
                }
                assertEquals(1_228_800L, textChars);
                assertTrue(mapper.selectAnalysisAssignmentsByCourseId(22L).isEmpty());
            }
        }
    }
}
