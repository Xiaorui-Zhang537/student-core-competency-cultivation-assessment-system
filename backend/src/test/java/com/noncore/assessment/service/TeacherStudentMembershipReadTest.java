package com.noncore.assessment.service;

import com.noncore.assessment.mapper.CourseMapper;
import com.noncore.assessment.mapper.TeacherStudentMembershipMapper;
import com.noncore.assessment.mapper.projection.StudentCourseMembership;
import org.junit.jupiter.api.Test;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class TeacherStudentMembershipReadTest {
    @Test
    void twoIdentityColumnsMatchFullEnrollmentRowsIncludingDuplicatesAndNullOwner() throws Exception {
        var db = new EmbeddedDatabaseBuilder().setType(EmbeddedDatabaseType.H2).generateUniqueName(true).build();
        try {
            var sql = new JdbcTemplate(db);
            sql.execute("CREATE TABLE courses(id BIGINT PRIMARY KEY,title VARCHAR,teacher_id BIGINT,deleted BOOLEAN,content VARCHAR)");
            sql.execute("CREATE TABLE enrollments(student_id BIGINT,course_id BIGINT,enrolled_at INT,status VARCHAR)");
            sql.update("INSERT INTO courses VALUES (1,'Archived',9,FALSE,'wide'),(2,'Null owner',NULL,FALSE,NULL),"
                    + "(3,'Deleted',9,TRUE,'wide'),(4,'Null-deleted',9,NULL,'wide'),(5,'Other student',10,FALSE,'wide')");
            sql.update("""
                INSERT INTO enrollments VALUES (42,1,30,'dropped'),(42,2,20,NULL),(42,1,10,'completed'),
                (42,3,50,'active'),(42,4,45,'active'),(43,5,60,'active')
                """);
            var f = new SqlSessionFactoryBean();
            f.setDataSource(db);
            f.setMapperLocations(new ClassPathResource("mapper/CourseMapper.xml"));
            var sf = f.getObject();
            var cfg = sf.getConfiguration();
            cfg.addMapper(TeacherStudentMembershipMapper.class);
            var session = new SqlSessionTemplate(sf);
            var narrow = session.getMapper(TeacherStudentMembershipMapper.class);
            var full = session.getMapper(CourseMapper.class);
            for (long student : List.of(42L,43L,44L)) {
                assertEquals(full.findCoursesByStudentId(student).stream()
                        .map(c -> new StudentCourseMembership(c.getId(),c.getTeacherId())).toList(),
                        narrow.selectMemberships(student));
            }
            assertEquals(List.of(new StudentCourseMembership(1L,9L), new StudentCourseMembership(2L,null),
                    new StudentCourseMembership(1L,9L)),narrow.selectMemberships(42L));
            var statement = cfg.getMappedStatement(TeacherStudentMembershipMapper.class.getName()+".selectMemberships");
            try (var c=db.getConnection(); var p=c.prepareStatement(statement.getBoundSql(42L).getSql())) {
                p.setLong(1,42L);
                try (var rs=p.executeQuery()) {
                    assertEquals(2,rs.getMetaData().getColumnCount());
                    assertEquals("id",rs.getMetaData().getColumnLabel(1).toLowerCase(java.util.Locale.ROOT));
                    assertEquals("teacherid",rs.getMetaData().getColumnLabel(2).toLowerCase(java.util.Locale.ROOT));
                }
            }
        } finally {
            db.shutdown();
        }
    }
}
