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

class TeacherAssignmentKeywordContractTest {
    private static void check(MockMvc mvc, List<Integer> expected, int total, String... params) throws Exception {
        var request = get("/assignments");
        for (int i=0; i<params.length; i+=2) request.param(params[i], params[i+1]);
        var response = mvc.perform(request).andReturn().getResponse();
        assertEquals(200, response.getStatus());
        var result = new ObjectMapper().readTree(response.getContentAsByteArray()).get("data");
        var ids = new ArrayList<Integer>();
        result.get("items").forEach(row -> ids.add(row.get("id").asInt()));
        assertEquals(expected,ids); assertEquals(total,result.get("total").asInt());
    }

    @Test
    void bindsPublishedKeywordContractThroughControllerServiceAndActualPaginatedMapper() throws Exception {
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
            sql.execute("""
                    INSERT INTO assignments(id,course_id,title,description,status,created_at,deleted) VALUES
                    (1,51,'Orbit analysis','topic','draft','2026-01-05',false),
                    (2,51,'Lab notes','Orbit feedback','published','2026-01-04',false),
                    (3,51,'Course plan','no match','published','2026-01-03',false),
                    (4,52,'Orbit B','second course','published','2026-01-02',false),
                    (5,51,'已归档 & AI','研习','draft','2026-01-01',false),
                    (6,51,'Orbit deleted','hidden','published','2026-01-06',true)
                    """);
            var config = new Configuration(new Environment("fixture",new JdbcTransactionFactory(),db));
            var pager = new PageInterceptor(); var props = new Properties();
            props.setProperty("helperDialect","mysql"); pager.setProperties(props); config.addInterceptor(pager);
            String xml="mapper/AssignmentMapper.xml";
            try (var input=Resources.getResourceAsStream(xml)) {
                new XMLMapperBuilder(input,config,xml,config.getSqlFragments()).parse();
            }
            try (var session=new SqlSessionFactoryBuilder().build(config).openSession()) {
                // This read uses only AssignmentMapper; no application account, provider or server is needed.
                var svc=new AssignmentServiceImpl(session.getMapper(AssignmentMapper.class),null,null,null,null);
                var mvc=MockMvcBuilders.standaloneSetup(new AssignmentController(svc,null)).build();
                check(mvc,List.of(1,2,3,5),4,"courseId","51","search","Orbit");
                check(mvc,List.of(1,2),2,"courseId","51","keyword","Orbit");
                check(mvc,List.of(2),2,"courseId","51","keyword","Orbit","size","1","page","2");
                check(mvc,List.of(2),1,"courseId","51","status","published","keyword","Orbit");
                check(mvc,List.of(4),1,"courseId","52","status","published","keyword","Orbit");
                check(mvc,List.of(),0,"courseId","52","keyword","unmatched");
                check(mvc,List.of(5),1,"courseId","51","keyword","已归档 & AI");
            }
        }
    }
}
