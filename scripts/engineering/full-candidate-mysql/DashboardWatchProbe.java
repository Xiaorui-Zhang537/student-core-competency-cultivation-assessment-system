import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.sql.*;
import java.util.*;
import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.transform.*;
import javax.xml.transform.dom.DOMSource;
import javax.xml.transform.stream.StreamResult;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.*;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.w3c.dom.Element;

/** Measurement only. No application mapper, service, data or schema is changed. */
public class DashboardWatchProbe {
    public record Totals(Integer total, Long weekly) {}
    private static final String NS = "scratch.watch.";
    private static final String TOTAL = "calculateTotalStudyTime", WEEK = "calculateWeeklyStudyTime", BOTH = "proposed";
    private static void eq(Object expected, Object actual) {
        if (!Objects.equals(expected, actual)) throw new AssertionError("Expected " + expected + ", got " + actual);
    }

    // Carry the original SELECT elements, including the dynamic course filter and result types, into an isolated mapper.
    private static Configuration config(Path source) throws Exception {
        var parser = DocumentBuilderFactory.newInstance();
        parser.setFeature("http://apache.org/xml/features/nonvalidating/load-external-dtd", false);
        parser.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD, "");
        parser.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "");
        var selects = parser.newDocumentBuilder().parse(source.toFile()).getElementsByTagName("select");
        var writer = new StringWriter();
        var trans = TransformerFactory.newInstance().newTransformer();
        trans.setOutputProperty(OutputKeys.OMIT_XML_DECLARATION, "yes");
        var found = new HashSet<String>();
        for (int i = 0; i < selects.getLength(); i++) {
            var node = (Element) selects.item(i);
            String id = node.getAttribute("id");
            if (!Set.of(TOTAL, WEEK).contains(id)) continue;
            eq(true, found.add(id));
            trans.transform(new DOMSource(node), new StreamResult(writer));
        }
        eq(Set.of(TOTAL, WEEK), found);
        var xml = """
            <?xml version="1.0" encoding="UTF-8"?>
            <!DOCTYPE mapper PUBLIC "-//mybatis.org//DTD Mapper 3.0//EN" "https://mybatis.org/dtd/mybatis-3-mapper.dtd">
            <mapper namespace="scratch.watch">
              <resultMap id="pair" type="DashboardWatchProbe$Totals"><constructor>
                <arg column="total_seconds" javaType="java.lang.Integer"/>
                <arg column="weekly_seconds" javaType="java.lang.Long"/>
              </constructor></resultMap>
            """ + writer + """
              <select id="proposed" resultMap="pair">
                SELECT COALESCE(SUM(watch_time), 0) AS total_seconds,
                       COALESCE(SUM(CASE WHEN updated_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
                                         THEN watch_time ELSE 0 END), 0) AS weekly_seconds
                FROM lesson_progress WHERE student_id = #{studentId}
              </select>
            </mapper>
            """;
        var cfg = new Configuration(new Environment("scratch", new JdbcTransactionFactory(), new UnpooledDataSource()));
        cfg.setLocalCacheScope(LocalCacheScope.STATEMENT);
        new XMLMapperBuilder(new ByteArrayInputStream(xml.getBytes(StandardCharsets.UTF_8)), cfg, "probe", cfg.getSqlFragments()).parse();
        eq(Integer.class, cfg.getMappedStatement(NS + TOTAL).getResultMaps().get(0).getType());
        eq(Long.class, cfg.getMappedStatement(NS + WEEK).getResultMaps().get(0).getType());
        eq(1, cfg.getMappedStatement(NS + TOTAL).getBoundSql(params(1L)).getParameterMappings().size());
        eq(2, cfg.getMappedStatement(NS + TOTAL).getBoundSql(Map.of("studentId", 1L, "courseId", 7L)).getParameterMappings().size());
        var bindings = cfg.getMappedStatement(NS + BOTH).getResultMaps().get(0).getConstructorResultMappings();
        eq(List.of(Integer.class, Long.class), bindings.stream().map(b -> b.getJavaType()).toList());
        return cfg;
    }
    private static Map<String,Object> params(Long id) {
        var p = new HashMap<String,Object>(); p.put("studentId", id); p.put("courseId", null); return p;
    }
    private static long count(Connection c) throws SQLException {
        try (var q=c.createStatement(); var rows=q.executeQuery("SHOW SESSION STATUS LIKE 'Com_select'")) {
            eq(true, rows.next()); return rows.getLong(2);
        }
    }
    private static Totals legacy(SqlSession s, Map<String,Object> p) {
        return new Totals(s.selectOne(NS+TOTAL,p), s.selectOne(NS+WEEK,p));
    }
    private static void pair(SqlSession s, Long id, int total, long week, long totalMinutes, long weekMinutes) throws SQLException {
        var p = params(id); var c = s.getConnection();
        long start=count(c);
        var old=legacy(s,p); long middle=count(c);
        Totals next=s.selectOne(NS+BOTH,p); long end=count(c);
        eq(2L, middle-start); eq(1L, end-middle);
        eq(new Totals(total,week),old); eq(old,next);
        eq(totalMinutes,next.total().longValue()/60); eq(weekMinutes,next.weekly()/60);
    }
    private static String rangeFailure(Runnable read) {
        try { read.run(); } catch (RuntimeException failure) {
            for (Throwable t=failure;t!=null;t=t.getCause())
                if (t instanceof SQLException sql && "22003".equals(sql.getSQLState())) return sql.getSQLState();
            throw failure;
        }
        throw new AssertionError("Expected JDBC integer read overflow");
    }
    public static void main(String[] args) throws Exception {
        var factory=new SqlSessionFactoryBuilder().build(config(Path.of(args[0])));
        if (args.length==1) { System.out.println("PASS offline mapper parsing, arity and typed bindings only"); return; }
        int port=Integer.parseInt(args[1]);
        if(port<=0 || port>65535 || !args[2].matches("[A-Za-z0-9_]+")) throw new IllegalArgumentException();
        var url="jdbc:mysql://127.0.0.1:"+port+"/"+args[2]+"?sslMode=DISABLED&allowPublicKeyRetrieval=true&jdbcCompliantTruncation=true";
        try(var c=DriverManager.getConnection(url,"stucore_fixture",Objects.requireNonNull(System.getenv("WATCH_FIXTURE_PASSWORD")));
            var session=factory.openSession(c); var sql=c.createStatement()) {
            try(var version=sql.executeQuery("SELECT VERSION()")) {eq(true,version.next()); eq("8.4.13",version.getString(1));}
            sql.execute("SET time_zone='+00:00'");
            sql.execute("SET timestamp=1800000000");
            sql.execute("CREATE TEMPORARY TABLE lesson_progress(student_id BIGINT NOT NULL,course_id BIGINT,watch_time INT NULL,updated_at TIMESTAMP NULL)");
            sql.execute("""
                INSERT INTO lesson_progress VALUES
                (2,7,120,NOW()-INTERVAL 7 DAY-INTERVAL 1 SECOND),(2,7,59,NOW()-INTERVAL 7 DAY),
                (2,8,1,NOW()-INTERVAL 7 DAY+INTERVAL 1 SECOND),(2,8,61,NOW()+INTERVAL 1 DAY),
                (2,8,60,NULL),(2,8,NULL,NOW()),(2,8,NULL,NULL),
                (3,7,NULL,NOW()),(3,8,NULL,NOW()-INTERVAL 8 DAY),
                (4,7,-61,NOW()-INTERVAL 8 DAY),(4,8,-59,NOW()),
                (5,7,59,NOW()),(6,7,60,NOW()),(7,7,61,NOW()),(8,7,-61,NOW()),
                (9,7,2147483647,NOW()),(9,7,1,NOW()),(9,7,-1,NOW()-INTERVAL 8 DAY),
                (10,7,-2147483648,NOW()),(10,7,-1,NOW()),(10,7,1,NOW()-INTERVAL 8 DAY),
                (11,7,2147483647,NOW()),(11,7,1,NOW()),
                (12,7,-2147483648,NOW()),(12,7,-1,NOW()),
                (13,7,121,NULL),(14,7,121,NOW()-INTERVAL 8 DAY)
                """);
            eq(count(c),count(c)); // The observer itself must not add SELECTs.
            pair(session,null,0,0L,0,0); pair(session,1L,0,0L,0,0);
            pair(session,2L,301,121L,5,2); pair(session,3L,0,0L,0,0);
            pair(session,4L,-120,-59L,-2,0); pair(session,5L,59,59L,0,0);
            pair(session,6L,60,60L,1,1); pair(session,7L,61,61L,1,1);
            pair(session,8L,-61,-61L,-1,-1);
            pair(session,9L,Integer.MAX_VALUE,2147483648L,35791394L,35791394L);
            pair(session,10L,Integer.MIN_VALUE,-2147483649L,-35791394L,-35791394L);
            pair(session,13L,121,0L,2,0); pair(session,14L,121,0L,2,0);
            for(long id:new long[]{11,12}) {
                var p=params(id); long start=count(c);
                eq("22003",rangeFailure(()->legacy(session,p))); long middle=count(c);
                eq("22003",rangeFailure(()->session.selectOne(NS+BOTH,p))); long end=count(c);
                eq(1L,middle-start); eq(1L,end-middle);
            }
            eq(179,session.selectOne(NS+TOTAL,Map.of("studentId",2L,"courseId",7L)));
            System.out.println("PASS real MySQL 8.4.13 / Connector-J 9.3.0 / MyBatis 3.5.14: 13 paired successes (server Com_select 2 -> 1 each), 2 signed INT overflow controls (22003, 1 -> 1), original course filter 179s.");
            System.out.println("Fixed DB clock; includes cutoff ±1s, future, null seconds/time, no rows, signed minute truncation, and weekly totals beyond int. Not an HTTP, scan-cost, production or elapsed-time result.");
        }
    }
}
