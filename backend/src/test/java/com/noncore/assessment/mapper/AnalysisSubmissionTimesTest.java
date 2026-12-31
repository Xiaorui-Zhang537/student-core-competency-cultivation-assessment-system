package com.noncore.assessment.mapper;

import com.noncore.assessment.entity.Submission;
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

class AnalysisSubmissionTimesTest {
    @Test
    void historyProjectionsPreserveTheirRequiredFieldsWithoutLoadingSubmissionBodies() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver",
                "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL", "sa", "");
        try (var keeper = db.getConnection(); var sql = keeper.createStatement()) {
            sql.execute("CREATE TABLE users (id BIGINT PRIMARY KEY, avatar VARCHAR)");
            sql.execute("CREATE TABLE courses (id BIGINT PRIMARY KEY, title VARCHAR)");
            sql.execute("CREATE TABLE assignments (id BIGINT PRIMARY KEY, course_id BIGINT, title VARCHAR)");
            sql.execute("""
                    CREATE TABLE submissions (id BIGINT PRIMARY KEY, assignment_id BIGINT, student_id BIGINT,
                        submitted_at TIMESTAMP, created_at TIMESTAMP, updated_at TIMESTAMP, content VARCHAR,
                        file_name VARCHAR, file_path VARCHAR, submission_count INT, status VARCHAR, is_late BOOLEAN)
                    """);
            sql.execute("INSERT INTO users VALUES (7, 'avatar')");
            sql.execute("INSERT INTO courses VALUES (20, 'course')");
            sql.execute("INSERT INTO assignments VALUES (10, 20, 'assignment')");
            sql.execute("""
                    INSERT INTO submissions (id, assignment_id, student_id, status, submitted_at,
                            created_at, content, file_path, is_late)
                    SELECT X, CASE WHEN MOD(X, 5)=0 THEN 11 ELSE 10 END, 7,
                           CASE WHEN MOD(X, 3)=0 THEN 'draft' ELSE 'returned' END,
                           CASE WHEN MOD(X, 2)=0 THEN TIMESTAMP '2020-01-01 01:02:03' ELSE NULL END,
                           DATEADD('SECOND', X, TIMESTAMP '2020-01-01 01:02:03'), REPEAT('x',8192), '/synthetic', MOD(X,7)=0
                    FROM SYSTEM_RANGE(1,200)
                    """);
            sql.execute("INSERT INTO submissions (id, assignment_id, student_id) VALUES (201, 10, 8)");
            var config = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
            for (String xml : new String[]{"mapper/GradeMapper.xml", "mapper/SubmissionMapper.xml"}) {
                try (var stream = Resources.getResourceAsStream(xml)) {
                    new XMLMapperBuilder(stream, config, xml, config.getSqlFragments()).parse();
                }
            }
            try (var session = new SqlSessionFactoryBuilder().build(config).openSession()) {
                var mapper = session.getMapper(SubmissionMapper.class);
                var full = mapper.selectByStudentId(7L);
                var times = mapper.selectAnalysisSubmissionTimes(7L);
                var events = mapper.selectActivitySubmissionEvents(7L);
                assertEquals(200, times.size());
                assertEquals(full.size(), events.size());
                assertEquals(full.size(), times.size());
                assertEquals(200L * 8192, full.stream().map(Submission::getContent).mapToLong(String::length).sum());
                for (int i = 0; i < full.size(); i++) {
                    var expected = full.get(i);
                    var event = events.get(i);
                    assertEquals(expected.getId(), event.getId());
                    assertEquals(expected.getAssignmentId(), event.getAssignmentId());
                    assertEquals(expected.getCreatedAt(), event.getCreatedAt());
                    assertEquals(expected.getSubmittedAt(), event.getSubmittedAt());
                    assertEquals(expected.getStatus(), event.getStatus());
                    assertEquals(expected.getIsLate(), event.getIsLate());
                    assertEquals(expected.getAssignmentTitle(), event.getAssignmentTitle());
                    assertEquals(expected.getCourseName(), event.getCourseName());
                    assertNull(event.getContent());
                    assertNull(event.getFilePath());
                    assertNull(event.getAvatar());
                    var actual = times.get(i);
                    assertEquals(expected.getId(), actual.getId());
                    assertEquals(expected.getAssignmentId(), actual.getAssignmentId());
                    assertEquals(expected.getSubmittedAt(), actual.getSubmittedAt());
                    assertNull(actual.getContent());
                    assertNull(actual.getFilePath());
                    assertNull(actual.getAssignmentTitle());
                    assertNull(actual.getCourseName());
                    assertNull(actual.getAvatar());
                }
                assertTrue(mapper.selectAnalysisSubmissionTimes(9L).isEmpty());
                assertTrue(mapper.selectActivitySubmissionEvents(9L).isEmpty());
            }
        }
    }
}
