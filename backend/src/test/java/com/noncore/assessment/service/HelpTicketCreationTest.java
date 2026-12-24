package com.noncore.assessment.service;

import com.noncore.assessment.dto.request.HelpTicketCreateRequest;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.mapper.HelpMapper;
import com.noncore.assessment.service.impl.HelpServiceImpl;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.io.ClassPathResource;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabase;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;
import org.springframework.transaction.annotation.EnableTransactionManagement;

import javax.sql.DataSource;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class HelpTicketCreationTest {
    @Configuration(proxyBeanMethods = false)
    @EnableTransactionManagement
    static class Fixture {
        @Bean(destroyMethod = "shutdown")
        EmbeddedDatabase dataSource() {
            return new EmbeddedDatabaseBuilder().setType(EmbeddedDatabaseType.H2)
                    .setName("tickets-" + UUID.randomUUID() + ";MODE=MySQL").build();
        }

        @Bean
        DataSourceTransactionManager transactionManager(DataSource dataSource) {
            return new DataSourceTransactionManager(dataSource);
        }

        @Bean
        HelpService helpService(DataSource dataSource) throws Exception {
            var factory = new SqlSessionFactoryBean();
            factory.setDataSource(dataSource);
            factory.setMapperLocations(new ClassPathResource("mapper/HelpMapper.xml"));
            var session = new SqlSessionTemplate(factory.getObject());
            return new HelpServiceImpl(session.getMapper(HelpMapper.class), null);
        }
    }

    private AnnotationConfigApplicationContext context;
    private JdbcTemplate db;
    private HelpService tickets;

    @BeforeEach
    void start() {
        context = new AnnotationConfigApplicationContext(Fixture.class);
        db = new JdbcTemplate(context.getBean(DataSource.class));
        tickets = context.getBean(HelpService.class);
        db.execute("""
                CREATE TABLE help_ticket (id BIGINT AUTO_INCREMENT PRIMARY KEY, user_id BIGINT, title VARCHAR(200),
                description TEXT, channel VARCHAR(32), ticket_type VARCHAR(64), priority VARCHAR(16),
                source_role VARCHAR(32), contact VARCHAR(255), is_anonymous BOOLEAN, status VARCHAR(16),
                assignee_admin_id BIGINT, last_reply_at TIMESTAMP, closed_at TIMESTAMP,
                created_at TIMESTAMP, updated_at TIMESTAMP)
                """);
        db.execute("""
                CREATE TABLE help_ticket_message (id BIGINT AUTO_INCREMENT PRIMARY KEY, ticket_id BIGINT,
                sender_id BIGINT, sender_role VARCHAR(32), sender_side VARCHAR(16), content TEXT, created_at TIMESTAMP)
                """);
        db.execute("CREATE TABLE users (id BIGINT PRIMARY KEY, username VARCHAR(32), role VARCHAR(16))");
        db.update("INSERT INTO users VALUES (41,'synthetic-student','student')");
    }

    @AfterEach
    void close() {
        context.close();
    }

    private HelpTicketCreateRequest request(String body) {
        var request = new HelpTicketCreateRequest();
        request.setTitle("  Test question  ");
        request.setContent(body);
        return request;
    }

    @Test
    void rejectedFirstMessageDoesNotLeaveTicketAndRetryCreatesOnlyOneConversation() {
        var previous = tickets.createTicket(41L, "student", request("Other conversation"));
        var retry = request("Retry this");
        // Fixture-only storage fault on the second INSERT; remove it to retry the same request.
        db.execute("ALTER TABLE help_ticket_message ADD CONSTRAINT test_failure CHECK (content <> 'Retry this')");
        assertThrows(DataIntegrityViolationException.class, () -> tickets.createTicket(41L, "student", retry));
        var listedAfterFailure = tickets.listMyTickets(41L).stream().map(t -> t.getId()).toList();
        int messagesAfterFailure = db.queryForObject("SELECT COUNT(*) FROM help_ticket_message", Integer.class);

        db.execute("ALTER TABLE help_ticket_message DROP CONSTRAINT test_failure");
        var saved = tickets.createTicket(41L, "student", retry);
        assertAll(
                () -> assertEquals(List.of(previous.getId()), listedAfterFailure, "tickets after failed create"),
                () -> assertEquals(1, messagesAfterFailure, "messages after failed create"),
                () -> assertEquals(2, tickets.listMyTickets(41L).size(), "tickets after successful retry"),
                () -> assertEquals(2, db.queryForObject("SELECT COUNT(*) FROM help_ticket_message", Integer.class),
                        "messages after successful retry"));
        var detail = tickets.getMyTicketDetail(41L, saved.getId());
        assertEquals(saved.getId(), detail.getTicket().getId());
        assertEquals(1, detail.getMessages().size());
        assertEquals("Retry this", detail.getMessages().get(0).getContent());
        assertEquals("Other conversation", tickets.getMyTicketDetail(41L, previous.getId()).getMessages().get(0).getContent());
    }

    @Test
    void preservesLegacyDescriptionDefaultsAndSenderOnSuccess() {
        var request = request(null);
        request.setDescription(" Legacy body ");
        var created = tickets.createTicket(41L, "ROLE_STUDENT", request);
        var detail = tickets.getMyTicketDetail(41L, created.getId());
        var ticket = detail.getTicket();
        assertEquals("Test question", ticket.getTitle());
        assertEquals("Legacy body", ticket.getDescription());
        assertEquals("open", ticket.getStatus());
        assertEquals("support", ticket.getChannel());
        assertEquals("medium", ticket.getPriority());
        assertEquals(1, detail.getMessages().size());
        var first = detail.getMessages().get(0);
        assertEquals(created.getId(), first.getTicketId());
        assertEquals(41L, first.getSenderId());
        assertEquals("student", first.getSenderRole());
        assertEquals("user", first.getSenderSide());
        assertEquals(ticket.getDescription(), first.getContent());
    }

    @Test
    void rejectedReplyUpdateLeavesClosedConversationIntactAndRetryAppendsOnce() {
        var created = tickets.createTicket(41L, "student", request("Original question"));
        long id = created.getId();
        db.update("UPDATE help_ticket SET last_reply_at=TIMESTAMP '2024-01-01 12:00:00' WHERE id=?", id);
        var closed = tickets.updateTicketStatus(51L, id, "closed");
        String body = "  More details  ";
        assertNotNull(closed.getClosedAt());
        db.execute("ALTER TABLE help_ticket ADD CONSTRAINT reject_reply CHECK (description <> 'More details')");
        assertThrows(DataIntegrityViolationException.class, () -> tickets.replyMyTicket(41L, "ROLE_STUDENT", id, body));
        var failed = tickets.getMyTicketDetail(41L, id);
        db.execute("ALTER TABLE help_ticket DROP CONSTRAINT reject_reply");
        var retried = tickets.replyMyTicket(41L, "ROLE_STUDENT", id, body);
        assertAll(
                () -> assertEquals(List.of("Original question"),
                        failed.getMessages().stream().map(m -> m.getContent()).toList(), "history after failed reply"),
                () -> assertEquals(closed, failed.getTicket(), "closed ticket after failed reply"),
                () -> assertEquals(List.of("Original question", "More details"),
                        retried.getMessages().stream().map(m -> m.getContent()).toList(), "history after retry"),
                () -> assertEquals("open", retried.getTicket().getStatus()),
                () -> assertNull(retried.getTicket().getClosedAt()),
                () -> assertTrue(retried.getTicket().getLastReplyAt().isAfter(closed.getLastReplyAt())),
                () -> assertEquals("More details", retried.getTicket().getDescription()),
                () -> assertEquals("student", retried.getMessages().get(1).getSenderRole()),
                () -> assertEquals("user", retried.getMessages().get(1).getSenderSide()),
                () -> assertEquals(41L, retried.getMessages().get(1).getSenderId()));
    }

    @Test
    void normalReplyAppendsAfterOpeningMessageWithoutCreatingAnotherTicket() {
        var created = tickets.createTicket(41L, "student", request("Original question"));
        var updated = tickets.replyMyTicket(41L, "student", created.getId(), "More information");
        assertEquals("More information", updated.getTicket().getDescription());
        assertEquals(List.of("Original question", "More information"),
                updated.getMessages().stream().map(m -> m.getContent()).toList());
        assertEquals(1, tickets.listMyTickets(41L).size());
    }

    @Test
    void blankContentStillRejectedBeforeWritingEitherRow() {
        assertThrows(BusinessException.class, () -> tickets.createTicket(41L, "student", request("  ")));
        assertEquals(0, db.queryForObject("SELECT COUNT(*) FROM help_ticket", Integer.class));
        assertEquals(0, db.queryForObject("SELECT COUNT(*) FROM help_ticket_message", Integer.class));
    }
}
