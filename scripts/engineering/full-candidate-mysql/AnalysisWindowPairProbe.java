import com.noncore.assessment.entity.Assignment;
import com.noncore.assessment.mapper.StudentAnalysisAssignmentMapper;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

/** Identical sidecar executed against each freshly built test runtime; no build input is replaced. */
class AnalysisWindowPairProbe {
    public static void main(String[] args) throws Exception {
        boolean old = args[0].equals("old");
        var db = new EmbeddedDatabaseBuilder().setType(EmbeddedDatabaseType.H2).generateUniqueName(true).build();
        try {
            var sql = new JdbcTemplate(db);
            sql.execute("CREATE TABLE courses(id BIGINT PRIMARY KEY, deleted BOOLEAN)");
            sql.execute("CREATE TABLE enrollments(id BIGINT PRIMARY KEY, course_id BIGINT, student_id BIGINT, status VARCHAR(16), enrolled_at TIMESTAMP)");
            sql.execute("CREATE TABLE assignments(id BIGINT PRIMARY KEY, course_id BIGINT, status VARCHAR(16), deleted BOOLEAN, created_at TIMESTAMP, due_date TIMESTAMP)");
            sql.update("INSERT INTO courses VALUES(1,FALSE),(2,TRUE)");
            sql.update("INSERT INTO enrollments VALUES(1,1,42,'active','2026-03-01'),(2,1,42,'completed','2026-02-01'),(3,2,42,'active','2026-02-01')");
            sql.update("""
                INSERT INTO assignments VALUES
                (1,1,'published',FALSE,NULL,NULL),(2,1,'published',FALSE,'2026-12-30 23:59:59',NULL),
                (3,1,'published',FALSE,'2026-12-31 00:00:00',NULL),(4,1,'published',FALSE,NULL,'2026-12-23 00:00:00'),
                (5,1,'published',FALSE,NULL,'2026-12-22 23:59:59'),(6,1,'published',FALSE,NULL,'2026-11-30 00:00:00'),
                (7,1,'published',FALSE,NULL,'2026-08-30 00:00:00'),(8,1,'published',FALSE,NULL,'2026-08-29 23:59:59'),
                (9,1,'draft',FALSE,'2026-12-30 23:59:59',NULL),(10,2,'published',FALSE,NULL,NULL)
                """);
            var f = new SqlSessionFactoryBean();
            f.setDataSource(db);
            f.setMapperLocations(new ClassPathResource("mapper/AssignmentMapper.xml"));
            var factory = f.getObject();
            factory.getConfiguration().addMapper(StudentAnalysisAssignmentMapper.class);
            var mapper = new SqlSessionTemplate(factory).getMapper(StudentAnalysisAssignmentMapper.class);
            var method = old ? StudentAnalysisAssignmentMapper.class.getMethod("selectForStudent", Long.class) :
                    StudentAnalysisAssignmentMapper.class.getMethod("selectForStudent", Long.class,LocalDateTime.class,LocalDateTime.class);
            var end = LocalDateTime.parse("2026-12-31T00:00");
            var dates = List.of("2026-12-23","2026-11-30","2026-08-30");
            var ids = List.of(List.of(2L,9L,1L,4L), List.of(2L,9L,1L,4L,5L,6L), List.of(2L,9L,1L,4L,5L,6L,7L));
            for (int i=0; i<dates.size(); i++) {
                var start = LocalDate.parse(dates.get(i)).atStartOfDay();
                @SuppressWarnings("unchecked")
                List<Assignment> rows = (List<Assignment>) method.invoke(mapper, old ? new Object[]{42L}:new Object[]{42L,start,end});
                var kept = rows.stream().filter(a -> (a.getCreatedAt()==null || a.getCreatedAt().isBefore(end)) &&
                        (a.getDueDate()==null || !a.getDueDate().isBefore(start))).toList();
                var expected = new java.util.ArrayList<>(ids.get(i)); expected.addAll(ids.get(i));
                if (!kept.stream().map(Assignment::getId).toList().equals(expected) || rows.size() != (old ? 18 : expected.size()))
                    throw new AssertionError("Unexpected H2 selected rows at " + start);
                // Compare every projected field for every relevant ordered row, duplicates included.
                var projected = kept.stream().map(a -> a.getId()+":"+a.getStatus()+":"+a.getDeleted()+":"+a.getCreatedAt()+":"+a.getDueDate()).toList();
                System.out.println("PROJECTED "+start+" "+projected);
                System.out.println("PASS H2 "+args[0]+" start="+start+" result rows="+rows.size());
            }
        } finally {db.shutdown();}
    }
}
