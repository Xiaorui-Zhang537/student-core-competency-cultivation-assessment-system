package com.noncore.assessment.mapper;

import com.noncore.assessment.controller.admin.AdminExportsController;
import com.noncore.assessment.dto.response.admin.AdminLessonNoteListItemResponse;
import com.noncore.assessment.service.admin.AdminAuditLogService;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.*;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import static org.junit.jupiter.api.Assertions.*;

class AdminLessonNotesExportTest {
    private static final String HEADER = "courseId,lessonId,lessonTitle,chapterTitle,studentId,studentName,studentNo,updatedAt,notes\n";

    private void verify(List<AdminLessonNoteListItemResponse> rows, Long student, Long lesson,
                        String query, String normalized, String expectedData) throws IOException {
        List<String> calls = new ArrayList<>();
        LessonProgressMapper mapper = (LessonProgressMapper) Proxy.newProxyInstance(
                LessonProgressMapper.class.getClassLoader(), new Class<?>[]{LessonProgressMapper.class},
                (proxy, method, args) -> {
                    assertEquals("selectAdminCourseLessonNotes", method.getName());
                    assertArrayEquals(new Object[]{31L, student, lesson, normalized, 0, 50000}, args);
                    calls.add("query");
                    return rows;
                });
        AdminAuditLogService audit = (actor, action, type, target, details, request) -> {
            assertEquals(101L, actor);
            assertEquals("export", type);
            assertEquals(31L, target);
            var keys = List.of("courseId", "studentId", "lessonId", "q", "rows");
            assertEquals(new HashSet<>(keys), details.keySet());
            assertEquals(Arrays.asList(31L, student, lesson, normalized, rows == null ? 0 : rows.size()),
                    keys.stream().map(details::get).toList());
            calls.add(action);
        };
        var ctrl = new AdminExportsController(null, null, audit, null, null, null, mapper, null, null, null, null, null, null) {
            @Override protected Long getCurrentUserId() { return 101L; }
        };
        byte[] expected = (HEADER + expectedData).getBytes(StandardCharsets.UTF_8);
        var csv = ctrl.exportCourseLessonNotesCsv(31L, student, lesson, query, null);
        assertEquals(200, csv.getStatusCode().value());
        assertEquals("text/csv;charset=UTF-8", String.valueOf(csv.getHeaders().getContentType()));
        assertEquals("attachment; filename=course_lesson_notes.csv", csv.getHeaders().getFirst("Content-Disposition"));
        assertArrayEquals(expected, csv.getBody());
        var zip = ctrl.exportCourseLessonNotesZip(31L, student, lesson, query, null);
        assertEquals(200, zip.getStatusCode().value());
        assertEquals("application/zip", String.valueOf(zip.getHeaders().getContentType()));
        assertEquals("attachment; filename=course_lesson_notes.zip", zip.getHeaders().getFirst("Content-Disposition"));
        try (var entries = new ZipInputStream(new ByteArrayInputStream(Objects.requireNonNull(zip.getBody())))) {
            var entry = entries.getNextEntry();
            assertNotNull(entry);
            assertEquals("lesson_notes.csv", entry.getName());
            assertEquals(ZipEntry.DEFLATED, entry.getMethod());
            assertArrayEquals(expected, entries.readAllBytes());
            assertNull(entries.getNextEntry());
        }
        assertEquals(List.of("query", "admin.export.courseLessonNotes.csv", "query", "admin.export.courseLessonNotes.zip"), calls);
    }

    @Test void populatedRowsPreserveOrderEscapingAndNulls() throws IOException {
        var row = AdminLessonNoteListItemResponse.builder().lessonId(6L).lessonTitle("节,次")
                .chapterTitle("A\"B").studentId(7L).studentName("Zoë").studentNo("003")
                .updatedAt(LocalDateTime.parse("2026-04-05T09:32:01"))
                .notes("one, \"two\"\r\n三").build();
        var blank = AdminLessonNoteListItemResponse.builder().lessonId(4L).build();
        verify(List.of(row, blank), null, null, "  ", null,
                "31,6,\"节,次\",\"A\"\"B\",7,Zoë,003,2026-04-05T09:32:01,\"one, \"\"two\"\"  三\"\n31,4,,,,,,,\n");
    }

    @Test void noMatchesKeepHeaderAndTrimmedFilters() throws IOException {
        verify(List.of(), 7L, 6L, " absent ", "absent", "");
    }

    @Test void nullMapperResultKeepsHeader() throws IOException {
        verify(null, null, null, null, null, "");
    }
}
