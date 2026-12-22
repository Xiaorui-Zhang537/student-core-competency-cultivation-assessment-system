package com.noncore.assessment.mapper;

import com.noncore.assessment.mapper.projection.TeacherContactStudent;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class TeacherContactStudentsTest {
    @Test
    void readsOnlyContactColumnsWithoutChangingRosterSearchOrderOrMultiplicity() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver",
                "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL", "sa", "");
        try (var conn = db.getConnection(); var sql = conn.createStatement()) {
            sql.execute("""
                    CREATE TABLE users (id BIGINT PRIMARY KEY, username VARCHAR, nickname VARCHAR,
                        avatar VARCHAR, student_no VARCHAR, teacher_no VARCHAR, deleted BOOLEAN,
                        password VARCHAR, bio VARCHAR, email VARCHAR, role VARCHAR, status VARCHAR,
                        first_name VARCHAR, last_name VARCHAR, gender VARCHAR, mbti VARCHAR,
                        birthday DATE, country VARCHAR, province VARCHAR, city VARCHAR, phone VARCHAR,
                        school VARCHAR, subject VARCHAR, grade VARCHAR, email_verified BOOLEAN,
                        created_at TIMESTAMP, updated_at TIMESTAMP)
                    """);
            sql.execute("CREATE TABLE enrollments (course_id BIGINT, student_id BIGINT, status VARCHAR, enrolled_at INT)");
            sql.execute("""
                    INSERT INTO users (id, username, nickname, avatar, student_no, teacher_no, deleted)
                    VALUES (1, 'alice', 'Alice Chen', 'a', 'S001', NULL, FALSE),
                           (2, 'beth', '  ', NULL, 'S002', 'T002', FALSE),
                           (3, 'chris', NULL, 'c', 'S003', NULL, FALSE),
                           (4, 'dropped', 'Dropped', NULL, NULL, NULL, FALSE),
                           (5, 'deleted', 'Deleted', NULL, NULL, NULL, TRUE)
                    """);
            sql.execute("UPDATE users SET bio=REPEAT('x',4096), password='synthetic-password-column'");
            sql.execute("""
                    INSERT INTO enrollments VALUES (10,1,'active',20),(10,2,'completed',40),
                        (10,3,'active',50),(10,1,'active',10),(10,4,'dropped',60),
                        (10,5,'active',70),(11,1,'active',80)
                    """);
            var cfg = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
            String file = "mapper/UserMapper.xml";
            try (var in = Resources.getResourceAsStream(file)) {
                new XMLMapperBuilder(in, cfg, file, cfg.getSqlFragments()).parse();
            }
            try (var session = new SqlSessionFactoryBuilder().build(cfg).openSession()) {
                var mapper = session.getMapper(UserMapper.class);
                for (var kw : Arrays.asList(null, "%Chen%", "%beth%", "%S003%", "%T002%", "%S_0%", "%absent%")) {
                    var before = kw == null ? mapper.selectStudentsByCourseId(10L)
                                            : mapper.selectStudentsByCourseIdWithSearch(10L, kw);
                    var after = mapper.selectTeacherContactStudents(10L, kw);
                    var expected = before.stream().map(u -> new TeacherContactStudent(u.getId(),
                            u.getUsername(), u.getNickname(), u.getAvatar())).toList();
                    assertEquals(expected, after);
                    if (kw == null) {
                        assertEquals(List.of(3L, 2L, 1L, 1L), after.stream().map(TeacherContactStudent::id).toList());
                        assertEquals(4L * 4096L, before.stream().mapToLong(u -> u.getBio().length()).sum());
                    }
                    // Assert the actual JDBC result metadata: a narrow object alone does not establish a narrow SELECT.
                    var params = new HashMap<String, Object>();
                    params.put("courseId", 10L);
                    params.put("keyword", kw);
                    var ms = cfg.getMappedStatement(UserMapper.class.getName() + ".selectTeacherContactStudents");
                    var bound = ms.getBoundSql(params);
                    try (var stmt = conn.prepareStatement(bound.getSql())) {
                        cfg.newParameterHandler(ms, params, bound).setParameters(stmt);
                        try (var rows = stmt.executeQuery()) {
                            var meta = rows.getMetaData();
                            assertEquals(4, meta.getColumnCount());
                            for (int i = 0; i < 4; i++) {
                                assertTrue(List.of("id","username","nickname","avatar").get(i)
                                        .equalsIgnoreCase(meta.getColumnLabel(i + 1)));
                            }
                        }
                    }
                }
                assertTrue(mapper.selectTeacherContactStudents(12L, null).isEmpty());
            }
        }
    }
}
