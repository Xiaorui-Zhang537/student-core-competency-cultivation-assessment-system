package com.noncore.assessment.service;

import com.noncore.assessment.mapper.AbilityReportMapper;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import static org.junit.jupiter.api.Assertions.*;

public class ReportRevisionVisibilityTest {
    private static DriverManagerDataSource fixture() {
        var db = new DriverManagerDataSource();
        String port = System.getenv("REPORT_TEST_PORT");
        if (port == null) {
            db.setUrl("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DATABASE_TO_UPPER=false;DB_CLOSE_DELAY=-1");
        } else {
            assertEquals("true", System.getenv("CI"));
            assertTrue(port.matches("[1-9][0-9]{0,4}") && Integer.parseInt(port) <= 65535);
            db.setUrl("jdbc:mysql://127.0.0.1:" + port + "/report_test?sslMode=DISABLED&allowPublicKeyRetrieval=true");
            db.setUsername("report_fixture");
            db.setPassword(System.getenv("REPORT_TEST_PASSWORD"));
        }
        return db;
    }

    private static void check(AbilityReportMapper reports, boolean student, boolean teacher) {
        var context = Map.<String, Object>of("studentId", 7L, "assignmentId", 10L, "submissionId", 100L);
        var personal = Map.<String, Object>of("studentId", 7L, "studentView", true);
        assertEquals(teacher, reports.selectLatestReportByContext(context) != null);
        assertEquals(teacher, reports.selectLatestReportByContext(Map.of("studentId", 7L, "courseId", 1L)) != null);
        assertEquals(student, reports.selectLatestReportByContext(personal) != null);
        assertEquals(student, reports.selectVisibleReport(7L, 2L) != null);
        assertNull(reports.selectVisibleReport(8L, 2L));
        assertEquals(student, reports.selectLatestReportByStudent(7L) != null);
        assertEquals(student ? 1 : 0, reports.countReports(7L, null, null));
        assertEquals(student ? 1 : 0, reports.selectReportsWithPagination(7L, null, null, 0, 10).size());
        assertEquals(student ? 1 : 0, reports.selectReportsForRadar(null, 1L, null, null, List.of(10L)).size());
    }

    @Test
    void reusingSubmissionIdCannotRestoreEarlierOrAmbiguousFeedback() throws Exception {
        verifyVisibility(fixture(), System.getenv("REPORT_TEST_PORT") != null);
    }

    public static void verifyVisibility(DriverManagerDataSource db, boolean mysql) throws Exception {
        var sql = new JdbcTemplate(db);
        sql.execute("CREATE TABLE assignments(id BIGINT PRIMARY KEY, course_id BIGINT, deleted BOOLEAN)");
        sql.execute("CREATE TABLE submissions(id BIGINT PRIMARY KEY, student_id BIGINT, assignment_id BIGINT,"
                + " status VARCHAR(32), submission_count INT, submitted_at DATETIME)");
        sql.execute("CREATE TABLE grades(student_id BIGINT, assignment_id BIGINT, submission_id BIGINT,"
                + " status VARCHAR(32), deleted INT, published_at DATETIME, created_at DATETIME)");
        sql.execute("CREATE TABLE ability_reports(id BIGINT PRIMARY KEY, student_id BIGINT, assignment_id BIGINT,"
                + " course_id BIGINT, submission_id BIGINT, report_type VARCHAR(32), is_published INT, created_at DATETIME,"
                + " title TEXT, overall_score DECIMAL, report_period_start DATE, report_period_end DATE,"
                + " dimension_scores TEXT, trends_analysis TEXT, achievements TEXT, improvement_areas TEXT,"
                + " recommendations TEXT, ai_history_id BIGINT, generated_by VARCHAR(32), published_at DATETIME)");
        sql.execute("INSERT INTO assignments VALUES(10,1,false)");
        sql.execute("INSERT INTO submissions VALUES(100,7,10,'graded',1,'2026-01-01 10:00:00')");
        sql.execute("INSERT INTO grades VALUES(7,10,100,'published',0,'2026-01-01 10:00:01','2026-01-01 10:00:00')");
        sql.execute("INSERT INTO ability_reports(id,student_id,assignment_id,course_id,submission_id,report_type,"
                + "is_published,created_at) VALUES(2,7,10,1,100,'ai',1,'2026-01-01 10:00:00')");
        if (mysql) {
            var migration = new org.springframework.jdbc.datasource.init.ResourceDatabasePopulator(
                    new ClassPathResource("migrate_grade_review_version.sql"),
                    new ClassPathResource("migrate_report_submission_revision.sql"));
            migration.execute(db);
            migration.execute(db);
        } else {
            sql.execute("ALTER TABLE grades ADD COLUMN reviewed_submission_count INT NULL");
            sql.execute("ALTER TABLE ability_reports ADD COLUMN source_submission_count INT NULL");
        }
        assertNull(sql.queryForObject("SELECT reviewed_submission_count FROM grades", Integer.class));
        assertNull(sql.queryForObject("SELECT source_submission_count FROM ability_reports WHERE id=2", Integer.class));
        var factory = new SqlSessionFactoryBean();
        factory.setDataSource(db);
        factory.setMapperLocations(new ClassPathResource("mapper/AbilityReportMapper.xml"));
        var reports = new SqlSessionTemplate(factory.getObject()).getMapper(AbilityReportMapper.class);

        check(reports, true, true);
        sql.update("UPDATE submissions SET submission_count=2");
        check(reports, false, false);
        sql.update("UPDATE ability_reports SET source_submission_count=2");
        check(reports, true, true);
        sql.update("UPDATE grades SET published_at='2026-01-01 10:00:00'");
        check(reports, false, true);
        sql.update("UPDATE grades SET reviewed_submission_count=2");
        check(reports, true, true);
        sql.update("UPDATE grades SET status='draft'");
        check(reports, false, true);
        sql.update("UPDATE grades SET status='published', deleted=1");
        check(reports, false, true);
        sql.update("UPDATE grades SET deleted=0");
        sql.update("UPDATE ability_reports SET is_published=0");
        check(reports, false, true);
        sql.update("UPDATE ability_reports SET is_published=1, source_submission_count=1");
        check(reports, false, false);
        sql.update("UPDATE ability_reports SET source_submission_count=NULL, created_at='2026-01-01 10:00:02'");
        check(reports, false, true);
        sql.update("UPDATE ability_reports SET source_submission_count=2, created_at='2026-01-01 10:00:00'");
        sql.update("UPDATE grades SET published_at=NULL, created_at='2026-01-01 10:00:02'");
        check(reports, false, true);
        sql.update("UPDATE grades SET published_at='2025-12-31 23:59:59'");
        check(reports, false, true);
        sql.update("UPDATE grades SET published_at='2026-01-01 10:00:01', created_at='2026-01-01 10:00:00'");
        for (int invalid : new int[]{-1, 0, 1, 3}) {
            sql.update("UPDATE grades SET reviewed_submission_count=?", invalid);
            check(reports, false, true);
        }
        sql.update("UPDATE grades SET reviewed_submission_count=2");
        check(reports, true, true);
        sql.update("UPDATE grades SET reviewed_submission_count=NULL");
        sql.update("UPDATE ability_reports SET is_published=0");
        check(reports, false, true);
        sql.update("UPDATE ability_reports SET is_published=1");
        sql.update("UPDATE submissions SET submission_count=3");
        check(reports, false, false);
        // A later report timestamp must not override evidence that this is an earlier revision.
        sql.update("UPDATE ability_reports SET created_at='2026-01-01 10:00:02'");
        check(reports, false, false);
        sql.update("UPDATE submissions SET submission_count=2");
        sql.update("UPDATE ability_reports SET source_submission_count=0");
        check(reports, false, false);
        sql.update("UPDATE ability_reports SET source_submission_count=NULL");
        sql.update("UPDATE grades SET published_at=NULL");
        sql.update("UPDATE ability_reports SET created_at='2026-01-01 10:00:02'");
        check(reports, false, true);
        sql.update("UPDATE grades SET published_at='2025-12-31 23:59:59'");
        check(reports, false, true);
        sql.update("UPDATE grades SET published_at='2026-01-01 10:00:03'");
        check(reports, true, true);
        sql.update("UPDATE ability_reports SET is_published=0");
        check(reports, false, true);
        sql.update("UPDATE ability_reports SET is_published=1");
        sql.update("UPDATE submissions SET status='submitted'");
        check(reports, false, true);
        sql.update("UPDATE submissions SET status='graded',submitted_at=NULL");
        check(reports, false, false);
        sql.update("UPDATE submissions SET submitted_at='2026-01-01 10:00:00', student_id=8");
        check(reports, false, false);
        sql.update("UPDATE submissions SET student_id=7");
        sql.update("UPDATE assignments SET course_id=2");
        check(reports, false, false);
        sql.update("UPDATE assignments SET course_id=1,deleted=true");
        check(reports, false, false);
    }
}
