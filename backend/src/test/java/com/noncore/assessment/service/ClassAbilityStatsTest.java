package com.noncore.assessment.service;

import com.noncore.assessment.entity.StudentAbility;
import com.noncore.assessment.mapper.AbilityDimensionMapper;
import com.noncore.assessment.mapper.EnrollmentMapper;
import com.noncore.assessment.mapper.StudentAbilityMapper;
import com.noncore.assessment.service.impl.AbilityServiceImpl;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.h2.jdbcx.JdbcDataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.LongStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;

class ClassAbilityStatsTest {

    private SqlSessionFactory sessions;

    @BeforeEach
    void initializeMappersAndRows() throws Exception {
        var dataSource = new JdbcDataSource();
        dataSource.setURL("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DB_CLOSE_DELAY=-1");
        try (var connection = dataSource.getConnection(); var sql = connection.createStatement()) {
            sql.execute("""
                    CREATE TABLE enrollments (student_id bigint, course_id bigint, status varchar(20));
                    CREATE TABLE ability_dimensions (id bigint primary key, name varchar(30), code varchar(30),
                        description varchar(30), category varchar(30), weight decimal(5,2), max_score decimal(5,2),
                        icon varchar(30), color varchar(30), sort_order integer, is_active boolean,
                        created_at timestamp, updated_at timestamp);
                    CREATE TABLE student_abilities (id bigint primary key, student_id bigint, dimension_id bigint,
                        current_score decimal(5,2), level varchar(20));
                    INSERT INTO enrollments VALUES (1,7,'active'),(2,7,'active'),(2,7,'active'),
                        (3,7,'dropped'),(4,7,'active'),(6000,7,'active'),(9999,8,'active');
                    INSERT INTO ability_dimensions (id, name, code, sort_order, is_active)
                        VALUES (1,'First','a',2,true),(2,'Second','b',1,true),(3,'Inactive','c',3,false);
                    INSERT INTO student_abilities VALUES (1,1,1,80.50,'advanced'),(2,2,1,90.00,'expert'),
                        (3,3,1,100.00,'expert'),(4,2,1,75.25,'unexpected'),(5,4,1,66.00,null),
                        (6,9999,1,100.00,'expert'),(7,6000,1,null,'beginner'),(8,1,3,100.00,'expert');
                    INSERT INTO enrollments SELECT X,8,'active' FROM SYSTEM_RANGE(1,1001);
                    """);
        }
        var configuration = new Configuration(new Environment("test", new JdbcTransactionFactory(), dataSource));
        configuration.setCallSettersOnNulls(true);
        for (String name : List.of("StudentAbilityMapper", "AbilityDimensionMapper", "EnrollmentMapper")) {
            String resource = "mapper/" + name + ".xml";
            try (var input = getClass().getClassLoader().getResourceAsStream(resource)) {
                assertNotNull(input, resource);
                new XMLMapperBuilder(input, configuration, resource, configuration.getSqlFragments()).parse();
            }
        }
        sessions = new SqlSessionFactoryBuilder().build(configuration);
    }

    @Test
    void mapperProjectsOnlyEnrolledRowsAndBoundsLargeRosterParameters() {
        try (var session = sessions.openSession()) {
            var mapper = session.getMapper(StudentAbilityMapper.class);
            assertEquals(Set.of(1L, 2L, 4L, 5L, 7L), mapper.selectClassStatsRows(1L, Set.of(1L, 2L, 4L, 6000L))
                    .stream().map(StudentAbility::getId).collect(Collectors.toSet()));
            assertEquals(List.of(), mapper.selectClassStatsRows(1L, Set.of()));
            Set<Long> thousand = LongStream.rangeClosed(1, 1000).boxed().collect(Collectors.toSet());
            assertEquals(5, mapper.selectClassStatsRows(1L, thousand).size());
            thousand.add(1001L);
            assertEquals(7, mapper.selectClassStatsRows(1L, thousand).size());
        }
    }

    @Test
    void serviceKeepsOrderingCountsDistributionAndRoundingIncludingLargeRoster() {
        try (var session = sessions.openSession()) {
            var service = new AbilityServiceImpl(session.getMapper(AbilityDimensionMapper.class),
                    session.getMapper(StudentAbilityMapper.class), null, null, null, null,
                    session.getMapper(EnrollmentMapper.class), null, null, null);
            var stats = service.getClassAbilityStats(7L, null);
            assertEquals(List.of(2L, 1L), stats.stream().map(row -> row.get("dimensionId")).toList());
            assertEquals(new BigDecimal("0.00"), stats.get(0).get("averageScore"));
            var first = stats.get(1);
            assertEquals(4, first.get("studentCount"));
            assertEquals(4, first.get("assessedCount"));
            assertEquals(new BigDecimal("77.94"), first.get("averageScore"));
            assertEquals(new BigDecimal("90.00"), first.get("maxScore"));
            assertEquals(new BigDecimal("66.00"), first.get("minScore"));
            assertEquals(List.of(Map.of("level", "expert", "count", 1), Map.of("level", "advanced", "count", 1),
                    Map.of("level", "intermediate", "count", 0), Map.of("level", "beginner", "count", 2)),
                    first.get("distributions"));
            assertEquals(List.of(), service.getClassAbilityStats(20L, 1L));
            var large = service.getClassAbilityStats(8L, 1L).get(0);
            assertEquals(1002, large.get("studentCount"));
            assertEquals(6, large.get("assessedCount")); // The unselected row for student 6000 stays excluded.
        }
    }
}
