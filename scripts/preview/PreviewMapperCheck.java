import com.noncore.assessment.entity.AiMemory;
import com.noncore.assessment.mapper.AiMemoryMapper;
import com.noncore.assessment.mapper.FileRecordMapper;
import com.noncore.assessment.mapper.LessonProgressMapper;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Properties;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.h2.jdbcx.JdbcDataSource;
import org.h2.tools.RunScript;

/** Run against the generated preview database, with no server or external credentials. */
public final class PreviewMapperCheck {
    public static void main(String[] args) throws Exception {
        var properties = new Properties();
        try (var input = Files.newInputStream(Path.of("application-preview.properties"))) {
            properties.load(input);
        }
        String url = properties.getProperty("spring.datasource.url");
        if (!url.startsWith("jdbc:h2:mem:")) throw new IllegalArgumentException("Expected an in-memory preview");
        var db = new JdbcDataSource();
        db.setURL(url);
        db.setUser("sa");
        var config = new Configuration(new Environment("preview", new JdbcTransactionFactory(), db));
        for (var name : List.of("LessonProgressMapper", "FileRecordMapper", "AiMemoryMapper")) {
            var file = Path.of("mapper", name + ".xml");
            try (var xml = Files.newInputStream(file)) {
                new XMLMapperBuilder(xml, config, file.toString(), config.getSqlFragments()).parse();
            }
        }
        try (var session = new SqlSessionFactoryBuilder().build(config).openSession();
             var seed = Files.newBufferedReader(Path.of("seed.sql"))) {
            RunScript.execute(session.getConnection(), seed);
            var progress = session.getMapper(LessonProgressMapper.class);
            var rows = progress.selectCourseCompletionRates(List.of(11L, 12L), 101L);
            if (rows.size() != 2 || progress.calculateCourseCompletionRate(999L, 101L).signum() != 0) {
                throw new AssertionError("Missing students or incorrect empty completion rate");
            }
            for (var row : rows) {
                var single = progress.calculateCourseCompletionRate(row.studentId(), 101L);
                if (single.compareTo(row.completionRate()) != 0 || single.intValueExact() != (row.studentId() == 11L ? 100 : 0)) {
                    throw new AssertionError("Incorrect completion for " + row.studentId());
                }
            }
            try (var statement = session.getConnection().createStatement()) {
                statement.executeUpdate("INSERT INTO lesson_materials (lesson_id, file_id) VALUES (3001, 11001)");
            }
            var files = session.getMapper(FileRecordMapper.class).selectByLessonId(3001L);
            if (files.size() != 1 || files.get(0).getId() != 11001L) throw new AssertionError("Lesson attachment");
            var memory = session.getMapper(AiMemoryMapper.class);
            for (var content : List.of("first", "updated")) {
                memory.upsertByUserId(AiMemory.builder().userId(2L).enabled(true).content(content).build());
                if (!content.equals(memory.selectByUserId(2L).getContent())) throw new AssertionError("Memory upsert");
            }
        }
        System.out.println("PASS preview roster, lesson files and memory upserts");
    }
}
