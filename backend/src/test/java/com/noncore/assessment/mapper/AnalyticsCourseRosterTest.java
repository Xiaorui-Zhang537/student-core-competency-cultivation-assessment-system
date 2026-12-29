package com.noncore.assessment.mapper;

import com.noncore.assessment.mapper.projection.CourseRosterUser;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.sql.Connection;
import java.util.ArrayList;
import java.util.Locale;
import java.util.Map;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class AnalyticsCourseRosterTest {
    @Test
    void projectsReportFieldsAndNotificationIdsWithoutChangingEnrollmentOrderOrMultiplicity() throws Exception {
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
            sql.execute("UPDATE users SET first_name='Given', last_name='Family' WHERE id=1");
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
                var wide = mapper.selectStudentsByCourseId(10L);
                var projected = mapper.selectAnalyticsCourseRosterUsers(10L);
                assertEquals(wide.stream().map(u -> new CourseRosterUser(u.getId(), u.getUsername(),
                        u.getNickname(), u.getAvatar(), u.getStudentNo(), u.getFirstName(), u.getLastName())).toList(),
                        projected);
                assertEquals(List.of(3L, 2L, 1L, 1L), projected.stream().map(CourseRosterUser::id).toList());
                assertEquals(4L * 4096, wide.stream().mapToLong(u -> u.getBio().length()).sum());
                assertEquals(27, columns(conn, cfg, "selectStudentsByCourseId").size());
                assertEquals(List.of("id", "username", "nickname", "avatar", "studentno", "firstname", "lastname"),
                        columns(conn, cfg, "selectAnalyticsCourseRosterUsers"));
                assertTrue(mapper.selectAnalyticsCourseRosterUsers(12L).isEmpty());
                assertEquals(List.of("id"), columns(conn, cfg, "selectCourseNotificationRecipientIds"));
                assertEquals(wide.stream().map(u -> u.getId()).toList(), mapper.selectCourseNotificationRecipientIds(10L));
                assertTrue(mapper.selectCourseNotificationRecipientIds(12L).isEmpty());
                // Equal enrollment dates have no ordering guarantee, but neither row may disappear.
                sql.execute("UPDATE enrollments SET enrolled_at=40 WHERE course_id=10 AND student_id=3");
                session.clearCache();
                var tied = mapper.selectAnalyticsCourseRosterUsers(10L).stream().map(CourseRosterUser::id).toList();
                assertEquals(List.of(2L, 3L), tied.subList(0, 2).stream().sorted().toList());
                assertEquals(List.of(1L, 1L), tied.subList(2, tied.size()));
                var recipientIds = mapper.selectCourseNotificationRecipientIds(10L);
                assertEquals(List.of(2L, 3L), recipientIds.subList(0, 2).stream().sorted().toList());
                assertEquals(List.of(1L, 1L), recipientIds.subList(2, recipientIds.size()));
            }
        }
    }

    private List<String> columns(Connection conn, Configuration cfg, String query) throws Exception {
        var params = Map.of("courseId", 10L);
        var ms = cfg.getMappedStatement(UserMapper.class.getName() + "." + query);
        var bound = ms.getBoundSql(params);
        try (var stmt = conn.prepareStatement(bound.getSql())) {
            cfg.newParameterHandler(ms, params, bound).setParameters(stmt);
            try (var rows = stmt.executeQuery()) {
                var meta = rows.getMetaData();
                var labels = new ArrayList<String>();
                for (int i = 1; i <= meta.getColumnCount(); i++) {
                    labels.add(meta.getColumnLabel(i).toLowerCase(Locale.ROOT));
                }
                return labels;
            }
        }
    }
}
