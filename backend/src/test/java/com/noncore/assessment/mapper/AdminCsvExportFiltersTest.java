package com.noncore.assessment.mapper;

import com.noncore.assessment.controller.admin.AdminExportsController;
import com.noncore.assessment.dto.response.admin.AdminUserListItemResponse;
import com.noncore.assessment.entity.AbilityReport;
import com.noncore.assessment.entity.User;
import com.noncore.assessment.entity.AiConversation;
import com.noncore.assessment.entity.AiVoiceSession;
import com.noncore.assessment.service.AiConversationService;
import com.noncore.assessment.util.PageResult;
import com.github.pagehelper.PageHelper;
import com.noncore.assessment.service.admin.AdminAuditLogService;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;

import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

class AdminCsvExportFiltersTest {
    private final List<Map<String,Object>> audits = new ArrayList<>();

    private AdminExportsController controller(String action, AdminUserMapper users, AbilityReportMapper reports) {
        AdminAuditLogService audit = (actor, recorded, target, targetId, details, req) -> {
            assertEquals(101L, actor);
            assertEquals(action, recorded);
            assertEquals("export", target);
            assertNull(targetId);
            audits.add(details);
        };
        return new AdminExportsController(users,reports,audit,null,null,null,null,null,null,null,null,null,null) {
            @Override protected Long getCurrentUserId() { return 101L; }
        };
    }

    private static <T> T mapper(Class<T> type, String method, Object result, Object... expectedArgs) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type}, (proxy, called, args) -> {
            assertEquals(method, called.getName());
            assertArrayEquals(expectedArgs, args);
            return result;
        }));
    }

    private static List<String> csv(ResponseEntity<byte[]> response, String name) {
        assertEquals(200, response.getStatusCode().value());
        assertEquals("text/csv;charset=UTF-8", String.valueOf(response.getHeaders().getContentType()));
        assertEquals("attachment; filename=" + name, response.getHeaders().getFirst("Content-Disposition"));
        String bytes = new String(Objects.requireNonNull(response.getBody()), StandardCharsets.UTF_8);
        assertTrue(bytes.endsWith("\n"));
        assertFalse(bytes.contains("\r"));
        return bytes.lines().toList();
    }

    private void users(String keyword, String role, String status, boolean includeDeleted, boolean oneUser) {
        var items = oneUser ? List.of(AdminUserListItemResponse.builder().id(9L).username("fixtureteacher").role("teacher").status("active").build()) : List.of();
        var users = mapper(AdminUserMapper.class,"pageUsers",items,keyword,role,status,includeDeleted,0,50000);
        var ctrl = controller("admin.export.users.csv",users,null);
        var lines = csv(ctrl.exportUsersCsv(keyword,role,status,includeDeleted,null),"users.csv");
        assertEquals("id,username,email,role,status,nickname,mbti,studentNo,teacherNo,emailVerified,deleted,createdAt", lines.get(0));
        assertEquals(items.size()+1, lines.size());
        if (oneUser) assertEquals("9,fixtureteacher,,teacher,active,,,,,false,false,", lines.get(1));
        assertEquals(1, audits.size());
        var audit = audits.get(0);
        assertEquals(Set.of("keyword","role","status","includeDeleted","rows"),audit.keySet());
        assertEquals(Arrays.asList(keyword,role,status,includeDeleted,items.size()),
                List.of("keyword","role","status","includeDeleted","rows").stream().map(audit::get).toList());
    }

    @Test void usersUnfiltered() { users(null,null,null,false,true); }
    @Test void usersTeacherTab() { users(null,"teacher",null,false,true); }
    @Test void usersAllFilters() { users("fixtureteacher","teacher","active",false,true); }
    @Test void usersAllFiltersAndNoRows() { users("no match","teacher","active",true,false); }

    private void reports(Long student, String type, Boolean published, Long course, Long assignment,
                         Long submission, LocalDateTime start, LocalDateTime end, boolean oneReport) {
        var items = oneReport ? List.of(AbilityReport.builder().id(13L).studentId(7L).reportType("monthly").title("A, B")
                .courseId(3L).assignmentId(4L).submissionId(12L).createdAt(LocalDateTime.parse("2026-06-10T12:30")).build()) : List.of();
        var reports = mapper(AbilityReportMapper.class,"selectAdminReports",items,null,student,type,published,course,assignment,submission,start,end,0,50000);
        var ctrl = controller("admin.export.abilityReports.csv",null,reports);
        var lines = csv(ctrl.exportAbilityReportsCsv(student,type,published,course,assignment,submission,start,end,null),"ability_reports.csv");
        assertEquals("id,studentId,studentName,studentNo,reportType,title,overallScore,courseId,assignmentId,submissionId,isPublished,createdAt", lines.get(0));
        assertEquals(items.size()+1, lines.size());
        if (oneReport) assertEquals("13,7,,,monthly,\"A, B\",0,3,4,12,false,2026-06-10T12:30", lines.get(1));
        assertEquals(1, audits.size());
        var audit = audits.get(0);
        var keys = List.of("studentId","reportType","isPublished","courseId","assignmentId","submissionId","start","end","rows");
        assertEquals(new HashSet<>(keys),audit.keySet());
        assertEquals(Arrays.asList(student,type,published,course,assignment,submission,
                start==null ? null : start.toString(), end==null ? null : end.toString(), items.size()),
                keys.stream().map(audit::get).toList());
    }

    @Test void reportsUnfiltered() { reports(null,null,null,null,null,null,null,null,true); }
    @Test void reportsOnlyUnpublished() { reports(null,null,false,null,null,null,null,null,true); }
    @Test void reportsAllFilters() {
        reports(7L,"monthly",false,3L,4L,12L,LocalDateTime.parse("2026-06-01T00:00"),LocalDateTime.parse("2026-07-01T00:00"),true);
    }
    @Test void reportsAllFiltersAndNoRows() {
        reports(7L,"monthly",false,3L,4L,12L,LocalDateTime.parse("2026-06-01T00:00"),LocalDateTime.parse("2026-07-01T00:00"),false);
    }

    private void courseRoster(String search, String sort, String activity, String grade, String progress,
                              String expectedQuery, boolean oneRow) {
        List<User> students = oneRow ? List.of(User.builder().id(21L).username("fixturestudent")
                .nickname("Fixture, Student").studentNo("S21").role("student").status("active").build()) : List.of();
        var roster = mapper(UserMapper.class, "selectStudentsByCourseIdAdvanced", students,
                7L, expectedQuery, activity, grade, progress, sort);
        AdminAuditLogService audit = (actor, action, target, id, details, req) -> {
            assertEquals(101L, actor);
            assertEquals("admin.export.courseStudents.csv", action);
            assertEquals("export", target);
            assertEquals(7L, id);
            audits.add(details);
        };
        var ctrl = new AdminExportsController(null, null, audit, roster, null, null, null, null, null, null, null, null, null) {
            @Override protected Long getCurrentUserId() { return 101L; }
        };
        try {
            var lines = csv(ctrl.exportCourseStudentsCsv(7L, search, sort, activity, grade, progress, null),
                    "course_students.csv");
            assertEquals("courseId,studentId,username,nickname,studentNo,email,role,status,createdAt", lines.get(0));
            assertEquals(students.size()+1, lines.size());
            if (oneRow) assertEquals("7,21,fixturestudent,\"Fixture, Student\",S21,,student,active,", lines.get(1));
            assertEquals(1, audits.size());
            var keys = List.of("courseId", "search", "sortBy", "activity", "grade", "progress", "rows");
            assertEquals(new HashSet<>(keys), audits.get(0).keySet());
            assertEquals(Arrays.asList(7L, search, sort, activity, grade, progress, students.size()),
                    keys.stream().map(audits.get(0)::get).toList());
        } finally {
            // A proxy mapper does not invoke PageHelper's normal MyBatis cleanup.
            PageHelper.clearPage();
        }
    }

    @Test void rosterCourseOnly() { courseRoster(null, "joinDate", null, null, null, null, true); }
    @Test void rosterSearchAndSort() { courseRoster("  fixture  ", "name", null, null, null, "%fixture%", true); }
    @Test void rosterNoMatch() { courseRoster("absent", "joinDate", null, null, null, "%absent%", false); }
    @Test void rosterAllFiltersPassedThrough() { courseRoster("fixture", "name", "active", "A", "high", "%fixture%", true); }

    private void conversationIndex(String query, Boolean pinned, Boolean archived, boolean oneRow) {
        List<AiConversation> items = oneRow ? List.of(AiConversation.builder().id(12L).userId(7L)
                .title("Fixture, note").model("fixture").provider("local").pinned(false).archived(true).build()) : List.of();
        var service = mapper(AiConversationService.class, "listConversations",
                PageResult.of(items, 1, 50000, (long) items.size(), oneRow ? 1 : 0), 7L, query, pinned, archived, 1, 50000);
        AdminAuditLogService audit = (actor, action, type, id, details, req) -> {
            assertEquals(101L, actor);
            assertEquals("admin.export.aiConversations.csv", action);
            assertEquals("export", type);
            assertEquals(7L, id);
            audits.add(details);
        };
        var ctrl = new AdminExportsController(null, null, audit, null, service, null, null, null, null, null, null, null, null) {
            @Override protected Long getCurrentUserId() { return 101L; }
        };
        var lines = csv(ctrl.exportAiConversationsCsv(7L, query, pinned, archived, null), "ai_conversations.csv");
        assertEquals("studentId,conversationId,title,model,provider,pinned,archived,lastMessageAt,createdAt,updatedAt", lines.get(0));
        assertEquals(items.size()+1, lines.size());
        if (oneRow) assertEquals("7,12,\"Fixture, note\",fixture,local,false,true,,,", lines.get(1));
        assertEquals(1, audits.size());
        var keys = List.of("studentId", "q", "pinned", "archived", "rows");
        assertEquals(new HashSet<>(keys), audits.get(0).keySet());
        assertEquals(Arrays.asList(7L, query, pinned, archived, items.size()), keys.stream().map(audits.get(0)::get).toList());
    }

    @Test void conversationIndexStudentOnly() { conversationIndex(null, null, null, true); }
    @Test void conversationIndexExplicitFalse() { conversationIndex(null, false, null, true); }
    @Test void conversationIndexNoMatch() { conversationIndex("absent", null, null, false); }
    @Test void conversationIndexAllFilters() { conversationIndex("Fixture", false, true, true); }

    private void voiceIndex(String query, String expectedQuery, boolean hasRow) {
        List<AiVoiceSession> rows = hasRow ? List.of(AiVoiceSession.builder().id(42L).userId(7L)
                .title("Sample, voice").model("fixture").mode("text").locale("en-US").pinned(true).build()) : List.of();
        var voice = mapper(AiVoiceSessionMapper.class, "listByUser", rows, 7L, expectedQuery, 0, 50000);
        AdminAuditLogService audit = (actor, action, type, id, details, req) -> {
            assertEquals(101L, actor);
            assertEquals("admin.export.voiceSessions.csv", action);
            assertEquals("export", type);
            assertEquals(7L, id);
            audits.add(details);
        };
        var ctrl = new AdminExportsController(null, null, audit, null, null, voice, null, null, null, null, null, null, null) {
            @Override protected Long getCurrentUserId() { return 101L; }
        };
        var lines = csv(ctrl.exportVoiceSessionsCsv(7L, query, null), "voice_sessions.csv");
        assertEquals("studentId,sessionId,title,model,mode,locale,scenario,pinned,createdAt,updatedAt", lines.get(0));
        assertEquals(rows.size()+1, lines.size());
        if (hasRow) assertEquals("7,42,\"Sample, voice\",fixture,text,en-US,,true,,", lines.get(1));
        assertEquals(1, audits.size());
        var detail = audits.get(0);
        assertEquals(Set.of("studentId", "q", "rows"), detail.keySet());
        assertEquals(7L, detail.get("studentId"));
        assertEquals(query, detail.get("q"));
        assertEquals(rows.size(), detail.get("rows"));
    }

    @Test void voiceIndexStudentOnly() { voiceIndex(null, null, true); }
    @Test void voiceIndexBlankQuery() { voiceIndex("  ", null, true); }
    @Test void voiceIndexTrimmedQuery() { voiceIndex(" Sample ", "Sample", true); }
    @Test void voiceIndexNoMatch() { voiceIndex("absent", "absent", false); }
}
