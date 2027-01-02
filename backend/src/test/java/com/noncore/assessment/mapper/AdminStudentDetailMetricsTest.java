package com.noncore.assessment.mapper;

import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.sql.Timestamp;
import java.time.format.DateTimeFormatter;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

public class AdminStudentDetailMetricsTest {
    // H2 lacks MySQL DATE_FORMAT; the exact MySQL expression is checked again on the paired native route.
    public static String dateFormat(Timestamp date, String pattern) {
        assertEquals("%Y-%m-%d %H:%i:%s", pattern);
        return date == null ? null : date.toLocalDateTime().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss"));
    }

    @Test
    void preservesIndependentMetricsAndNullsInOneRead() throws Exception {
        var ds = new UnpooledDataSource("org.h2.Driver", "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL", "sa", "");
        try (var conn = ds.getConnection(); var sql = conn.createStatement()) {
            sql.execute("CREATE ALIAS DATE_FORMAT FOR 'com.noncore.assessment.mapper.AdminStudentDetailMetricsTest.dateFormat'");
            sql.execute("CREATE TABLE enrollments(student_id BIGINT, status VARCHAR, progress DECIMAL(5,2))");
            sql.execute("CREATE TABLE grades(student_id BIGINT, percentage DECIMAL(5,2), deleted BOOLEAN)");
            sql.execute("CREATE TABLE behavior_events(student_id BIGINT, occurred_at TIMESTAMP)");
            sql.execute("CREATE TABLE ability_reports(student_id BIGINT)");
            sql.execute("INSERT INTO enrollments VALUES(1,'active',10),(1,'completed',40),(1,'active',NULL),(1,'dropped',75),(1,NULL,98),(2,'active',0)");
            sql.execute("INSERT INTO grades VALUES(1,70,false),(1,90,false),(1,NULL,false),(1,20,true),(1,55,NULL),(2,0,false),(4,71,false)");
            sql.execute("INSERT INTO behavior_events VALUES(1,'2026-01-03 08:09:10'),(1,'2025-02-04 15:02:01'),(2,'2026-11-01 11:11:11')");
            sql.execute("INSERT INTO ability_reports VALUES(1),(1),(2),(4)");
            var config = new Configuration(new Environment("test", new JdbcTransactionFactory(), ds));
            var reads = new AdminTeacherDetailCountsTest.Reads();
            config.addInterceptor(reads);
            String resource = "mapper/AdminPeopleMapper.xml";
            try (var in = Resources.getResourceAsStream(resource)) {
                new XMLMapperBuilder(in, config, resource, config.getSqlFragments()).parse();
            }
            try (var session = new SqlSessionFactoryBuilder().build(config).openSession()) {
                var mapper = session.getMapper(AdminPeopleMapper.class);
                assertEquals(new AdminPeopleMapper.StudentMetrics(3,25.0,80.0,"2026-01-03 08:09:10",2), mapper.getStudentMetrics(1L));
                assertEquals(new AdminPeopleMapper.StudentMetrics(1,0.0,0.0,"2026-11-01 11:11:11",1), mapper.getStudentMetrics(2L));
                assertEquals(new AdminPeopleMapper.StudentMetrics(0,null,null,null,0), mapper.getStudentMetrics(3L));
                assertEquals(new AdminPeopleMapper.StudentMetrics(0,null,71.0,null,1), mapper.getStudentMetrics(4L));
                assertEquals(4, reads.count, "one SQL statement per student, including fully empty and partial records");
            }
        }
    }
}
