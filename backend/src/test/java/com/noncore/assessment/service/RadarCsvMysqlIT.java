package com.noncore.assessment.service;

import com.noncore.assessment.controller.AbilityAnalyticsController;
import com.noncore.assessment.dto.request.AbilityCompareQuery;
import com.noncore.assessment.dto.request.AbilityRadarQuery;
import com.noncore.assessment.dto.response.CourseStudentPerformanceItem;
import com.noncore.assessment.entity.Course;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.mapper.AbilityAnalyticsMapper;
import com.noncore.assessment.mapper.AbilityReportMapper;
import com.noncore.assessment.mapper.CourseMapper;
import com.noncore.assessment.mapper.EnrollmentMapper;
import com.noncore.assessment.service.impl.AbilityAnalyticsServiceImpl;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import javax.sql.DataSource;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BiFunction;

import static org.junit.jupiter.api.Assertions.*;

/** Run -Dtest=RadarCsvMysqlIT alone against the disposable loopback MySQL fixture. */
class RadarCsvMysqlIT {
    private static <T> T stub(Class<T> type, BiFunction<String, Object[], Object> fn) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type},
                (p, m, args) -> fn.apply(m.getName(), args)));
    }

    private static String[] row(byte[] bytes) {
        var lines = new String(bytes, StandardCharsets.UTF_8).lines().toList();
        assertEquals(2, lines.size());
        return lines.get(1).split(",", -1);
    }

    @Test void gradeChangesAffectCrossClassificationButNotAreaOrComposite() {
        try (var context = new AnnotationConfigApplicationContext(CourseWeightsMysqlIT.Config.class)) {
            var sql = new JdbcTemplate(context.getBean(DataSource.class));
            var tx = new TransactionTemplate(context.getBean(DataSourceTransactionManager.class));
            sql.execute("CREATE TABLE courses(id BIGINT PRIMARY KEY, deleted BOOLEAN)");
            sql.execute("CREATE TABLE enrollments(course_id BIGINT, student_id BIGINT, status VARCHAR(20))");
            sql.execute("CREATE TABLE assignments(id BIGINT PRIMARY KEY, course_id BIGINT, deleted BOOLEAN)");
            sql.execute("CREATE TABLE submissions(id BIGINT PRIMARY KEY, assignment_id BIGINT, student_id BIGINT,"
                    + " submitted_at DATETIME, status VARCHAR(20))");
            sql.execute("CREATE TABLE grades(id BIGINT PRIMARY KEY, assignment_id BIGINT, student_id BIGINT,"
                    + " status ENUM('draft','published','returned'), score INT, max_score INT, deleted BOOLEAN)");
            sql.execute("CREATE TABLE ability_dimensions(id BIGINT PRIMARY KEY, name VARCHAR(100), code VARCHAR(50))");
            sql.execute("CREATE TABLE ability_assessments(id BIGINT PRIMARY KEY, student_id BIGINT, dimension_id BIGINT,"
                    + " assessment_type VARCHAR(20), related_id BIGINT, score INT, max_score INT, assessed_at DATETIME,"
                    + " status VARCHAR(20), deleted BOOLEAN)");
            sql.execute("CREATE TABLE course_ability_weights(course_id BIGINT, dimension_code VARCHAR(50),"
                    + " weight DECIMAL(5,2), updated_at DATETIME)");
            sql.update("INSERT INTO courses VALUES (1,0)");
            sql.update("INSERT INTO enrollments VALUES (1,7,'active')");
            sql.update("INSERT INTO assignments VALUES (11,1,0),(12,1,0)");
            sql.update("INSERT INTO grades VALUES (1,11,7,'published',0,100,0),"
                    + "(2,12,7,'published',100,100,0),(3,11,7,'draft',95,100,0)");
            sql.update("INSERT INTO ability_dimensions VALUES (1,'道德认知','MORAL_COGNITION'),"
                    + "(2,'学习态度','LEARNING_ATTITUDE'),(3,'学习能力','LEARNING_ABILITY'),(4,'学习方法','LEARNING_METHOD')");
            sql.update("INSERT INTO ability_assessments SELECT a.id*10+d.id,7,d.id,'assignment',a.id,80,100,"
                    + "'2026-01-01','completed',0 FROM assignments a CROSS JOIN ability_dimensions d");

            var course = new Course();
            course.setTeacherId(9L);
            var reportReads = new AtomicInteger();
            var service = new AbilityAnalyticsServiceImpl(context.getBean(AbilityAnalyticsMapper.class),
                    stub(CourseMapper.class, (method, args) -> course), null,
                    stub(EnrollmentMapper.class, (method, args) -> {
                        if ("checkEnrollmentExists".equals(method)) return 1;
                        return true;
                    }), null,
                    stub(AbilityReportMapper.class, (method, args) -> {
                        reportReads.incrementAndGet();
                        return List.of();
                    }), null);
            var roster = stub(AnalyticsQueryService.class, (method, args) -> {
                assertEquals("findRadarExportStudent", method);
                assertEquals(List.of(9L, 1L, 7L), List.of(args));
                var item = new CourseStudentPerformanceItem();
                item.setStudentId(7L);
                item.setStudentName("synthetic");
                return Optional.of(item);
            });
            var controller = new AbilityAnalyticsController(service, roster, null) {
                @Override protected Long getCurrentUserId() { return 9L; }
            };
            var one = new AbilityRadarQuery();
            one.setCourseId(1L);
            one.setStudentId(7L);
            var both = new AbilityCompareQuery();
            both.setCourseId(1L);
            both.setStudentId(7L);
            both.setAssignmentIdsA(List.of(11L));
            both.setAssignmentIdsB(List.of(12L));
            tx.executeWithoutResult(ignored -> {
                var first = controller.exportRadarCsv(one, "single");
                var a = row(first.getBody());
                assertEquals(20, a.length);
                assertEquals("64.0", a[3]);
                assertEquals("B", a[4]);
                assertEquals("50.0", a[17]);
                var b = row(controller.exportCompareCsv(both, "single").getBody());
                assertEquals(43, b.length);
                assertEquals(List.of("64.0","B","64.0","A","0.0"), List.of(b[3],b[4],b[5],b[6],b[7]));
                assertEquals("-100.0", b[42]);
            });
            both.setAssignmentIdsB(null);
            // 单组解释仅执行一次区间聚合，后续普通对比的 B 仍应为全量作业。
            tx.executeWithoutResult(ignored -> {
                reportReads.set(0);
                service.getDimensionInsightsForStudent(both, 7L);
                assertEquals(1, reportReads.get());
                assertNull(both.getAssignmentIdsB());
                var comparison = service.getRadarCompare(both, 9L);
                assertEquals(3, reportReads.get());
                assertEquals(-50.0, comparison.getDeltasAB().get(4).doubleValue());
                assertEquals(0.0, comparison.getCompositeDeltaAB().doubleValue());
                both.setAssignmentIdsB(List.of(11L));
                assertEquals(0.0, service.getRadarCompare(both, 9L).getDeltasAB().get(4).doubleValue());
                assertEquals(4, reportReads.get());
            });
            sql.update("UPDATE enrollments SET status='dropped'");
            assertThrows(BusinessException.class, () -> tx.execute(t -> service.getRadarCompare(both, 9L)));
            assertEquals(4, reportReads.get());
            assertThrows(BusinessException.class, () -> tx.execute(t -> controller.exportRadarCsv(one, "single")));
        }
    }
}
