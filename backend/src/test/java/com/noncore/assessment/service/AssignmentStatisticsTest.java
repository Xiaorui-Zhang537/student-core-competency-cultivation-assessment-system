package com.noncore.assessment.service;

import com.noncore.assessment.mapper.AssignmentMapper;
import com.noncore.assessment.service.impl.AssignmentServiceImpl;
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

class AssignmentStatisticsTest {
    @Test
    void retainsGroupedDetailsAndAccumulatesWideAndNullDatabaseTotals() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver",
                "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DATABASE_TO_LOWER=TRUE", "sa", "");
        try (var connection = db.getConnection(); var sql = connection.createStatement()) {
            sql.execute("""
                    CREATE TABLE assignments (teacher_id BIGINT, course_id BIGINT,
                        status VARCHAR, submission_count INT, deleted BOOLEAN)
                    """);
            sql.execute("""
                    INSERT INTO assignments VALUES
                        (7,11,'published',2147483647,false),(7,11,'published',1,false),
                        (7,11,'draft',null,false),(7,12,'closed',3,false),
                        (8,13,'draft',5,false),(7,11,'draft',10,true)
                    """);
            var config = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
            String xml = "mapper/AssignmentMapper.xml";
            try (var in = Resources.getResourceAsStream(xml)) {
                new XMLMapperBuilder(in, config, xml, config.getSqlFragments()).parse();
            }
            try (var session = new SqlSessionFactoryBuilder().build(config).openSession()) {
                var mapper = session.getMapper(AssignmentMapper.class);
                var service = new AssignmentServiceImpl(mapper, null, null, null, null);
                var ownCourse = service.getAssignmentStatistics(7L, 11L);
                assertTotals(ownCourse, 3, 2, 1, 2147483648L);
                assertEquals(mapper.getAssignmentStatistics(7L, 11L), ownCourse.get("details"));
                assertTotals(service.getAssignmentStatistics(7L, null), 4, 2, 1, 2147483651L);
                assertTotals(service.getAssignmentStatistics(null, 13L), 1, 0, 1, 5);
                assertTotals(service.getAssignmentStatistics(null, null), 5, 2, 2, 2147483656L);
                var empty = service.getAssignmentStatistics(7L, 14L);
                assertTotals(empty, 0, 0, 0, 0);
                assertEquals(List.of(), empty.get("details"));
            }
        }
    }

    private static void assertTotals(Map<String, Object> result, long all, long published,
                                     long draft, long submissions) {
        assertEquals(all, ((Number) result.get("totalAssignments")).longValue());
        assertEquals(published, ((Number) result.get("publishedAssignments")).longValue());
        assertEquals(draft, ((Number) result.get("draftAssignments")).longValue());
        assertEquals(submissions, ((Number) result.get("totalSubmissions")).longValue());
    }
}
