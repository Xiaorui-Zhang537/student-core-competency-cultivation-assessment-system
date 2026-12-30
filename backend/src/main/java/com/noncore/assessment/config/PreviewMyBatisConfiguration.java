package com.noncore.assessment.config;

import org.apache.ibatis.mapping.DatabaseIdProvider;
import org.apache.ibatis.mapping.VendorDatabaseIdProvider;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;

import java.util.Properties;

/** 预览库的注解 SQL 不经过 prepare.py 的 XML 转换，需要由 MyBatis 选择 H2 锁语法。 */
@Configuration(proxyBeanMethods = false)
@Profile("preview")
public class PreviewMyBatisConfiguration {
    @Bean
    DatabaseIdProvider previewDatabaseIdProvider() {
        var aliases = new Properties();
        aliases.setProperty("H2", "h2");
        var provider = new VendorDatabaseIdProvider();
        provider.setProperties(aliases);
        return provider;
    }
}
