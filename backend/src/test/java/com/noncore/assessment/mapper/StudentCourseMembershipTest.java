package com.noncore.assessment.mapper;

import com.noncore.assessment.controller.TeacherStudentController;
import com.noncore.assessment.dto.request.AbilityRadarQuery;
import com.noncore.assessment.entity.User;
import com.noncore.assessment.service.AbilityAnalyticsService;
import com.noncore.assessment.service.AiConversationService;
import com.noncore.assessment.service.CommunityService;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.exception.ErrorCode;
import com.noncore.assessment.mapper.projection.StudentCourseMembership;
import com.noncore.assessment.service.impl.TeacherStudentServiceImpl;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.*;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.*;

import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.util.*;
import java.util.function.Function;

import static org.junit.jupiter.api.Assertions.*;

class StudentCourseMembershipTest {
    private Connection conn;
    private Configuration config;
    private SqlSession session;
    private CourseMapper mapper;
    private static final long STUDENT = 42L, OWNER = 7L;

    @BeforeEach
    void createClassroom() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver", "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL","sa","");
        conn = db.getConnection();
        try (var sql = conn.createStatement()) {
            sql.execute("""
                    CREATE TABLE courses (id BIGINT PRIMARY KEY,title VARCHAR,description VARCHAR,content VARCHAR,
                      cover_image VARCHAR,teacher_id BIGINT,difficulty VARCHAR,duration INT,max_students INT,
                      price DECIMAL,status VARCHAR,start_date DATE,end_date DATE,tags VARCHAR,objectives VARCHAR,
                      requirements VARCHAR,require_enroll_key BOOLEAN,enroll_key_hash VARCHAR,created_at TIMESTAMP,
                      updated_at TIMESTAMP,deleted BOOLEAN,enrollment_count INT,rating DECIMAL,review_count INT,category VARCHAR)
                    """);
            sql.execute("CREATE TABLE enrollments (course_id BIGINT,student_id BIGINT,enrolled_at INT,status VARCHAR)");
            // The student's only course of teacher 7 is dropped (and the course archived).
            // Teacher 8 owns the active courses; teacher 9 owns deleted/other-student courses only.
            sql.execute("""
                    INSERT INTO courses (id,title,teacher_id,deleted,status,content) VALUES
                    (100,'Archived',7,false,'archived',REPEAT('x',8192)),
                    (200,'Deleted',9,true,'published',REPEAT('x',8192)),
                    (300,'Other student',9,false,'published',REPEAT('x',8192)),
                    (400,'Legacy null owner',NULL,false,'draft',NULL)
                    """);
            sql.execute("INSERT INTO enrollments VALUES (100,42,100,'dropped'),(200,42,200,'active'),"
                    + "(300,43,300,'active'),(400,42,400,'active')");
            sql.execute("INSERT INTO courses (id,title,teacher_id,deleted,status,content) "
                    + "SELECT X,CONCAT('C',X),8,false,'published',REPEAT('x',8192) FROM SYSTEM_RANGE(1,40)");
            sql.execute("INSERT INTO enrollments SELECT X,42,X,'active' FROM SYSTEM_RANGE(1,40)");
        }
        config = new Configuration(new Environment("fixture",new JdbcTransactionFactory(),db));
        config.setLocalCacheScope(LocalCacheScope.STATEMENT);
        String xml = "mapper/CourseMapper.xml";
        try (var in = Resources.getResourceAsStream(xml)) {
            new XMLMapperBuilder(in,config,xml,config.getSqlFragments()).parse();
        }
        session = new SqlSessionFactoryBuilder().build(config).openSession();
        mapper = session.getMapper(CourseMapper.class);
    }

    @AfterEach
    void closeClassroom() throws Exception {
        if (session != null) session.close();
        if (conn != null) conn.close();
    }

    record Shape(int columns, int rows, long utf8Bytes) {}

    private Shape shape(String name) throws Exception {
        var mapped = config.getMappedStatement(CourseMapper.class.getName() + "." + name);
        var params = Map.of("studentId",STUDENT);
        var bound = mapped.getBoundSql(params);
        try (var stmt = conn.prepareStatement(bound.getSql())) {
            config.newParameterHandler(mapped,params,bound).setParameters(stmt);
            try (var rs = stmt.executeQuery()) {
                int cols = rs.getMetaData().getColumnCount(), rows = 0;
                long bytes = 0;
                while (rs.next()) {
                    rows++;
                    for (int c=1; c<=cols; c++) {
                        String value = rs.getString(c);
                        if (value != null) bytes += value.getBytes(StandardCharsets.UTF_8).length;
                    }
                }
                return new Shape(cols,rows,bytes);
            }
        }
    }

    @Test
    void actualJdbcProjectionPreservesRowsAndOmitsWideCourseContent() throws Exception {
        for (long s : new long[]{STUDENT,43,44}) {
            var full = mapper.findCoursesByStudentId(s).stream().map(c ->
                    new StudentCourseMembership(c.getId(),c.getTeacherId())).toList();
            assertEquals(full,mapper.selectStudentCourseMemberships(s));
        }
        var rows = mapper.selectStudentCourseMemberships(STUDENT);
        assertEquals(new StudentCourseMembership(400L,null),rows.get(0));
        assertEquals(new StudentCourseMembership(100L,OWNER),rows.get(1));
        assertEquals(42,rows.size());
        assertFalse(rows.stream().anyMatch(c -> c.id() == 200 || c.id() == 300));
        var wide = shape("findCoursesByStudentId");
        var narrow = shape("selectStudentCourseMemberships");
        assertEquals(25,wide.columns()); assertEquals(2,narrow.columns());
        assertEquals(42,wide.rows()); assertEquals(wide.rows(),narrow.rows());
        assertTrue(wide.utf8Bytes() - narrow.utf8Bytes() >= 41L * 8192);
        System.out.printf("Membership JDBC synthetic: wide=%s narrow=%s (logical UTF-8 field bytes, not wire bytes)%n",
                wide,narrow);
    }

    private static <T> T stub(Class<T> type, Function<String,Object> answer) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(),new Class<?>[]{type},
                (p,m,a) -> answer.apply(m.getName())));
    }

    private TeacherStudentController controller(Long teacher,boolean missing,List<String> calls) {
        CourseMapper recorded = (CourseMapper) Proxy.newProxyInstance(CourseMapper.class.getClassLoader(),
                new Class<?>[]{CourseMapper.class}, (p,m,a) -> { calls.add(m.getName()); return m.invoke(mapper,a); });
        var radar = (AbilityAnalyticsService) Proxy.newProxyInstance(AbilityAnalyticsService.class.getClassLoader(),
                new Class<?>[]{AbilityAnalyticsService.class}, (p,m,a) -> {
                    assertEquals("getRadarForStudent",m.getName());
                    // The first matching OWNED full course, not the newest null-owner course.
                    assertEquals(100L,((AbilityRadarQuery)a[0]).getCourseId());
                    calls.add("radar");
                    return null;
                });
        var user = missing ? null : User.builder().id(STUDENT).username("fixture").build();
        var service = new TeacherStudentServiceImpl(stub(UserMapper.class,m -> user),
                stub(EnrollmentMapper.class,m -> null),stub(GradeMapper.class,m -> null),recorded,
                stub(LessonProgressMapper.class,m -> m.equals("selectTeacherRecentLessons") ? List.of() : null),
                stub(LearningRecommendationMapper.class,m -> List.of()),stub(SubmissionMapper.class,m -> List.of()),
                stub(AiConversationService.class,m -> null),stub(CommunityService.class,m -> null),radar);
        return new TeacherStudentController(service,null) {
            @Override protected Long getCurrentUserId() { return teacher; }
        };
    }

    @Test
    void controllerUsesThinMembershipOnlyWhereTheOriginalFullCourseOrderIsNotConsumed() {
        var calls = new ArrayList<String>();
        var owned = controller(OWNER,false,calls);
        assertEquals(42,owned.getStudentProfile(STUDENT).getBody().getData().getEnrolledCourseCount());
        assertTrue(owned.getStudentActivity(STUDENT,7,5).getBody().getData().getRecentEvents().isEmpty());
        assertTrue(owned.getStudentAlerts(STUDENT).getBody().getData().getAlerts().isEmpty());
        assertEquals(Collections.nCopies(3,"selectStudentCourseMemberships"),calls);
        calls.clear();
        var full = owned.getStudentCourses(STUDENT).getBody().getData();
        assertEquals(2,full.size()); // legacy null owner retained by the courses route
        assertEquals(8192,full.stream().filter(c -> c.getId() == 100).findFirst().orElseThrow().getContent().length());
        owned.getStudentRecommendations(STUDENT,5);
        assertEquals(List.of("findCoursesByStudentId","findCoursesByStudentId","radar"),calls);
        var unrelated = controller(9L,false,calls);
        assertEquals(ErrorCode.PERMISSION_DENIED.getCode(),assertThrows(BusinessException.class,
                () -> unrelated.getStudentProfile(STUDENT)).getCode());
        assertEquals(ErrorCode.PERMISSION_DENIED.getCode(),assertThrows(BusinessException.class,
                () -> unrelated.getStudentActivity(STUDENT,7,5)).getCode());
        assertEquals(ErrorCode.PERMISSION_DENIED.getCode(),assertThrows(BusinessException.class,
                () -> unrelated.getStudentAlerts(STUDENT)).getCode());
        assertEquals(ErrorCode.PERMISSION_DENIED.getCode(),assertThrows(BusinessException.class,
                () -> owned.getStudentAlerts(44L)).getCode());
        assertEquals(42,controller(null,false,calls).getStudentProfile(STUDENT).getBody().getData().getEnrolledCourseCount());
        calls.clear();
        assertEquals(ErrorCode.USER_NOT_FOUND.getCode(),assertThrows(BusinessException.class,
                () -> controller(OWNER,true,calls).getStudentProfile(STUDENT)).getCode());
        assertTrue(calls.isEmpty());
    }
}
