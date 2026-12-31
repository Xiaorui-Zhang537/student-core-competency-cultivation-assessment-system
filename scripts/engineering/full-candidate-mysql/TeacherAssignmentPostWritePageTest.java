package com.noncore.assessment.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.github.pagehelper.PageInterceptor;
import com.noncore.assessment.mapper.AssignmentMapper;
import com.noncore.assessment.service.impl.AssignmentServiceImpl;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.unpooled.UnpooledDataSource;
import org.apache.ibatis.io.Resources;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.ArrayList;
import java.util.List;
import java.util.Properties;
import java.util.UUID;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

class TeacherAssignmentPostWritePageTest {
    private static void checkPage(MockMvc mvc, int expectedPage, int total, List<Integer> expectedIds) throws Exception {
        var response=mvc.perform(get("/assignments").param("page","2").param("size","20")
                .param("courseId","51").param("keyword","Orbit").param("status","draft")).andReturn().getResponse();
        assertEquals(200,response.getStatus());
        var data=new ObjectMapper().readTree(response.getContentAsByteArray()).get("data");
        var ids=new ArrayList<Integer>(); data.get("items").forEach(row -> ids.add(row.get("id").asInt()));
        assertEquals(expectedIds,ids); assertEquals(total,data.get("total").asInt());
        assertEquals(expectedPage,data.get("page").asInt()); assertEquals(20,data.get("size").asInt());
        assertEquals((total+19)/20,data.get("totalPages").asInt());
    }

    @Test
    void pageTwoIsClampedByConfiguredMapperAfterLastMatchingRowRemoved() throws Exception {
        var db = new UnpooledDataSource("org.h2.Driver","jdbc:h2:mem:"+UUID.randomUUID()+";MODE=MySQL","sa","");
        try (var keeper = db.getConnection(); var sql = keeper.createStatement()) {
            sql.execute("CREATE TABLE courses (id BIGINT PRIMARY KEY, title VARCHAR)");
            sql.execute("CREATE TABLE users (id BIGINT PRIMARY KEY, nickname VARCHAR, username VARCHAR)");
            sql.execute("""
                    CREATE TABLE assignments (id BIGINT PRIMARY KEY, course_id BIGINT, teacher_id BIGINT,
                    title VARCHAR, description VARCHAR, requirements VARCHAR, max_score DECIMAL(8,2),
                    due_date TIMESTAMP, allow_late BOOLEAN, max_attempts INT, file_types VARCHAR,
                    status VARCHAR, assignment_type VARCHAR, lesson_id BIGINT, submission_count INT,
                    created_at TIMESTAMP, updated_at TIMESTAMP, deleted BOOLEAN)
                    """);
            for(int id=1; id<=21; id++) {
                sql.execute("INSERT INTO assignments(id,course_id,title,status,created_at,deleted) VALUES ("+
                        id+",51,'Orbit "+id+"','draft',DATEADD(DAY,-"+id+",DATE '2026-12-01'),false)");
            }
            sql.execute("INSERT INTO assignments(id,course_id,title,status,deleted) VALUES (25,51,'Orbit published','published',false)");
            var config = new Configuration(new Environment("fixture",new JdbcTransactionFactory(),db));
            var pager = new PageInterceptor(); var props = new Properties();
            for (var file : List.of("application.yml","application-prod.yml")) {
                var yaml=new org.springframework.beans.factory.config.YamlPropertiesFactoryBean();
                yaml.setResources(new org.springframework.core.io.ClassPathResource(file));
                var settings=yaml.getObject();
                assertEquals("mysql",settings.getProperty("pagehelper.helper-dialect"));
                assertEquals("true",settings.getProperty("pagehelper.reasonable"));
                props.setProperty("helperDialect",settings.getProperty("pagehelper.helper-dialect"));
                props.setProperty("reasonable",settings.getProperty("pagehelper.reasonable"));
            }
            pager.setProperties(props); config.addInterceptor(pager);
            String xml="mapper/AssignmentMapper.xml";
            try (var input=Resources.getResourceAsStream(xml)) {
                new XMLMapperBuilder(input,config,xml,config.getSqlFragments()).parse();
            }
            try (var session=new SqlSessionFactoryBuilder().build(config).openSession()) {
                // This read uses only AssignmentMapper; no application account, provider or server is needed.
                var svc=new AssignmentServiceImpl(session.getMapper(AssignmentMapper.class),null,null,null,null);
                var mvc=MockMvcBuilders.standaloneSetup(new AssignmentController(svc,null)).build();
                checkPage(mvc,2,21,List.of(21));
                assertEquals(1,sql.executeUpdate("UPDATE assignments SET deleted=true WHERE id=21"));
                session.clearCache();
                checkPage(mvc,1,20,java.util.stream.IntStream.rangeClosed(1,20).boxed().toList());
                assertEquals(20,sql.executeUpdate("UPDATE assignments SET deleted=true WHERE id<=20 AND deleted=false"));
                session.clearCache();
                var zero=mvc.perform(get("/assignments").param("page","2").param("size","20")
                        .param("courseId","51").param("status","draft").param("keyword","Orbit")).andReturn().getResponse();
                var empty=new ObjectMapper().readTree(zero.getContentAsByteArray()).get("data");
                assertEquals(200,zero.getStatus()); assertEquals(0,empty.get("items").size());
                assertEquals(0,empty.get("total").asInt()); assertEquals(0,empty.get("totalPages").asInt());
                assertEquals(20,empty.get("size").asInt());
                assertEquals(2,empty.get("page").asInt()); // empty result echoes requested page, not a nonempty clamp
                System.out.println("Observed empty page metadata: "+empty);
            }
        }
    }
}
