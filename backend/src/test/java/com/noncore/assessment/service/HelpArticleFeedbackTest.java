package com.noncore.assessment.service;

import com.noncore.assessment.dto.request.HelpArticleUpsertRequest;
import com.noncore.assessment.entity.HelpArticleFeedback;
import com.noncore.assessment.exception.BusinessException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;

import javax.sql.DataSource;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class HelpArticleFeedbackTest {
    private AnnotationConfigApplicationContext context;
    private JdbcTemplate db;
    private HelpService help;

    @BeforeEach
    void start() {
        context = new AnnotationConfigApplicationContext(HelpServiceDatabaseFixture.class);
        db = new JdbcTemplate(context.getBean(DataSource.class));
        help = context.getBean(HelpService.class);
        db.execute("""
                CREATE TABLE help_article (id BIGINT PRIMARY KEY, category_id BIGINT, title VARCHAR(200),
                slug VARCHAR(200), content_md TEXT, content_html TEXT, tags VARCHAR(500), views INT,
                up_votes INT, down_votes INT, published BOOLEAN, created_at TIMESTAMP, updated_at TIMESTAMP)
                """);
        db.execute("""
                CREATE TABLE help_article_feedback (id BIGINT AUTO_INCREMENT PRIMARY KEY,
                article_id BIGINT REFERENCES help_article(id), user_id BIGINT, helpful BOOLEAN,
                content TEXT, created_at TIMESTAMP)
                """);
        db.update("INSERT INTO help_article (id, up_votes, down_votes) VALUES (7, 0, 0)");
    }

    @AfterEach
    void close() {
        context.close();
    }

    private HelpArticleFeedback feedback(Boolean helpful, String content) {
        return HelpArticleFeedback.builder().articleId(7L).userId(41L).helpful(helpful).content(content).build();
    }

    private List<String> comments() {
        return db.queryForList("SELECT content FROM help_article_feedback ORDER BY id", String.class);
    }

    @Test
    void rejectedVoteUpdateRollsBackFeedbackAndRetryRecordsOneVote() {
        help.submitArticleFeedback(feedback(false, "Earlier"));
        var retry = feedback(true, "Useful");
        db.execute("ALTER TABLE help_article ADD CONSTRAINT reject_vote CHECK (up_votes = 0)");
        assertThrows(DataIntegrityViolationException.class, () -> help.submitArticleFeedback(retry));
        var afterFailure = comments();
        var votes = db.queryForMap("SELECT up_votes, down_votes FROM help_article WHERE id=7");
        db.execute("ALTER TABLE help_article DROP CONSTRAINT reject_vote");
        var updated = help.submitArticleFeedback(retry);
        assertAll(
                () -> assertEquals(List.of("Earlier"), afterFailure, "feedback after failed vote"),
                () -> assertEquals(0, votes.get("up_votes")),
                () -> assertEquals(1, votes.get("down_votes")),
                () -> assertEquals(List.of("Earlier", "Useful"), comments(), "feedback after retry"),
                () -> assertEquals(1, updated.getUpVotes()),
                () -> assertEquals(1, updated.getDownVotes()));
    }

    @Test
    void commentOnlyDoesNotChangeTotalsAndKeepsOptionalAuthor() {
        var note = feedback(null, "Text only");
        note.setUserId(null);
        var article = help.submitArticleFeedback(note);
        assertEquals(0, article.getUpVotes());
        assertEquals(0, article.getDownVotes());
        assertEquals(List.of("Text only"), comments());
        assertEquals(1, db.queryForObject("SELECT COUNT(*) FROM help_article_feedback WHERE helpful IS NULL AND user_id IS NULL AND article_id = 7", Integer.class));
    }

    @Test
    void missingArticleRemainsRejectedWithoutInsertingFeedback() {
        var missing = feedback(true, "Unused");
        missing.setArticleId(99L);
        assertThrows(BusinessException.class, () -> help.submitArticleFeedback(missing));
        assertTrue(comments().isEmpty());
    }

    @Test
    void adminCanEditThenDeleteAnUnpublishedArticleWithoutChangingReturnedContent() {
        db.execute("CREATE TABLE help_category (id BIGINT PRIMARY KEY)");
        db.update("INSERT INTO help_category VALUES (3)");
        db.update("UPDATE help_article SET category_id=3, published=false, content_md=?, content_html=? WHERE id=7",
                "m".repeat(32768), "h".repeat(32768));
        var request = new HelpArticleUpsertRequest();
        request.setCategoryId(3L);
        request.setTitle(" Updated guide ");
        request.setSlug("weekly-guide");
        request.setPublished(false);
        request.setContentMd(" Full markdown ");
        request.setContentHtml("<p>Full HTML</p>");
        var result = help.updateArticleForAdmin(7L, request);
        assertAll(
                () -> assertEquals(7L, result.getId()),
                () -> assertEquals("Updated guide", result.getTitle()),
                () -> assertEquals("weekly-guide", result.getSlug()),
                () -> assertEquals(false, result.getPublished()),
                () -> assertEquals("Full markdown", result.getContentMd()),
                () -> assertEquals("<p>Full HTML</p>", result.getContentHtml()),
                () -> assertEquals(0, result.getUpVotes()));
        help.deleteArticleForAdmin(7L);
        assertEquals(0, db.queryForObject("SELECT COUNT(*) FROM help_article", Integer.class));
        assertThrows(BusinessException.class, () -> help.deleteArticleForAdmin(7L));
        // Check article existence before validating the body, as before.
        assertEquals("帮助文章不存在", assertThrows(BusinessException.class,
                () -> help.updateArticleForAdmin(7L, null)).getMessage());
    }
}
