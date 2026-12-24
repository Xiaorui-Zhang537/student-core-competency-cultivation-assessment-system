package com.noncore.assessment.service;

import com.noncore.assessment.entity.Lesson;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.mapper.LessonMapper;
import com.noncore.assessment.service.impl.LessonServiceImpl;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabase;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class CourseLessonPaginationTest {
    private EmbeddedDatabase db;
    private LessonService service;

    @BeforeEach
    void setup() throws Exception {
        db = new EmbeddedDatabaseBuilder().setType(EmbeddedDatabaseType.H2).generateUniqueName(true).build();
        var sql = new JdbcTemplate(db);
        sql.execute("""
            CREATE TABLE lessons (id BIGINT PRIMARY KEY, course_id BIGINT, title VARCHAR(100), description TEXT,
                content TEXT, video_url VARCHAR(100), allow_scrubbing BOOLEAN, allow_speed_change BOOLEAN,
                duration INTEGER, order_index INTEGER, is_free BOOLEAN, chapter_id BIGINT, weight DECIMAL(5,2),
                created_at TIMESTAMP, updated_at TIMESTAMP, deleted BOOLEAN)
            """);
        sql.update("""
            INSERT INTO lessons(id,course_id,title,order_index,deleted) VALUES
            (93,7,'Third',2,false),(92,7,'Second',2,false),(94,7,'Deleted',0,true),
            (91,7,'First',1,false),(95,8,'Other',0,false)
            """);
        var factory = new SqlSessionFactoryBean();
        factory.setDataSource(db);
        factory.setMapperLocations(new ClassPathResource("mapper/LessonMapper.xml"));
        var mapper = new SqlSessionTemplate(factory.getObject()).getMapper(LessonMapper.class);
        service = new LessonServiceImpl(mapper, null, null, null, null);
    }

    @AfterEach
    void close() {
        db.shutdown();
    }

    @Test
    void pagesRespectCourseAndDeletionScopeAndBreakSortTies() {
        var first = service.getLessonsWithPagination(7L, 1, 2);
        assertEquals(List.of(91L,92L), first.getItems().stream().map(Lesson::getId).toList());
        assertEquals(3L, first.getTotal());
        assertEquals(2, first.getTotalPages());
        assertTrue(first.isHasNext());
        assertFalse(first.isHasPrevious());
        var second = service.getLessonsWithPagination(7L, 2, 2);
        assertEquals(List.of(93L), second.getItems().stream().map(Lesson::getId).toList());
        assertFalse(second.isHasNext());
        assertTrue(second.isHasPrevious());
        assertEquals("Third", second.getItems().get(0).getTitle());
    }

    @Test
    void emptyAndLargeRequestsPreserveMetadataWithoutIntegerOverflow() {
        var empty = service.getLessonsWithPagination(999L, 1, 10);
        assertEquals(0L, empty.getTotal());
        assertEquals(0, empty.getTotalPages());
        assertTrue(empty.getItems().isEmpty());
        var far = service.getLessonsWithPagination(7L, Integer.MAX_VALUE, 2);
        assertTrue(far.getItems().isEmpty());
        assertEquals(3L, far.getTotal());
        assertEquals(Integer.MAX_VALUE, far.getPage());
        var wide = service.getLessonsWithPagination(7L, 1, Integer.MAX_VALUE);
        assertEquals(1, wide.getTotalPages());
        assertEquals(3, wide.getItems().size());
    }

    @Test
    void rejectsNonpositivePageOrSize() {
        assertThrows(BusinessException.class, () -> service.getLessonsWithPagination(7L, 0, 2));
        assertThrows(BusinessException.class, () -> service.getLessonsWithPagination(7L, 1, 0));
    }
}
