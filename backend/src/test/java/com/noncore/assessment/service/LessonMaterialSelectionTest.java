package com.noncore.assessment.service;

import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.exception.ErrorCode;
import com.noncore.assessment.mapper.FileRecordMapper;
import com.noncore.assessment.service.impl.LessonServiceImpl;
import org.junit.jupiter.api.Test;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;

import java.util.Arrays;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class LessonMaterialSelectionTest {
    @Test
    void validatesOnlyIdentitiesBeforeReplacingLinksAndSkipsProbeWhenClearing() throws Exception {
        var db = new EmbeddedDatabaseBuilder().setType(EmbeddedDatabaseType.H2).generateUniqueName(true).build();
        try {
            var sql = new JdbcTemplate(db);
            // Only IDs exist here: the validation query must not require full file metadata.
            sql.execute("CREATE TABLE file_records (id BIGINT PRIMARY KEY)");
            sql.execute("CREATE TABLE lesson_materials (lesson_id BIGINT, file_id BIGINT, created_at TIMESTAMP, PRIMARY KEY(lesson_id,file_id))");
            sql.update("INSERT INTO file_records VALUES (10), (11)");
            sql.update("INSERT INTO lesson_materials VALUES (7,10,CURRENT_TIMESTAMP), (8,11,CURRENT_TIMESTAMP)");
            var factory = new SqlSessionFactoryBean();
            factory.setDataSource(db);
            factory.setMapperLocations(new ClassPathResource("mapper/FileRecordMapper.xml"));
            var mapper = new SqlSessionTemplate(factory.getObject()).getMapper(FileRecordMapper.class);
            var service = new LessonServiceImpl(null, null, null, mapper, null);
            var links = "SELECT file_id FROM lesson_materials WHERE lesson_id = ? ORDER BY file_id";

            service.replaceLessonMaterials(7L, List.of(11L, 10L), 9L);
            for (var invalid : List.of(List.of(10L, 10L), Arrays.asList(10L, null), List.of(10L, 99L))) {
                var error = assertThrows(BusinessException.class, () -> service.replaceLessonMaterials(7L, invalid, 9L));
                assertEquals(ErrorCode.INVALID_PARAMETER.getCode(), error.getCode());
                assertEquals("存在无效的文件ID", error.getMessage());
                assertEquals(List.of(10L, 11L), sql.queryForList(links, Long.class, 7L));
            }
            sql.execute("DROP TABLE file_records");
            service.replaceLessonMaterials(7L, List.of(), 9L);
            assertTrue(sql.queryForList(links, Long.class, 7L).isEmpty());
            sql.update("INSERT INTO lesson_materials VALUES (7,11,CURRENT_TIMESTAMP)");
            service.replaceLessonMaterials(7L, null, 9L);
            assertTrue(sql.queryForList(links, Long.class, 7L).isEmpty());
            assertEquals(List.of(11L), sql.queryForList(links, Long.class, 8L));
        } finally {
            db.shutdown();
        }
    }
}
