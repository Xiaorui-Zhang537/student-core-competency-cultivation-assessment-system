package com.noncore.assessment.mapper;

import com.noncore.assessment.mapper.projection.ReportGradeTotals;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ReportGradeTotalsTest {
    @Test
    void keepsEveryVisibleGradeStatusAndCountsLegacyNullScore() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver",
                "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL", "sa", "");
        try (var keeper = db.getConnection(); var sql = keeper.createStatement()) {
            sql.execute("CREATE TABLE grades (student_id BIGINT, assignment_id BIGINT,"
                    + " score DECIMAL(5,2), deleted BOOLEAN, status VARCHAR(12))");
            sql.execute("""
                    INSERT INTO grades VALUES
                    (1,10,80.00,FALSE,'draft'),
                    (1,10,20.00,FALSE,'returned'),
                    (1,11,NULL,FALSE,'published'),
                    (1,11,100.00,TRUE,'published'),
                    (1,11,100.00,NULL,'published'),
                    (1,99,100.00,FALSE,'published'),
                    (2,10,100.00,FALSE,'published')
                    """);
            var config = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
            String resource = "mapper/GradeMapper.xml";
            try (var xml = Resources.getResourceAsStream(resource)) {
                new XMLMapperBuilder(xml, config, resource, config.getSqlFragments()).parse();
            }
            try (var session = new SqlSessionFactoryBuilder().build(config).openSession()) {
                var mapper = session.getMapper(GradeMapper.class);
                assertEquals(List.of(new ReportGradeTotals(1L, new BigDecimal("100.00"), 3L)),
                        mapper.selectReportGradeTotals(List.of(1L, 3L), List.of(10L, 11L)));
                var allNull = mapper.selectReportGradeTotals(List.of(1L), List.of(11L)).get(0);
                assertEquals(1L, allNull.rowCount());
                assertEquals(0, allNull.scoreSum().signum());
                assertTrue(mapper.selectReportGradeTotals(List.of(3L), List.of(10L)).isEmpty());
            }
        }
    }
}
