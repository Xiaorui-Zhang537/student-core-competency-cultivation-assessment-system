package com.noncore.assessment.service;

import com.noncore.assessment.dto.request.HelpCategoryCreateRequest;
import com.noncore.assessment.entity.HelpCategory;
import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.mapper.HelpMapper;
import com.noncore.assessment.service.impl.HelpServiceImpl;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.executor.resultset.ResultSetHandler;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.plugin.*;
import org.apache.ibatis.session.*;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;

import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class HelpCategoryReadbackTest {
    @Intercepts(@Signature(type = ResultSetHandler.class, method = "handleResultSets", args = Statement.class))
    public static class ReadRows implements Interceptor {
        final List<Integer> sizes = new ArrayList<>();
        public Object intercept(Invocation invocation) throws Throwable {
            var rows = (List<?>) invocation.proceed();
            sizes.add(rows.size());
            return rows;
        }
    }

    @Test
    void readsOnlyTheCreatedCategoryAndKeepsStoredFieldsAndListOrdering() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver", "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL", "sa", "");
        try (var connection = db.getConnection(); var sql = connection.createStatement()) {
            sql.execute("""
                    CREATE TABLE help_category (id BIGINT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(100),
                    slug VARCHAR(100) UNIQUE, sort INT, created_at TIMESTAMP, updated_at TIMESTAMP)
                    """);
            sql.execute("""
                    INSERT INTO help_category (name,slug,sort,created_at,updated_at)
                    SELECT CONCAT('Fixture ',X), CONCAT('category-',X), MOD(X,5), NOW(), NOW() FROM SYSTEM_RANGE(1,200)
                    """);
            var config = new Configuration(new Environment("fixture", new JdbcTransactionFactory(), db));
            config.setLocalCacheScope(LocalCacheScope.STATEMENT);
            var reads = new ReadRows();
            config.addInterceptor(reads);
            String xml = "mapper/HelpMapper.xml";
            try (var stream = Resources.getResourceAsStream(xml)) {
                new XMLMapperBuilder(stream,config,xml,config.getSqlFragments()).parse();
            }
            try (var session = new SqlSessionFactoryBuilder().build(config).openSession(true)) {
                var service = new HelpServiceImpl(session.getMapper(HelpMapper.class), null);
                var request = new HelpCategoryCreateRequest();
                request.setName("  Study Help  ");
                request.setSlug("  Weekly   Help  ");
                request.setSort(3);
                HelpCategory saved = service.createCategoryForAdmin(request);
                assertEquals(List.of(1, 1), reads.sizes, "slug count, then just the created row");
                assertEquals("Study Help", saved.getName());
                assertEquals("weekly-help", saved.getSlug());
                assertEquals(3, saved.getSort());
                assertNotNull(saved.getId());
                assertNotNull(saved.getCreatedAt());
                assertNotNull(saved.getUpdatedAt());
                var all = service.listCategories();
                assertEquals(201, all.size());
                assertEquals(saved, all.stream().filter(c -> c.getId().equals(saved.getId())).findFirst().orElseThrow());
                assertEquals(all.stream().sorted(java.util.Comparator.comparing(HelpCategory::getSort)
                        .thenComparing(HelpCategory::getId)).toList(), all);
                reads.sizes.clear();
                assertThrows(BusinessException.class, () -> service.createCategoryForAdmin(request));
                assertEquals(List.of(1), reads.sizes, "duplicate slug stops before insert and readback");
            }
        }
    }
}
