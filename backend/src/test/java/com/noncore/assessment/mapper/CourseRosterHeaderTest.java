package com.noncore.assessment.mapper;

import com.noncore.assessment.mapper.projection.CourseRosterHeader;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class CourseRosterHeaderTest {
    @Test
    void readsOnlyHeaderWhileKeepingIdTitleOwnerAndSoftDeletion() throws Exception {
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
            sql.execute("CREATE TABLE users (id BIGINT PRIMARY KEY, nickname VARCHAR, username VARCHAR)");
            sql.execute("INSERT INTO users VALUES (4, 'Teacher', 'fixture')");
            sql.execute("""
                    INSERT INTO courses (id,title,teacher_id,deleted,content) VALUES
                        (1,'课程',4,FALSE,REPEAT('x',8192)),(2,NULL,NULL,FALSE,NULL),
                        (3,'Deleted',4,TRUE,NULL),(4,'No joined user',8,FALSE,NULL)
                    """);
            var cfg = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
            String xml = "mapper/CourseMapper.xml";
            try (var in = Resources.getResourceAsStream(xml)) {
                new XMLMapperBuilder(in, cfg, xml, cfg.getSqlFragments()).parse();
            }
            try (var session = new SqlSessionFactoryBuilder().build(cfg).openSession()) {
                var mapper = session.getMapper(CourseMapper.class);
                for (long id : new long[]{1, 2, 3, 4, 5}) {
                    var full = mapper.selectCourseById(id);
                    var header = mapper.selectCourseRosterHeader(id);
                    assertEquals(full == null ? null : new CourseRosterHeader(full.getId(), full.getTitle(),
                            full.getTeacherId()), header);
                }
                assertEquals(8192, mapper.selectCourseById(1L).getContent().length());
                // Check the actual JDBC result, not only the Java projection.
                var params = Map.of("id", 1L);
                var ms = cfg.getMappedStatement(CourseMapper.class.getName() + ".selectCourseRosterHeader");
                var bound = ms.getBoundSql(params);
                try (var stmt = conn.prepareStatement(bound.getSql())) {
                    cfg.newParameterHandler(ms, params, bound).setParameters(stmt);
                    try (var rows = stmt.executeQuery()) {
                        assertTrue(rows.next());
                        var meta = rows.getMetaData();
                        assertEquals(3, meta.getColumnCount());
                        assertEquals("id", meta.getColumnLabel(1).toLowerCase(java.util.Locale.ROOT));
                        assertEquals("title", meta.getColumnLabel(2).toLowerCase(java.util.Locale.ROOT));
                        assertEquals("teacherid", meta.getColumnLabel(3).toLowerCase(java.util.Locale.ROOT));
                        assertFalse(rows.next());
                    }
                }
            }
        }
    }
}
