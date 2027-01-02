import java.io.InputStream;
import java.math.BigDecimal;
import java.nio.file.*;
import java.sql.*;
import java.util.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.*;
import org.apache.ibatis.scripting.defaults.DefaultParameterHandler;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import com.noncore.assessment.mapper.GradeMapper;

/** Isolated diagnostic of actual packaged mapper; no candidate SQL or source modification. */
public class RecentGradeReadProbe {
    public static void main(String[] args) throws Exception {
        String url=System.getenv("SPRING_DATASOURCE_URL");
        if(url==null || !url.matches("jdbc:mysql://127\\.0\\.0\\.1:[0-9]+/student_assessment_system\\?.*")
           || !"stucore_fixture".equals(System.getenv("SPRING_DATASOURCE_USERNAME"))) throw new IllegalArgumentException("fixture only");
        var ds=new UnpooledDataSource("com.mysql.cj.jdbc.Driver",url,"stucore_fixture",System.getenv("SPRING_DATASOURCE_PASSWORD"));
        var cfg=new Configuration(new Environment("recent-grade-fixture",new JdbcTransactionFactory(),ds));
        cfg.setMapUnderscoreToCamelCase(true); cfg.setUseColumnLabel(true);
        cfg.setAutoMappingBehavior(AutoMappingBehavior.PARTIAL);
        cfg.setAutoMappingUnknownColumnBehavior(AutoMappingUnknownColumnBehavior.WARNING);
        cfg.setCacheEnabled(true); cfg.setLazyLoadingEnabled(true);
        cfg.setDefaultExecutorType(ExecutorType.REUSE); cfg.setDefaultFetchSize(100); cfg.setDefaultStatementTimeout(30);
        cfg.setLocalCacheScope(LocalCacheScope.SESSION);
        cfg.setCallSettersOnNulls(false);
        try(InputStream in=RecentGradeReadProbe.class.getClassLoader().getResourceAsStream("mapper/GradeMapper.xml")) {
            new XMLMapperBuilder(Objects.requireNonNull(in),cfg,"mapper/GradeMapper.xml",cfg.getSqlFragments()).parse();
        }
        var factory=new SqlSessionFactoryBuilder().build(cfg);
        List<Map<String,Object>> report=new ArrayList<>();
        for(String student:args){
            long sid=Long.parseLong(student);
            Map<String,Object> params=new HashMap<>();
            params.put("studentId",sid); params.put("courseId",null); params.put("assignmentId",null);
            var statement=cfg.getMappedStatement(GradeMapper.class.getName()+".selectGradesForExport");
            var bound=statement.getBoundSql(params);
            List<Map<String,Object>> wireRows=new ArrayList<>();
            List<String> labels=new ArrayList<>();
            try(var c=ds.getConnection();var q=c.prepareStatement(bound.getSql())){
                new DefaultParameterHandler(statement,params,bound).setParameters(q);
                try(var r=q.executeQuery()){
                    var meta=r.getMetaData();for(int i=1;i<=meta.getColumnCount();i++) labels.add(meta.getColumnLabel(i));
                    while(r.next()){
                        var wire=new LinkedHashMap<String,Object>();
                        for(String key:List.of("assignmentId","assignmentTitle","courseTitle","score","status","createdAt","submissionId")) {
                            Object v=r.getObject(key);wire.put(key,v==null?null:v.toString());
                        }
                        wireRows.add(wire);
                    }
                }
            }
            try(var session=factory.openSession()){
                var rows=session.getMapper(GradeMapper.class).selectGradesForExport(null,null,sid);
                if(rows.size()!=wireRows.size() || labels.size()!=16) throw new AssertionError("row or field count");
                var keys=new TreeMap<String,Set<String>>();
                var statuses=new TreeMap<String,Integer>();
                List<Map<String,Object>> projected=new ArrayList<>();
                List<Map<String,Object>> firstRows=new ArrayList<>();
                for(var m:rows){
                    for(var e:m.entrySet())keys.computeIfAbsent(e.getKey(),k->new TreeSet<>()).add(e.getValue()==null?"NULL":e.getValue().getClass().getName());
                    statuses.merge(Objects.toString(m.get("status"),"ABSENT"),1,Integer::sum);
                    if(projected.size()==10) continue;
                    var item=new TreeMap<String,Object>();
                    item.put("assignmentTitle",Objects.toString(m.getOrDefault("assignment_title","")));
                    item.put("courseTitle",Objects.toString(m.getOrDefault("course_title","")));
                    if(m.get("score") instanceof BigDecimal score) item.put("score",score);
                    item.put("gradedAt",Objects.toString(m.getOrDefault("graded_at",m.getOrDefault("created_at",""))));
                    projected.add(item);
                    var detail=new TreeMap<String,Object>();
                    for(String k:List.of("score","status","createdAt","assignmentTitle","courseTitle","submissionId")) {
                        detail.put(k,m.containsKey(k)?Objects.toString(m.get(k)):"ABSENT");
                    }
                    firstRows.add(detail);
                }
                var entry=new TreeMap<String,Object>();
                entry.put("student",sid);entry.put("rowCount",rows.size());entry.put("labels",labels);entry.put("keys",keys);
                entry.put("statuses",statuses);entry.put("recent",projected);entry.put("firstMapRows",firstRows);
                entry.put("firstJdbcRows",wireRows.stream().limit(10).toList());
                report.add(entry);
            }
        }
        System.out.println("PROBE_JSON "+new ObjectMapper().writeValueAsString(report));
    }
}
