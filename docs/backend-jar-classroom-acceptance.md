# 后端打包对照：隔离课堂验收

对照范围和打包复现方法见 [构建证据](backend-jar-reproducibility.md)。

## 同一候选：默认／固定时间包的实际启动（2026-12-17）

从同一完整树 `f0e392857093c299a9b325a788b662887ec7d45e`、backend `13efa3b3b6e780cecd042c16c08ef6344efc2737` 分别全新构建，工具链、依赖缓存和源文件时间同上。两次离线 `clean verify` 各 44 个测试通过，均无跳过。此处启动的是实际 Spring Boot 可执行 JAR，不是 `.original` 或添加 H2 的替代 classpath。

| 本地打包模式 | 原始 JAR SHA-256 | 字节 |
|---|---|---:|
| 默认（本轮） | `5c92c4a104b6a8bc2761ecb0f1aff3c6a7a07c3d8372c1cf22cfa66a311fcd95` | 96,272,435 |
| 固定 1797512923 + Maven JVM UTC | `e95016d2797d0e1fdb29d3ba864d7794a777d2d3a5a02503d8339d3511d9d4a3` | 96,260,728 |

- 两包均以单独的 `java -jar` 启动并出现 Tomcat、AssessmentApplication 成功启动标记，仅绑定回环地址；加载各自打包的配置，临时目录和随机 JWT secret 隔离。复用 #4 `6f135404` 的 `check.py` 配置构造与预检，SQL 初始化关闭、JDBC 指向未运行数据库的本地端口；无账号、数据库、上传附件或外部模型通话。进程启动不等于完整就绪。
- 两包均返回 200：`/api/swagger-ui/index.html`（734 字节）、`/api/swagger-ui/swagger-ui.css`（152,072 字节）、`/api/v3/api-docs/swagger-config`（219 字节）；三份响应在两包间逐项 SHA-256 一致（仅规范化动态回环端口）。
- **实际生成规范的 `/api/v3/api-docs` 在两包中均返回 HTTP 500、业务码 500。** 两边均记录 `NoSuchMethodError: ControllerAdviceBean.<init>(Object)`。直接检查两包内相同的依赖字节：springdoc-openapi-starter-common 2.3.0 的 GenericResponseService 调用该一参构造；spring-web 6.2.9 的对应类只有三参构造。此问题在默认包已存在，与本次固定打包时间无关；静态 Swagger 首页成功不能替代规范生成验收。未改依赖；后续单独评估兼容组合，并从最终交付包验证 GET 确实返回有效的非空 OpenAPI 文档。
- 本地 MySQL 8.4.13 在全新临时目录完成初始化，但启动因环境拒绝 Unix socket（MY-010269）而中止。未触及既有本地数据库或用 H2 替代；**本地两包的登录、提交、评分、持久化均未因此得到验证**。提供仅供隔离 CI 的独立配方：同一组源码分别打包并记录实际原始 SHA，再以该 JAR 的原始 SHA 在独立 MySQL 容器中分别完成正常教师／学生登录、提交、学生读回、教师下载合成附件、草稿发布和数据库回读。仅 CI 已实际通过才补记对应运行及 SHA；不同 JDK/依赖环境下 CI 哈希不能自动等同本地参考。旧 run 50062734604 与本项分开，均不放行生产。

### 隔离 CI 已完成

[对照运行 50085378769](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50085378769) 的两个 runner JAR 各通过 44 项测试；默认 SHA 为 `1596a139c24dcda08d7d8e47695170cc3f078d9ad8f1589a6f6ea1b540b3c9f4`，固定时间包 SHA 与上表本地字节一致。分别使用独立的 MySQL 8.4.13，并核对启动前后原始 SHA。两个包均通过正常师生登录、作业附件上传及教师原样下载、提交读回、教师发布成绩、学生读回 88/100 和反馈，以及数据库持久化检查。本次没有在固定包上验证浏览器、备份恢复、回滚、真实角色授权或模型调用；不将本对照用作上线许可。
