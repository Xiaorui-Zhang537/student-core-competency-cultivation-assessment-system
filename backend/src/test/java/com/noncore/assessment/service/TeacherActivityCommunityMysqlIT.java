package com.noncore.assessment.service;

import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import javax.sql.DataSource;
import java.util.Objects;

/** Explicit Maven -Dtest only; the runner owns a fresh, empty, loopback MySQL schema. */
class TeacherActivityCommunityMysqlIT extends TeacherActivityCommunityTest {
    @Override
    DataSource database() {
        int port = Integer.parseInt(System.getenv("WEIGHT_TEST_PORT"));
        return new UnpooledDataSource("com.mysql.cj.jdbc.Driver",
                "jdbc:mysql://127.0.0.1:" + port + "/weight_test?allowPublicKeyRetrieval=true&sslMode=DISABLED&socketTimeout=15000",
                "weight_fixture", Objects.requireNonNull(System.getenv("WEIGHT_TEST_PASSWORD")));
    }
}
