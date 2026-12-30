package com.noncore.assessment.mapper;

import org.junit.jupiter.api.Test;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;

import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

class TagIdentityTest {
    @Test void findsDatabaseIdentitiesWithoutFetchingDisplayMetadata() throws Exception {
        var db = new EmbeddedDatabaseBuilder().setType(EmbeddedDatabaseType.H2).generateUniqueName(true).build();
        try {
            var sql = new JdbcTemplate(db);
            sql.execute("CREATE TABLE tags(id BIGINT PRIMARY KEY, name VARCHAR_IGNORECASE(50) UNIQUE)");
            sql.execute("INSERT INTO tags VALUES (2,'Classroom'),(5,'Feedback')");
            var factory = new SqlSessionFactoryBean();
            factory.setDataSource(db);
            factory.setMapperLocations(new ClassPathResource("mapper/TagMapper.xml"));
            var tags = new SqlSessionTemplate(factory.getObject()).getMapper(TagMapper.class);
            assertEquals(2L, tags.selectIdByName("classroom"));
            assertNull(tags.selectIdByName("Unassigned"));
            assertEquals(Set.of(new TagMapper.TagIdentity(2L,"Classroom"), new TagMapper.TagIdentity(5L,"Feedback")),
                    Set.copyOf(tags.selectIdentitiesByNames(List.of("Feedback","CLASSROOM","feedback","Unknown"))));
            assertTrue(tags.selectIdentitiesByNames(List.of("Unassigned")).isEmpty());
        } finally {
            db.shutdown();
        }
    }
}
