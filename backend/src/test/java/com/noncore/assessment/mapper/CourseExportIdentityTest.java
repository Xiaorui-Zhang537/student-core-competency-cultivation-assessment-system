package com.noncore.assessment.mapper;

import com.noncore.assessment.controller.admin.AdminExportsController;
import com.noncore.assessment.dto.response.CourseStudentPerformanceItem;
import com.noncore.assessment.dto.response.CourseStudentPerformanceResponse;
import com.noncore.assessment.dto.response.admin.AdminLessonNoteListItemResponse;
import com.noncore.assessment.entity.AbilityReport;
import com.noncore.assessment.entity.Grade;
import com.noncore.assessment.service.AnalyticsQueryService;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.*;
import java.util.zip.ZipInputStream;

import static org.junit.jupiter.api.Assertions.*;

class CourseExportIdentityTest {
    private static final String LOOKUP = "selectCourseExportIdentities";

    // The projection being measured uses a real mapper. Other reads are fixed inputs to the CSV writer.
    private static <T> T returning(Class<T> type, String name, Object value) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type}, (p, m, a) -> {
            assertEquals(name, m.getName());
            return value;
        }));
    }

    @Test void singleStudentZipKeepsItsIdentifierInEveryMemberAndOriginalNotes() throws Exception {
        long courseId = 31L;
        long studentId = 11L;
        var grades = (GradeMapper) Proxy.newProxyInstance(GradeMapper.class.getClassLoader(), new Class<?>[]{GradeMapper.class},
                (p, m, a) -> switch (m.getName()) {
                    case "selectByStudentAndCourse" -> List.of(Grade.builder().assignmentId(1L).build());
                    case "calculateCourseAverageScore" -> null;
                    default -> throw new AssertionError(m.getName());
                });
        var reports = List.of(AbilityReport.builder().id(5L).build());
        var notes = List.of(AdminLessonNoteListItemResponse.builder().lessonId(7L).notes("Synthetic note.").build());
        var ctrl = new AdminExportsController(null, returning(AbilityReportMapper.class, "selectAdminReports", reports),
                (actor, action, type, target, details, request) -> {}, null, null, null,
                returning(LessonProgressMapper.class, "selectAdminCourseLessonNotes", notes),
                returning(AssignmentMapper.class, "selectAssignmentsByCourseId", List.of()), grades,
                returning(AnalyticsQueryService.class, "getCourseStudentPerformance", null), null, null, null) {
            @Override protected Long getCurrentUserId() { return 101L; }
        };

        var zip = ctrl.exportCourseStudentDataZip(courseId, studentId, null);
        var members = new HashMap<String, String>();
        try (var input = new ZipInputStream(new ByteArrayInputStream(zip.getBody()))) {
            for (var entry = input.getNextEntry(); entry != null; entry = input.getNextEntry()) {
                members.put(entry.getName(), new String(input.readAllBytes(), StandardCharsets.UTF_8));
            }
        }
        assertEquals(Set.of("assignments_grades.csv", "ability_reports.csv", "lesson_notes.csv", "summary.json"), members.keySet());
        var summary = new com.fasterxml.jackson.databind.ObjectMapper().readTree(members.remove("summary.json"));
        assertEquals(studentId, summary.required("studentId").asLong());
        assertFalse(summary.has("studentName") || summary.has("studentNo"));
        for (var csv : members.values()) {
            var lines = csv.lines().toList();
            var header = Arrays.asList(lines.get(0).split(","));
            assertEquals(List.of("courseId", "studentId"), header.subList(0, 2));
            assertFalse(header.contains("studentName") || header.contains("studentNo"));
            assertTrue(lines.get(1).startsWith("31,11,"));
        }
        assertTrue(members.get("lesson_notes.csv").stripTrailing().endsWith(",Synthetic note."));
    }

    @Test void courseZipKeepsAllFourCsvIdentityFallbacksWithOneLookup() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver","jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL","sa","");
        try (var conn = db.getConnection(); var sql = conn.createStatement()) {
            sql.execute("""
                    CREATE TABLE users (id BIGINT PRIMARY KEY, username VARCHAR, nickname VARCHAR, student_no VARCHAR,
                      deleted BOOLEAN)
                    """);
            sql.execute("""
                    INSERT INTO users(id,username,nickname,student_no,deleted) VALUES
                      (11,'fallback','Alias,One','001',false),(12,'fallback12','  ',NULL,false),
                      (13,'unused','removed','003',true),(14,'other','unselected','004',false)
                    """);
            var cfg = new Configuration(new Environment("fixture",new JdbcTransactionFactory(),db));
            String file = "mapper/UserMapper.xml";
            try (var in = Resources.getResourceAsStream(file)) {
                new XMLMapperBuilder(in,cfg,file,cfg.getSqlFragments()).parse();
            }
            var ids = List.of(11L,12L,13L,15L);
            var ms = cfg.getMappedStatement(UserMapper.class.getName() + "." + LOOKUP);
            var params = Map.of("userIds",ids);
            var bound = ms.getBoundSql(params);
            try (var stmt = conn.prepareStatement(bound.getSql())) {
                cfg.newParameterHandler(ms,params,bound).setParameters(stmt);
                try (var rs = stmt.executeQuery()) {
                    var labels = new ArrayList<String>();
                    for (int i=1; i<=rs.getMetaData().getColumnCount(); i++)
                        labels.add(rs.getMetaData().getColumnLabel(i).toLowerCase(Locale.ROOT));
                    assertEquals(List.of("id", "username", "nickname", "student_no"), labels);
                    var found = new HashSet<Long>();
                    while (rs.next()) found.add(rs.getLong("id"));
                    assertEquals(Set.of(11L,12L),found);
                }
            }
            try (var session = new SqlSessionFactoryBuilder().build(cfg).openSession()) {
                var mapper = session.getMapper(UserMapper.class);
                List<String> calls = new ArrayList<>();
                var users = (UserMapper) Proxy.newProxyInstance(UserMapper.class.getClassLoader(),
                        new Class<?>[]{UserMapper.class}, (p,m,a) -> {
                            assertEquals(LOOKUP,m.getName());
                            assertEquals(ids,a[0]);
                            calls.add("lookup");
                            return m.invoke(mapper,a);
                        });
                var perf = CourseStudentPerformanceResponse.builder().items(List.of(
                        CourseStudentPerformanceItem.builder().studentId(11L).studentName("Preferred").build())).build();
                var grades = ids.stream().map(id -> Grade.builder().studentId(id).assignmentId(1L)
                        .updatedAt(null).publishedAt(null).build()).toList();
                var reports = ids.stream().map(id -> AbilityReport.builder().studentId(id)
                        .studentName(id==12L ? "Report alias" : null).createdAt(LocalDateTime.of(2026,1,1,0,0)).build()).toList();
                var notes = ids.stream().map(id -> AdminLessonNoteListItemResponse.builder().studentId(id).build()).toList();
                var ctrl = new AdminExportsController(null,returning(AbilityReportMapper.class,"selectAdminReports",reports),
                        (actor, action, type, target, details, request) -> {
                            assertEquals(101L,actor); assertEquals(31L,target);
                            assertEquals("admin.export.courseData.zip",action);
                            calls.add("audit");
                        },users,null,null,returning(LessonProgressMapper.class,"selectAdminCourseLessonNotes",notes),
                        returning(AssignmentMapper.class,"selectAssignmentsByCourseId",List.of()),
                        returning(GradeMapper.class,"selectByCourseId",grades),
                        returning(AnalyticsQueryService.class,"getCourseStudentPerformance",perf),null,null,null) {
                    @Override protected Long getCurrentUserId() { return 101L; }
                };
                var zip = ctrl.exportCourseDataZip(31L,null);
                assertEquals(200,zip.getStatusCode().value());
                assertEquals("application/zip",zip.getHeaders().getContentType().toString());
                var members = new LinkedHashMap<String,List<String>>();
                try (var input = new ZipInputStream(new ByteArrayInputStream(zip.getBody()))) {
                    for (var entry = input.getNextEntry(); entry!=null; entry=input.getNextEntry()) {
                        byte[] bytes = input.readAllBytes();
                        members.put(entry.getName(),new String(bytes,StandardCharsets.UTF_8).lines().toList());
                    }
                }
                assertEquals(List.of("course_student_summary.csv","course_student_assignment_grades.csv",
                        "ability_reports.csv","course_lesson_notes.csv"),new ArrayList<>(members.keySet()));
                for (var entry : members.entrySet()) {
                    var lines = entry.getValue();
                    assertEquals(5,lines.size());
                    assertEquals(List.of("courseId", "studentId", "studentName", "studentNo"),
                            Arrays.asList(lines.get(0).split(",")).subList(0, 4));
                    assertTrue(lines.get(1).startsWith(entry.getKey().equals("course_lesson_notes.csv")
                            ? "31,11,\"Alias,One\",001," : "31,11,Preferred,001,"));
                    assertTrue(lines.get(2).startsWith(entry.getKey().equals("ability_reports.csv")
                            ? "31,12,Report alias,," : "31,12,fallback12,,"));
                    assertTrue(lines.get(3).startsWith("31,13,,,"));
                    assertTrue(lines.get(4).startsWith("31,15,,,"));
                }
                assertEquals(List.of("lookup","audit"),calls);
            }
        }
    }
}
