package com.noncore.assessment.service;

import com.noncore.assessment.mapper.LessonProgressMapper;
import com.noncore.assessment.service.impl.LessonServiceImpl;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.util.UUID;
import static org.junit.jupiter.api.Assertions.assertEquals;

class StudentLessonNotesReadTest {
    @Test
    void readsOnlyTheCurrentStudentLessonTextAndPreservesEmptyAndWhitespace() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver", "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL","sa","");
        try (var connection = db.getConnection(); var sql = connection.createStatement()) {
            sql.execute("""
                    CREATE TABLE lesson_progress (id BIGINT PRIMARY KEY, student_id BIGINT, lesson_id BIGINT,
                    course_id BIGINT, progress DECIMAL(5,2), completed BOOLEAN, watch_time INT, view_count INT,
                    last_position INT, status VARCHAR(32), notes TEXT, rating INT, started_at TIMESTAMP,
                    completed_at TIMESTAMP, created_at TIMESTAMP, updated_at TIMESTAMP, last_studied_at TIMESTAMP,
                    UNIQUE(student_id,lesson_id))
                    """);
            String note = "  学习笔记\n第二行 📝  ";
            sql.executeUpdate("INSERT INTO lesson_progress(id,student_id,lesson_id,notes) VALUES "
                    + "(1,7,20,NULL),(2,7,21,''),(3,8,21,'Another notebook'),(4,7,22,NULL),(5,7,23,'   ')");
            try (var update=connection.prepareStatement("UPDATE lesson_progress SET notes=? WHERE id=1")) {
                update.setString(1, note);
                update.executeUpdate();
            }
            var config = new Configuration(new Environment("fixture",new JdbcTransactionFactory(),db));
            String xml="mapper/LessonProgressMapper.xml";
            try (var in=Resources.getResourceAsStream(xml)) {
                new XMLMapperBuilder(in,config,xml,config.getSqlFragments()).parse();
            }
            try (var session=new SqlSessionFactoryBuilder().build(config).openSession()) {
                var service=new LessonServiceImpl(null,null,session.getMapper(LessonProgressMapper.class),null,null);
                assertEquals(note, service.getLessonNotes(7L,20L));
                assertEquals("", service.getLessonNotes(7L,21L));
                assertEquals("Another notebook", service.getLessonNotes(8L,21L));
                assertEquals("", service.getLessonNotes(7L,22L));
                assertEquals("   ", service.getLessonNotes(7L,23L));
                assertEquals("", service.getLessonNotes(7L,24L));
            }
        }
    }
}
