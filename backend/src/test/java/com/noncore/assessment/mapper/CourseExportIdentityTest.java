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

    @Test void singleStudentZipReadsJoinedGradesAndKeepsIdentifiersAndOriginalNotes() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver", "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL", "sa", "");
        try (var conn = db.getConnection(); var sql = conn.createStatement()) {
            sql.execute("CREATE TABLE enrollments(course_id BIGINT,student_id BIGINT,status VARCHAR)");
            sql.execute("INSERT INTO enrollments VALUES(31,11,'active')");
            sql.execute("""
                    CREATE TABLE assignments(id BIGINT PRIMARY KEY, course_id BIGINT, max_score DECIMAL(5,2),
                      status VARCHAR, created_at TIMESTAMP, updated_at TIMESTAMP, deleted BOOLEAN)
                    """);
            sql.execute("""
                    CREATE TABLE grades(id BIGINT PRIMARY KEY, student_id BIGINT, assignment_id BIGINT, submission_id BIGINT,
                      grader_id BIGINT, score DECIMAL(5,2), max_score DECIMAL(5,2), percentage DECIMAL(5,2), grade_level VARCHAR,
                      feedback VARCHAR, status VARCHAR, strengths VARCHAR, improvements VARCHAR, allow_resubmit BOOLEAN,
                      resubmit_until TIMESTAMP, rubric_json VARCHAR, regrade_reason VARCHAR, created_at TIMESTAMP,
                      updated_at TIMESTAMP, published_at TIMESTAMP, deleted BOOLEAN)
                    """);
            sql.execute("""
                    INSERT INTO assignments(id,course_id,max_score,status,deleted) VALUES
                    (1,31,100,'published',false),(2,31,100,'closed',true),(3,32,100,'published',false)
                    """);
            sql.execute("""
                    INSERT INTO grades(id,student_id,assignment_id,submission_id,score,max_score,percentage,grade_level,
                                       status,published_at,updated_at,deleted) VALUES
                    (1,11,1,51,18,20,90,'A','published','2026-01-02 10:00','2026-01-03 11:00',false),
                    (2,11,1,52,10,20,NULL,NULL,'draft',NULL,'2026-01-04 13:00',false),
                    (3,11,2,53,15,20,75,'B','returned',NULL,'2026-01-04 12:00',false),
                    (4,12,1,54,10,20,50,'C','published',NULL,NULL,false),
                    (5,11,3,55,10,20,50,'C','published',NULL,NULL,false),
                    (6,11,1,56,10,20,50,'C','published',NULL,NULL,true),
                    (7,11,1,57,10,20,50,'C','published',NULL,NULL,NULL)
                    """);

            // Independent full-row reference. Row order was never specified; check membership and multiplicity.
            var expected = new ArrayList<Long>();
            try (var ref = sql.executeQuery("""
                    SELECT g.* FROM grades g INNER JOIN assignments a ON a.id=g.assignment_id
                    WHERE g.student_id=11 AND a.course_id=31 AND g.deleted=false
                    """)) {
                while (ref.next()) expected.add(ref.getLong("submission_id"));
            }
            var cfg = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
            String file = "mapper/GradeMapper.xml";
            try (var in = Resources.getResourceAsStream(file)) {
                new XMLMapperBuilder(in,cfg,file,cfg.getSqlFragments()).parse();
            }
            try (var session = new SqlSessionFactoryBuilder().build(cfg).openSession()) {
                var grades = session.getMapper(GradeMapper.class);
                var reports = List.of(AbilityReport.builder().id(5L).build());
                var notes = List.of(AdminLessonNoteListItemResponse.builder().lessonId(7L).notes("Synthetic note.").build());
                var audits = new ArrayList<Map<String,Object>>();
                var ctrl = new AdminExportsController(null, returning(AbilityReportMapper.class, "selectAdminReports", reports),
                        (actor,action,type,target,details,request) -> {
                            assertEquals(101L,actor); assertEquals("admin.export.courseStudentData.zip",action);
                            assertEquals("export",type); assertEquals(31L,target); audits.add(details);
                        }, null, null, null, returning(LessonProgressMapper.class, "selectAdminCourseLessonNotes", notes),
                        returning(AssignmentMapper.class, "selectAssignmentsByCourseId", List.of(
                                com.noncore.assessment.entity.Assignment.builder().id(1L).title("Exercise").build())), grades,
                        returning(AnalyticsQueryService.class, "getCourseStudentPerformance", null), null, null, null) {
                    @Override protected Long getCurrentUserId() { return 101L; }
                };

                var zip = ctrl.exportCourseStudentDataZip(31L,11L,null);
                assertEquals(200,zip.getStatusCode().value());
                assertEquals("application/zip",zip.getHeaders().getContentType().toString());
                var members = new LinkedHashMap<String,String>();
                try (var input = new ZipInputStream(new ByteArrayInputStream(zip.getBody()))) {
                    for (var entry = input.getNextEntry(); entry!=null; entry=input.getNextEntry()) {
                        members.put(entry.getName(),new String(input.readAllBytes(),StandardCharsets.UTF_8));
                    }
                }
                assertEquals(List.of("assignments_grades.csv","ability_reports.csv","lesson_notes.csv","summary.json"),
                        new ArrayList<>(members.keySet()));
                assertEquals(List.of(Map.of("courseId",31L,"studentId",11L,"zipBytes",zip.getBody().length)),audits);
                var summary = new com.fasterxml.jackson.databind.ObjectMapper().readTree(members.remove("summary.json"));
                assertEquals(11L,summary.required("studentId").asLong());
                assertEquals(31L,summary.required("courseId").asLong());
                assertEquals(18,summary.required("courseAverageScore").decimalValue().intValueExact());
                assertFalse(summary.has("studentName") || summary.has("studentNo"));
                for (var csv : members.values()) {
                    var lines = csv.lines().toList();
                    var header = Arrays.asList(lines.get(0).split(","));
                    assertEquals(List.of("courseId","studentId"),header.subList(0,2));
                    assertFalse(header.contains("studentName") || header.contains("studentNo"));
                    assertTrue(lines.get(1).startsWith("31,11,"));
                }
                assertTrue(members.get("lesson_notes.csv").stripTrailing().endsWith(",Synthetic note."));
                var lines = members.get("assignments_grades.csv").lines().toList();
                assertEquals("courseId,studentId,assignmentId,assignmentTitle,submissionId,score,maxScore,percentage,gradeLevel,status,publishedAt,updatedAt",lines.get(0));
                var rows = lines.subList(1,lines.size());
                assertEquals(expected.stream().sorted().toList(),
                        rows.stream().map(r->Long.valueOf(r.split(",",-1)[4])).sorted().toList());
                assertEquals(List.of(
                        "31,11,1,Exercise,51,18.00,20.00,90.00,A,published,2026-01-02T10:00,2026-01-03T11:00",
                        "31,11,1,Exercise,52,10.00,20.00,,,draft,,2026-01-04T13:00",
                        "31,11,2,,53,15.00,20.00,75.00,B,returned,,2026-01-04T12:00"),rows.stream().sorted().toList());
            }
        }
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
