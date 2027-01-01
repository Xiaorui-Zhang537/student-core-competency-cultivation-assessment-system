import java.lang.reflect.Proxy;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Map;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.noncore.assessment.mapper.AssignmentMapper;
import com.noncore.assessment.mapper.GradeMapper;
import com.noncore.assessment.mapper.GradePublicationMapper;
import com.noncore.assessment.service.AbilityService;
import com.noncore.assessment.service.GradeService;
import com.noncore.assessment.service.NotificationService;
import com.noncore.assessment.service.SubmissionService;
import com.noncore.assessment.service.impl.GradeServiceImpl;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;

class StucoreManualGrading {
    private static final long TEACHER = 9;
    private static final long STUDENT = 2002;
    private static final ObjectMapper JSON = new ObjectMapper();

    static GradeService service(GradeMapper grades, GradePublicationMapper publications, AssignmentMapper assignments, SubmissionService submissions,
                                DataSourceTransactionManager tx) {
        // No model, ability writes or notification delivery: only manual grading is part of this fixture.
        var notifications = stub(NotificationService.class, "sendGradeNotification", Map.of());
        var service = new GradeServiceImpl(grades, assignments, submissions, notifications, null, publications);
        var proxy = new ProxyFactory(service);
        proxy.addAdvice(new TransactionInterceptor(tx, new AnnotationTransactionAttributeSource()));
        return (GradeService) proxy.getProxy();
    }

    private static <T> T stub(Class<T> type, String allowedMethod, Object result) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type}, (p, method, args) -> {
            if (!allowedMethod.equals(method.getName())) throw new AssertionError(method.getName());
            return result;
        }));
    }

    static void check(JdbcTemplate jdbc, int port) throws Exception {
        var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
        checkPublish(jdbc, port, client, 1071, false);
        checkPublish(jdbc, port, client, 1072, true);
    }

    static void readRestoredGrade(HttpClient client, int port) throws Exception {
        var grade = call(client, port, STUDENT, "/grades/student/" + STUDENT + "/assignment/1071", null);
        eq(grade.path("status").asText(), "published");
        eq(grade.path("score").asInt(), 95);
        eq(grade.path("feedback").asText(), "Revision accepted");
        long submission = grade.path("submissionId").asLong();
        if (submission <= 0) throw new AssertionError("missing linked restored submission");
        var detail = call(client, port, STUDENT, "/submissions/" + submission + "/grade", null);
        eq(field(detail, "grade_status").asText(), "published");
        eq(field(detail, "score").asInt(), 95);
        eq(field(detail, "feedback").asText(), "Revision accepted");
    }

    private static void checkPublish(JdbcTemplate jdbc, int port, HttpClient client,
                                     long assignment, boolean immediate) throws Exception {
        var url = "/assignments/" + assignment;
        var submission = call(client, port, STUDENT, url + "/submit", Map.of("content", "Synthetic answer"));
        long submissionId = submission.path("id").asLong();
        if (submissionId <= 0) throw new AssertionError("missing submission ID");
        eq(submission.path("status").asText(), "submitted");

        int score = immediate ? 91 : 84;
        String feedback = immediate ? "Complete reasoning" : "Clear revised feedback";
        String strengths = "Explains the central idea";
        String improvements = "Give a second example";
        String saveStatus = immediate ? "published" : "draft";
        var result = call(client, port, TEACHER, "/grades",
                payload(assignment, submissionId, immediate ? score : 73, immediate ? feedback : "Draft feedback",
                        strengths, improvements, saveStatus));
        long gradeId = result.path("id").asLong();
        if (gradeId <= 0) throw new AssertionError("missing grade ID");
        eq(result.path("status").asText(), saveStatus);
        eq(result.path("graderId").asLong(), TEACHER);
        eq(jdbc.queryForObject("SELECT reviewed_submission_count FROM grades WHERE id=?", Integer.class, gradeId), 1);
        if (immediate) eq(result.path("publishedAt").isValueNode(), true);
        if (!immediate) {
            var draft = call(client, port, TEACHER, "/grades/" + gradeId, null);
            eq(draft.path("score").asInt(), 73);
            eq(draft.path("feedback").asText(), "Draft feedback");
            eq(draft.path("status").asText(), "draft");
            var hidden = call(client, port, STUDENT, "/submissions/" + submissionId + "/grade", null);
            eq(field(hidden, "score").isValueNode(), false);
            eq(field(hidden, "feedback").isValueNode(), false);
            var own = call(client, port, STUDENT, "/grades/student/" + STUDENT + "/assignment/" + assignment, null);
            eq(own.isMissingNode() || own.isNull(), true);
            var revision = call(client, port, TEACHER, "/grades",
                    payload(assignment, submissionId, score, feedback, strengths, improvements, saveStatus));
            eq(revision.path("id").asLong(), gradeId);
            eq(revision.path("status").asText(), "draft");
        }

        call(client, port, TEACHER, "/grades/" + gradeId + "/publish", Map.of());
        var published = call(client, port, STUDENT, "/grades/student/" + STUDENT + "/assignment/" + assignment, null);
        eq(published.path("id").asLong(), gradeId);
        eq(published.path("submissionId").asLong(), submissionId);
        eq(published.path("status").asText(), "published");
        eq(published.path("score").asInt(), score);
        eq(published.path("maxScore").asInt(), 100);
        eq(published.path("percentage").asInt(), score);
        eq(published.path("feedback").asText(), feedback);
        eq(published.path("strengths").asText(), strengths);
        eq(published.path("improvements").asText(), improvements);
        eq(published.path("publishedAt").isValueNode(), true);
        var readSubmission = call(client, port, STUDENT, url + "/submission", null);
        eq(readSubmission.path("status").asText(), "graded");
        eq(readSubmission.path("id").asLong(), submissionId);
        var detail = call(client, port, STUDENT, "/submissions/" + submissionId + "/grade", null);
        eq(field(detail, "grade_status").asText(), "published");
        eq(field(detail, "score").asInt(), score);
        eq(field(detail, "feedback").asText(), feedback);
        eq(jdbc.queryForObject("SELECT COUNT(*) FROM grades WHERE assignment_id = ? AND student_id = ?",
                Integer.class, assignment, STUDENT), 1);
        StucoreSubmissionJdbc.checkCounts(jdbc, assignment, 1);
        System.out.println("PASS manual grading: " + (immediate ? "immediate publish" : "draft, edit and publish")
                + ", student grade and submission readback");
        if (!immediate) checkReturnAndRepublish(jdbc, port, client, assignment, submissionId, gradeId, strengths, improvements);
    }

    private static void checkReturnAndRepublish(JdbcTemplate jdbc, int port, HttpClient client, long assignment,
                                                long submissionId, long gradeId, String strengths, String improvements)
            throws Exception {
        var assignmentPath = "/assignments/" + assignment;
        var gradePath = "/grades/" + gradeId;
        var now = java.time.LocalDateTime.now().withNano(0);
        jdbc.update("UPDATE assignments SET due_date = ? WHERE id = ?", now.minusHours(1), assignment);
        call(client, port, TEACHER, gradePath + "/return",
                Map.of("studentId", STUDENT, "assignmentId", assignment, "submissionId", Long.toString(submissionId),
                        "submissionCount", 1, "reason", "Add a second example", "resubmitUntil", now.plusHours(1).toString()));
        var returned = call(client, port, STUDENT, assignmentPath + "/submission", null);
        eq(returned.path("id").asLong(), submissionId);
        eq(returned.path("status").asText(), "returned");
        String current = "/grades/student/" + STUDENT + "/assignment/" + assignment;
        var notice = call(client, port, STUDENT, current, null);
        eq(notice.path("status").asText(), "returned");
        eq(notice.path("regradeReason").asText(), "Add a second example");
        for (String key : new String[]{"score", "maxScore", "percentage", "gradeLevel", "feedback",
                "strengths", "improvements", "rubricJson", "graderId", "publishedAt"}) {
            var value = notice.path(key);
            if (!value.isMissingNode() && !value.isNull()) {
                throw new AssertionError("Returned grade exposed " + key);
            }
        }

        var revision = call(client, port, STUDENT, assignmentPath + "/submit", Map.of("content", "Revised answer"));
        eq(revision.path("id").asLong(), submissionId);
        eq(revision.path("status").asText(), "submitted");
        eq(revision.path("submissionCount").asInt(), 2);
        eq(revision.path("isLate").asBoolean(), false);
        var hidden = call(client, port, STUDENT, current, null);
        eq(hidden.isMissingNode() || hidden.isNull(), true);
        String detail = "/submissions/" + submissionId + "/grade";
        for (long actor : new long[]{STUDENT, TEACHER}) {
            var pending = call(client, port, actor, detail, null);
            eq(field(pending, "score").isValueNode(), false);
            eq(field(pending, "feedback").isValueNode(), false);
        }
        var latest = new java.util.HashMap<>(payload(assignment, submissionId, 95,
                "Revision accepted", strengths, improvements, "draft"));
        latest.put("submissionCount", revision.path("submissionCount").asInt());
        var rescored = call(client, port, TEACHER, "/grades", latest);
        eq(jdbc.queryForObject("SELECT reviewed_submission_count FROM grades WHERE id=?", Integer.class, gradeId), 2);
        eq(rescored.path("id").asLong(), gradeId);
        eq(field(call(client, port, TEACHER, detail, null), "score").asInt(), 95);
        eq(field(call(client, port, STUDENT, detail, null), "score").isValueNode(), false);
        call(client, port, TEACHER, gradePath + "/publish", Map.of());
        var finalGrade = call(client, port, STUDENT, "/grades/student/" + STUDENT + "/assignment/" + assignment, null);
        eq(finalGrade.path("id").asLong(), gradeId);
        eq(finalGrade.path("score").asInt(), 95);
        eq(finalGrade.path("feedback").asText(), "Revision accepted");
        eq(finalGrade.path("status").asText(), "published");
        eq(field(call(client, port, STUDENT, detail, null), "score").asInt(), 95);
        System.out.println("PASS current revision: return notice, resubmit, private draft and released grade");
        var finalSubmission = call(client, port, STUDENT, assignmentPath + "/submission", null);
        eq(finalSubmission.path("status").asText(), "graded");
        eq(finalSubmission.path("content").asText(), "Revised answer");
        eq(jdbc.queryForObject("SELECT COUNT(*) FROM grades WHERE assignment_id = ? AND student_id = ?",
                Integer.class, assignment, STUDENT), 1);
        StucoreSubmissionJdbc.checkCounts(jdbc, assignment, 1);
        System.out.println("PASS manual grading: return, extended deadline, same-submission revision and republish");
    }

    private static Map<String, Object> payload(long assignment, long submission, int score, String feedback,
                                               String strengths, String improvements, String status) {
        return Map.of("studentId", Long.toString(STUDENT), "assignmentId", Long.toString(assignment),
                "submissionId", Long.toString(submission), "score", score, "maxScore", 100, "feedback", feedback,
                "strengths", strengths, "improvements", improvements, "status", status);
    }

    private static JsonNode field(JsonNode node, String key) {
        return node.has(key) ? node.path(key) : node.path(key.toUpperCase(java.util.Locale.ROOT));
    }

    private static JsonNode call(HttpClient client, int port, long user, String route, Map<String, ?> body)
            throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + route))
                .timeout(Duration.ofSeconds(15)).header("X-Synthetic-Student", Long.toString(user));
        if (body == null) request.GET();
        else request.header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(body)));
        var response = client.send(request.build(), HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() != 200) throw new AssertionError(route + ": HTTP " + response.statusCode());
        var document = JSON.readTree(response.body());
        eq(document.path("code").asInt(), 200);
        return document.path("data");
    }

    private static void eq(Object value, Object expected) {
        StucoreSubmissionJdbc.eq(value, expected);
    }
}
