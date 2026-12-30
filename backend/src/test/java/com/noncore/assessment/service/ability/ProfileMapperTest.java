package com.noncore.assessment.service.ability;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.noncore.assessment.controller.LiteracyReviewController;
import com.noncore.assessment.controller.GradeController;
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

    @BeforeEach
    void fixture() throws Exception {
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
                + "submission_id BIGINT,created_at TIMESTAMP,report_type VARCHAR(255),is_published INT,dimension_scores VARCHAR(255),trends_analysis VARCHAR(255))");
        jdbc.execute("INSERT INTO courses VALUES(7,9),(8,10)");
        jdbc.execute("INSERT INTO assignments VALUES(1,7),(2,7),(3,8)");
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
        var config = new Configuration(new Environment("test", new JdbcTransactionFactory(), db));
        for (var name : List.of("AbilityAnalyticsMapper", "AbilityReportMapper", "AdminDashboardMapper", "GradeMapper")) {
            String path = "mapper/" + name + ".xml";
            try (var stream = Resources.getResourceAsStream(path)) {
                new XMLMapperBuilder(stream, config, path, config.getSqlFragments()).parse();
            }
        }
        factory = new SqlSessionFactoryBuilder().build(config);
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

    private GradeController grades(SqlSession session, long user, String role) {
        var mapper = session.getMapper(GradeMapper.class);
        var service = new GradeServiceImpl(mapper, null, null, null, null, (ids, actor) -> {
            assertEquals(user, actor);
            return List.of(mapper.selectGradeById(1L));
        }) {
            @Override public Grade createGrade(Grade grade) { return grade; }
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
    void gradeRequestsBindActorAndCheckAssignmentBeforeWritingOrExporting() {
        try (var session = factory.openSession(true)) {
            var controller = grades(session, 9, "TEACHER");
            Grade input = new Grade();
            input.setStudentId(11L);
            input.setAssignmentId(1L);
            input.setSubmissionId(1L);
            input.setGraderId(123L);
            assertEquals(9L, controller.createGrade(input).getBody().getData().getGraderId());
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
            assertEquals(1, mapper.selectByStudentIdFiltered(11L, null, true, 7L).size());
            assertEquals(2, mapper.selectByStudentIdFiltered(11L, 9L, false, null).size());
            assertEquals(0, mapper.selectByStudentIdFiltered(11L, 10L, false, null).size());
            jdbc.update("UPDATE grades SET status='returned',feedback='draft',regrade_reason='revise' WHERE id=1");
            session.clearCache();
            var returned = controller.getStudentAssignmentGrade(11L, 1L).getBody().getData();
            assertEquals("returned", returned.getStatus());
            assertEquals("revise", returned.getRegradeReason());
            assertNull(returned.getFeedback());
            assertNull(returned.getScore());
            assertTrue(controller.getGradesByStudent(11L).getBody().getData().isEmpty());
            jdbc.update("UPDATE grades SET status='published' WHERE id=1");
            jdbc.update("UPDATE submissions SET status='submitted' WHERE id=1");
            session.clearCache();
            assertThrows(BusinessException.class, () -> controller.getGradeById(1L));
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
        if (mysql) assertDashboard("AI_LITERACY", 1, 75);
        assertNull(profile(List.of(1L)).evidence().percent());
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
