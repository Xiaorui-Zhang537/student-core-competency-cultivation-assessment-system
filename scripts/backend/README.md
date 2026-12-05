# 作业提交服务冒烟测试

在 JDK 17 下构建本仓库的后端包，再对生成的 Spring Boot JAR 执行：

```bash
mvn -f backend/pom.xml package
bash scripts/backend/smoke-submission-service.sh backend/target/student-assessment-system-1.0.5.jar
```

测试直接调用 JAR 中的 `SubmissionServiceImpl`，以合成 ID 和内存 Mapper 分别覆盖 JSON 和不带附件的 multipart 服务入口。每个入口验证六种情况：首次提交、合法重交、原截止时间已过、非打回成绩不能延长截止时间、打回后在新截止时间前重交、新截止时间已过。通过写入次数和原提交 ID 核对重交更新原记录、拒绝时不写入。不启动应用、不联网、不读写数据库，也不使用任何账户、模型配置或密钥。

测试仅说明**所选 JAR 的提交服务**通过这些断言，不代表整条 HTTP 链路、附件上传、实际数据库写入或并发通过。请记录 JAR 来自哪个提交；若当前源码无法打包，已有 JAR 的通过结果不得算作当前提交构建通过。
