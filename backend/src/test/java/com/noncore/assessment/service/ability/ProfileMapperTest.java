package com.noncore.assessment.service.ability;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.noncore.assessment.controller.LiteracyReviewController;
import com.noncore.assessment.controller.GradeController;
import com.noncore.assessment.dto.request.GradeReturnRequest;
import com.noncore.assessment.entity.Grade;
import com.noncore.assessment.mapper.GradeMapper;
import com.noncore.assessment.entity.Course;
import com.noncore.assessment.entity.User;
import com.noncore.assessment.mapper.CourseMapper;
import com.noncore.assessment.mapper.UserMapper;
import com.noncore.assessment.service.impl.AnalyticsQueryServiceImpl;
import org.mybatis.spring.SqlSessionTemplate;
import org.mybatis.spring.transaction.SpringManagedTransactionFactory;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import java.lang.reflect.Proxy;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import com.noncore.assessment.service.impl.GradeServiceImpl;
import java.util.Map;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.mapper.AbilityAnalyticsMapper;
import com.noncore.assessment.mapper.AbilityReportMapper;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.*;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import com.noncore.assessment.mapper.AdminDashboardMapper;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.core.io.ClassPathResource;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.List;
import java.util.UUID;
import com.noncore.assessment.entity.Assignment;
import com.noncore.assessment.mapper.AssignmentMapper;
import static org.junit.jupiter.api.Assertions.*;

public class ProfileMapperTest {
    private JdbcTemplate jdbc;
    private SqlSessionFactory factory;

    public static String digest(String text, int bits) throws Exception {
        if (text == null) return null;
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-" + bits)
                .digest(text.getBytes(StandardCharsets.UTF_8)));
    }

    private boolean mysql;

    private DriverManagerDataSource emptyFixture() {
        var port = System.getenv("STUCORE_PROFILE_MYSQL_PORT");
        mysql = port != null;
        var db = new DriverManagerDataSource();
        if (mysql) {
            // The disposable CI container grants this test user access only to stucore_fixture_*.
            assertEquals("true", System.getenv("CI"));
            assertTrue(port.matches("[1-9][0-9]{0,4}") && Integer.parseInt(port) <= 65535);
            String url = "jdbc:mysql://127.0.0.1:" + port + "/";
            String opts = "?sslMode=DISABLED&allowPublicKeyRetrieval=true&connectionTimeZone=UTC";
            db.setUsername("profile_fixture");
            db.setPassword("isolated-profile-test-only");
            db.setUrl(url + opts);
            String schema = "stucore_fixture_" + UUID.randomUUID().toString().replace("-", "");
            new JdbcTemplate(db).execute("CREATE DATABASE " + schema + " CHARACTER SET utf8mb4");
            db.setUrl(url + schema + opts);
        } else {
            db.setUrl("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DATABASE_TO_UPPER=false;DB_CLOSE_DELAY=-1");
        }
        return db;
    }

    @BeforeEach
    void fixture() throws Exception {
        var db = emptyFixture();
        jdbc = new JdbcTemplate(db);
        if (!mysql) jdbc.execute("CREATE ALIAS SHA2 FOR '" + getClass().getName() + ".digest'");
        jdbc.execute("CREATE TABLE users(id BIGINT,role VARCHAR(32),deleted INT)");
        jdbc.execute("INSERT INTO users VALUES (11,'student',0)");
        jdbc.execute("CREATE TABLE courses(id BIGINT,teacher_id BIGINT)");
        jdbc.execute("CREATE TABLE assignments(id BIGINT,course_id BIGINT)");
        jdbc.execute("CREATE TABLE enrollments(student_id BIGINT,course_id BIGINT,status VARCHAR(255))");
        jdbc.execute("CREATE TABLE grades(id BIGINT,student_id BIGINT,assignment_id BIGINT,submission_id BIGINT,"
                + "score INT,max_score INT,deleted INT,status VARCHAR(255),published_at TIMESTAMP,created_at TIMESTAMP)");
        jdbc.execute("CREATE TABLE submissions(id BIGINT,student_id BIGINT,assignment_id BIGINT,status VARCHAR(255),"
                + "submitted_at TIMESTAMP,submission_count INT,content VARCHAR(255))");
        jdbc.execute("CREATE TABLE ability_dimensions(id BIGINT,code VARCHAR(255))");
        jdbc.execute("CREATE TABLE ability_assessments(id BIGINT,student_id BIGINT,related_id BIGINT,dimension_id BIGINT,"
                + "assessment_type VARCHAR(255),deleted INT,status VARCHAR(255),assessed_at TIMESTAMP,score INT,max_score INT)");
        if (mysql) {
            var migration = new ResourceDatabasePopulator(new ClassPathResource("migrate_ai_literacy_v2.sql"));
            migration.execute(db);
            migration.execute(db);
        } else {
            jdbc.execute("CREATE TABLE ai_literacy_reviews(submission_id BIGINT,revision INT,source_digest VARCHAR(255),"
                    + "rubric VARCHAR(255),items TEXT,teacher_id BIGINT,version INT DEFAULT 1,reviewed_at TIMESTAMP,"
                    + "a_score INT,b_score INT,c_score INT,d_score INT,e_score INT)");
        }
        jdbc.execute("CREATE TABLE ability_reports(id BIGINT,student_id BIGINT,assignment_id BIGINT,course_id BIGINT,"
                + "submission_id BIGINT,created_at TIMESTAMP,report_type VARCHAR(255),is_published INT,dimension_scores VARCHAR(255),trends_analysis VARCHAR(255),source_submission_count INT)");
        jdbc.execute("INSERT INTO courses VALUES(7,9),(8,10)");
        jdbc.execute("INSERT INTO assignments VALUES(1,7),(2,7),(3,8)");
        jdbc.execute("ALTER TABLE assignments ADD COLUMN title VARCHAR(100)");
        jdbc.execute("ALTER TABLE courses ADD COLUMN title VARCHAR(100)");
        jdbc.execute("ALTER TABLE users ADD (nickname VARCHAR(100), username VARCHAR(100))");
        jdbc.execute("INSERT INTO enrollments VALUES(11,7,'active'),(12,7,'completed'),(13,8,'active')");
        jdbc.execute("INSERT INTO submissions VALUES(1,11,1,'graded',NULL,1,'I reject this. The study used 12 samples.'),"
                + "(2,11,2,'graded',NULL,1,'I reject this. The study used 12 samples.'),(3,13,3,'graded',NULL,1,'Other course')");
        jdbc.execute("INSERT INTO grades VALUES(1,11,1,1,0,10,0,'published',NOW(),NOW()),"
                + "(2,11,2,2,8,10,0,'draft',NULL,NOW()),(3,13,3,3,10,10,0,'published',NOW(),NOW())");
        jdbc.execute("INSERT INTO ability_dimensions VALUES(1,'LEARNING_METHOD'),(2,'ACADEMIC_GRADE')");
        jdbc.execute("INSERT INTO ability_assessments VALUES(1,11,1,1,'assignment',0,'completed',NOW(),3,5),"
                + "(2,11,1,2,'assignment',0,'completed',NOW(),5,5)");
        jdbc.execute("ALTER TABLE ability_reports ADD (title VARCHAR(255),overall_score DECIMAL,report_period_start DATE,"
                + "report_period_end DATE,achievements VARCHAR(255),improvement_areas VARCHAR(255),recommendations VARCHAR(255),"
                + "ai_history_id BIGINT,generated_by VARCHAR(255),published_at TIMESTAMP,updated_at TIMESTAMP)");
        jdbc.execute("ALTER TABLE assignments ADD (teacher_id BIGINT,deleted BOOLEAN DEFAULT FALSE)");
        jdbc.execute("UPDATE assignments SET teacher_id=CASE WHEN course_id=7 THEN 9 ELSE 10 END");
        jdbc.execute("ALTER TABLE grades ADD (grader_id BIGINT,percentage DECIMAL(8,2),grade_level VARCHAR(32),"
                + "feedback TEXT,strengths TEXT,improvements TEXT,allow_resubmit BOOLEAN,resubmit_until TIMESTAMP NULL,"
                + "rubric_json TEXT,regrade_reason TEXT,updated_at TIMESTAMP NULL)");
        jdbc.execute("ALTER TABLE courses ADD COLUMN deleted BOOLEAN DEFAULT FALSE");
        jdbc.execute("ALTER TABLE assignments ADD COLUMN max_score INT DEFAULT 10");
        jdbc.execute("ALTER TABLE grades ADD COLUMN reviewed_submission_count INT");
        var config = new Configuration(new Environment("test", new JdbcTransactionFactory(), db));
        config.setDatabaseId(mysql ? "mysql" : "h2");
        config.addMapper(com.noncore.assessment.mapper.GradePublicationMapper.class);
        for (var name : List.of("AbilityAnalyticsMapper", "AbilityReportMapper", "AdminDashboardMapper", "GradeMapper")) {
            String path = "mapper/" + name + ".xml";
            try (var stream = Resources.getResourceAsStream(path)) {
                new XMLMapperBuilder(stream, config, path, config.getSqlFragments()).parse();
            }
        }
        factory = new SqlSessionFactoryBuilder().build(config);
    }

    private void classActivityFixture() {
        jdbc.execute("ALTER TABLE users ADD COLUMN status VARCHAR(20) DEFAULT 'active'");
        jdbc.update("INSERT INTO users(id,role,deleted) VALUES (9,'teacher',0),(10,'teacher',0),(101,'admin',0)");
        jdbc.execute("CREATE TABLE lessons(id BIGINT, course_id BIGINT, deleted BOOLEAN)");
        jdbc.execute("CREATE TABLE lesson_progress(student_id BIGINT, lesson_id BIGINT, course_id BIGINT,"
                + " watch_time INT, status VARCHAR(32), last_studied_at DATETIME)");
        jdbc.execute("CREATE TABLE behavior_events(student_id BIGINT, course_id BIGINT, related_id BIGINT,"
                + " related_type VARCHAR(32), event_type VARCHAR(64), occurred_at DATETIME)");
        jdbc.update("INSERT INTO lessons VALUES(1,7,false),(2,7,true),(3,8,false),(4,7,false)");
    }

    private static Map<String, Object> readClass(GradeMapper grades, long actor, boolean admin) {
        var end = LocalDateTime.of(2026, 2, 1, 12, 0);
        return grades.selectClassGradeSnapshot(7L, actor, admin, end.minusDays(7),
                end.toLocalDate().minusDays(6).atStartOfDay(), end);
    }

    @Test
    void classActivityCountsDistinctLessonsAndScopedEventsAtBothBoundaries() {
        classActivityFixture();
        jdbc.update("INSERT INTO users(id,role,deleted) VALUES (12,'student',0),(14,'student',1),(15,'student',0)");
        jdbc.update("INSERT INTO enrollments VALUES(11,7,'completed'),(14,7,'active'),(15,7,'dropped')");
        jdbc.update("UPDATE assignments SET teacher_id=10 WHERE id=2");
        var end = LocalDateTime.of(2026, 2, 1, 12, 0);
        var firstDay = end.toLocalDate().minusDays(6).atStartOfDay();
        jdbc.update("INSERT INTO lesson_progress VALUES (11,1,7,1,NULL,?),(12,1,7,9,'done',?),"
                + "(11,2,7,1,NULL,?),(11,3,7,1,NULL,?),(11,4,7,0,NULL,?),(11,4,7,1,'deleted',?),"
                + "(14,4,7,1,NULL,?),(15,4,7,1,NULL,?),(11,4,7,1,NULL,?),(11,4,7,1,NULL,?)",
                end.minusDays(7), end.minusDays(7), end, end, end, end, end, end,
                end.plusSeconds(1), end.minusDays(7).minusSeconds(1));
        jdbc.update("INSERT INTO behavior_events VALUES "
                + "(11,7,1,'assignment','assignment_submit',?),(12,7,1,'assignment','assignment_resubmit',?),"
                + "(11,7,1,'assignment','assignment_submit',?),(11,7,1,'assignment','assignment_resubmit',?),"
                + "(11,7,2,'assignment','assignment_submit',?),(11,7,3,'assignment','assignment_submit',?),"
                + "(11,7,1,'lesson','assignment_submit',?),(15,7,1,'assignment','assignment_submit',?)",
                firstDay, end, firstDay.minusSeconds(1), end.plusSeconds(1), end, end, end, end);
        try (var session = factory.openSession()) {
            var mapper = session.getMapper(GradeMapper.class);
            var row = readClass(mapper, 9, false);
            assertEquals(2, ((Number) row.get("rosterSize")).intValue());
            assertEquals(1, ((Number) row.get("lessonsViewed")).intValue());
            assertEquals(1, ((Number) row.get("firstSubmissions")).intValue());
            assertEquals(1, ((Number) row.get("resubmissions")).intValue());
            assertEquals(2, ((Number) readClass(mapper, 101, true).get("firstSubmissions")).intValue());
            assertNull(readClass(mapper, 10, false));
            assertNull(readClass(mapper, 11, true));
            assertNull(readClass(mapper, 9, true));
        }
    }

    @Test
    void classSnapshotKeepsRosterDistinctFromGradeCountsAndRechecksAccess() {
        classActivityFixture();
        var db = jdbc.getDataSource();
        factory.getConfiguration().setEnvironment(new Environment("class", new SpringManagedTransactionFactory(), db));
        var grades = new SqlSessionTemplate(factory).getMapper(GradeMapper.class);
        var course = new Course();
        course.setTeacherId(9L);
        // Hold the initial access check fixed to test ownership changes before the SQL read.
        var courses = (CourseMapper) Proxy.newProxyInstance(CourseMapper.class.getClassLoader(),
                new Class<?>[]{CourseMapper.class}, (p, method, args) -> {
                    assertEquals("selectCourseById", method.getName());
                    return course;
                });
        var users = (UserMapper) Proxy.newProxyInstance(UserMapper.class.getClassLoader(),
                new Class<?>[]{UserMapper.class}, (p, method, args) -> {
                    assertEquals("selectUserById", method.getName());
                    var user = new User();
                    user.setRole(Long.valueOf(101).equals(args[0]) ? "admin" : "teacher");
                    return user;
                });
        var service = new AnalyticsQueryServiceImpl(users, courses, null, grades, null, null, null, null, null);
        jdbc.update("INSERT INTO users(id,role,deleted) VALUES (12,'student',0),(14,'student',1),(15,'student',0)");
        jdbc.update("INSERT INTO enrollments VALUES (14,7,'active'),(15,7,'dropped')");
        jdbc.update("INSERT INTO grades(id,student_id,assignment_id,score,percentage,status,deleted) VALUES "
                + "(4,11,1,9,90,'published',0),(5,11,2,8,80,'published',0),(6,11,2,7,70,'published',0),"
                + "(7,11,2,6,60,'published',0),(8,11,1,5,59.99,'published',0),(9,11,1,10,100,'published',1)");
        var report = service.getClassPerformance(9L, 7L, "week");
        var activity = report.getActivityStats();
        assertEquals(0L, activity.get("assignmentsSubmitted"));
        assertEquals(0, ((Number) activity.get("lessonsViewed")).intValue());
        assertNull(activity.get("loginCount"));
        assertNull(activity.get("averageSessionTime"));
        assertEquals(List.of("loginCount", "averageSessionTime"), activity.get("unavailableMetrics"));
        var earlier = LocalDateTime.now().minusDays(15).withNano(0);
        jdbc.update("INSERT INTO lesson_progress VALUES(11,1,7,30,NULL,?)", earlier);
        jdbc.update("INSERT INTO behavior_events VALUES(11,7,1,'assignment','assignment_submit',?),"
                + "(11,7,1,'assignment','assignment_resubmit',?)", earlier, earlier.minusDays(30));
        var month = service.getClassPerformance(9L, 7L, "last_30_days").getActivityStats();
        assertEquals(1L, month.get("assignmentsSubmitted"));
        assertEquals(1, ((Number) month.get("lessonsViewed")).intValue());
        assertEquals(0L, service.getClassPerformance(9L, 7L, "7d").getActivityStats().get("assignmentsSubmitted"));
        var quarter = service.getClassPerformance(9L, 7L, "90d").getActivityStats();
        assertEquals(2L, quarter.get("assignmentsSubmitted"));
        assertEquals(1L, quarter.get("firstSubmissions"));
        assertEquals(1L, quarter.get("resubmissions"));
        jdbc.update("UPDATE users SET status='disabled' WHERE id=9");
        assertThrows(BusinessException.class, () -> service.getClassPerformance(9L, 7L, "week"));
        jdbc.update("UPDATE users SET status='active' WHERE id=9");
        assertEquals(2, report.getTotalStudents());
        var stats = report.getGradeStats();
        assertEquals(6, stats.size());
        assertEquals(6, ((Number) stats.get("totalGrades")).intValue());
        assertEquals(1, ((Number) stats.get("totalStudents")).intValue());
        assertEquals(2, ((Number) stats.get("totalAssignments")).intValue());
        assertEquals(0, ((Number) stats.get("lowestScore")).intValue());
        assertEquals(9, ((Number) stats.get("highestScore")).intValue());
        assertEquals(35.0 / 6, ((Number) stats.get("averageScore")).doubleValue(), 0.001);
        var buckets = report.getGradeDistribution();
        assertEquals(List.of("A", "B", "C", "D", "F"), buckets.stream().map(b -> b.get("gradeLevel")).toList());
        assertEquals(Map.of("gradeLevel", "A", "count", 1L, "percentage", new BigDecimal("16.67")), buckets.get(0));
        assertEquals(Map.of("gradeLevel", "F", "count", 2L, "percentage", new BigDecimal("33.33")), buckets.get(4));
        assertThrows(BusinessException.class, () -> service.getClassPerformance(null, 7L, "week"));
        assertThrows(BusinessException.class, () -> service.getClassPerformance(10L, 7L, "week"));
        jdbc.update("UPDATE courses SET teacher_id=10 WHERE id=7");
        assertThrows(BusinessException.class, () -> service.getClassPerformance(9L, 7L, "week"));
        jdbc.update("UPDATE grades SET status='draft'");
        var empty = service.getClassPerformance(101L, 7L, "week");
        assertEquals(0, ((Number) empty.getGradeStats().get("totalGrades")).intValue());
        assertTrue(empty.getGradeDistribution().isEmpty());
        jdbc.update("UPDATE courses SET deleted=true WHERE id=7");
        assertThrows(BusinessException.class, () -> service.getClassPerformance(101L, 7L, "week"));
    }

    @Test
    void classSnapshotReflectsCommittedChangesAccordingToTransactionIsolation() {
        classActivityFixture();
        var db = jdbc.getDataSource();
        factory.getConfiguration().setEnvironment(new Environment("class", new SpringManagedTransactionFactory(), db));
        var grades = new SqlSessionTemplate(factory).getMapper(GradeMapper.class);
        jdbc.update("INSERT INTO lesson_progress VALUES(11,4,7,20,NULL,'2026-02-01 12:00:00')");
        jdbc.update("INSERT INTO behavior_events VALUES(11,7,1,'assignment','assignment_resubmit','2026-01-30')");
        var manager = new DataSourceTransactionManager(db);
        var writer = new TransactionTemplate(manager);
        writer.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        var reader = new TransactionTemplate(manager);
        for (int isolation : List.of(TransactionDefinition.ISOLATION_READ_COMMITTED,
                TransactionDefinition.ISOLATION_REPEATABLE_READ)) {
            jdbc.update("UPDATE grades SET status='draft', percentage=90 WHERE id=2");
            jdbc.update("UPDATE enrollments SET status='active' WHERE student_id=11");
            reader.setIsolationLevel(isolation);
            reader.executeWithoutResult(tx -> {
                assertClassCounts(readClass(grades, 9, false), false);
                writer.executeWithoutResult(other -> {
                    jdbc.update("UPDATE grades SET status='published' WHERE id=2");
                    jdbc.update("UPDATE enrollments SET status='dropped' WHERE student_id=11");
                });
                assertClassCounts(readClass(grades, 9, false),
                        isolation == TransactionDefinition.ISOLATION_READ_COMMITTED);
            });
            assertClassCounts(readClass(grades, 9, false), true);
        }
    }

    private static void assertClassCounts(Map<String, Object> row, boolean changed) {
        assertEquals(changed ? 0 : 1, ((Number) row.get("lessonsViewed")).intValue());
        assertEquals(changed ? 0 : 1, ((Number) row.get("resubmissions")).intValue());
        assertEquals(changed ? 0 : 1, ((Number) row.get("rosterSize")).intValue());
        assertEquals(changed ? 2 : 1, ((Number) row.get("totalGrades")).intValue());
        assertEquals(changed ? 1 : 0, ((Number) row.get("countA")).intValue());
        assertEquals(1, ((Number) row.get("countF")).intValue());
    }

    @Test
    void reportArchivingPreservesVersionsAndAllowsIndependentSubmissions() throws Exception {
        // The report fixture owns its schema. Do not reuse or change the profile tables.
        var reportDb = emptyFixture();
        com.noncore.assessment.service.ReportWriteVersionTest.verifyReportTransactions(reportDb, mysql);
    }

    @Test
    void reportVersionMigrationAndVisibility() throws Exception {
        var reportDb = emptyFixture();
        com.noncore.assessment.service.ReportRevisionVisibilityTest.verifyVisibility(reportDb, mysql);
    }

    @Test
    void firstSubmissionInvalidatesNoSubmissionGradeAndItsAbilityScores() {
        // Another student's work on this assignment and our work on another assignment do not count.
        jdbc.update("UPDATE submissions SET student_id=12 WHERE id=1");
        jdbc.update("UPDATE grades SET submission_id=NULL,score=7 WHERE id=1");
        assertEquals(70.0, profile(null).grade());
        jdbc.update("UPDATE grades SET reviewed_submission_count=1 WHERE id=1");
        assertNull(profile(null).grade());
        jdbc.update("UPDATE grades SET reviewed_submission_count=0 WHERE id=1");
        var before = profile(null);
        assertEquals(70.0, before.grade());
        assertEquals(60.0, before.values().get(3));

        jdbc.update("UPDATE submissions SET student_id=11,status='draft',submission_count=0 WHERE id=1");
        var firstDraft = profile(List.of(1L));
        assertNull(firstDraft.grade());
        assertNull(firstDraft.values().get(3));
        jdbc.update("UPDATE submissions SET status='submitted',submitted_at=NOW(),submission_count=1 WHERE id=1");
        jdbc.update("UPDATE grades SET reviewed_submission_count=NULL WHERE id=1");
        assertNull(profile(null).grade());

        // A tied, older published row must not become a fallback when the latest row is stale.
        jdbc.update("UPDATE submissions SET status='graded' WHERE id=1");
        jdbc.update("UPDATE grades SET reviewed_submission_count=0,published_at=NOW() WHERE id=1");
        jdbc.update("INSERT INTO grades(id,student_id,assignment_id,submission_id,score,max_score,deleted,status,"
                + "published_at,created_at,reviewed_submission_count) "
                + "SELECT 0,11,1,1,9,10,0,'published',published_at,created_at,1 FROM grades WHERE id=1");
        assertNull(profile(null).grade());
        jdbc.update("UPDATE grades SET submission_id=1,reviewed_submission_count=1,score=8 WHERE id=1");
        assertEquals(80.0, profile(null).grade());
    }

    @Test
    void overlappingReviewsCanFinishWithoutDeadlock() {
        if (mysql) GradeReviewLockCheck.sharedGrade(jdbc, factory);
    }

    @Test
    void crossedReviewBatchesLockStudentsInTheSameOrder() {
        GradeReviewLockCheck.verifyOrder();
        if (mysql) GradeReviewLockCheck.crossedBatches(jdbc, factory);
    }

    @Test
    void rollingBackReviewsDoesNotBlockAnotherStudentsPublication() {
        if (mysql) GradeReviewLockCheck.verify(jdbc, factory);
    }

    @Test
    void concurrentFirstReviewsCannotDuplicateOrOverwriteGrades() throws Exception {
        if (mysql) GradeCreationRaceCheck.verify(jdbc, factory);
    }

    private CourseProfiles.Student profile(List<Long> filter) {
        try (var session = factory.openSession()) {
            var profiles = new CourseProfiles();
            session.getMapper(AbilityAnalyticsMapper.class).selectProfileRows(7L, null, null, filter).forEach(profiles::add);
            var summary = profiles.summarize(CompetencyProfile.equalWeights());
            assertEquals(java.util.Set.of(11L, 12L), summary.students().keySet());
            assertNull(summary.students().get(12L).grade());
            return summary.students().get(11L);
        }
    }

    private GradeMapper assignmentFixture() {
        jdbc.execute("ALTER TABLE users ADD COLUMN status VARCHAR(20) DEFAULT 'active'");
        jdbc.execute("ALTER TABLE submissions ADD COLUMN created_at DATETIME");
        jdbc.update("INSERT INTO users(id,role,deleted) VALUES (9,'teacher',0),(10,'teacher',0),(101,'admin',0)");
        jdbc.update("UPDATE submissions SET submitted_at=NOW(), created_at='2026-01-01' WHERE id=1");
        jdbc.update("UPDATE grades SET reviewed_submission_count=1 WHERE id=1");
        factory.getConfiguration().setEnvironment(new Environment("assignment",
                new SpringManagedTransactionFactory(), jdbc.getDataSource()));
        return new SqlSessionTemplate(factory).getMapper(GradeMapper.class);
    }

    @Test
    void assignmentStatsUseCurrentReviewButKeepPublishedHistorySeparate() {
        var mapper = assignmentFixture();
        var users = (UserMapper) Proxy.newProxyInstance(UserMapper.class.getClassLoader(),
                new Class<?>[]{UserMapper.class}, (proxy, method, args) -> {
                    assertEquals("selectUserById", method.getName());
                    var user = new User();
                    user.setRole(Long.valueOf(101).equals(args[0]) ? "admin" : "teacher");
                    return user;
                });
        var assignments = (AssignmentMapper) Proxy.newProxyInstance(AssignmentMapper.class.getClassLoader(),
                new Class<?>[]{AssignmentMapper.class}, (proxy, method, args) -> {
                    assertEquals("selectAssignmentById", method.getName());
                    var task = new Assignment();
                    task.setCourseId(7L);
                    task.setTeacherId(9L);
                    task.setSubmissionCount(35);
                    return task;
                });
        var service = new AnalyticsQueryServiceImpl(users, null, assignments, mapper, null, null, null, null, null);
        jdbc.update("INSERT INTO users(id,role,deleted) VALUES (12,'student',0),(14,'student',0),"
                + "(15,'student',1),(16,'student',0)");
        jdbc.update("INSERT INTO enrollments VALUES (11,7,'active'),(14,7,'failed'),(15,7,'active'),(16,7,'dropped')");
        jdbc.update("INSERT INTO submissions(id,student_id,assignment_id,status,submitted_at,submission_count,created_at)"
                + " VALUES (4,12,1,'late',NOW(),2,'2026-01-01'),(5,14,1,'graded',NOW(),1,'2026-01-01'),"
                + "(6,14,1,'draft',NULL,2,'2026-01-01'),(7,15,1,'submitted',NOW(),1,NOW()),"
                + "(8,16,1,'submitted',NOW(),1,NOW())");
        jdbc.update("INSERT INTO grades(id,student_id,assignment_id,submission_id,reviewed_submission_count,"
                + "score,max_score,status,deleted) VALUES (4,12,1,4,1,9,10,'published',0),"
                + "(5,12,1,4,2,8,10,'draft',0),(6,12,1,4,2,8,10,'published',1),"
                + "(7,16,1,8,1,6,10,'published',0)");
        var result = service.getAssignmentAnalytics(9L, 1L);
        var stats = result.getSubmissionStats();
        assertEquals(2, result.getAssignment().getSubmissionCount());
        assertEquals(2, stats.getTotalSubmissions());
        assertEquals(1, stats.getGraded());
        assertEquals(1, stats.getPendingGrading());
        assertEquals(new BigDecimal("66.67"), stats.getSubmissionRate());
        assertEquals(4.5, result.getAverageScore().doubleValue());
        assertEquals(List.of("A", "F"), result.getGradeDistribution().stream().map(b -> b.get("grade_level")).toList());
        for (var bucket : result.getGradeDistribution()) {
            assertEquals(1, ((Number) bucket.get("count")).intValue());
            assertEquals(50, ((Number) bucket.get("percentage")).doubleValue());
        }
        assertEquals(5.0, service.getAssignmentAnalytics(101L, 1L).getAverageScore().doubleValue());
        assertThrows(BusinessException.class, () -> service.getAssignmentAnalytics(null, 1L));
        assertThrows(BusinessException.class, () -> service.getAssignmentAnalytics(10L, 1L));
        assertTrue(mapper.selectAssignmentSnapshot(1L, 7L, 11L, true).isEmpty());
        assertTrue(mapper.selectAssignmentSnapshot(1L, 8L, 9L, false).isEmpty());
        jdbc.update("UPDATE assignments SET teacher_id=10 WHERE id=1");
        assertThrows(BusinessException.class, () -> service.getAssignmentAnalytics(9L, 1L));
        jdbc.update("UPDATE assignments SET teacher_id=9 WHERE id=1");
        jdbc.update("UPDATE enrollments SET status='dropped'");
        var empty = service.getAssignmentAnalytics(9L, 1L);
        assertTrue(empty.getGradeDistribution().isEmpty());
        assertEquals(0, empty.getSubmissionStats().getSubmissionRate().signum());
        assertEquals(0, empty.getAverageScore().signum());
        jdbc.update("UPDATE users SET status='disabled' WHERE id=101");
        assertThrows(BusinessException.class, () -> service.getAssignmentAnalytics(101L, 1L));
        jdbc.update("UPDATE courses SET teacher_id=10 WHERE id=7");
        assertThrows(BusinessException.class, () -> service.getAssignmentAnalytics(9L, 1L));
    }

    @Test
    void resubmissionChangesReviewProgressAtTheTransactionBoundary() {
        var mapper = assignmentFixture();
        var manager = new DataSourceTransactionManager(jdbc.getDataSource());
        var writer = new TransactionTemplate(manager);
        writer.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        var reader = new TransactionTemplate(manager);
        for (int isolation : List.of(TransactionDefinition.ISOLATION_READ_COMMITTED,
                TransactionDefinition.ISOLATION_REPEATABLE_READ)) {
            jdbc.update("UPDATE submissions SET submission_count=1,status='graded' WHERE id=1");
            reader.setIsolationLevel(isolation);
            reader.executeWithoutResult(tx -> {
                assertAssignmentReview(mapper, 1);
                writer.executeWithoutResult(other ->
                        jdbc.update("UPDATE submissions SET submission_count=2,status='submitted' WHERE id=1"));
                assertAssignmentReview(mapper, isolation == TransactionDefinition.ISOLATION_READ_COMMITTED ? 0 : 1);
            });
            assertAssignmentReview(mapper, 0);
        }
    }

    private static void assertAssignmentReview(GradeMapper mapper, int expected) {
        var rows = mapper.selectAssignmentSnapshot(1L, 7L, 9L, false);
        assertEquals(1, rows.size());
        var row = rows.get(0);
        assertEquals(1, ((Number) row.get("submitted")).intValue());
        assertEquals(expected, ((Number) row.get("graded")).intValue());
        assertEquals("F", row.get("gradeLevel"));
    }

    @Test
    void gradePublicationIndexPreservesLatestGrade() throws Exception {
        jdbc.update("INSERT INTO grades(id,student_id,assignment_id,submission_id,score,max_score,deleted,status,"
                + "published_at,created_at,updated_at) "
                + "SELECT 4,11,1,1,8,10,0,'draft',NULL,created_at,updated_at FROM grades WHERE id=1");
        jdbc.update("UPDATE grades SET created_at='2026-01-01',updated_at=NULL WHERE assignment_id=1");
        assertLatestGrade(4L);
        GradePublicationIndexCheck.verify(jdbc.getDataSource(), mysql);
        assertLatestGrade(4L);
        jdbc.update("UPDATE grades SET updated_at='2026-01-02' WHERE id=1");
        assertLatestGrade(1L);
    }

    private void assertLatestGrade(long expected) {
        try (var session = factory.openSession()) {
            var grade = session.getMapper(GradeMapper.class).selectByStudentAndAssignment(11L, 1L);
            assertEquals(expected, grade.getId());
        }
    }

    private GradeController grades(SqlSession session, long user, String role) {
        var mapper = session.getMapper(GradeMapper.class);
        var service = new GradeServiceImpl(mapper, null, null, null, null,
                session.getMapper(com.noncore.assessment.mapper.GradePublicationMapper.class)) {
            @Override public boolean canModifyGrade(Long gradeId, Long actor) {
                return mapper.countGradeContext(getGradeById(gradeId).getAssignmentId(), actor, null, null) != 1;
            }
            @Override public Map<String, Object> exportGrades(Long course, Long assignment, Long student, String format) {
                return Map.of("studentId", student);
            }
        };
        return new GradeController(service, null) {
            @Override protected Long getCurrentUserId() { return user; }
            @Override protected boolean hasRole(String check) { return check.equals(role); }
        };
    }

    @Test
    void staleWindowCannotReturnRescoredSubmission() {
        jdbc.update("UPDATE submissions SET submitted_at=NOW(), submission_count=2 WHERE id=1");
        jdbc.update("UPDATE grades SET reviewed_submission_count=2 WHERE id=1");
        try (var session = factory.openSession(true)) {
            var teacher = grades(session, 9, "TEACHER");
            for (String status : List.of("draft", "published")) {
                jdbc.update("UPDATE grades SET status=? WHERE id=1", status);
                for (var request : List.of(
                        new GradeReturnRequest(11L, 1L, 1L, 1, "old window", null),
                        new GradeReturnRequest(11L, 1L, 1L, null, "missing count", null),
                        new GradeReturnRequest(11L, 1L, null, null, "no submission", null),
                        new GradeReturnRequest(11L, 1L, 2L, 2, "other submission", null),
                        new GradeReturnRequest(12L, 1L, 1L, 2, "other student", null),
                        new GradeReturnRequest(11L, 2L, 1L, 2, "other assignment", null))) {
                    var failure = assertThrows(BusinessException.class,
                            () -> teacher.returnForResubmission(1L, request));
                    assertEquals(1501, failure.getCode());
                }
                assertEquals(status, jdbc.queryForObject("SELECT status FROM grades WHERE id=1", String.class));
                assertNull(jdbc.queryForObject("SELECT regrade_reason FROM grades WHERE id=1", String.class));
                assertEquals("graded", jdbc.queryForObject("SELECT status FROM submissions WHERE id=1", String.class));
            }
        }
    }

    @Test
    void gradeRequestsBindActorAndCheckAssignmentBeforeWritingOrExporting() {
        try (var session = factory.openSession(true)) {
            var controller = grades(session, 9, "TEACHER");
            jdbc.update("UPDATE submissions SET submitted_at='2026-01-01' WHERE id=1");
            Grade input = new Grade();
            input.setScore(java.math.BigDecimal.ONE);
            input.setSubmissionCount(1);
            input.setStudentId(11L);
            input.setAssignmentId(1L);
            input.setSubmissionId(1L);
            input.setGraderId(123L);
            assertEquals(9L, controller.createGrade(input).getBody().getData().getGraderId());
            assertEquals(1, jdbc.queryForObject("SELECT reviewed_submission_count FROM grades WHERE id=1", Integer.class));
            jdbc.update("UPDATE submissions SET submission_count=2 WHERE id=1");
            assertThrows(BusinessException.class, () -> controller.createGrade(input));
            assertThrows(BusinessException.class, () -> controller.publishGrade(1L));
            input.setSubmissionId(2L);
            assertThrows(BusinessException.class, () -> controller.createGrade(input));
            input.setSubmissionId(null);
            input.setStudentId(13L);
            assertThrows(BusinessException.class, () -> controller.createGrade(input));
            input.setAssignmentId(3L);
            input.setSubmissionId(3L);
            assertThrows(BusinessException.class, () -> controller.createGrade(input));
            assertThrows(BusinessException.class, () -> controller.batchPublishGrades(List.of(1L, 3L)));
            assertThrows(BusinessException.class, () -> controller.batchGrading(List.of(input)));
            assertThrows(BusinessException.class, () -> controller.exportGrades(Map.of()));
            assertThrows(BusinessException.class, () -> controller.exportGrades(Map.of("courseId", 8L)));
            var result = controller.exportGrades(Map.of("courseId", 7L, "studentId", 11L));
            assertEquals(11L, result.getBody().getData().get("studentId"));
            assertTrue(controller.getGradesByStudent(13L).getBody().getData().isEmpty());
        }
    }

    @Test
    void studentRowsAreFilteredBeforePaginationAndReturnedWorkOnlyShowsInstructions() {
        try (var session = factory.openSession(true)) {
            var controller = grades(session, 11, "STUDENT");
            var mapper = session.getMapper(GradeMapper.class);
            assertEquals(1L, controller.getGradeById(1L).getBody().getData().getId());
            assertThrows(BusinessException.class, () -> controller.getGradeById(2L));
            assertThrows(BusinessException.class, () -> controller.getGradeById(3L));
            assertThrows(BusinessException.class, () -> controller.getGradesByStudent(13L));
            jdbc.update("UPDATE assignments SET title='Task' WHERE id=1");
            jdbc.update("UPDATE courses SET title='Course' WHERE id=7");
            jdbc.update("INSERT INTO users(id, role, deleted, nickname, username) VALUES (9,'teacher',0,NULL,'Teacher')");
            var page = mapper.selectByStudentIdFiltered(11L, null, true, 7L);
            assertEquals(1, page.size());
            assertEquals("Task", page.get(0).getAssignmentTitle());
            assertEquals("Course", page.get(0).getCourseTitle());
            assertEquals("Teacher", page.get(0).getTeacherName());
            assertTrue(mapper.selectByStudentIdFiltered(11L, null, true, 8L).isEmpty());
            assertEquals(2, mapper.selectByStudentIdFiltered(11L, 9L, false, null).size());
            assertEquals(0, mapper.selectByStudentIdFiltered(11L, 10L, false, null).size());
            jdbc.update("UPDATE submissions SET submitted_at='2026-01-01',submission_count=1 WHERE id=1");
            jdbc.update("UPDATE grades SET reviewed_submission_count=1 WHERE id=1");
            assertEquals(0, controller.getStudentAssignmentGrade(11L, 1L).getBody().getData().getScore().signum());
            jdbc.update("UPDATE submissions SET submission_count=2 WHERE id=1");
            assertNull(controller.getStudentAssignmentGrade(11L, 1L).getBody().getData());
            jdbc.update("UPDATE submissions SET submission_count=1,status='returned' WHERE id=1");
            jdbc.update("UPDATE grades SET status='returned',feedback='draft',regrade_reason='revise' WHERE id=1");
            session.clearCache();
            var returned = controller.getStudentAssignmentGrade(11L, 1L).getBody().getData();
            assertEquals("returned", returned.getStatus());
            assertEquals("revise", returned.getRegradeReason());
            assertNull(returned.getFeedback());
            assertNull(returned.getScore());
            jdbc.update("UPDATE submissions SET status='submitted',submission_count=2 WHERE id=1");
            assertNull(controller.getStudentAssignmentGrade(11L, 1L).getBody().getData());
            assertTrue(controller.getGradesByStudent(11L).getBody().getData().isEmpty());
            jdbc.update("UPDATE grades SET status='published' WHERE id=1");
            jdbc.update("UPDATE submissions SET status='submitted' WHERE id=1");
            session.clearCache();
            assertThrows(BusinessException.class, () -> controller.getGradeById(1L));
            assertTrue(mapper.selectByStudentIdFiltered(11L, null, true, 7L).isEmpty());
            assertNull(profile(null).grade());
        }
    }

    private LiteracyReviewController teacher(long id) {
        return new LiteracyReviewController(null, jdbc, null, null, null) {
            @Override protected Long getCurrentUserId() { return id; }
        };
    }

    @Test
    void publishedReviewsRequireCurrentTextAndTwoDistinctAssignments() {
        var teacher = teacher(9L);
        var json = new ObjectMapper();
        var items = LiteracyRubric.CODES.stream().map(code -> new LiteracyRubric.Item(code, "scored", 3,
                "I reject this.", "The study used 12 samples.", "Checked evidence", "")).toList();
        assertThrows(BusinessException.class, () -> teacher.load(3L));
        for (long id : List.of(1L, 2L)) {
            var review = teacher.load(id).getData();
            assertEquals("I reject this. The study used 12 samples.", review.source());
            assertEquals(64, review.digest().length());
            var body = json.valueToTree(new LiteracyReviewController.Review(review.digest(), 1, 0, items));
            assertEquals(1, teacher.confirm(id, body).getData().version());
            assertThrows(BusinessException.class, () -> teacher.confirm(id, body));
            assertEquals(5, teacher.load(id).getData().items().size());
        }
        var first = profile(null);
        assertEquals(0.0, first.grade());
        assertEquals(60.0, first.values().get(3));
        assertNull(first.evidence().percent());
        jdbc.update("UPDATE grades SET status='published',published_at=NOW() WHERE id=2");
        assertEquals(40.0, profile(null).grade());
        assertEquals(75.0, profile(null).evidence().percent());
        if (mysql) checkDashboardReviewVersion();
        assertNull(profile(List.of(1L)).evidence().percent());

        // An older grade must not release the current review, even in the same second.
        jdbc.update("UPDATE submissions SET submission_count=2, submitted_at='2026-01-01 10:00:00' WHERE id=2");
        jdbc.update("UPDATE ai_literacy_reviews SET revision=2 WHERE submission_id=2");
        jdbc.update("UPDATE grades SET reviewed_submission_count=1, published_at='2026-01-01 10:00:00' WHERE id=2");
        assertEquals(0.0, profile(null).grade());
        assertNull(profile(null).evidence().percent());
        jdbc.update("UPDATE grades SET reviewed_submission_count=2 WHERE id=2");
        assertEquals(40.0, profile(null).grade());
        assertEquals(75.0, profile(null).evidence().percent());
        jdbc.update("UPDATE submissions SET submission_count=1, submitted_at=NULL WHERE id=2");
        jdbc.update("UPDATE ai_literacy_reviews SET revision=1 WHERE submission_id=2");
        jdbc.update("UPDATE grades SET reviewed_submission_count=NULL, published_at=NOW() WHERE id=2");
        jdbc.update("UPDATE grades SET status='returned' WHERE id=2");
        if (mysql) assertDashboard("AI_LITERACY", 0, 0);
        assertNull(profile(null).evidence().percent());
        jdbc.update("UPDATE grades SET status='published' WHERE id=2");
        jdbc.update("UPDATE submissions SET submission_count=2 WHERE id=2");
        assertNull(profile(null).evidence().percent());
        var old = teacher.load(2L).getData();
        jdbc.update("UPDATE submissions SET submission_count=1,content='new text' WHERE id=2");
        assertThrows(BusinessException.class, () -> teacher.confirm(2L, json.valueToTree(old)));
        assertNull(profile(null).evidence().percent());
    }

    private void activityTables() {
        jdbc.execute("CREATE TABLE lessons(id BIGINT, course_id BIGINT, deleted BOOLEAN)");
        jdbc.execute("CREATE TABLE lesson_progress(student_id BIGINT, lesson_id BIGINT, course_id BIGINT,"
                + " watch_time INT, status VARCHAR(32), last_studied_at DATETIME)");
        jdbc.execute("CREATE TABLE behavior_events(student_id BIGINT, course_id BIGINT, related_id BIGINT,"
                + " related_type VARCHAR(32), event_type VARCHAR(64), occurred_at DATETIME)");
        jdbc.update("INSERT INTO lessons VALUES(1,7,false),(2,7,true),(3,8,false)");
    }

    @Test
    void courseSnapshotIsScopedAndIncludesBothTimeBoundaries() {
        activityTables();
        jdbc.update("INSERT INTO enrollments VALUES(11,7,'completed')");
        jdbc.update("INSERT INTO users(id,role,deleted) VALUES (12,'student',0)");
        jdbc.update("UPDATE assignments SET teacher_id=10 WHERE id=2");
        var end = LocalDateTime.of(2026, 2, 1, 12, 0);
        var start = end.minusDays(6).toLocalDate().atStartOfDay();
        jdbc.update("INSERT INTO lesson_progress VALUES(11,1,7,1,NULL,?),(11,1,7,9,'done',?),"
                + "(12,2,7,1,NULL,?),(12,3,7,1,NULL,?),(12,1,7,1,'deleted',?),(12,1,7,0,NULL,?),"
                + "(12,1,7,10,NULL,?),(12,1,7,10,NULL,?)",
                end.minusDays(7), end, end, end, end, end, end.plusSeconds(1), end.minusDays(7).minusSeconds(1));
        jdbc.update("INSERT INTO behavior_events VALUES "
                + "(11,7,1,'assignment','assignment_submit',?),(11,7,1,'assignment','assignment_resubmit',?),"
                + "(11,7,1,'assignment','assignment_submit',?),(11,7,1,'assignment','assignment_resubmit',?),"
                + "(11,7,2,'assignment','assignment_submit',?),(11,7,3,'assignment','assignment_submit',?),"
                + "(11,7,1,'lesson','assignment_submit',?),(14,7,1,'assignment','assignment_submit',?)",
                start, end, start.minusSeconds(1), end.plusSeconds(1), end, end, end, end);
        try (var session = factory.openSession()) {
            var mapper = session.getMapper(GradeMapper.class);
            var rows = mapper.selectCourseSnapshot(7L, 9L, false, end.minusDays(7), start, end);
            assertEquals(2, rows.size());
            for (var row : rows) {
                assertEquals(1, ((Number) row.get("activeStudents")).intValue());
                assertEquals(2, ((Number) row.get("rosterSize")).intValue());
                boolean first = row.get("eventDate").toString().equals("2026-01-26");
                assertEquals(first ? "2026-01-26" : "2026-02-01", row.get("eventDate").toString());
                assertEquals(first ? 1 : 0, ((Number) row.get("firstSubmissions")).intValue());
                assertEquals(first ? 0 : 1, ((Number) row.get("resubmissions")).intValue());
            }
            var admin = mapper.selectCourseSnapshot(7L, 101L, true, end.minusDays(7), start, end);
            assertEquals(2, admin.stream().mapToInt(r -> ((Number) r.get("firstSubmissions")).intValue()).sum());
            assertTrue(mapper.selectCourseSnapshot(7L, 10L, false, end.minusDays(7), start, end).isEmpty());
        }
    }

    @Test
    void courseCoverageCountsPairsWithoutChangingTheHistoricalMean() {
        var db = jdbc.getDataSource();
        activityTables();
        factory.getConfiguration().setEnvironment(new Environment("coverage", new SpringManagedTransactionFactory(), db));
        var grades = new SqlSessionTemplate(factory).getMapper(GradeMapper.class);
        var course = new Course();
        course.setTeacherId(9L);
        var courses = (CourseMapper) Proxy.newProxyInstance(CourseMapper.class.getClassLoader(),
                new Class<?>[]{CourseMapper.class}, (proxy, method, args) -> {
                    assertEquals("selectCourseById", method.getName());
                    return course;
                });
        var users = (UserMapper) Proxy.newProxyInstance(UserMapper.class.getClassLoader(),
                new Class<?>[]{UserMapper.class}, (proxy, method, args) -> {
                    assertEquals("selectUserById", method.getName());
                    var user = new User();
                    user.setRole(Long.valueOf(101).equals(args[0]) ? "admin" : "teacher");
                    return user;
                });
        var service = new AnalyticsQueryServiceImpl(users, courses, null, grades, null, null, null, null, null);
        jdbc.update("INSERT INTO users(id,role,deleted) VALUES (12,'student',0),(14,'student',0),(15,'student',1)");
        jdbc.update("INSERT INTO enrollments VALUES (14,7,'failed'),(15,7,'active')");
        jdbc.update("UPDATE grades SET score=88 WHERE id=1");
        jdbc.update("UPDATE grades SET score=80,status='published' WHERE id=2");
        jdbc.update("INSERT INTO grades(id,student_id,assignment_id,score,status,deleted) VALUES "
                + "(4,12,1,77,'published',0),(5,12,2,65,'published',0),(6,14,1,67,'published',0)");
        var report = service.getCourseAnalytics(9L, 7L, "week");
        assertEquals(2, report.getTotalStudents());
        assertEquals(2, report.getTotalAssignments());
        assertEquals(new BigDecimal("100.00"), report.getCompletionRate());
        assertEquals(0, new BigDecimal("75.4").compareTo(report.getAverageScore()));

        assertEquals(0, report.getActiveStudents());
        assertEquals(7, report.getTimeSeriesData().size());
        assertTrue(report.getTimeSeriesData().stream().allMatch(point -> point.get("value").equals(0L)));
        var yesterday = LocalDateTime.now().minusDays(1).withNano(0);
        jdbc.update("INSERT INTO lesson_progress VALUES (11,1,7,30,NULL,?)", yesterday);
        jdbc.update("INSERT INTO behavior_events VALUES (11,7,1,'assignment','assignment_submit',?),"
                + "(11,7,1,'assignment','assignment_resubmit',?)", yesterday, yesterday);
        var month = service.getCourseAnalytics(9L, 7L, "last_30_days");
        assertEquals(1, month.getActiveStudents());
        assertEquals(30, month.getTimeSeriesData().size());
        assertEquals(List.of(Map.of("date", yesterday.toLocalDate().toString(), "value", 2L,
                        "metric", "recordedSubmissionEvents", "firstSubmissions", 1L, "resubmissions", 1L)),
                month.getTimeSeriesData().stream().filter(point -> !point.get("value").equals(0L)).toList());
        assertEquals(90, service.getCourseAnalytics(9L, 7L, "90d").getTimeSeriesData().size());

        // Duplicate enrollment and multiple scores for one task cannot cover another missing task.
        jdbc.update("INSERT INTO enrollments VALUES (11,7,'active')");
        jdbc.update("UPDATE grades SET status='draft' WHERE id=2");
        jdbc.update("INSERT INTO grades(id,student_id,assignment_id,score,status,deleted) VALUES "
                + "(7,11,1,0,'published',0),(8,11,2,NULL,'published',0),(9,11,2,90,'published',1)");
        assertEquals(new BigDecimal("75.00"), service.getCourseAnalytics(9L, 7L, "week").getCompletionRate());
        jdbc.update("UPDATE grades SET status='returned' WHERE id=1");
        assertEquals(new BigDecimal("75.00"), service.getCourseAnalytics(101L, 7L, "week").getCompletionRate());
        jdbc.update("UPDATE assignments SET deleted=true WHERE id=1");
        assertEquals(new BigDecimal("50.00"), service.getCourseAnalytics(9L, 7L, "week").getCompletionRate());
        jdbc.update("UPDATE assignments SET deleted=true WHERE id=2");
        assertEquals(0, service.getCourseAnalytics(9L, 7L, "week").getCompletionRate().signum());
        jdbc.update("UPDATE assignments SET deleted=false WHERE id=2");
        jdbc.update("UPDATE enrollments SET status='dropped' WHERE course_id=7");
        assertEquals(0, service.getCourseAnalytics(9L, 7L, "week").getCompletionRate().signum());
        assertThrows(BusinessException.class, () -> service.getCourseAnalytics(null, 7L, "week"));
        assertThrows(BusinessException.class, () -> service.getCourseAnalytics(10L, 7L, "week"));
        jdbc.update("UPDATE courses SET teacher_id=10 WHERE id=7");
        assertThrows(BusinessException.class, () -> service.getCourseAnalytics(9L, 7L, "week"));
        jdbc.update("UPDATE courses SET deleted=true WHERE id=7");
        assertThrows(BusinessException.class, () -> service.getCourseAnalytics(101L, 7L, "week"));
    }

    @Test
    void courseCoverageUsesOneRosterAndGradeSnapshotPerRead() {
        var db = jdbc.getDataSource();
        activityTables();
        factory.getConfiguration().setEnvironment(new Environment("coverage", new SpringManagedTransactionFactory(), db));
        var grades = new SqlSessionTemplate(factory).getMapper(GradeMapper.class);
        jdbc.update("INSERT INTO lesson_progress VALUES(11,1,7,10,NULL,'2026-01-28 10:00:00')");
        jdbc.update("INSERT INTO behavior_events VALUES(11,7,1,'assignment','assignment_submit','2026-01-28 10:00:00')");
        var manager = new DataSourceTransactionManager(db);
        var writer = new TransactionTemplate(manager);
        writer.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        var reader = new TransactionTemplate(manager);
        for (int isolation : List.of(TransactionDefinition.ISOLATION_READ_COMMITTED,
                TransactionDefinition.ISOLATION_REPEATABLE_READ)) {
            jdbc.update("UPDATE grades SET status='draft' WHERE id=2");
            jdbc.update("UPDATE enrollments SET status='active' WHERE student_id=11");
            reader.setIsolationLevel(isolation);
            reader.executeWithoutResult(tx -> {
                assertCoverage(readCoverage(grades), false);
                writer.executeWithoutResult(other -> {
                    jdbc.update("UPDATE grades SET status='published' WHERE id=2");
                    jdbc.update("UPDATE enrollments SET status='dropped' WHERE student_id=11");
                });
                assertCoverage(readCoverage(grades),
                        isolation == TransactionDefinition.ISOLATION_READ_COMMITTED);
            });
            assertCoverage(readCoverage(grades), true);
        }
    }

    private static Map<String, Object> readCoverage(GradeMapper grades) {
        var end = LocalDateTime.of(2026, 2, 1, 12, 0);
        return grades.selectCourseSnapshot(7L, 9L, false, end.minusDays(7),
                end.minusDays(6).toLocalDate().atStartOfDay(), end).get(0);
    }

    private static void assertCoverage(Map<String, Object> row, boolean changed) {
        assertEquals(changed ? 0 : 1, ((Number) row.get("activeStudents")).intValue());
        assertEquals(changed ? null : "2026-01-28", java.util.Objects.toString(row.get("eventDate"), null));
        assertEquals(changed ? 0 : 1, ((Number) row.get("rosterSize")).intValue());
        assertEquals(changed ? 0 : 1, ((Number) row.get("completedPairs")).intValue());
        assertEquals(changed ? 4 : 0, ((Number) row.get("averageScore")).doubleValue());
        assertEquals(2, ((Number) row.get("totalAssignments")).intValue());
    }

    private void checkDashboardReviewVersion() {
        assertDashboard("AI_LITERACY", 1, 75);
        jdbc.update("UPDATE submissions SET submission_count=2,submitted_at='2026-01-01 10:00:00' WHERE id=2");
        jdbc.update("UPDATE ai_literacy_reviews SET revision=2 WHERE submission_id=2");
        jdbc.update("UPDATE grades SET reviewed_submission_count=1,published_at='2026-01-01 10:00:00' WHERE id=2");
        assertDashboard("AI_LITERACY", 0, 0);
        jdbc.update("UPDATE grades SET published_at='2026-01-01 10:00:01' WHERE id=2");
        assertDashboard("AI_LITERACY", 0, 0);
        jdbc.update("UPDATE grades SET reviewed_submission_count=2,published_at=NULL WHERE id=2");
        assertDashboard("AI_LITERACY", 0, 0);
        jdbc.update("UPDATE grades SET published_at='2026-01-01 10:00:00' WHERE id=2");
        assertDashboard("AI_LITERACY", 1, 75);

        // A newer, unlinked publication supersedes the matching row. Deleted rows do not.
        jdbc.update("INSERT INTO grades(id,student_id,assignment_id,submission_id,score,max_score,deleted,status,"
                + "published_at,created_at,reviewed_submission_count) "
                + "SELECT 4,11,2,NULL,0,10,0,'published',published_at,created_at,0 FROM grades WHERE id=2");
        assertDashboard("AI_LITERACY", 0, 0);
        jdbc.update("UPDATE grades SET deleted=1 WHERE id=4");
        assertDashboard("AI_LITERACY", 1, 75);

        jdbc.update("DELETE FROM grades WHERE id=4");
        jdbc.update("UPDATE submissions SET submission_count=1,submitted_at=NULL WHERE id=2");
        jdbc.update("UPDATE ai_literacy_reviews SET revision=1 WHERE submission_id=2");
        jdbc.update("UPDATE grades SET reviewed_submission_count=NULL,published_at=NOW() WHERE id=2");
    }

    @Test
    void pendingPagesScopeBeforeCountingAndBreakTiesByGradeId() {
        var plugin = new com.github.pagehelper.PageInterceptor();
        var settings = new java.util.Properties();
        settings.setProperty("helperDialect", "mysql");
        plugin.setProperties(settings);
        factory.getConfiguration().addInterceptor(plugin);
        jdbc.update("UPDATE assignments SET title='Writing' WHERE id=1");
        jdbc.update("UPDATE users SET username='writer',nickname='  ' WHERE id=11");
        jdbc.update("INSERT INTO users(id,role,deleted,username,nickname) VALUES (12,'student',0,'other','Peer')");
        jdbc.update("INSERT INTO enrollments VALUES(11,7,'active')");
        jdbc.update("UPDATE grades SET created_at='2026-01-01',score=8,status='draft',feedback='private' WHERE id=1");
        jdbc.update("UPDATE grades SET status='returned' WHERE id=2");
        jdbc.update("INSERT INTO grades(id,student_id,assignment_id,score,max_score,deleted,status,created_at) VALUES "
                + "(4,12,1,8,10,0,'draft','2026-01-01'),(5,11,1,8,10,1,'draft','2025-01-01'),"
                + "(6,11,1,8,10,0,'published','2025-01-01')");
        try (var session = factory.openSession(true)) {
            var mapper = session.getMapper(GradeMapper.class);
            var service = new GradeServiceImpl(mapper, null, null, null, null, null);
            var first = service.getPendingGrades(9L, 1, 1);
            assertEquals(2L, first.getTotal());
            assertEquals(2, first.getTotalPages());
            assertEquals(1, first.getItems().size());
            var row = first.getItems().get(0);
            assertEquals(java.util.Set.of("gradeId", "studentId", "assignmentId", "score", "status",
                    "createdAt", "studentName", "assignmentTitle"), row.keySet());
            assertEquals(1L, row.get("gradeId"));
            assertEquals("writer", row.get("studentName"));
            assertEquals("Writing", row.get("assignmentTitle"));
            assertInstanceOf(java.time.LocalDateTime.class, row.get("createdAt"));
            assertInstanceOf(java.math.BigDecimal.class, row.get("score"));
            var second = service.getPendingGrades(9L, 2, 1).getItems().get(0);
            assertEquals(4L, second.get("gradeId"));
            assertEquals("Peer", second.get("studentName"));
            assertEquals(List.of(1L, 4L), mapper.selectPendingGrades(9L).stream().map(Grade::getId).toList());
            assertEquals(4L, service.getAssignmentGradesWithPagination(1L, 1, 1).getItems().get(0).getId());
            assertEquals(1L, service.getAssignmentGradesWithPagination(1L, 2, 1).getItems().get(0).getId());
            assertEquals(6L, mapper.selectByAssignmentIdWithPagination(1L, 0, 1).get(0).getId());
            assertEquals(4L, mapper.selectByAssignmentIdWithPagination(1L, 1, 1).get(0).getId());

            jdbc.update("UPDATE grades SET created_at='2026-01-01' WHERE id=2");
            assertEquals(2L, mapper.selectByStudentIdWithPagination(11L, 0, 1).get(0).getId());
            assertEquals(1L, mapper.selectByStudentIdWithPagination(11L, 1, 1).get(0).getId());
            jdbc.update("UPDATE grades SET created_at=NULL WHERE id=1");
            assertTrue(service.getPendingGrades(9L, 1, 1).getItems().get(0).containsKey("createdAt"));
            assertEquals(0L, service.getPendingGrades(10L, 1, 10).getTotal());
            jdbc.update("UPDATE enrollments SET status='dropped' WHERE student_id=11");
            assertEquals(1L, service.getPendingGrades(9L, 1, 10).getTotal());
            jdbc.update("UPDATE courses SET teacher_id=10 WHERE id=7");
            assertTrue(mapper.selectPendingGrades(9L).isEmpty());
            assertTrue(mapper.selectPendingGrades(10L).isEmpty());
            jdbc.update("UPDATE assignments SET teacher_id=10 WHERE id=1");
            assertEquals(1L, service.getPendingGrades(10L, 1, 10).getTotal());
            jdbc.update("UPDATE users SET deleted=1 WHERE id=12");
            assertEquals(0L, service.getPendingGrades(10L, 1, 10).getTotal());
        }
    }

    private void assertDashboard(String code, int count, int expected) {
        try (var session = factory.openSession()) {
            var rows = session.getMapper(AdminDashboardMapper.class).abilityRadarOverview(0);
            assertEquals(5, rows.size());
            var row = rows.stream().filter(item -> code.equals(item.get("code"))).findFirst().orElseThrow();
            assertEquals(count, ((Number) row.get("sampleSize")).intValue());
            assertEquals(expected, ((Number) row.get("value")).doubleValue());
        }
    }

    @Test
    void reportMapperExcludesDraftsAndUnpublishedSubmissions() {
        jdbc.execute("INSERT INTO ability_reports(id,student_id,assignment_id,course_id,submission_id,created_at,report_type,is_published,dimension_scores,trends_analysis) VALUES(1,11,1,7,1,NOW(),'ai',1,'{}',NULL),"
                + "(2,11,1,7,1,NOW(),'ai',0,'{}',NULL),(3,11,2,7,2,NOW(),'ai',1,'{}',NULL)");
        try (var session = factory.openSession()) {
            var rows = session.getMapper(AbilityReportMapper.class).selectReportsForRadar(null, 7L, null, null, null);
            assertEquals(1, rows.size());
            assertEquals(11L, rows.get(0).studentId());
            assertEquals(1L, rows.get(0).assignmentId());
            if (mysql) {
                jdbc.execute("UPDATE ability_reports SET dimension_scores='{\"strategy\":3}'");
                assertDashboard("LEARNING_METHOD", 1, 60);
                jdbc.execute("UPDATE grades SET status='returned' WHERE id=1");
                assertDashboard("LEARNING_METHOD", 0, 0);
            }
        }
    }

    @Test
    void studentsOnlySeeReleasedFeedbackForTheirOwnCurrentWork() {
        jdbc.execute("INSERT INTO ability_reports(id,student_id,assignment_id,course_id,submission_id,created_at,report_type,is_published) VALUES"
                + "(1,11,1,7,1,CURRENT_TIMESTAMP,'ai',0),(2,11,2,7,2,CURRENT_TIMESTAMP,'ai',1)");
        try (var session = factory.openSession(true)) {
            var repo = session.getMapper(AbilityReportMapper.class);
            var student = java.util.Map.<String, Object>of("studentId",11L,"submissionId",1L,"studentView",true);
            var teacher = java.util.Map.<String, Object>of("studentId",11L,"submissionId",1L);
            assertEquals(1, repo.countTeacherContexts(9L, 11L, 7L, 1L, 1L));
            assertEquals(0, repo.countTeacherContexts(10L, 11L, 7L, 1L, 1L));
            assertEquals(0, repo.countTeacherContexts(9L, 11L, 7L, 2L, 1L));
            assertEquals(0, repo.countTeacherContexts(9L, 11L, null, null, null));
            assertEquals(1L, repo.selectLatestReportByContext(teacher).getId());
            assertNull(repo.selectLatestReportByContext(student));
            assertNull(repo.selectVisibleReport(11L, 1L));
            assertNull(repo.selectLatestReportByStudent(11L));
            assertEquals(0, repo.countReports(11L, null, null));
            assertEquals(1, repo.publishReport(1L));
            assertEquals(1L, repo.selectLatestReportByContext(student).getId());
            assertEquals(1L, repo.selectLatestReportByStudent(11L).getId());
            assertEquals(1L, repo.selectVisibleReport(11L, 1L).getId());
            assertNull(repo.selectVisibleReport(12L, 1L));
            assertEquals(1, repo.selectReportsWithPagination(11L, null, null, 0, 10).size());
            assertEquals(1, repo.countReports(11L, null, null));
            jdbc.update("UPDATE submissions SET submitted_at=? WHERE id=1", java.time.LocalDateTime.now().plusDays(1));
            session.clearCache();
            assertNull(repo.selectLatestReportByContext(student));
            assertNull(repo.selectLatestReportByContext(teacher));
            assertNull(repo.selectVisibleReport(11L, 1L));
            assertEquals(0, repo.countReports(11L, null, null));
        }
    }
}
