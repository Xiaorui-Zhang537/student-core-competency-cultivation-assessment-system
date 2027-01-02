package com.noncore.assessment.service;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** One empty schema per test fixture, discarded with the CI service container. */
public final class DisposableMysql {
    private DisposableMysql() {}

    public static DriverManagerDataSource create(String port) {
        var db = new DriverManagerDataSource();
        // The disposable CI container grants this test user access only to stucore_fixture_*.
        assertEquals("true", System.getenv("CI"));
        assertTrue(port.matches("[1-9][0-9]{0,4}") && Integer.parseInt(port) <= 65535);
        String url = "jdbc:mysql://127.0.0.1:" + port + "/";
        String opts = "?sslMode=DISABLED&allowPublicKeyRetrieval=true&connectionTimeZone=UTC";
        db.setUsername("profile_fixture");
        db.setPassword("isolated-profile-test-only");
        db.setUrl(url + opts);
        String schema = "stucore_fixture_" + UUID.randomUUID().toString().replace("-", "");
        new JdbcTemplate(db).execute("CREATE DATABASE " + schema + " CHARACTER SET utf8mb4");
        db.setUrl(url + schema + opts);
        return db;
    }
}
