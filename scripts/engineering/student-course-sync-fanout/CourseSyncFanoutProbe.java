import com.github.pagehelper.PageInterceptor;
import com.noncore.assessment.controller.StudentController;
import com.noncore.assessment.dto.response.StudentCourseResponse;
import com.noncore.assessment.mapper.CourseMapper;
import com.noncore.assessment.mapper.EnrollmentMapper;
import com.noncore.assessment.mapper.LessonProgressMapper;
import com.noncore.assessment.service.EnrollmentService;
import com.noncore.assessment.service.impl.EnrollmentServiceImpl;
import com.noncore.assessment.util.PageResult;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.executor.statement.StatementHandler;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.plugin.*;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.mybatis.spring.SqlSessionTemplate;
import org.mybatis.spring.transaction.SpringManagedTransactionFactory;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import java.nio.file.*;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.SQLSyntaxErrorException;
import java.time.*;
import java.util.*;

import java.util.stream.IntStream;

/**
 * Opt-in in-memory controller diagnostic, not a MySQL, performance, or HTTP/authentication test.
 * Statistical and timestamp probes are separate from controller SQL counts. No real data.
 */
public final class CourseSyncFanoutProbe {
    static final long SUBJECT=101, CONTROL=102, EMPTY=103;
    static final long OLD=946684800L, FIRST=1768046400L, NEXT=FIRST+1, LATER=NEXT+8L*86400;
    static final List<Integer> ELIGIBLE = IntStream.rangeClosed(1,24).map(i -> 25-i).boxed().toList();
    static void eq(Object want,Object got) {
        if (!Objects.equals(want,got)) throw new AssertionError("expected "+want+" but got "+got);
    }
    @Intercepts(@Signature(type=StatementHandler.class,method="prepare",args={Connection.class,Integer.class}))
    public static final class Meter implements Interceptor {
        boolean on, faults;
        int selects, updates;
        final List<String> statements=new ArrayList<>();
        static String literal(Object x) {
            if(x==null) return "NULL";
            if(x instanceof Number) return x.toString();
            if(x instanceof String s && s.matches("[a-zA-Z0-9 -]*")) return "'"+s+"'";
            throw new AssertionError("unexpected non-fixture parameter type");
        }
        static String bind(org.apache.ibatis.mapping.BoundSql bs) {
            var out=new StringBuilder();
            var sql=bs.getSql().replaceAll("\\s+"," ").trim();
            int offset=0;
            for(var mapping:bs.getParameterMappings()){
                String key=mapping.getProperty();
                Object param=bs.hasAdditionalParameter(key)?bs.getAdditionalParameter(key):
                        bs.getParameterObject() instanceof Map<?,?> map && map.containsKey(key)?map.get(key):bs.getParameterObject();
                int p=sql.indexOf('?',offset); if(p<0)throw new AssertionError("missing ? for "+key);
                out.append(sql,offset,p).append(literal(param)); offset=p+1;
            }
            if(sql.indexOf('?',offset)>=0)throw new AssertionError("extra ?");
            return out.append(sql.substring(offset)).toString();
        }
        final List<Integer> rateOrder=new ArrayList<>(), updateOrder=new ArrayList<>();
        void start(boolean inject) {
            selects=updates=0; rateOrder.clear(); updateOrder.clear(); faults=inject; on=true;
        }
        public Object intercept(Invocation inv) throws Throwable {
            if (!on) return inv.proceed();
            var bs=((StatementHandler)inv.getTarget()).getBoundSql();
            var sql=bs.getSql().stripLeading().toUpperCase(Locale.ROOT);
            boolean write=sql.startsWith("UPDATE ENROLLMENTS"), rate=sql.contains("AS COMPLETION_RATE");
            if (write||rate) {
                var course=((Number)((Map<?,?>)bs.getParameterObject()).get("courseId")).intValue();
                (write?updateOrder:rateOrder).add(course);
                if (faults && ((rate && course==5)||(write && course==4)))
                    throw new SQLSyntaxErrorException("synthetic prepare failure","42000",1146);
            }
            var out=inv.proceed(); // injected failures were never prepared by JDBC
            statements.add(bind(bs));
            if (sql.startsWith("SELECT")) selects++;
            else if (write) updates++;
            else throw new AssertionError("Unexpected measured statement: "+sql);
            return out;
        }
    }
    final JdbcTemplate jdbc;
    final EnrollmentService enrollment;
    final EnrollmentMapper observer;
    final Meter meter=new Meter();
    CourseSyncFanoutProbe(SingleConnectionDataSource db) throws Exception {
        jdbc=new JdbcTemplate(db);
        var config=new Configuration(new Environment("scratch",new SpringManagedTransactionFactory(),db));
        config.addInterceptor(meter);
        var pager=new PageInterceptor();
        var props=new Properties();
        props.setProperty("helperDialect","mysql"); props.setProperty("reasonable","true");
        props.setProperty("supportMethodsArguments","true"); props.setProperty("params","count=countSql");
        pager.setProperties(props); config.addInterceptor(pager);
        for (var name:List.of("CourseMapper","LessonProgressMapper","EnrollmentMapper")) {
            var path="mapper/"+name+".xml";
            try(var stream=CourseSyncFanoutProbe.class.getClassLoader().getResourceAsStream(path)) {
                if(stream==null) throw new IllegalStateException("Missing "+path);
                String xml=new String(stream.readAllBytes(),StandardCharsets.UTF_8);
                // Only these sections are adapted for H2 grammar and the synthetic DB clock.
                if (name.equals("LessonProgressMapper"))
                    xml=adapt(xml,"<sql id=\"courseCompletionRateExpression\">","</sql>", "IF(", "CASEWHEN(",1);
                if (name.equals("EnrollmentMapper")) {
                    xml=adapt(xml,"<update id=\"updateProgress\">","</update>","NOW()","CAST(@fixture_now AS TIMESTAMP)",2);
                    xml=adapt(xml,"<select id=\"countWeeklyActiveStudentsByTeacher\"","</select>",
                            "DATE_SUB(NOW(), INTERVAL 7 DAY)","DATEADD(DAY,-7,CAST(@fixture_now AS TIMESTAMP))",1);
                }
                new XMLMapperBuilder(new ByteArrayInputStream(xml.getBytes(StandardCharsets.UTF_8)),
                        config,path,config.getSqlFragments()).parse();
            }
        }
        var session=new SqlSessionTemplate(new SqlSessionFactoryBuilder().build(config));
        observer=session.getMapper(EnrollmentMapper.class);
        var impl=new EnrollmentServiceImpl(observer,session.getMapper(CourseMapper.class),null,
                session.getMapper(LessonProgressMapper.class),null,null);
        var proxy=new ProxyFactory(impl);
        proxy.addAdvice(new TransactionInterceptor(new DataSourceTransactionManager(db),new AnnotationTransactionAttributeSource()));
        enrollment=(EnrollmentService)proxy.getProxy();
    }
    static String adapt(String xml,String start,String end,String from,String to,int count){
        int lo=xml.indexOf(start), hi=xml.indexOf(end,lo);
        if(lo<0||hi<lo) throw new AssertionError("missing mapper section "+start);
        String section=xml.substring(lo,hi);
        eq(count,(section.length()-section.replace(from,"").length())/from.length());
        return xml.substring(0,lo)+section.replace(from,to)+xml.substring(hi);
    }
    void seed() {
        jdbc.execute("SET TIME ZONE 'UTC'");
        for (var ddl:List.of(
                "users(id BIGINT PRIMARY KEY,username VARCHAR,email VARCHAR,password VARCHAR,role VARCHAR,nickname VARCHAR,last_name VARCHAR,first_name VARCHAR)",
                "courses(id BIGINT PRIMARY KEY,title VARCHAR,description VARCHAR,category VARCHAR,difficulty VARCHAR,cover_image VARCHAR,teacher_id BIGINT,status VARCHAR,deleted BOOLEAN)",
                "enrollments(student_id BIGINT,course_id BIGINT,status VARCHAR,progress DECIMAL(5,2),enrolled_at TIMESTAMP,last_access_time TIMESTAMP,updated_at TIMESTAMP)",
                "lessons(id BIGINT PRIMARY KEY,course_id BIGINT,title VARCHAR,order_index INT)",
                "lesson_progress(student_id BIGINT,lesson_id BIGINT,course_id BIGINT,progress INT,completed INT)",
                "assignments(id BIGINT,lesson_id BIGINT,assignment_type VARCHAR,deleted BOOLEAN)",
                "submissions(assignment_id BIGINT,student_id BIGINT,status VARCHAR)")) jdbc.execute("CREATE TABLE "+ddl);
        jdbc.update("INSERT INTO users(id,username,email,password,role) VALUES(1,'t1','t1@example.invalid','unused','teacher'),(2,'t2','t2@example.invalid','unused','teacher'),(3,'t3','t3@example.invalid','unused','teacher')");
        for (int c=1;c<=26;c++) {
            jdbc.update("INSERT INTO courses(id,title,teacher_id,status,deleted) VALUES (?,?,?,'published',?)",
                    c,"Fixture-"+c,c>24?3:c>12?1:2,c==25);
            jdbc.update("INSERT INTO lessons(id,course_id,title,order_index) VALUES (?,?,'Lesson',1)",c,c);
            jdbc.update("INSERT INTO lesson_progress(student_id,lesson_id,course_id,progress,completed) VALUES(?,?,?,?,?)",
                    SUBJECT,c,c,c%2==0?100:0,c%2==0);
            jdbc.update("INSERT INTO enrollments(student_id,course_id,status,progress,enrolled_at,last_access_time,updated_at) VALUES (?,?,?,?,?,?,?)",
                    SUBJECT,c,c==26?"dropped":c%3==0?"completed":"active",c>24?71:c==1?37:c%2==0?100:0,
                    utc(OLD+(c>24?2-c:c)*86400L),utc(OLD),utc(OLD));
        }
        jdbc.update("INSERT INTO enrollments(student_id,course_id,status,progress,enrolled_at,last_access_time,updated_at) VALUES (?,1,'active',44,?,?,?)",CONTROL,utc(OLD),utc(OLD),utc(OLD));
    }
    static LocalDateTime utc(long unix) { return LocalDateTime.ofEpochSecond(unix,0,ZoneOffset.UTC); }
    void clock(long unix) { jdbc.execute("SET @fixture_now = TIMESTAMP '"+LocalDateTime.ofEpochSecond(unix,0,ZoneOffset.UTC).toString().replace('T',' ')+"'"); }
    PageResult<StudentCourseResponse> get(long student,int size,String q,boolean inject) {
        // Actual current controller method and transactional service; supply only a synthetic current user.
        var controller=new StudentController(null,null,enrollment,null,null,null,null,null) {
            @Override protected Long getCurrentUserId() {return student;}
        };
        meter.statements.add("-- GET "+student+" "+size+" "+(q==null?"NONE":q)+" "+inject);
        meter.start(inject);
        try {
            var response=controller.getMyCoursesPaged(1,size,q);
            eq(200,response.getStatusCode().value());
            return Objects.requireNonNull(response.getBody()).getData();
        } finally {meter.on=false;}
    }
    List<Long> weekly() {
        return List.of(observer.countWeeklyActiveStudentsByTeacher(1L),observer.countWeeklyActiveStudentsByTeacher(2L),
                observer.countWeeklyActiveStudentsByTeacher(3L));
    }
    long latest(long student) { return observer.selectLatestAccessTimeByStudentId(student).toEpochSecond(ZoneOffset.UTC); }
    int stamped(long student,long ts) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM enrollments WHERE student_id=? AND last_access_time=? AND updated_at=?",Integer.class,student,utc(ts),utc(ts));
    }
    List<Integer> progress(long student) {
        return jdbc.queryForList("SELECT progress FROM enrollments WHERE student_id=? ORDER BY course_id",Integer.class,student);
    }
    static int changes(List<Integer> a,List<Integer> b) {
        eq(a.size(),b.size()); return (int)IntStream.range(0,a.size()).filter(i -> !Objects.equals(a.get(i),b.get(i))).count();
    }
    void normalCounts(int reads,int writes,List<Integer> order) {
        eq(reads,meter.selects); eq(writes,meter.updates);
        eq(order,meter.rateOrder); eq(order,meter.updateOrder);
    }
    void run() {
        var cold=List.of(0L,0L,0L); var warm=List.of(1L,1L,0L);
        clock(FIRST);
        eq(cold,weekly()); eq(OLD,latest(SUBJECT)); var before=progress(SUBJECT);
        var visible=get(SUBJECT,12,null,false);
        eq(26L,visible.getTotal()); eq(12,visible.getItems().size());
        eq(ELIGIBLE.subList(0,12),visible.getItems().stream().map(r->r.getId().intValue()).toList());
        normalCounts(27,24,ELIGIBLE); eq(24,stamped(SUBJECT,FIRST)); eq(2,stamped(SUBJECT,OLD));
        eq(warm,weekly()); eq(FIRST,latest(SUBJECT)); eq(OLD,latest(CONTROL));
        var after=progress(SUBJECT); eq(1,changes(before,after)); eq(37,before.get(0)); eq(0,after.get(0));
        System.out.println("PAGE size=12 visible=12/26 sqlSelect=27 sqlUpdate=24 timestamps=24 changedProgress=1(off-page #1) weeklyByTeacher=0,0,0->1,1,0");

        clock(NEXT);
        var full=get(SUBJECT,1000,null,false); eq(26,full.getItems().size()); eq(26L,full.getTotal());
        eq(List.of(25L,26L),full.getItems().subList(24,26).stream().map(StudentCourseResponse::getId).toList());
        eq(List.of(71.0,71.0),full.getItems().subList(24,26).stream().map(StudentCourseResponse::getProgress).toList());
        normalCounts(27,24,ELIGIBLE); eq(24,stamped(SUBJECT,NEXT)); eq(2,stamped(SUBJECT,OLD));
        eq(0,changes(after,progress(SUBJECT))); eq(warm,weekly()); eq(NEXT,latest(SUBJECT));
        System.out.println("WARM size=1000 visible=26/26 sqlSelect=27 sqlUpdate=24 timestamps=24 changedProgress=0 excludedDisplayed=2");

        clock(LATER); eq(cold,weekly()); eq(NEXT,latest(SUBJECT));
        var miss=get(SUBJECT,12,"no-such-course",false);
        eq(0L,miss.getTotal()); eq(0,miss.getItems().size()); normalCounts(26,24,ELIGIBLE);
        eq(0,changes(after,progress(SUBJECT))); eq(24,stamped(SUBJECT,LATER)); eq(2,stamped(SUBJECT,OLD));
        eq(warm,weekly()); eq(LATER,latest(SUBJECT)); eq(OLD,latest(CONTROL));
        System.out.println("MISS size=12 visible=0 sqlSelect=26 sqlUpdate=24 timestamps=24 changedProgress=0 weeklyByTeacher=0,0,0->1,1,0");

        clock(LATER+1); var empty=get(EMPTY,12,null,false);
        eq(0L,empty.getTotal()); normalCounts(2,0,List.of()); eq(null,observer.selectLatestAccessTimeByStudentId(EMPTY));
        eq(warm,weekly()); eq(LATER,latest(SUBJECT));
        System.out.println("NO_MEMBERSHIP visible=0 sqlSelect=2 sqlUpdate=0 timestamps=0");

        jdbc.update("UPDATE enrollments SET progress=37,last_access_time=?,updated_at=? WHERE student_id=? AND course_id IN (3,4,5)",utc(OLD),utc(OLD),SUBJECT);
        var partial=get(SUBJECT,12,"Fixture-5",true);
        eq(1L,partial.getTotal()); eq(37.0,partial.getItems().get(0).getProgress());
        eq(ELIGIBLE,meter.rateOrder); eq(ELIGIBLE.stream().filter(n->n!=5).toList(),meter.updateOrder);
        eq(26,meter.selects); eq(22,meter.updates); eq(22,stamped(SUBJECT,LATER+1));
        eq(List.of(0,37,37),progress(SUBJECT).subList(2,5)); eq(OLD,latest(CONTROL));
        System.out.println("FAULT read#5/write#4 excluded before prepare; successfulSqlSelect=26 successfulSqlUpdate=22 timestamps=22 visibleFailedProgress=37 laterCourse3Corrected=true");
    }
    public static void main(String[] args) throws Exception {
        if(args.length!=1) throw new IllegalArgumentException("supply a new local SQL trace path");
        var url="jdbc:h2:mem:"+UUID.randomUUID()+";MODE=MySQL;DATABASE_TO_UPPER=FALSE";
        try(var db=new SingleConnectionDataSource(url,"sa","",true)) {
            var probe=new CourseSyncFanoutProbe(db);
            probe.seed(); probe.run();
            Files.write(Path.of(args[0]),probe.meter.statements,StandardOpenOption.CREATE_NEW);
        }
    }
}
