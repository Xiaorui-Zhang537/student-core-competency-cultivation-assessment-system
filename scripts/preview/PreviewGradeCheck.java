import com.noncore.assessment.config.PreviewMyBatisConfiguration;
import com.noncore.assessment.entity.Grade;
import com.noncore.assessment.mapper.GradePublicationMapper;
import org.apache.ibatis.session.SqlSessionFactory;
import org.h2.jdbcx.JdbcDataSource;
import org.h2.tools.RunScript;
import org.mybatis.spring.SqlSessionTemplate;
import org.mybatis.spring.boot.autoconfigure.MybatisAutoConfiguration;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Properties;
import javax.sql.DataSource;

/** Exercise the generated H2 schema and Spring's actual MyBatis dialect selection. */
public final class PreviewGradeCheck {
    public static void main(String[] args) throws Exception {
        var properties = new Properties();
        try (var input = Files.newInputStream(Path.of("application-preview.properties"))) {
            properties.load(input);
        }
        String url = properties.getProperty("spring.datasource.url");
        if (!url.startsWith("jdbc:h2:mem:")) throw new IllegalArgumentException("Expected an in-memory preview");
        var db = new JdbcDataSource();
        db.setURL(url);
        db.setUser("sa");
        try (var connection = db.getConnection(); var seed = Files.newBufferedReader(Path.of("seed.sql"))) {
            RunScript.execute(connection, seed);
        }
        try (var context = new AnnotationConfigApplicationContext()) {
            context.getEnvironment().setActiveProfiles("preview");
            context.registerBean(DataSource.class, () -> db);
            context.register(PreviewMyBatisConfiguration.class, MybatisAutoConfiguration.class);
            context.refresh();
            var factory = context.getBean(SqlSessionFactory.class);
            var config = factory.getConfiguration();
            if (!"h2".equals(config.getDatabaseId())) throw new AssertionError("Incorrect preview dialect");
            config.addMapper(GradePublicationMapper.class);
            var mapper = new SqlSessionTemplate(factory).getMapper(GradePublicationMapper.class);
            var jdbc = new JdbcTemplate(db);
            var transaction = new TransactionTemplate(new DataSourceTransactionManager(db));
            transaction.executeWithoutResult(tx -> {
                if (jdbc.queryForObject("SELECT COUNT(*) FROM grades WHERE reviewed_submission_count IS NOT NULL",
                        Integer.class) != 0) throw new AssertionError("Seed grades must remain unverified");
                var draft = Grade.builder().studentId(11L).assignmentId(1002L).submissionId(5100L)
                        .graderId(2L).submissionCount(1).allowResubmit(false).score(BigDecimal.ZERO).build();
                var max = mapper.lockReviewMaxScore(draft, false);
                if (max == null) throw new AssertionError("Preview submission is not reviewable");
                draft.setMaxScore(max);
                if (mapper.insertReview(draft) != 1) throw new AssertionError("Draft insert failed");
                var ids = List.of(draft.getId());
                if (mapper.lockOwnedForPublish(ids, 2L, false).size() != 1
                        || !mapper.lockOwnedForPublish(ids, 3L, false).isEmpty()) {
                    throw new AssertionError("Incorrect teacher scope");
                }
                jdbc.update("UPDATE submissions SET submission_count=2 WHERE id=5100");
                if (!mapper.lockOwnedForPublish(ids, 2L, false).isEmpty()) {
                    throw new AssertionError("A stale review remained publishable");
                }
                draft.setSubmissionCount(2);
                if (mapper.replaceReview(draft) != 1 || mapper.lockOwnedForPublish(ids, 2L, false).size() != 1) {
                    throw new AssertionError("Re-review failed");
                }
                tx.setRollbackOnly();
            });
            if (jdbc.queryForObject("SELECT submission_count FROM submissions WHERE id=5100", Integer.class) != 1) {
                throw new AssertionError("Preview transaction did not roll back");
            }
        }
        System.out.println("PASS preview grade revision, teacher scope, resubmission and rollback");
    }
}
