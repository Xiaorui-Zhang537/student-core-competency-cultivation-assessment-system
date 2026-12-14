package com.noncore.assessment.mapper;

import com.noncore.assessment.mapper.projection.StudentLessonActivityGroup;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;

class StudentLessonActivityGroupsTest {
    @Test
    void keepsNullAndIncompleteGroupsForLastActivityAndScopesByRosterAndCourse() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver",
                "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL", "sa", "");
        try (var keeper = db.getConnection(); var sql = keeper.createStatement()) {
            sql.execute("CREATE TABLE lesson_progress (student_id BIGINT, course_id BIGINT,"
                    + " completed BOOLEAN, last_studied_at DATETIME)");
            sql.execute("""
                    INSERT INTO lesson_progress VALUES
                    (1,7,TRUE,'2026-01-02 12:00:00'),
                    (1,7,TRUE,'2026-01-01 12:00:00'),
                    (1,7,FALSE,NULL),
                    (1,7,NULL,'2026-01-04 12:00:00'),
                    (1,8,TRUE,'2027-01-01 12:00:00'),
                    (3,7,TRUE,'2027-01-02 12:00:00')
                    """);
            var config = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
            String resource = "mapper/LessonProgressMapper.xml";
            try (var xml = Resources.getResourceAsStream(resource)) {
                new XMLMapperBuilder(xml, config, resource, config.getSqlFragments()).parse();
            }
            try (var session = new SqlSessionFactoryBuilder().build(config).openSession()) {
                var mapper = session.getMapper(LessonProgressMapper.class);
                var rows = mapper.selectLessonActivityGroups(List.of(1L, 2L), 7L);
                assertEquals(3, rows.size());
                assertEquals(Set.of(
                        new StudentLessonActivityGroup(1L, true, 2L, LocalDateTime.parse("2026-01-02T12:00")),
                        new StudentLessonActivityGroup(1L, false, 1L, null),
                        new StudentLessonActivityGroup(1L, null, 1L, LocalDateTime.parse("2026-01-04T12:00"))
                ), Set.copyOf(rows));
            }
        }
    }
}
