package com.noncore.assessment.mapper;

import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class TeacherRecentLessonsTest {
    @Test
    void readsDatedLessonsInTheTeachersEnrolledCoursesBeforeApplyingTheLimit() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver", "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL", "sa", "");
        try (var keeper = db.getConnection(); var sql = keeper.createStatement()) {
            sql.execute("CREATE TABLE courses (id BIGINT PRIMARY KEY, teacher_id BIGINT, title VARCHAR, deleted BOOLEAN)");
            sql.execute("CREATE TABLE lessons (id BIGINT PRIMARY KEY, course_id BIGINT, title VARCHAR, deleted BOOLEAN)");
            sql.execute("CREATE TABLE enrollments (student_id BIGINT, course_id BIGINT)");
            sql.execute("CREATE TABLE lesson_progress (student_id BIGINT, lesson_id BIGINT, course_id BIGINT, last_studied_at TIMESTAMP, UNIQUE(student_id, lesson_id))");
            sql.execute("INSERT INTO courses VALUES (1,7,'alpha',false),(2,7,'beta',false),(3,8,'unrelated',false),(4,7,'retired',true),(5,7,'not enrolled',false)");
            sql.execute("INSERT INTO lessons VALUES (10,1,'first',false),(11,2,'second',false),(12,1,'old',false),(13,1,'undated',false),(14,1,'removed',true),(15,3,'other',false),(16,4,'retired',false),(17,5,'absent',false),(18,1,'mismatched course',false)");
            sql.execute("INSERT INTO enrollments VALUES (101,1),(101,2),(101,3),(101,4)");
            sql.execute("""
                    INSERT INTO lesson_progress VALUES
                    (101,10,1,'2026-06-12 01:02:03'),(101,11,2,'2026-06-11 01:02:03'),
                    (101,12,1,'2026-04-01'),(101,13,1,NULL),(101,14,1,'2026-06-13'),
                    (101,15,3,'2026-06-13'),(101,16,4,'2026-06-13'),(101,17,5,'2026-06-13'),
                    (101,18,2,'2026-06-13'),(102,10,1,'2026-06-14')
                    """);
            var cfg = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
            String xml = "mapper/LessonProgressMapper.xml";
            try (var stream = Resources.getResourceAsStream(xml)) {
                new XMLMapperBuilder(stream, cfg, xml, cfg.getSqlFragments()).parse();
            }
            try (var session = new SqlSessionFactoryBuilder().build(cfg).openSession()) {
                var mapper = session.getMapper(LessonProgressMapper.class);
                var cutoff = LocalDateTime.of(2026,6,11,1,2,3);
                var rows = mapper.selectTeacherRecentLessons(7L,101L,cutoff,8);
                assertEquals(List.of(10L,11L), rows.stream().map(r -> r.getLessonId()).toList());
                assertEquals(List.of(1L,2L), rows.stream().map(r -> r.getCourseId()).toList());
                assertEquals(List.of("first","second"), rows.stream().map(r -> r.getLessonTitle()).toList());
                assertEquals(List.of("alpha","beta"), rows.stream().map(r -> r.getCourseTitle()).toList());
                assertEquals(cutoff.atZone(ZoneId.systemDefault()).toInstant(), rows.get(1).getStudiedAt().toInstant());
                assertEquals(rows.subList(0,1), mapper.selectTeacherRecentLessons(7L,101L,cutoff,1));
                assertTrue(mapper.selectTeacherRecentLessons(7L,101L,cutoff.plusMonths(1),8).isEmpty());
            }
        }
    }
}
