package com.noncore.assessment.mapper;

import com.noncore.assessment.mapper.projection.CourseRosterUser;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.AutoMappingUnknownColumnBehavior;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;

class CourseRosterUsersTest {
    @Test
    void returnsOnlySevenRosterFieldsAndSkipsDeletedOrMissingIds() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver", "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL", "sa", "");
        try (var conn = db.getConnection(); var sql = conn.createStatement()) {
            sql.execute("""
                    CREATE TABLE users (id BIGINT PRIMARY KEY, username VARCHAR, nickname VARCHAR,
                        avatar VARCHAR, student_no VARCHAR, first_name VARCHAR, last_name VARCHAR,
                        deleted BOOLEAN, bio VARCHAR)
                    """);
            sql.execute("""
                    INSERT INTO users VALUES (7,'alpha',NULL,'a','S007','宁','张',FALSE,REPEAT('x',4096)),
                                             (8,'deleted','beta',NULL,NULL,NULL,NULL,TRUE,NULL)
                    """);
            var cfg = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
            // A valid record projection must not fall through to unknown-property mapping.
            cfg.setAutoMappingUnknownColumnBehavior(AutoMappingUnknownColumnBehavior.FAILING);
            String file = "mapper/UserMapper.xml";
            try (var in = Resources.getResourceAsStream(file)) {
                new XMLMapperBuilder(in, cfg, file, cfg.getSqlFragments()).parse();
            }
            var ids = List.of(7L, 8L, 7L, 9L);
            try (var session = new SqlSessionFactoryBuilder().build(cfg).openSession()) {
                assertEquals(List.of(new CourseRosterUser(7L, "alpha", null, "a", "S007", "宁", "张")),
                        session.getMapper(UserMapper.class).selectCourseRosterUsersByIds(ids));
            }
            var params = Map.of("userIds", ids);
            var ms = cfg.getMappedStatement(UserMapper.class.getName() + ".selectCourseRosterUsersByIds");
            var bound = ms.getBoundSql(params);
            try (var stmt = conn.prepareStatement(bound.getSql())) {
                cfg.newParameterHandler(ms, params, bound).setParameters(stmt);
                try (var rs = stmt.executeQuery()) {
                    var meta = rs.getMetaData();
                    var labels = new ArrayList<String>();
                    for (int i = 1; i <= meta.getColumnCount(); i++) {
                        labels.add(meta.getColumnLabel(i).toLowerCase(Locale.ROOT));
                    }
                    assertEquals(List.of("id","username","nickname","avatar","studentno","firstname","lastname"), labels);
                }
            }
        }
    }
}
