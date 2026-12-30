package com.noncore.assessment.service;

import com.noncore.assessment.entity.Assignment;
import com.noncore.assessment.mapper.AssignmentMapper;
import com.noncore.assessment.mapper.EnrollmentMapper;
import com.noncore.assessment.mapper.SubmissionMapper;
import com.noncore.assessment.mapper.projection.AssignmentSubmissionCounts;
import com.noncore.assessment.service.impl.AssignmentServiceImpl;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.h2.jdbcx.JdbcDataSource;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;

class AssignmentSubmissionStatsTest {
    @Test
    void readsZeroAndMixedStatusRowsWithTheActualMyBatisMapping() throws Exception {
        var source = new JdbcDataSource();
        source.setURL("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DATABASE_TO_LOWER=TRUE");
        try (var keepOpen = source.getConnection(); var sql = keepOpen.createStatement()) {
            sql.execute("CREATE TABLE submissions (assignment_id bigint, student_id bigint, status varchar(20))");
            sql.execute("""
                    INSERT INTO submissions VALUES
                        (1058,1,'draft'),(1058,2,'returned'),(1058,2,'submitted'),
                        (1058,3,'graded'),(1058,4,'late'),(1058,5,'rejected'),(1059,1,'graded')
                    """);
            var config = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), source));
            for (String resource : new String[]{"mapper/GradeMapper.xml", "mapper/SubmissionMapper.xml"}) {
                try (var in = getClass().getClassLoader().getResourceAsStream(resource)) {
                    assertNotNull(in);
                    new XMLMapperBuilder(in, config, resource, config.getSqlFragments()).parse();
                }
            }
            var sessions = new SqlSessionFactoryBuilder().build(config);
            try (var session = sessions.openSession()) {
                var mapper = session.getMapper(SubmissionMapper.class);
                assertEquals(new AssignmentSubmissionCounts(6, 1), mapper.countAssignmentSubmissionStatuses(1058L));
                assertEquals(new AssignmentSubmissionCounts(1, 1), mapper.countAssignmentSubmissionStatuses(1059L));
                assertEquals(new AssignmentSubmissionCounts(0, 0), mapper.countAssignmentSubmissionStatuses(1060L));
            }
            sql.execute("UPDATE submissions SET status='graded' WHERE assignment_id=1058 AND status='submitted'");
            try (var session = sessions.openSession()) {
                assertEquals(new AssignmentSubmissionCounts(6, 2),
                        session.getMapper(SubmissionMapper.class).countAssignmentSubmissionStatuses(1058L));
            }
        }
    }

    @Test
    void serviceKeepsEnrollmentDenominatorAndBothClamps() {
        var assignment = new Assignment();
        assignment.setId(1058L);
        assignment.setCourseId(7L);
        var reads = new AtomicInteger();
        var submissionMapper = stub(SubmissionMapper.class, "countAssignmentSubmissionStatuses", 1058L,
                new AssignmentSubmissionCounts(6, 4), reads);
        var service = new AssignmentServiceImpl(stub(AssignmentMapper.class, "selectAssignmentById", 1058L,
                assignment, null), submissionMapper, stub(EnrollmentMapper.class, "countActiveByCourse", 7L,
                3L, null), null, null);
        var stats = service.getSubmissionStats(1058L, 9L);
        assertEquals(1, reads.get());
        assertEquals(3, stats.getTotalEnrolled());
        assertEquals(6, stats.getSubmittedCount());
        assertEquals(4, stats.getGradedCount());
        assertEquals(0, stats.getUnsubmittedCount());
        assertEquals(2, stats.getUngradedCount());
    }

    private static <T> T stub(Class<T> type, String name, long id, Object result, AtomicInteger calls) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type}, (p, method, args) -> {
            assertEquals(name, method.getName());
            assertEquals(id, args[0]);
            if (calls != null) calls.incrementAndGet();
            return result;
        }));
    }
}
