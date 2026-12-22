package com.noncore.assessment.mapper;

import com.noncore.assessment.mapper.projection.TeacherContactCourse;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class TeacherContactCoursesTest {
    @Test
    void keepsCourseScopeAndOrderWithoutFetchingCourseBodies() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver",
                "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL", "sa", "");
        try (var conn = db.getConnection(); var sql = conn.createStatement()) {
            sql.execute("""
                    CREATE TABLE courses (id BIGINT PRIMARY KEY,title VARCHAR,teacher_id BIGINT,
                        status VARCHAR,created_at TIMESTAMP,deleted BOOLEAN,description VARCHAR,content VARCHAR,
                        cover_image VARCHAR,category VARCHAR,difficulty VARCHAR,duration INT,max_students INT,
                        start_date DATE,end_date DATE,objectives VARCHAR,requirements VARCHAR,price DECIMAL,
                        tags VARCHAR,require_enroll_key BOOLEAN,enroll_key_hash VARCHAR,enrollment_count INT,
                        rating DOUBLE,review_count INT,updated_at TIMESTAMP)
                    """);
            sql.execute("""
                    INSERT INTO courses (id,title,teacher_id,status,created_at,deleted) VALUES
                        (1,'Repeat',7,'published','2026-03-02',FALSE),(2,'Repeat',7,'draft','2026-03-03',FALSE),
                        (3,'Archived',7,'archived','2026-03-01',FALSE),(4,'Deleted',7,'published','2026-03-04',TRUE),
                        (5,'Other',8,'published','2026-03-05',FALSE)
                    """);
            sql.execute("UPDATE courses SET content=REPEAT('x',8192)");
            var cfg = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
            String xml = "mapper/CourseMapper.xml";
            try (var in = Resources.getResourceAsStream(xml)) {
                new XMLMapperBuilder(in, cfg, xml, cfg.getSqlFragments()).parse();
            }
            try (var session = new SqlSessionFactoryBuilder().build(cfg).openSession()) {
                var mapper = session.getMapper(CourseMapper.class);
                var original = mapper.selectCoursesByTeacherId(7L);
                var projected = mapper.selectTeacherContactCourses(7L);
                assertEquals(List.of(2L, 1L, 3L), projected.stream().map(TeacherContactCourse::id).toList());
                assertEquals(original.stream().map(c -> new TeacherContactCourse(c.getId(), c.getTitle(),
                        c.getTeacherId())).toList(), projected);
                assertEquals(3L * 8192L, original.stream().mapToLong(c -> c.getContent().length()).sum());
                assertTrue(mapper.selectTeacherContactCourses(9L).isEmpty());

                var params = Map.of("teacherId", 7L);
                var ms = cfg.getMappedStatement(CourseMapper.class.getName() + ".selectTeacherContactCourses");
                var bound = ms.getBoundSql(params);
                try (var stmt = conn.prepareStatement(bound.getSql())) {
                    cfg.newParameterHandler(ms, params, bound).setParameters(stmt);
                    try (var rows = stmt.executeQuery()) {
                        var meta = rows.getMetaData();
                        assertEquals(3, meta.getColumnCount());
                        for (int i = 0; i < 3; i++) {
                            assertTrue(List.of("id","title","teacherId").get(i).equalsIgnoreCase(meta.getColumnLabel(i+1)));
                        }
                    }
                }
            }
        }
    }
}
