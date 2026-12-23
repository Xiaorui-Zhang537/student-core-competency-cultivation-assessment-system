package com.noncore.assessment.mapper;

import com.noncore.assessment.controller.admin.AdminExportsController;
import com.noncore.assessment.dto.response.admin.AdminUserListItemResponse;
import com.noncore.assessment.entity.AbilityReport;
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

    private static <T> T mapper(Class<T> type, String method, List<?> values, Object... expectedArgs) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type}, (proxy, called, args) -> {
            assertEquals(method, called.getName());
            assertArrayEquals(expectedArgs, args);
            return values;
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
}
