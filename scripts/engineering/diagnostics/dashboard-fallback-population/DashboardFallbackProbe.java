import java.sql.*;
import java.nio.file.*;
import java.util.*;
import java.util.regex.*;

/** Embedded H2 (MySQL mode) demonstration of exact mapper row populations.
  * This is SQL-only: not native MySQL, not a packaged app, not HTTP. */
class DashboardFallbackProbe {
  static String select(Path mapper, String id) throws Exception {
    Matcher m=Pattern.compile("<select id=\""+id+"\"[^>]*>(.*?)</select>",Pattern.DOTALL).matcher(Files.readString(mapper));
    if(!m.find())throw new AssertionError("Missing mapper "+id);
    String sql=m.group(1).trim();
    if(sql.contains("<"))throw new AssertionError("Unexpected dynamic SQL: "+id);
    return sql;
  }
  static List<Long> query(Connection c,String sql,long id,boolean primary) throws Exception{
    sql=sql.replace("#{studentId}",Long.toString(id)).replace("#{limit}","5").replace("#{keyword}","NULL");
    if(sql.contains("#{"))throw new AssertionError("Unexpected parameter");
    List<Long> ids=new ArrayList<>();
    try(Statement s=c.createStatement();ResultSet rs=s.executeQuery(sql)){
      if(rs.getMetaData().getColumnCount()!=(primary?6:9))throw new AssertionError("Projection changed");
      while(rs.next()){
        ids.add(rs.getLong("id"));
        if(primary && id!=2110 && (rs.getDouble("progress")!=0 || rs.getTimestamp("lastStudied")!=null))
          throw new AssertionError("No lesson progress must stay 0/null");
      }
    }
    return ids;
  }
  static void assertEq(Object a,Object b,String where){
    if(!Objects.equals(a,b))throw new AssertionError(where+": "+a+" != "+b);
  }
  public static void main(String[] args) throws Exception{
    Path dir=Path.of(args[0],"src/main/resources/mapper");
    String primary=select(dir.resolve("CourseMapper.xml"),"findRecentCoursesByStudent");
    String fallback=select(dir.resolve("EnrollmentMapper.xml"),"selectStudentCoursesPaged");
    try(Connection c=DriverManager.getConnection("jdbc:h2:mem:dashboard_fixture;MODE=MySQL;DATABASE_TO_LOWER=TRUE","sa","");
        Statement s=c.createStatement()){
      s.execute("""
        CREATE TABLE users(id bigint primary key,username varchar(50),nickname varchar(50),first_name varchar(50),last_name varchar(50));
        CREATE TABLE courses(id bigint primary key,title varchar(200) not null,description text,category varchar(100),difficulty varchar(32),cover_image varchar(500),teacher_id bigint not null,status varchar(32),deleted boolean not null);
        CREATE TABLE enrollments(id bigint primary key,student_id bigint not null,course_id bigint not null,enrolled_at timestamp,progress decimal(5,2),status varchar(32),unique(student_id,course_id));
        CREATE TABLE lessons(id bigint primary key,course_id bigint not null);
        CREATE TABLE lesson_progress(id bigint primary key,student_id bigint not null,lesson_id bigint not null,progress decimal(5,2),last_studied_at timestamp);
        INSERT INTO users VALUES(9,'fixture-teacher',NULL,'A','B');
        INSERT INTO courses(id,title,teacher_id,status,deleted,cover_image)
        VALUES(81,'One',9,'published',false,NULL),(82,'Two',9,'draft',false,'cover2'),
          (83,'Three',9,'archived',false,NULL),(84,'Four',9,'published',true,NULL),
          (85,'Five',9,'published',false,'cover5'),(86,'Six',9,'published',false,NULL),
          (87,'Seven',9,'published',false,'cover7'),(88,'Other',9,'published',false,NULL);
        INSERT INTO enrollments(id,student_id,course_id,status,enrolled_at,progress)
        VALUES(21001,2101,81,'active',NULL,47.00),
          (21101,2106,81,'active','2026-12-01 12:00:00',1.50),
          (21102,2106,82,'completed','2026-12-02 12:00:00',NULL),
          (21103,2106,83,'dropped','2026-12-02 12:00:00',78.00),
          (21104,2106,84,NULL,'2026-12-02 12:00:00',0.00),
          (21105,2106,85,'active','2026-12-04 12:00:00',50.00),
          (21106,2106,86,'active','2026-12-04 12:00:00',NULL),
          (21107,2106,87,'active',NULL,11.00),
          (21108,2110,88,'active','2026-12-03 12:00:00',82.00);
        INSERT INTO lessons VALUES(8801,88);
        INSERT INTO lesson_progress VALUES(1,2110,8801,82.00,'2026-12-01 10:00:00');
        """);
      try(PreparedStatement course=c.prepareStatement("INSERT INTO courses(id,title,teacher_id,status,deleted) VALUES(?, ?, 9,'published',false)");
          PreparedStatement enrollment=c.prepareStatement("INSERT INTO enrollments(id,student_id,course_id,enrolled_at,status) VALUES(?,2201,?,'2026-12-04 12:00:00','active')")){
        for(long i=1001;i<=1201;i++){course.setLong(1,i);course.setString(2,"Fixture "+i);course.addBatch();enrollment.setLong(1,i);enrollment.setLong(2,i);enrollment.addBatch();}
        course.executeBatch(); enrollment.executeBatch();
      }
      for(long[] row:new long[][]{{2100,0},{2101,1},{2106,7},{2110,1},{2201,201}}){
        long id=row[0];int n=(int)row[1];
        List<Long> a=query(c,primary,id,true),b=query(c,fallback,id,false);
        assertEq(a.size(),Math.min(n,5),"primary row count");assertEq(b.size(),n,"fallback row count");
        if(!b.containsAll(a))throw new AssertionError("Population mismatch");
        if(id==2106)assertEq(b,List.of(86L,85L,84L,83L,82L,81L,87L),"fallback tie/null order");
        if(id==2201){assertEq(b.get(0),1201L,"fallback larger tie first");assertEq(b.get(200),1001L,"fallback larger tie last");}
        System.out.printf("student=%d primaryRows=%d primaryIds=%s fallbackRowsIfCalled=%d fallbackFirst5=%s fallbackRequired=%b%n",id,a.size(),a,b.size(),b.subList(0,Math.min(5,b.size())),a.isEmpty());
      }
      System.out.println("PASS SQL-only exact mapper population and fallback row bounds on unchanged synthetic snapshot. No measured HTTP/native/latency.");
    }
  }
}
