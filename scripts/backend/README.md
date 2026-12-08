# 作业提交服务冒烟测试

在 JDK 17 下构建本仓库的后端包，再对生成的 Spring Boot JAR 执行：

```bash
mvn -f backend/pom.xml package
bash scripts/backend/smoke-submission-service.sh backend/target/student-assessment-system-1.0.5.jar
```

测试直接调用 JAR 中的 `SubmissionServiceImpl`，以合成 ID 和内存 Mapper 分别覆盖 JSON 和不带附件的 multipart 服务入口。每个入口验证六种情况：首次提交、合法重交、原截止时间已过、非打回成绩不能延长截止时间、打回后在新截止时间前重交、新截止时间已过。通过写入次数和原提交 ID 核对重交更新原记录、拒绝时不写入。不启动应用、不联网、不读写数据库，也不使用任何账户、模型配置或密钥。

测试仅说明**所选 JAR 的提交服务**通过这些断言，不代表整条 HTTP 链路、附件上传、实际数据库写入或并发通过。请记录 JAR 来自哪个提交；若当前源码无法打包，已有 JAR 的通过结果不得算作当前提交构建通过。

## 作业提交 JDBC 回归（隔离 H2）

使用 JDK 17、该版本的 Boot JAR 和单独下载的 H2 JAR（验证版本：`2.4.240`）。H2 只供这项测试，不加入应用依赖：

```bash
bash scripts/backend/smoke-submission-jdbc.sh backend/target/student-assessment-system-1.0.5.jar /path/to/h2-2.4.240.jar
```

测试不启动应用。它从 JAR 加载作业、提交和成绩的实际 MyBatis XML，使用 Spring 事务及每次启动新建的 H2 内存库。精简表结构只在测试中创建，不读取应用配置、环境中的数据库地址或真实学生数据。依次验证：

- 首次提交生成 ID；重交更新原记录且不重复增加作业计数。
- 主动回滚时，数据库中的提交记录和作业计数一起恢复。
- 每批 50、100、200 名不同合成学生，最多 16 个工作线程，逐批核对记录数、学生数及作业计数一致。

这是服务和 SQL 集成回归，不是 HTTP 压测；H2 的 MySQL 模式不能替代 MySQL 的锁、事务隔离、执行计划或性能测量。未覆盖同一学生的并行请求、真实附件、登录或生产容量。

### 同一回归在独立 MySQL 中运行

准备临时 MySQL 实例并创建空库 `stucore_submission_smoke`，仅将该测试库授权给 `stucore_smoke`。把测试端口和一次性密码分别放在 `STUCORE_MYSQL_PORT` 和 `STUCORE_MYSQL_PASSWORD` 环境变量，再运行：

```bash
bash scripts/backend/smoke-submission-jdbc.sh backend/target/student-assessment-system-1.0.5.jar --mysql
```

MySQL 模式固定连接本机 IPv4 和上面的测试库名，拒绝已有表的库。脚本只建测试表，不删除表；重跑请用全新容器或全新空库。不要指向共享或生产 MySQL，即使它代理在本机。

### 本机 HTTP 基线

在上述 JDBC 命令末尾加 `--http`。回归先跑纯 JDBC，然后只在本机回环地址的随机端口启动 Tomcat 和实际作业提交控制器，由 Java HTTP 客户端发送 JSON。HTTP 阶段使用固定的合成身份，不装配线上登录/JWT、行为记录、文件服务或 Redis，也不扫描、读取或启动应用的生产配置。只用于隔离环境。

记录同一合成学生顺序执行首次提交、内容相同的手动重试、更改内容重交及读取回显。沿用现有计数规则：每个成功请求增加一次提交尝试，作业计数仍为 1；不涉及自动重试、幂等键或同账号的并行请求。

24 条预热请求后逐批提交 50／100／200 条请求。客户端线程数量默认 16，隔离 CI 设置 `STUCORE_HTTP_MAX_IN_FLIGHT=200`；HTTP 模式的数据库连接池上限为 50，运行记录包含实际同时在途峰值。验证 HTTP 状态、业务状态、学生 ID、内容、生成的提交 ID 和数据库最终计数；报告该运行环境的 P95 和吞吐。它不是线上容量结论。只在独立开发分支的 MySQL 工作流运行。

### 延迟分解

HTTP 三档同时输出连接获取、连接持有、更新作业计数与插入记录的 P95，确认每条成功请求都有四项测量。计数 SQL 用时包括 JDBC 往返与锁等待，不能单凭它识别数据库内部等待；连接持有包含事务中 SQL，不要把各项 P95 相加。一切计时只在隔离测试脚本启用。

工作流用相同机器、数据库和连接池进行两轮 200 请求对照：一轮集中到同一作业，另一轮等分到四份作业，每轮使用未提交过的新作业。A 组先集中后分散，B 组反转顺序。核对各作业记录及计数；差异仅用于判断同作业竞争，不视为生产性能承诺。

### 隔离备份恢复

`STUCORE_HTTP_RESTORE=true` 且传入 `--http` 时，在正常回归结束、写入停止后备份测试数据库和附件目录，再恢复到另一个空数据库。H2 使用 SCRIPT/RUNSCRIPT；GitHub Actions 在专用 MySQL 服务上运行 mysqldump 并导入独立空 schema。演练把原附件目录移开，以备份副本重新挂回同一绝对路径，不会回读旧目录。核对行数、提交/附件关联与 SHA-256，然后由合成教师走附件下载和 ZIP 读回；仅恢复库的下载计数应增加。不要对生产运行本测试。此演练未覆盖完整候选、真实登录、生产 RTO 或版本回滚。

提供 `STUCORE_LEGACY_JAR` 时，会在候选读回之后启动另一个 JVM，只加载旧 JAR 的应用类和依赖，在同一套合成恢复数据上再读教师附件、ZIP 和学生已发布成绩。除了正常下载计数，不写业务数据；不是完整发布或回滚演练。

### 正常角色登录

`STUCORE_HTTP_LOGIN_SMOKE=true` 且传入 `--http` 时，使用临时数据库中的两名合成用户，经应用登录、JWT 校验和 Spring Security 方法权限进入正常课堂流程：学生上传、提交与读取本人作业，授课老师下载和发布成绩，学生再读回。不使用性能夹具的身份注入；资料查询仍用测试适配器，通知、AI 和完整启动均不在范围内。不能替代正式候选的完整鉴权验收。

在正常角色登录开关之外启用 `STUCORE_HTTP_NOTIFICATION_SMOKE=true`，可用同一个合成学生经真实回环 SSE 路由验证双标签收到合成事件、连接正常结束、重新连接，以及关闭后的服务端清理。不发任何真实通知或模型请求；这是正常关闭，不验证异常断网或长时间空闲。

## 学生课程列表 MySQL 基线

`smoke-course-list-mysql.sh <恢复版 JAR>` 只连接回环的独立空库
`stucore_course_list_smoke`（测试账号 `stucore_smoke`，端口与密码分别从
`STUCORE_MYSQL_PORT`、`STUCORE_MYSQL_PASSWORD` 读入）。工作流校验本路径的控制器、
服务、分页 DTO 和 Mapper 与固定的恢复版相同；只调用实际控制器方法和带事务的服务，
当前学生 ID 由夹具提供，不是鉴权或端到端 HTTP 测试。

从仓库 DDL 提取相关表及索引，不加载真实数据。验证 0／1／12／24 门、进度已一致及待修正、
两页、关键词及无结果。每次调用同时检查返回数据、进度实际变化和整个学生名下的访问／更新时间，
并按 MyBatis 发出的 SELECT 和 UPDATE 分开计数。单次中位耗时不含夹具准备、HTTP 或真实环境延迟。
