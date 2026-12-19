package com.noncore.assessment.service;

import com.noncore.assessment.entity.Tag;
import com.noncore.assessment.mapper.TagMapper;
import com.noncore.assessment.mapper.projection.PostTagListItem;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.h2.jdbcx.JdbcDataSource;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;

class CommunityPageTagsTest {
    @Test
    void batchPreservesPerPostOrderMappingDefaultsAndDistinctLinks() throws Exception {
        var source = new JdbcDataSource();
        source.setURL("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DATABASE_TO_LOWER=TRUE");
        try (var keepOpen = source.getConnection(); var sql = keepOpen.createStatement()) {
            sql.execute("""
                    CREATE TABLE tags(id bigint primary key, name varchar(50), description varchar(100),
                        color varchar(7), posts_count int, created_at timestamp);
                    CREATE TABLE post_tags(id bigint primary key, post_id bigint, tag_id bigint);
                    INSERT INTO tags VALUES (1,'Zeta',null,'#316da0',3,TIMESTAMP '2026-01-01 12:00:00'),
                        (2,'Alpha','Tag example',null,null,null),
                        (3,'Other',null,'#442233',0,null);
                    INSERT INTO post_tags VALUES (1,9,1),(2,9,2),(3,9,2),(4,14,2),(5,14,1),(6,99,3);
                    """);
            for (boolean applyNulls : new boolean[]{false, true}) {
                var cfg = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), source));
                cfg.setCallSettersOnNulls(applyNulls);
                String resource = "mapper/TagMapper.xml";
                try (var in = getClass().getClassLoader().getResourceAsStream(resource)) {
                    assertNotNull(in);
                    new XMLMapperBuilder(in, cfg, resource, cfg.getSqlFragments()).parse();
                }
                var sessions = new SqlSessionFactoryBuilder().build(cfg);
                try (var session = sessions.openSession()) {
                    var mapper = session.getMapper(TagMapper.class);
                    var rows = mapper.selectByPostIds(List.of(14L, 11L, 9L));
                    assertEquals(List.of(9L, 9L, 9L, 14L, 14L),
                            rows.stream().map(PostTagListItem::getPostId).toList());
                    for (long id : List.of(9L, 11L, 14L)) {
                        List<Tag> actual = rows.stream().filter(row -> row.getPostId() == id)
                                .map(PostTagListItem::getTag).toList();
                        assertEquals(mapper.selectByPostId(id), actual);
                    }
                }
            }
        }
    }
}
