import java.io.InputStream;
import java.math.BigDecimal;
import java.sql.*;
import java.util.*;
import java.security.MessageDigest;
import java.util.HexFormat;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.noncore.assessment.mapper.GradeMapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.*;
import org.apache.ibatis.scripting.defaults.DefaultParameterHandler;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;

/**
 * Evidence-only counterexample search, not product code: both SQL statements run
 * on this owned, loopback, synthetic database using the exact packaged libraries.
 */
public final class GradeWidthProbe {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final List<String> COLS = List.of("courseTitle","assignmentTitle","score","createdAt");
    public interface WhatIf {
        @Select("""
            SELECT c.title AS courseTitle, a.title AS assignmentTitle, g.score, g.created_at AS createdAt
            FROM grades g
            JOIN users u ON g.student_id = u.id
            JOIN assignments a ON g.assignment_id = a.id
            JOIN courses c ON a.course_id = c.id
            WHERE g.deleted = false AND g.student_id = #{studentId}
            ORDER BY c.title, a.title, u.username
            """)
        List<Map<String,Object>> read(@Param("studentId") Long sid);
    }

    static List<String> labels(Configuration cfg, Connection conn, String id, Map<String,Object> args) throws Exception {
        var ms=cfg.getMappedStatement(id);
        var sql=ms.getBoundSql(args);
        try(var pstmt=conn.prepareStatement(sql.getSql())){
            new DefaultParameterHandler(ms, args, sql).setParameters(pstmt);
            try(var rs=pstmt.executeQuery()){
                var md=rs.getMetaData();
                var keys=new ArrayList<String>();
                for(int j=1;j<=md.getColumnCount();j++) keys.add(md.getColumnLabel(j));
                return keys;
            }
        }
    }

    static Map<String,String> retained(Map<String,Object> m) {
        var row=new TreeMap<String,String>();
        for(var key: COLS) if(m.containsKey(key)) {
            Object value=m.get(key);
            row.put(key, value==null ? null : value.getClass().getName()+":"+value);
        }
        return row;
    }
    // Reproduce the existing service lookup exactly for the first ten, including missing keys.
    static Map<String,Object> visible(Map<String,Object> m) {
        var row=new TreeMap<String,Object>();
        row.put("assignmentTitle", Objects.toString(m.getOrDefault("assignment_title","")));
        row.put("courseTitle", Objects.toString(m.getOrDefault("course_title","")));
        if(m.get("score") instanceof BigDecimal dec) row.put("score",dec);
        row.put("gradedAt", Objects.toString(m.getOrDefault("graded_at",m.getOrDefault("created_at",""))));
        return row;
    }
    static <T> Map<T,Integer> bag(List<T> rows) {
        var bag=new HashMap<T,Integer>();
        for(T row: rows) bag.merge(row,1,Integer::sum);
        return bag;
    }
    static String sha(Object data) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(JSON.writeValueAsBytes(data)));
    }

    public static void main(String[] args) throws Exception {
        var url=System.getenv("SPRING_DATASOURCE_URL");
        if(url==null || !url.matches("jdbc:mysql://127\\.0\\.0\\.1:[0-9]+/student_assessment_system\\?.*")
            || !"stucore_fixture".equals(System.getenv("SPRING_DATASOURCE_USERNAME"))) throw new IllegalArgumentException("fixture only");
        var ds=new UnpooledDataSource("com.mysql.cj.jdbc.Driver",url,"stucore_fixture",System.getenv("SPRING_DATASOURCE_PASSWORD"));
        var cfg=new Configuration(new Environment("native-width-evidence",new JdbcTransactionFactory(),ds));
        cfg.setMapUnderscoreToCamelCase(true); cfg.setUseColumnLabel(true); cfg.setAutoMappingBehavior(AutoMappingBehavior.PARTIAL);
        cfg.setAutoMappingUnknownColumnBehavior(AutoMappingUnknownColumnBehavior.WARNING);
        cfg.setCacheEnabled(true); cfg.setLazyLoadingEnabled(true); cfg.setDefaultExecutorType(ExecutorType.REUSE);
        cfg.setDefaultFetchSize(100); cfg.setDefaultStatementTimeout(30); cfg.setLocalCacheScope(LocalCacheScope.SESSION);
        cfg.setCallSettersOnNulls(false);
        try(InputStream in=GradeWidthProbe.class.getClassLoader().getResourceAsStream("mapper/GradeMapper.xml")) {
            new XMLMapperBuilder(Objects.requireNonNull(in), cfg, "mapper/GradeMapper.xml",cfg.getSqlFragments()).parse();
        }
        cfg.addMapper(WhatIf.class);
        var factory=new SqlSessionFactoryBuilder().build(cfg);
        List<Map<String,Object>> report=new ArrayList<>();
        for(var student: args) {
            long sid=Long.parseLong(student);
            var params=new HashMap<String,Object>();
            params.put("studentId",sid); params.put("courseId",null); params.put("assignmentId",null);
            try(var session=factory.openSession()) {
                var older=labels(cfg,session.getConnection(),GradeMapper.class.getName()+".selectGradesForExport",params);
                var narrow=labels(cfg,session.getConnection(),WhatIf.class.getName()+".read",params);
                if(older.size()!=16 || !older.containsAll(COLS) || !narrow.equals(COLS)) throw new AssertionError("unexpected native labels "+older+" / "+narrow);
                var wide=session.getMapper(GradeMapper.class).selectGradesForExport(null,null,sid);
                var thin=session.getMapper(WhatIf.class).read(sid);
                if(thin.stream().anyMatch(row -> !COLS.containsAll(row.keySet()))) throw new AssertionError("unexpected map key");
                var left=wide.stream().map(GradeWidthProbe::retained).toList();
                var right=thin.stream().map(GradeWidthProbe::retained).toList();
                var l10=wide.stream().limit(10).map(GradeWidthProbe::visible).toList();
                var r10=thin.stream().limit(10).map(GradeWidthProbe::visible).toList();
                var row=new TreeMap<String,Object>();
                row.put("student",sid); row.put("labelsBefore",older);row.put("labelsWhatIf",narrow);
                row.put("rowsBefore",left.size());row.put("rowsWhatIf",right.size());
                row.put("allValuesAndMultiplicity",bag(left).equals(bag(right)));row.put("sameAllRowOrder",left.equals(right));
                row.put("sameVisibleFirstTen",l10.equals(r10));row.put("visibleBefore",l10);row.put("visibleWhatIf",r10);
                row.put("allBeforeSHA256",sha(left));row.put("allWhatIfSHA256",sha(right));
                for(int j=0;j<Math.min(left.size(),right.size());j++) if(!left.get(j).equals(right.get(j))){
                    row.put("firstDifferentOffset",j);row.put("wideAtDifference",left.get(j));row.put("whatIfAtDifference",right.get(j));break;
                }
                report.add(row);
            }
        }
        System.out.println("WIDTH_JSON "+JSON.writeValueAsString(report));
    }
}
