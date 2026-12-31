package com.noncore.assessment.service.ability;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import javax.sql.DataSource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

import static org.junit.jupiter.api.Assertions.*;

/** Synthetic data only, using the disposable database owned by ProfileMapperTest. */
final class GradePublicationIndexCheck {
    private static final String INDEX = "idx_grade_student_assignment";
    private static final String COLUMNS = "(student_id, assignment_id)";
    private static final String LATEST = """
            SELECT g.id FROM grades g
            WHERE g.student_id=100 AND g.assignment_id=100 AND g.status='published' AND g.deleted=0
            ORDER BY g.published_at DESC, g.id DESC LIMIT 1
            """;
    private static final String PROBES = """
            SELECT SUM((SELECT g.id FROM grades g
                WHERE g.student_id=p.student_id AND g.assignment_id=p.assignment_id
                  AND g.status='published' AND g.deleted=0
                ORDER BY g.published_at DESC, g.id DESC LIMIT 1))
            FROM grade_probes p
            """;

    static void verify(DataSource db, boolean mysql) throws Exception {
        var migration = new ClassPathResource("migrate_grade_publication_index.sql");
        var schema = new ClassPathResource("schema.sql").getContentAsString(StandardCharsets.UTF_8);
        assertTrue(schema.contains("create index " + INDEX + "\n    on student_assessment_system.grades " + COLUMNS));
        assertTrue(migration.getContentAsString(StandardCharsets.UTF_8).contains("ADD INDEX " + INDEX + " " + COLUMNS));
        if (!mysql) return;

        var sql = new JdbcTemplate(db);
        // The shared fixture uses VARCHAR(255) for status. Match the indexed columns and
        // competing indexes of schema.sql before comparing optimizer choices.
        sql.execute("""
                ALTER TABLE grades
                    ADD PRIMARY KEY(id), MODIFY student_id BIGINT NOT NULL, MODIFY assignment_id BIGINT NOT NULL,
                    MODIFY status ENUM('draft','published','returned') NOT NULL DEFAULT 'draft',
                    MODIFY deleted TINYINT(1) DEFAULT 0,
                    ADD INDEX idx_student_id(student_id), ADD INDEX idx_grade_student_created(student_id,created_at),
                    ADD INDEX idx_assignment_id(assignment_id), ADD INDEX idx_grade_assignment(assignment_id),
                    ADD INDEX idx_grade_status(status), ADD INDEX idx_status(status),
                    ADD INDEX idx_score(score), ADD INDEX idx_grades_created_at(created_at)
                """);
        sql.execute("""
                INSERT INTO grades(id,student_id,assignment_id,submission_id,status,deleted,
                                   score,max_score,created_at,published_at)
                WITH RECURSIVE seq(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM seq WHERE n<99)
                SELECT 10000+a.n*100+b.n,100+a.n,100+MOD(b.n,50),1,'published',0,7,10,NOW(),'2026-01-01'
                FROM seq a CROSS JOIN seq b
                """);
        sql.execute("CREATE TABLE grade_probes AS SELECT student_id,assignment_id FROM grades "
                + "WHERE id>=10000 AND MOD(id,100)<20");
        sql.execute("ANALYZE TABLE grades");
        long expected = sql.queryForObject(PROBES, Long.class);
        assertEquals(30019000L, expected);
        assertEquals(10050L, sql.queryForObject(LATEST, Long.class));
        long before = readMedian(sql, expected);
        long writes = writeMedian(db);

        var installer = new ResourceDatabasePopulator(migration);
        installer.execute(db);
        installer.execute(db);
        sql.execute("ANALYZE TABLE grades");
        var plan = sql.queryForMap("EXPLAIN " + LATEST);
        assertNotNull(plan.get("key"), plan::toString);
        // The optimizer may intersect two single-column indexes for constants. The correlated
        // lookup must use both BIGINT keys and restrict sorting to the matching pair.
        var probePlan = sql.queryForList("EXPLAIN " + PROBES);
        var lookup = probePlan.stream().filter(row -> "g".equals(row.get("table"))).findFirst().orElseThrow();
        assertEquals(INDEX, lookup.get("key"), probePlan::toString);
        assertEquals("ref", lookup.get("type"), probePlan::toString);
        assertEquals("16", String.valueOf(lookup.get("key_len")), probePlan::toString);
        long after = readMedian(sql, expected);
        long indexedWrites = writeMedian(db);
        System.out.printf("Grade index: 2000 lookups %d -> %d us, 500 updates %d -> %d us, point=%s, batch=%s, extra=%s%n",
                before, after, writes, indexedWrites, plan.get("key"), lookup.get("key"), lookup.get("Extra"));

        try (var writer = db.getConnection(); var stmt = writer.createStatement()) {
            writer.setAutoCommit(false);
            assertEquals(1, stmt.executeUpdate("UPDATE grades SET status='returned' WHERE id=10050"));
            assertEquals(10050L, sql.queryForObject(LATEST, Long.class));
            writer.commit();
            assertEquals(10000L, sql.queryForObject(LATEST, Long.class));
        }
        sql.execute("ALTER TABLE grades DROP INDEX " + INDEX + ", ALGORITHM=INPLACE, LOCK=NONE");
        assertEquals(10000L, sql.queryForObject(LATEST, Long.class));
        sql.execute("CREATE INDEX equivalent_publication ON grades " + COLUMNS);
        installer.execute(db);
        assertEquals(0, sql.queryForObject("SELECT COUNT(*) FROM information_schema.statistics "
                + "WHERE table_schema=DATABASE() AND table_name='grades' AND index_name=?", Integer.class, INDEX));
    }

    // Compare medians after warm-up. CI checks results and the plan, never wall-clock thresholds.
    private static long readMedian(JdbcTemplate sql, long expected) {
        long[] samples = new long[5];
        for (int i = -1; i < samples.length; i++) {
            long start = System.nanoTime();
            assertEquals(expected, sql.queryForObject(PROBES, Long.class));
            if (i >= 0) samples[i] = (System.nanoTime() - start) / 1000;
        }
        return Arrays.stream(samples).sorted().toArray()[2];
    }

    private static long writeMedian(DataSource db) throws Exception {
        long[] samples = new long[5];
        try (var connection = db.getConnection(); var stmt = connection.createStatement()) {
            connection.setAutoCommit(false);
            for (int i = -1; i < samples.length; i++) {
                long start = System.nanoTime();
                assertEquals(500, stmt.executeUpdate("UPDATE grades SET status='draft',published_at=NULL "
                        + "WHERE id BETWEEN 10000 AND 10499"));
                if (i >= 0) samples[i] = (System.nanoTime() - start) / 1000;
                connection.rollback();
            }
        }
        return Arrays.stream(samples).sorted().toArray()[2];
    }
}
