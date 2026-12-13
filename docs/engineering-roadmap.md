# 上线工程路线图

目标是让现有教学流程可以安全试点，而不是重做产品。工作从可复现的基线开始，每批改一个主题，中文原子提交和草稿 PR 隔离审查。现有 AI 模型、供应商、配置和评分逻辑暂时冻结，火山迁移不计入当前实施范围。

## 批次、交付物与完成条件

| 批次 | 做什么 | 完成条件 |
| --- | --- | --- |
| 0. 基线 | 固定源码版本，记录前后端构建、依赖、原有失败；列出交作业、批改、查成绩的关键 API、权限与页面。 | 在隔离环境中重跑关键流程；已验证与未验证分别记录。 |
| 1. 数据与核心业务 | 从源码审查学生数据访问边界、附件、提交和成绩保存；优先处理已证实的隐私、数据完整性和核心流程问题。 | 使用合成账号验证正常角色权限和核心业务；没有丢写、错写、虚假成功或已知未解决的高风险问题。 |
| 2. 性能 | 先测截止前同一课程集中首次提交，再分别测草稿转正式提交、附件、多次提交及模拟 AI 共存；按测量结果决定优化点。 | 同环境前后对比；记录延迟、吞吐、错误和写入结果。没有实测不宣称提速。 |
| 3. 可维护性 | 按业务边界拆 Vue 和后端代码，优先实际重复、过大职责和资源清理，不机械拆组件；结合基础测试和 CI。 | 涉及的路径、响应、界面和行为有回归验证；无关变更不进同一 PR。 |
| 4. 上线准备 | 补启动配置、必要的日志与指标、备份恢复及回滚步骤；列已知限制和上线阻塞。 | 隔离环境完成恢复/回滚演练，负责人依据证据决定是否上线。 |

首轮前端重构和 ZIP 资源按需加载已在 [PR #3](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/pull/3) 保留为草稿，未合并。后续小批次可按证据调整先后，但权限和数据完整性优先。

## 前期基线：作业提交（保留记录）

- 使用与试点预期接近的应用和 MySQL 环境，限本地或隔离测试服务，数据库、上传目录和账号全部为合成数据；模型使用模拟服务，不连生产或外部模型。
- 从正常 JSON 提交路径开始。每个档位用独立的已选课学生、同一新作业和相同内容大小；50、100、200 逐档，每档至少重复三次，使用预热说明和固定的测试配置。先跑单用户冒烟。500 只作容量探索。
- 首次提交与已有草稿转正、合法重提交分开。每档校验 API 成功结果与提交明细、附件归属及计数是否一致。另跑不同作业的对照组，避免把同一作业的共享写入与全局容量混为一谈。
- 记录 Git SHA、数据库版本、硬件、预热、请求分布、P50/P95/P99、吞吐、错误、应用资源、数据库连接和等待。报告普通 API、附件和模拟 AI 时分开注明；主链出现写入不一致时停止升档。
- 代码初读确认：正常首次提交写入提交记录后，还会更新所属作业的计数字段。相同作业集中提交时是否发生行锁等待，是需要测的假设，不是已确认瓶颈。

### 2026-12-04 基线核验

- `main@103fda8`：使用 JDK 17 对 `backend/pom.xml` 执行 Maven 打包时，Java 编译未通过。代码引用了缺失的 `AiModelRegistryService`、`LiveVoiceSession` 和 `VolcRealtimeVoiceSession`；未用临时实现替换，也未调整模型。
- 对照版本 `d7a675e`：作业提交 Controller、Service 和两份相关 Mapper XML 与当前 `main` 内容一致。使用该版本已编译的提交服务和合成 Mapper 执行三条冒烟断言：首次提交写入并增加作业计数；合法重提交更新同一记录且不增加作业计数；超期且不允许迟交时拒绝写入。三条通过，仅验证服务逻辑，不代表 HTTP、MySQL 事务或并发已验证。
- 隔离环境的 MySQL 8.4.9 数据目录已初始化，但当前运行环境不允许它绑定 Unix socket，服务未启动。因此没有真实应用压测结果。先恢复可构建源码与隔离数据库，再跑单用户 HTTP 正常提交和第一档负载。

### 2026-12-07 隔离 MySQL 验证

本地 MySQL 启动限制不再阻塞提交链路验证。[草稿 PR #5](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/pull/5) 使用 GitHub Actions 的临时 MySQL 8.4 和真实提交 Mapper，在恢复版本 `d7a675e` 只叠加该 PR 的提交服务。此环境不替代 `main` 的完整构建，生产数据库和生产配置未改。

- [事务回归](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/47627665147)：统一首次提交时作业计数与提交记录的写入顺序之后，首次提交、重交、事务回滚及 50／100／200 名学生批次均通过；实际记录与作业计数一致。
- [HTTP 同机对照](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/47733207524)：相同配置下各发 200 条请求，单作业的端到端 P95 为 576.8／546.7 ms，四作业分摊后为 242.9／108.8 ms，正反顺序的结果方向一致。单作业的计数更新耗时也更长；实际在途峰值并未固定，不能据此推断生产容量。
- [草稿与重交](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/47755051091)：首次由草稿转正保持原记录，只增加一次作业提交计数；覆盖退回后继续编辑、双请求重试和事务回滚。
- [附件读回](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/47756187224)：合成文本文件实际写入临时磁盘；JSON 预上传和表单直传都关联正式提交记录，学生／教师列表、教师下载和 ZIP 的内容一致。
- 截至这一批尚未覆盖完整 JWT、Redis、课程访问控制、生产对象存储或混合负载。后续有关成绩和混合负载的证据见下文。

### 2026-12-07 评分与成绩详情

- [评分闭环](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/47760989581)：保存草稿再发布、直接发布、打回后重交再发布均通过隔离 MySQL 回归。学生读回的分数、评语和提交状态一致。此项不覆盖真实 JWT、模型、能力写入或通知投递。
- [成绩详情 SQL 对照](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/47767339804)：固定目标作业 200 人，加 4,000 条无关成绩和选课记录。只缩小选课扫描，SQL 根节点中位数从 636 到 632 ms；再把排名计算限制到当前学生，降到 5.09 ms，排名比较循环从 4,200 次降到 1 次。每组 7 次，同库轮换顺序；含无成绩、退课、空选课、重复成绩在内的测试均保持整行结果。是隔离 SQL 数据，不代表接口延迟或生产容量。
- [最终 SQL 候选](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/47767516365)：同环境 639→5.14 ms，是 SQL 执行时间，不是 API 延迟；六组、23 列结果一致。

## 2026-12-08 复审：从局部回归转向试点验收

无需推倒原计划。提交、人工评分、成绩和前端资源优化已有可复验证据；缺口在于它们还不是**同一份可部署版本的端到端结果**。以下顺序与门槛优先于上方前期批次描述。

### 证据按版本分开

| 版本或草稿 | 已核实 | 不能据此声称 |
| --- | --- | --- |
| `main@103fda8` | JDK 17 后端打包因三份被引用源码缺失而失败；Git 树没有 GitHub Actions 工作流，也没有常规前后端测试目录中的文件。 | 当前主分支能启动或可交付。无标准测试文件不等于仓库没有历史测试文档、脚本或证据。 |
| [PR #3：前端](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/pull/3) | 独立草稿干净安装、类型检查/生产构建和指定 Chromium 回归；教师批改首路由不再请求 JSZip。 | 根工作区的完整安装、覆盖全站的浏览器回归，或现有 CI 已成为合并门槛。 |
| [PR #5：提交、评分与性能](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/pull/5) | `d7a675e` 加明确叠加文件，JDK 17 + 临时 MySQL 8.4，走回环 HTTP 的指定控制器和真实 Mapper。小附件、成绩分页、老师发分、混合读写已验证。 | 当前主分支完整构建、真实登录授权链、部署配置与存储/通知，或生产容量已验收。 |
| [#3 + #5 组合前端](#2026-12-09-最新复跑快照) | 两份草稿固定版本组合，只构建前端；统一 Chromium 入口九项通过。 | 两份草稿已合并、完整后端可运行、线上容量或最终发布已验收。 |
| [正常角色登录切片](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/47995380107) | 恢复基线叠加候选，隔离 MySQL 8.4.13；合成学生和授课教师通过真实登录、JWT 与方法级权限完成上传、提交、教师下载发分、学生读回。 | 完整候选已启动，全部角色和课程权限或真实账号、外部存储已验收。 |
| [联合恢复](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/47980081791)／[旧版读回](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/47987073791) | 停写后恢复合成数据库和附件到独立测试环境，核对行数、关联、文件散列；旧版独立 JVM 读回附件、ZIP 和发布成绩。 | 完整候选上的回退写入、生产回滚、恢复时长目标已验证。 |

相同隔离环境的[混合基线](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/47949005862)共 2,100 请求通过。随后[同量节奏对照](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/47968454334)每组 140 条查本人已发布成绩、60 条首次交另一作业，三轮分别突发与约 1 秒均匀发起，1,200 请求全过。HTTP P95 的三轮中位数，查成绩 499.2→13.8 ms、提交 534.8→13.9 ms；连接等待 P95 约 400→0.2 ms。说明该隔离环境对到达节奏敏感，不是生产提速、吞吐增加或给学生端加延时的依据。不盲调连接池或为追求数字升到 500 人。

### 2026-12-09 组合前端构建与浏览器验收

- **固定输入。** `main@103fda8` 保持原样。仅在隔离检出中组合 [PR #3](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/pull/3) 的 `0b12e12be51c2d85a05f27a0c7272f8ee08ce2f3` 与 [PR #5](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/pull/5) 的 `36a5d94b11a027346ec30cdf5b08200980ae76ae`，没有合并或推送组合分支。组合树为 `0a3fb1f8e8a11d6726f9bc8284920e2626dde454`，其中前端子树为 `2579e8f2736e7bef0ea470e9867543b2af746f3d`。
- **从空目录构建。** Linux x86-64、Node 24.22.3、npm 11.21.3，在独立空目录以锁文件执行 `npm ci` 和 `npm run build`。同机两次独立构建的 210 个产物路径及 SHA-256 一致（排好序的逐文件散列清单：`787e9b01d3f5bdb25c199ff4a5b2b195c491188812b2eb66d36faa603739ec90`），复跑亦一致。PR #5 单独干净安装仍遇到 Vue 2 虚拟列表依赖与 Vue 3 冲突；PR #3 移除了该未使用的依赖，不用 `--force` 或 `--legacy-peer-deps` 绕过。此结果不是跨平台复现，也不代表单个草稿或完整系统可构建。
- **教师路径。** 同一组合前端验证了批阅列表乱序回包、退回／过期／已重交、失败后重试与按需预览，详情资料请求去重也通过。另实际点击导出：进入列表、批阅和预览时 JSZip 请求为零，点击后才加载一个库资源、请求一次基础 ZIP；浏览器下载的 ZIP 内合成正文和附件逐项读回一致。未验证 AI PDF 附加或语音审计导出。
- **学生路径。** 课程切换后迟到的作业评语与成绩响应不覆盖当前课程，首次加载时切换、失败后恢复也通过。工作台覆盖空课表、备用查询失败恢复、迟到结果和重复作业状态读取。普通附件上传失败后，同批其余文件继续，重选后提交只携带成功文件编号。合成会话退出后关闭两类通知连接，再登录正常连接。使用 PR #5 固定版本的浏览器测试；上传回归注入测试会话，不是身份授权测试。
- **边界。** 本批只在 Chromium 158.0.8127.0／Playwright 1.65.2 中用回环合成 API 与账号验证前端行为。未用真实用户、线上服务、外部模型或真实数据；没有新增完整角色授权、生产储存或跨版本恢复证据。后端缺失原文件仍阻塞完整构建，以下发布门槛不变。

### 2026-12-09 最新复跑快照

- **固定版本。** [#3](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/pull/3) 为 `0b12e12be51c2d85a05f27a0c7272f8ee08ce2f3`；[#5](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/pull/5) 为 `06a75c14d66bcc1acae1aeda718f0161a6472719`。隔离组合树 `bbe5442d0fd35ebde3fe334c54141e4ec5851e7c`，前端子树 `a6bd3043c1a44d544e1b124d0d266dec3ae51a5f`；仅临时组合，不推送或合并。与上方历史快照分开。
- **可复跑入口。** 相同 Linux x86-64 工具链，空目录 `npm ci` 和 `npm run build`，210 个产物的逐文件散列排序清单 SHA-256 为 `d4cc9c5b5e11d23bb55b898122b1b94909adc61128e2089fd413b1ee863d34b2`，相同前端子树多次一致。按 [#5 固定版运行说明](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/blob/06a75c14d66bcc1acae1aeda718f0161a6472719/scripts/frontend/README.md) 使用 `run-browser-smoke.cjs`，真实 Chromium 和回环合成 API 九项通过。
- **关键附件断言。** 学生正常连接失败不阻断同批余下文件，重选后只发一次正式提交并只引用成功 ID；教师打开列表、批阅和预览均不请求压缩库及 ZIP，点击下载后两者各请求一次，解包内容与合成正文、附件一致。未验服务端保存成功但回包丢失、真实存储、AI PDF 或语音导出。浏览器合成会话不等于上表的真实登录切片；两者都不代替完整候选的角色矩阵。

- **只读静态检查。** 同一组合子树空目录装依赖后，`npm run type-check` 通过（`vue-tsc --noEmit`）。按现有 ESLint 命令去掉 `--fix`，扫 278 个文件，报 1,009 项错误、211 项警告，无解析失败，退出码 1。核对 348 份跟踪文件内容均未改变。当前全量 ESLint 只能记录基线，不能直接设为强制门槛；后续先区分存量与新增，不用自动修复扫全库。

### 2026-12-10 学生课程详情验收快照

- **固定版本。** [#3](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/pull/3) `0b12e12be51c2d85a05f27a0c7272f8ee08ce2f3` 与 [#5](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/pull/5) `54c30e5c331368f1787bb66030efafaad9e43c07` 仅在隔离检出中组合。组合树 `aa78ddf42f726e8ab3c205a4db8aca7cfdaf0eef`，前端子树 `5c3634d549b855dac20ef7a57b2b12e2ded464af`，不推组合分支，不动 main。
- **空目录复建。** Linux x86-64、Node 24.22.3、npm 11.21.3，以锁文件 `npm ci` 后 `npm run build`。210 个产物的相对路径与 SHA-256 逐项对照一致，清单 SHA-256 为 `6f1f9ac38d9b2f73d390d5997d3c33b38cb4c32e18e1ec4d0822c5ba3ba8e392`。浏览器结果对应这组字节，不是跨平台复现。
- **浏览器结果。** 按 [#5 固定版运行说明](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/blob/54c30e5c331368f1787bb66030efafaad9e43c07/scripts/frontend/README.md) 从本机生产包跑统一 Chromium／Playwright 入口，使用回环合成 API，**10/10，退出 0**。课程进度回包延迟时，作业数、课程资料、师生列表可以先显示；正常与部分失败时请求数、进度回退保持不变。比较旧、新生产包，章节编号、并列顺序、未分组位置、折叠、完成态和继续学习跳转一致。之前有两个浏览器用例间歇超时，本快照通过且未调高时限，不据此断定最初根因。
- **可量化的范围。** 500 课时合成列表的两次渲染判定，去掉 250,500 次按 ID 扫描元素；十章各二十节的合成排序，排序字段读取由 7,398 降至 1,314。均为确定性操作数，不是线上耗时、并发容量或吞吐。改动页只读 ESLint 报告仍为 10 错 8 警告，未设新门槛。
- **单节课资料另验。** 这条路径不在上述十项内。回环 Chromium 用两节已完成的合成课时，验证“下一节”后资料跟随课时切换、两次下载分别与对应合成 ZIP 字节一致、访问已完成的样例未新增进度上报。每节资料清单确实读取两次。未验证资料失败后的进度处理或视频自动上报，先补状态和失败契约，不为合并读取修改进度或评分。
- **边界。** 此快照不替代完整后端构建、角色矩阵、恢复、回退或生产验证。

### 2026-12-13：重建候选实际启动与正常教学闭环

- 主分支仍为 `103fda8`，三份原始文件未恢复。原件不可用后，已按现有契约重建。固定[隔离候选](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/commit/66039927ea8bd3726a16520e8ad8ddedc1ec4f08)（tree `23ac6ad8ffc5233d149a6c1339593dc1450af093`）重新干净检出，Zulu JDK 17.0.17 + Maven 3.9.12 执行 `clean verify`，打包成功、9 项测试全过；本次 JAR SHA-256 `da9c2422613c99fc5ee07ddc5d1448cafc925a6a7ab6d5bdf97b09fd0fbbb665`。是重新实现，不是原始文件。
- 启动同一 JAR 的完整 Spring Boot 应用和回环 Tomcat（未用裁剪控制器或注入登录态）。以 H2 MySQL 兼容模式及合成夹具，学生、授课教师走真实登录与 JWT；学生上传文本附件、首次提交并读回；教师下载逐字节相符，保存 88 分草稿并发布；学生读回 88 分和反馈，提交状态为已评分。未调用外部 AI、发送邮件或访问线上。
- MySQL 8.4.13 本地临时实例因运行环境不允许 UNIX socket 未启动，以上不能当作 MySQL/生产配置或完整角色矩阵验收。该候选上以正常身份调用模型列表和管理端可见性读取均未匹配到后端处理方法；对应前端契约仍需补证据与回归。真实火山、口语录音至回放、同一候选的恢复/回滚仍未验证。

### 2026-12-13：模型目录和隔离口语训练

- **后端证据。** [只读目录候选](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/commit/f3ae5bf872c67f0837af6de7788cb96e08303b37) 用 JDK 17 干净打包、14 项测试通过，JAR SHA-256 `6e34f539e838d1b1d95976d87b55b0b3efeb8d67f6952f1e4bf9822183db07ff`。完整 Spring Boot/H2 应用合成回归通过师生教学流程、管理员目录读取和学生对话；对话只连接回环模拟模型。目录服务区分正常空结果与存储不可用（503），未恢复管理端写入。
- **口语浏览器证据。** 当前[重建分支候选](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/commit/b06ba5dd45fe8605108dfb3ab7191b81334a4e19) 的前端通过 `npm run build`，依赖沿用该分支原锁文件（此前干净安装使用 `npm ci --legacy-peer-deps`；不等同于上面的 #3/#5 组合证据）。以隔离 Chromium 页面、合成麦克风和模拟 WebSocket，核对首轮建会话、两段音频上传、回合保存、刷新后读回和实际播放。正常登录、历史、文件与回放请求经过完整的上述 Spring Boot/H2 应用。对照旧页面，模型目录加载不再堵住历史，空目录和 503 分别提示，恢复后可重试，只使用返回的模型。
- **尚不能上线。** 仓库生产配置中的上传类型限制，在隔离环境拒绝本功能产生的 WebM/WAV，文本对照允许。没有访问或调整线上。真实 MySQL、真实模型网关、完整角色矩阵，以及同一候选的恢复和回滚仍须单独验证；这里的组件级浏览器测试不是完整生产页面或火山验收。

### 接续队列与上线门槛

| 优先级／状态 | 接续 | 证据与完成条件 |
| --- | --- | --- |
| P0／阻塞 | **验证完整可构建候选。** 原件不可用后，依用户授权重建；JDK 17 打包、H2 完整启动和隔离只读目录/语音已通过；下一步验证真实 MySQL 与同一候选的发布证据。 | 当前候选同一 Git SHA、固定工具链、从干净签出安装、打包、启动；只用隔离依赖。发布产物和构建结果可追溯。恢复基线仍只用于局部验证。 |
| P0／进行中 | **数据正确性与角色授权分开验收。** 先覆盖提交、附件、成绩、报告和导出的数据边界；把权限、隐私与数据保留逐项列清。 | 合成账号和真实 Spring Security 路径检验期望的正常角色行为；覆盖保存/退回/发布/回读、合法重试和历史记录口径。测试身份注入不是鉴权验证；未经证实不得称历史数据已错或已补。问题私下脱敏记录，公开草稿只留可公开证据。 |
| P1／局部已验 | **附件完整流程及资源基线。** 正常网页路径先上传，后提交引用；再由合成教师读取或导出。 | 临时存储和同款 MySQL，固定 256 KiB/1 MiB、4/8 个工作线程，记录分阶段 P95、实际并发、吞吐、堆/GC，核对关联、计数和文件散列/ZIP。补普通中断或失败后重试，不改生产文件大小限制；仅在同环境可重现瓶颈后做改动。 |
| P1／待验 | **从单峰值到课堂工作负载和失败恢复。** 数据边界通过后，测登录、课程列表、能力报告；AI、SSE/通知用确定性 mock 单测长任务、取消和重连。 | 记录 Git SHA、合成数据、负载节奏、P50/P95/P99、失败率、在途及 DB/JVM 指标。200 人为试点验证场景，不是预先承诺的 SLA；待负责人确认硬阈值。零漏写、零错误成功响应。如有错误先停升档。 |
| P1／待验 | **可回退的发布与运维。** 保留已验证的只读类型检查；区分 ESLint 存量与新增后再评估门槛。补真实候选构建与验收、依赖与许可清单；隔离验证备份恢复、监控、日志脱敏和回滚。 | 生成基准与候选产物；用临时数据库及附件目录备份/恢复，逐项核验关键表行数、提交与级联关系、附件散列、可登录读回、实际恢复时间及回退版本兼容性。故障期间不允许误报成功；日志和指标不能包含学生正文或敏感配置。只演练，不执行生产操作。 |
| P2／随后 | **按影响拆重组件和职责。** 先合并已有证据，不以行数排序；优先移除不必要请求/渲染、重叠职责和资源未清理。 | 改前后同入口功能、契约和视觉回归；依赖不盲升，记录弃用/维护、许可、锁文件和可逆方案。 |
| 冻结／需另授权 | **模型供应商、正式 AI 配置、评分、产品权限/设置、生产数据和部署。** | 离线测试只能使用确定性合成结果。新模型比较另开明示范围和审批；历史成绩禁止自动重评。三份草稿以外不再堆新主题。 |

**Go / No-Go：** 目前 **No-Go**。主分支仍缺三份原始源码；独立重建候选已可打包并用 H2 启动。已覆盖隔离目录和模拟语音；生产录音配置、真实 MySQL、真实网关及同一候选的角色矩阵、恢复和回滚仍未验收。只有上述 P0 和必需 P1 的证据在同一正式候选上齐备、未决数据/权限风险处理完，才提交负责人决定是否试点；不自动合并或发布。若要保留历史教学数据，先在合成或另获授权的脱敏副本只读对账，再另批任何更改。

## 审批与停止条件

不直推 main，不自动合并、发布或迁移数据库；不更改评分、业务权限、用户设置和产品流程。公开分支不放真实学生数据、密钥、未脱敏日志或未修复风险的可利用细节。每批改动由执行者先自审实际差异与验证结果，发现问题就在原分支修正并复测。发布后核对远程提交和草稿状态；常规自审不等待负责人逐个发起。独立待审主题不超过三个。仅剩需批准的调整、已完成上线准备、或负责人叫停时，暂停实现，不为保持活跃而制造改动。
