# 上线工程路线图

目标是让现有教学流程可以安全试点，而不是重做产品。工作从可复现的基线开始，每批改一个主题，中文原子提交和草稿 PR 隔离审查。现有 AI 模型、供应商、配置和评分逻辑暂时冻结，火山迁移不计入当前实施范围。

## 当前进展与试点门槛（2026-12-15 香港时间）

**发布状态：No-Go。** 主分支停在 `103fda8`，缺少的三份原始后端源码未出现在主分支。独立重建分支 + 草稿 #3 + 草稿 #5 已组成可复验候选 `f8cb82254df3e28e9e6f592c2b3933ab847638d9`；该树不是已发布分支，也不是旧线上产物。尚未合并、部署或修改模型供应商。

| 项目 | 当前同候选的证据 | 上线前缺口 |
| --- | --- | --- |
| 教学与成绩 | [最新隔离 MySQL 和 Chrome 验收](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49469165464)：作业、附件 ZIP、退回重交、成绩 88→89、课程进度、资料读取，以及打开中的通知列表即时显示作业提醒，读状态和链接与数据库一致。 | 真实网关、完整角色及数据访问范围、所有必需的真实后端界面仍未签验。 |
| 成绩与课程报表 | [固定数据对照](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49368217967)：200／501 人的分页和两类 CSV 完全一致，数据库查询均少约 54%；[同机串行 HTTP 对照](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49380439611)的中位数少约 49%–50%。 | 另已用浏览器验证实际翻页及整班导出；未测渲染时间、生产容量或 SLA。 |
| 管理员名单 | [两版真实浏览器同库对照](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49436524343)：进入课程后名单请求 4→1，11 人结果、筛选、CSV 不变；[响应乱序回归](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49443068764)验证旧结果不会覆盖最新搜索。[课程概览复验](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49460331091)再移除一次只为取人数的完整名单计算。 | 没有测端到端耗时或生产流量。 |
| 管理员能力雷达 | [隔离 Chrome 和 MySQL 验收](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49469165464)：恢复后的课堂数据和合成历史报告均可读取，五维雷达正常显示。 | 无生产数据或完整管理员界面验收。 |
| 聊天 | 同一隔离验收：三个角色均只打开单一抽屉，师生收发与 MySQL 记录一致。 | 真实网关和多用户持续负载未签验。 |
| 恢复与回退 | [隔离冷恢复和旧版读回](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49452706005)：保留提交、成绩、附件与资料，恢复后再切回当前版本。 | 需要在获准环境核对实际数据备份、附件存储路径、旧版本兼容性和回滚负责人。 |
| AI 与口语 | 目录读取和部分回环模拟的历史证据各按下文版本保留。 | 真实模型网关、录音格式与存储配置未验收；当前不变更供应商或评分。 |

先用批准范围内的隔离、合成或脱敏数据补齐高风险角色、真实后端浏览器和数据恢复证据，再由负责人明确授权是否试点。以下时间线保留各版本当时的结果，不把早期局部验证算作当前生产验收。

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

### 2026-12-13：同源组合候选与恢复演练

- **固定工程组合。** 仅在本地把重建分支 `b06ba5dd45fe8605108dfb3ab7191b81334a4e19`、草稿 #3 `0b12e12be51c2d85a05f27a0c7272f8ee08ce2f3` 和草稿 #5 `54c30e5c331368f1787bb66030efafaad9e43c07` 组合，树 `69f1fac10ed512c96bc0486c895b1902cec5d095`；不发布组合分支。Linux x86-64 / Node 24.24.0 / npm 11.21.3 空目录普通 `npm ci` 和构建通过，210 个前端产物 SHA-256 清单散列 `556cf6953ffd11be43371ca89d13cd5f42cf2a33e8cee08a2731cb22ed7e58b7`。同树后端 JDK 17 干净打包、14 项测试通过，JAR SHA-256 `63df3773623beaa0e85661e3c5315e904ac6b2ade7ae1e2a3002fbdcd6e13743`。完整 Spring Boot/H2 合成回归通过真实账号入口的角色登录、作业提交、教师发分、学生读回、目录读取与回环模拟对话。
- **恢复对照。** 同一 JAR 停止干净后对合成 H2 文件和附件目录分别备份，校验后恢复到独立数据库；保留原附件挂载位置时，师生可重新登录，读回同一份作业和已发布成绩，附件逐字节一致。只把附件移动到新根目录并更改上传配置，历史附件无法下载，已发布成绩仍能读回。迁移验收须单独核对历史附件路径和文件散列，不能只看表行数。未调整线上、未改路径规则，也未验证 MySQL 恢复或异版本回滚。
- **浏览器／构建入口差异。** 组合源文件的口语组件在 Chromium、模拟 WebSocket 与同一合成 H2 JAR 下通过录音、保存、刷新和真实回放；不是完整页面或真实模型验收。仓库内运行 npm 采用根工作区锁，独立检出 `frontend` 则采用前端锁；两者前端都构建成功，后一份 210 产物清单散列 `4f216827543cfe53d99474142f5703b8f2557d7f2aab4d4cf9daee9538b5e3eb`。本环境完整 10 项冒烟分别为 1/10 与 2/10，未通过；原先已验证的旧包在同一环境重试两项分析页面用例也未到达预期断言，尚不能把失败归因于口语补丁或锁文件。历史 10/10 快照不覆盖当前组合。

### 2026-12-13：课时资料读取与进度确认

- [草稿 #5 固定提交](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/commit/e13085f48b6bd2a9c6f22bbea34217345088d8a2) 每节课成功时的资料请求从两次变为一次，首次失败时保留一次重试。成功读到空列表、请求失败和异常返回分开处理；没有修改有效视频和资料的进度算法。旧课时迟到的响应不写入新课时。
- 精确 #5 前端单独检出，`npm ci --legacy-peer-deps` 后生产构建通过（保留现有锁文件和旧 peer 兼容标志）。Chromium 组件级 9 项合成用例通过，实际播放短合成视频覆盖定时上报和结束上报；另在完整本机前端产物上走两节课的切换与 ZIP 下载，两份下载均逐字节核对、已完成课时无新增进度写入。没有读写真实学生记录。
- 将上述 #5 与同一 #3、重建分支只在本地组合，树 `02f8dc38aa5cc84b0cd1714bb85409b06091b194`，后端子树与前一组合一致。以已安装的相同前端锁依赖重新构建，210 文件散列清单为 `de8cffd49d4ab209cc72fb9e9a4c1adf03dc59d9f6e12cb9b9f68b6d7e07bc1f`。完整浏览器既有入口仅 1/10，不替代上述专项通过，也不作为发布验收；未推组合版本或部署。

- 后续[课时目录提交](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/commit/30609726bc17ad31dab55e5fd0fb55e56219ae35) 只复用已排序的章内课时，不改资料读取或进度规则。200 节合成样例的排序字段读取 `6,542 → 1,242`（操作次数，不是生产耗时）；300 套确定性合成数据的顺序相同，Chromium 前后对照通过折叠、并列、未分组、前后节跳转，课时资料专项再通过 7 项。此提交不属于上面的组合树，完整发布门槛不变。

### 2026-12-13：课时视频资源回收

- [草稿 #5 固定提交](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/commit/fcbf2434f096490895e9c696df3e0f797b2ef801) 在切换课时或离开页面时释放该课时的视频临时地址，并取消还没有完成的读取。原有文件访问、播放回退和进度规则不变。
- Chromium 用本机合成 WebM 播放并切换三次。旧页累计留下三份临时地址，新页释放两份，仅当前视频保留；若在第一次视频读取返回前离开，新页取消该请求且没有生成临时地址。常规播放、流读取失败后的下载回退、直链、定时和结束上报均通过，资料七项回归通过；精确 #5 前端生产构建通过。这是资源计数与隔离验证，不是生产内存或完整浏览器验收。未修改 HLS、模型配置和部署。

- 随后的[HLS 播放器提交](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/commit/246d3c18badb695a6f2712154c704099ccf4e27b) 独立验证正常挂载后离开、加载过程中离开以及挂载失败都不会遗留播放器。Chromium 使用本机模拟播放器和截获的脚本响应做新旧对照，不是实际 CDN、Safari 或 HLS 内容播放验收。精确生产构建、非 HLS 的实际 WebM 回退与进度复跑通过；发布门槛照旧。

### 2026-12-13：文件预览与前端构建入口

- [草稿 #5 文档预览](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/commit/a3c93a89b7ba9600aaf982501090d0a691033a7f) 在切换／离开时取消未完成的 Word 下载，不让迟到的转换结果或错误盖住当前文件；多个 Word 预览共用一次脚本初始化。Chromium 合成对照中同时打开两份文件的脚本标签从 2 个减为 1 个，两组浏览器实际均合并成一次网络请求，不能算作下载流量下降。覆盖 PDF 切换、失败后重试与 ZIP 逐字节下载，保持外部脚本地址和现有 HTML 转换不变；模拟的是组件行为，不代表真实 CDN 或文档格式覆盖。
- **构建入口实证。** 固定重建分支 `b06ba5dd45fe8605108dfb3ab7191b81334a4e19`、#3 `0b12e12be51c2d85a05f27a0c7272f8ee08ce2f3` 和上述 #5，仅本地组合，树 `8855f39b9f8039ae954bad609195445da405a7e2`。同机 Linux x86-64、Node 24.24.0／npm 11.21.3，两份空目录分别从完整仓库显式使用前端锁和只检出 `frontend` 普通构建。两者实际使用 Vite 5.4.21、DaisyUI 5.5.19、Vue 3.5.29，前端锁散列 `7ef332475fdf1cf3cf18062254f577027e301faa07579e653e08e0e4b24a7dce`，210 个产物路径和文件 SHA-256 完全一致，总清单散列 `5117d8df61524b709de1f64e7b4bd2a71fcc1195eebfdd2e57c776e67980f27b`。
- 后续建议把这两个入口视为等价复跑方式，并显式记录所用锁文件和 npm 版本。完整仓库的未显式写 `--workspaces=false` 的默认构建仍可能走根锁，不与此前端产物混用。未改任何锁文件、CI 或部署流程，也未新增完整浏览器、真实 MySQL 或线上证据。

```sh
cd frontend
npm --workspaces=false ci
npm --workspaces=false run build
```

### 2026-12-13：会话已读只读取待标记编号

- [草稿 #5 后端提交](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/commit/9bdb88cc14d3a1f3c5366d59d3f47a10bb6da687) 按现有范围直接读取接收端未读的消息编号，不再返回双方完整会话和正文。历史空值、课程兼容范围、逐条更新和已有通知刷新路径不变，未调整鉴权、模型或表结构。
- 两个隔离 Spring Boot/H2 应用在正常合成账号登录后分别验证：指定课程首次、重复、全课程首次、重复，各次查询返回从 `1004/1004/1006/1006` 行变为 `4/0/2/0` 个编号。两组均更新同样的消息，其他发送人、已删除与非聊天消息不变；刷新事件正常收到。这个数字是应用查询结果量，不代表数据库扫描量或生产延迟。H2 未走通既有会员未读计数重算路径，真实 MySQL 和缓存仍须另验。
- 新本地组合树 `e9fb2a0b7f3df0e6e5f3882a099420652fddead3` 后端 JDK 17 干净打包，14 项测试通过，JAR SHA-256 `d3b94613a7a64ac78f0f0d0608ec4cf5136cc67631274e3cc03d8747a2f9a41b`。同一 JAR 在独立合成环境复跑师生登录、提交、附件读回、发分、只读目录与本机模拟助手均通过。前端子树未变，沿用前一节固定构建证据。未改主分支、生产环境或原有上线门槛。

### 2026-12-13：逐日作业完成率计算

- [草稿 #5](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/commit/7083422aaccea9495b61369acf40f10e5a9c1d8d) 按创建和截止的自然日累计有效作业数，提交按日及作业编号去重；不再逐日扫历史。保留两端日期、比例上限、历史空值及原分母和分子规则，不变更其他成绩、雷达或学习指标。
- 独立 JDK17 测试中 360 套确定性合成数据与原算法逐点一致。200 份合成作业与 400 条提交覆盖 121 天时，读取状态字段 `48,400→400`、读取提交时间 `96,800→800`；这是字段访问次数，不是线上耗时。精确候选 Spring Boot/H2 用正常合成学生登录，7 天／30 天／学期返回 8／31／123 个点，新旧三份完整响应的规范化 JSON 完全相同。组合树 `4d245e2f89fa0799e01c5263e8f5460e9708780f`，前端子树未变。14 项原有测试和 3 项私有对照通过；未部署，未作真实数据库或完整浏览器上线验收。


#### 教师课程名册批量读取（草稿 #5）

- `6393035224bd6d1edf410b0df28a88b0391b76f7` 沿用现有账户筛选条件，按不超过 500 个 ID 批量读取，复用选课顺序中首条记录的进度；课程访问条件、课程平均分算法和分页口径不变。隔离 Spring Boot/H2 用正常合成教师登录和同一份数据跑 7 个请求，201 行完整名册及筛选、分页响应与基线规范化 JSON 一致。首份名册的账户查询 `203→1`，平均分查询仍为 `201`；这是 SQL 次数，不是线上耗时。精确组合树 `686496ad8180ff64cc79c013eabf3121126935c9` 的 JDK17 构建及 17 项测试通过，同一包用 H2 跑通师生提交、附件、发分回读和模拟 AI；未触发 GitHub CI，不代表真实 MySQL 或完整浏览器验收。
- `151cde61d42a1d76ec80c0236183e348452d1344` 把同一接口的课程均分改为按当前页批量聚合，保留原发布、删除筛选与无成绩为零的口径。相同 201 行夹具上全量和四行分页的均分 SQL 都是 `201→1`，越界空页 `201→0`；7 份响应与基线逐字节一致。同一候选用普通教师账号保存草稿均分仍为 0，发布后读回 88，并通过隔离教学闭环。JDK17 18 项测试通过；组合树 `077ab7af23f8d07adc96a3e1fe3913f4e910c654`，仍是 H2 和合成数据，不能作为真实 MySQL 性能或发布证明。

#### 真实浏览器与隔离后端的教学闭环

- 精确本地组合树 `077ab7af23f8d07adc96a3e1fe3913f4e910c654`：前端 210 个生产构建文件的清单 SHA-256 为 `5117d8df61524b709de1f64e7b4bd2a71fcc1195eebfdd2e57c776e67980f27b`，后端 JDK17 JAR SHA-256 为 `c56deaec30e542d583d2c287e72a3ae64a1ef9027441eeae6f6b87088008dd5b`。Chromium 通过同源本地代理访问实际 Spring Boot/H2，使用独立真实登录会话和合成数据，关键教学接口未被替换。
- 学生在作业页上传附件并提交，页面显示已提交；教师在评分页看到原文并下载逐字节相同的附件，填分与评语后发布；学生刷新后看到 88.0 和原评语。鼠标和键盘各跑一遍，关键断言均通过。 测试等到登录后应用触发的整页重载和初次页面读取完成，再验证正常交互。这个入口使用实际作业／评分路由，不验证整个导航菜单。
- H2 辅助页面仍有未齐备的表和 MySQL 方言差异；此结果只覆盖教学主线，不等于完整十项浏览器冒烟、真实 MySQL、生产角色矩阵或部署验收。未更改应用、模型、生产数据或发布状态。

#### 两个重建候选的冷备恢复与回退读回

- 对照上一可构建组合树 `4d245e2f89fa0799e01c5263e8f5460e9708780f`（JAR SHA-256 `9f8b04f40798cdd9bb9659458904517a69ea521880a8a50579be7ab6e2269de1`）和当前组合树 `077ab7af23f8d07adc96a3e1fe3913f4e910c654`（JAR `c56deaec30e542d583d2c287e72a3ae64a1ef9027441eeae6f6b87088008dd5b`）。用隔离 H2 2.3.232，由正常合成师生写入、发分、关闭应用和数据库连接池后一起备份数据库和附件。恢复用新的数据库文件和从归档解包的新附件，仍挂原绝对路径，原附件目录移开。
- **前一候选写入 → 当前读回、当前写入 → 当前冷恢复、当前写入 → 前一候选回退读回**三条路径通过。各自复核两份附件与 ZIP 内附件字节、提交与附件归属、已发布 88 分及评语、名册均分和关键表行数；业务响应摘要与备份前各自一致。改坏备份数据库或漏掉附件归档时，校验在启动前拒绝。原归档校验仍一致。
- 两个产物都来自重建阶段，不是旧线上版本。本次不涉及迁移、跨目录自动修复、真实 MySQL、生产备份或生产回退；不能据此承诺恢复时间或解除 No-Go。

#### 恢复复验发现并修正评分页多附件误选

[评分草稿 #3](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/pull/3) 提交 `3d45db03d71f807fd276974c0ae39dad9feea7ae`。

- 首次在恢复数据上走真实教师浏览器时，评分页显示 `notes.txt`，却下载了另一份 `reflection.txt`。同一备份中两份文件以及 ZIP 都正确，误选来自界面按关联列表首项处理。修复后预览和下载共用显示附件的标识、存储路径或唯一文件名；无法确认时提示，不改授权、提交数据或导出行为。锁文件不变，精确本地组合树 `758a590b4af52e866d5d5984793e2e6d5d171b9e` 的 JDK17/H2 后端未变，前端 210 份构建文件清单 SHA-256 `20c678cb1eb1f598dc963ecb279d088593544505ba29d4bbd7b6d9a6a4ae1b82`。三项选择回归和前端类型检查、生产构建通过；同一冷备复跑点 `notes.txt` 得到正确原始字节。另一份双附件合成提交在真实 Chromium 请求了正确 PNG 的预览编号，返回原始字节且能解码。仍未完成完整浏览器套件或真实 MySQL 验收。

#### 由远程草稿独立重组与干净构建

- 核对固定远程提交：重建分支 `b06ba5dd45fe8605108dfb3ab7191b81334a4e19`、评分草稿 #3 `3d45db03d71f807fd276974c0ae39dad9feea7ae`、提交草稿 #5 `151cde61d42a1d76ec80c0236183e348452d1344`。以重建分支为基线，本地普通合并与对调两个草稿的顺序均得到树 `758a590b4af52e866d5d5984793e2e6d5d171b9e`，与上次测试源码相同，无人工冲突处理，不推合并结果。
- Linux x86-64、Node 24.24.0 / npm 11.21.3 以两个空目录显式使用前端锁（`npm --workspaces=false ci`，再 `npm --workspaces=false run build`）。两份均通过 3 项附件测试，210 个产物逐字节一致，与上一轮已测前端清单相同（SHA-256 `20c678cb1eb1f598dc963ecb279d088593544505ba29d4bbd7b6d9a6a4ae1b82`）。 JDK 17.0.17 / Maven 3.9.12 两个空目录使用预置依赖离线 `clean verify`，`-Dproject.build.outputTimestamp=2026-12-13T16:00:00Z` 仅用于此次重现性试验；两轮各 18 项测试通过，两个 JAR 逐字节一致（SHA-256 `3f596ccc98441227e39ec86a93ff877f5c8589c395ef3e18635892f55a1de30b`）。
- **构建时间不能当作纯元数据参数。** 和此前运行过的默认构建比较，868 份 JAR 内文件中只有 `BOOT-INF/classpath.idx` 内容变化，162 个依赖内容相同但顺序改变；Java 17 实际加载的 `LogFactory` 从此前的 `spring-jcl` 换成了固定时间包里的 `commons-logging`。固定时间包已独立跑通隔离 H2 正常登录、附件提交与评分、名册、只读模型目录和本地模拟 AI；两种依赖顺序下用打包后的同一提取类处理普通合成 TXT、DOCX、PDF、XLSX，规范化文本一致。新包的浏览器复验完成师生登录、学生上传和提交，但教师评分页在环境限时前未到达断言，不能算作新包浏览器闭环通过；不把它当作旧包或改默认发布参数，真实 MySQL 和完整浏览器套件仍未验收。

#### 固定时间和默认打包的日志桥接一致性

- Maven 本地解析图确认，Tika 标准解析包会把 `commons-logging` 和 `jcl-over-slf4j` 带入运行包。仅排除前述同一依赖下的两个重复实现，不升级任何依赖，也不改默认打包参数。单独排除 `commons-logging` 后仍有两份 `LogFactory`，未采用该方案。最终两种打包模式均由 `spring-jcl 6.2.9` 提供 `LogFactory`；JAR 内 160 份其余依赖和 600 份应用类／资源的内容与基线一致。按 Java 17 检查依赖中的有效类路径，这组库没有重复类名，不把这点视为所有资源加载顺序都一致。
- 精确组合树 `6716205449d843e68a965f4814759215fe50c3a1`（前端树未变）。JDK17 默认与固定时间两包均通过 18 项测试；SHA-256 分别为 `8ca122bbe4444fb6d74ea30d89c61e5cc9b48bc7d1a0317dc783229fe24212f8` 与 `9bc28548e58cd70e96cebf3ef3ce530f33f7691b67c89d096f55c9ffdb366141`。两包正常合成 TXT、DOCX、PDF、XLSX 提取结果与上轮一致；真实登录、附件、提交、发分与读回、目录及本地模拟 AI 的隔离 H2 流程均通过。未修改产品、模型或生产参数，不等同于完整浏览器或真实 MySQL 验收。
- 依赖范围修正只在[提交草稿 #5](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/pull/5) `33a9a41ccff8424919d926e1b496c95981edf1fe`；不合并、不部署。

#### 批量附件解析复用同一配置

- [草稿 #5](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/pull/5) `cf72fc3443474be2230b5c8d450d542259d7eaa2` 复用服务实例的 Tika 默认配置，不再每份文档重新初始化解析配置。解析器外层、元数据、处理器和输入流仍逐次创建／关闭，保留原回退路径。这个模式与 [Tika 2.9.2 自带服务的配置用法](https://github.com/apache/tika/blob/2.9.2/tika-server/tika-server-core/src/main/java/org/apache/tika/server/core/resource/TikaResource.java#L91-L119) 一致。19 项 JDK17 测试通过，新增并发混合 TXT／DOCX 的内容与输入流隔离回归。
- 同机本地合成负载：每轮 8 个工作线程解析 64 份小型 TXT／DOCX／PDF／XLSX；各运行三轮、交错比较且各自预热。工作线程累计分配字节的中位数 `278,291,912→134,856,960`（约少 51.5%），批次时间中位数 `7.07→0.80` 秒，六轮规范化正文摘要相同。仅说明合成小样本的分配开销与批次时间，不是生产内存或线上延迟。
- 旧包和新包都用隔离 H2 的正常师生账号上传、提交四种合成附件，从教师文件入口提取并转交本地模拟模型；四份正文标记和接口结果逐项一致，没有真实模型请求或成绩发布。包内除提取类的字节码外，其他内容一致。组合树 `2ffa6c80173dcc6ba676604bb7f0a5b40eedfa1d`，JAR SHA-256 `530d422827679d49de5b6153dc94562d24dd594e11f923f3cbbec843d1ab247a`。未改上传限制、评分、模型、前端或发布配置；完整浏览器与真实 MySQL 仍待验收。

#### 教师班级能力统计按在读名单缩小查询

- [草稿 #5](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/pull/5) `e5b4838ed56e8df0e58e80a0b93a80ea8316a29b` 用本次已经读到的在读名单约束每维查询，只读取记录 ID、学生 ID、分数和等级，不关联姓名和维度冗余字段。超过 1,000 人时不发出超长参数列表，仍只投影四字段并继续用同一名单在 Java 侧匹配。原计数、平均分舍入、等级桶、空维度和读取顺序保留；未改权限、评分规则或表结构。
- 两个精确 Spring Boot/H2 包在正常合成教师登录下，六份班级统计响应逐字节一致（SHA-256 `8c6141758867eb58aeaf6f73bdf494ad5a21c64613f6645c4ab69774c7c6c643`）。一班 200 人、另有 4,000 人五维记录时，一次请求五维返回 `21,002→1,002` 行；空班不查能力记录，1,003 人班仍正确走有界参数的后备路径。行数是返回量，不是扫描量或线上耗时。候选树 `eb9ba21cec0bc4e30f9bf28a40019969734d6210`，JDK 17 干净构建通过 21 项测试，JAR SHA-256 `7912478a5e661bfd8870593977acc82e24c806e9373d77cf4f9a9a1f125c3e0d`。前端子树不变；待真实 MySQL 和完整浏览器验收。

- 同一候选用隔离 Spring Boot/H2 和原样生产前端复跑核心浏览器路径。真实师生登录；教师从受保护的提交列表登录后点进评分页，而非在登录重载中直接跳评分详情。学生上传并提交、教师下载字节比对、发布、学生看到 88.0 和原评语都通过。另行独立 HTTP 教学回归和本机模拟 AI 通过。H2 的课程进度辅助查询仍有 MySQL `IF` 方言差异；这不是完整十项浏览器、真实 MySQL 或生产验收。

#### 打回、重交与重新发布

- 用精确旧版前端和隔离 Spring Boot/H2 走正常师生登录。教师能从提交列表选具体日期和时间并打回，学生能上传新版附件、交第二次；但教师再打开时，旧界面仍显示退回、隐藏新版正文。HTTP 对照确认作业提交状态是 `submitted`、内容及附件正确，原成绩仍待重评且状态是 `returned`。两个接口日期的时区/格式不同，前端旧比较把已经成功的重交判成未重交。
- [草稿 #5](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/pull/5) `21135b1d55cadb2c1b032d9775944fd287020a78` 优先使用提交详情明确返回的已提交状态；保留旧数据的日期和截止兜底。不改评分、重交规则、权限、后端或模型。组合树 `e23130e39e09508b5f0ee30e35259b7c93e0140a`；前端在 Node 24.24.0/npm 11.21.3 干净安装、类型检查和生产构建，含两项新用例的五项测试通过。前端产物清单 SHA-256 `76eaa1bcb05aa38cde201f068aea56df811f2557f6b8e30c26ce90cfab8916c2`，后端完全相同。
- 独立 HTTP 回归验证原截止及过期延长仍拒绝，未来延长允许第二次提交；提交与成绩沿用原编号，尝试次数 1→2，作业提交人数仍为 1，教师下载新附件逐字节一致。最新组合的真实浏览器完成返工、重交、重新下载和发分，学生读回 88 分与新评语。这些是合成隔离结果，不代替完整浏览器、真实 MySQL 或生产验收。

#### 批量提醒前一次读取提交学生编号

- [草稿 #5](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/pull/5) `86f328b8f4ef61740309503dbc3082d52cd76899` 将逐学生查询改为一次读取该作业已有提交记录的学生编号，再按本次在读名单筛选。保留草稿、打回等任意记录都排除的旧口径，也保留已有名册顺序、重复项、空结果和截止判断；不改通知写入、权限、表或模型。
- 同一份隔离 H2 数据中，普通教师登录后五次请求结果逐字节一致（SHA-256 `deba8e90cb4a85e797e4090d1fa7f405429d4537a0bd8f6cbed3443c387cb55c`）。201 位合成在读学生（另有一条重复选课），提交判定查询 `201→1`；空班两版都是 0，全部已有记录的单人班两版都是 1。核对五条实际入库通知的接收人、次序、文案与关联作业；正常学生交作业后，下一次提醒不再发给他。此处是数据库查询次数，不代表线上耗时。
- 组合树 `46639cd740e3162fe962acb6e45013e9eae78dd2` 的 JDK 17 干净构建和 23 项测试通过，JAR SHA-256 `c822ae085142df9a5b7db8db2d5a027ce83a78a70a2a9b4c313e9cb222a887ce`。前端不变。真实 Chromium 从教师提交列表点提醒，隔离后端返回 2 条且界面提示发送 2 条。以上是合成验收，真实 MySQL、完整浏览器套件和生产发布仍未验收。

#### 教师提交统计使用一次聚合

- [草稿 #5](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/pull/5) `b07fc10eed27fbabbed3191bf4de1294a46dcb3f` 将提交记录总数和已评分记录数合并为一次有明确类型的查询；保留独立的在读人数查询，不改原有的统计口径、状态条件、差值下限和页面字段。旧的通用提交统计接口和提醒规则未改。
- 隔离 Spring Boot/H2 下，以正常教师登录比较八份响应，包含空班、零提交、混合状态、提交记录多于在读人数，以及学生提交、教师存草稿和正式发分。两版八份响应完全一致（SHA-256 `2c9ff50c4217927068aa6831d01000237c194c1e89f2face59097f23c046a369`）；提交表聚合查询每请求两次降为一次，八次合计 `16→8`。真实 Chromium 从正常登录进教师提交列表，验证页面显示总人数 4、已提交 2、未提交 2。
- 另用隔离 H2 的 READ COMMITTED 两连接，模拟一次并发提交夹在旧两次读取之间：旧读法可把提交总数 0 和已评分 1 拼在一起；新聚合在一次读取中得到 1 和 1。这个演练只证明两个提交计数来自同一查询，不代表在读人数与提交在同一快照，也不是 MySQL 或生产并发结果。
- 精确组合树 `f3666a8fe4638e1b6b9390bfe2fc1896ee9fec3f`，JDK 17 干净构建 25 项测试通过，后端 JAR SHA-256 `17c421597fbcdf94ee7c4b17123a4c84d426bf4f734abb218d251d2405966999`。与上一包对照，只新增或改动四个应用文件，依赖未改。前端未改；真实 MySQL、完整浏览器套件和上线审批未验收。

#### 教师提交列表四路读取并行

- [草稿 #5](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/pull/5) `85646b774ea8a465d363ab8bb54bcd89cdbdd1db` 先取作业信息，再同时请求提交、摘要、课程名册和成绩。成功路径仍是相同的五次读取；若主读取失败，已经发出的辅助只读请求可以结束，但不会写入界面。页面只采用当前加载结果，保留主要错误及重试和各辅助失败时的旧处理。未改后端、产品规则或依赖。
- 同一 Spring Boot/H2 后端、正常合成教师登录，以 Chromium 对比旧新生产前端。只人为延迟主列表响应 2.5 秒，旧版三路辅助在主响应之后开始，新版三路在主响应之前发出。两版都显示总人数 4、已提交 2、未提交 2，四行一致；主请求故障后重试可恢复，候选故障批次迟到的异常统计不会覆盖已恢复的真实统计。这个对照验证并行关系，不代表线上节省多少秒。
- 前端 Node 24.24.0 和 npm 11.21.3，显式使用前端锁安装、类型检查、构建，五项 Node 测试通过。教师局部浏览器检查包括请求的释放顺序、状态、各项失败／重试、附件预览和按需 ZIP；完整浏览器套件未验收。组合树 `cf81d470e32720216cf4d1c59ad146eb3e7f8bc3`，前端产物清单 SHA-256 `bf7cbc7fc4b812abbf514ac710c7f90212ceb2951ab9f164392608a7864c185f`；同一后端 JAR 和火山配置未动，真实 MySQL 也待验。

#### 社区列表按当前页批量读取点赞状态

- [草稿 #5](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/pull/5) `cc0db0d970d72219b77d319a5c5f54c92dfa5493` 在普通帖子列表和评论列表，仅按当前登录人及这一页的编号查已点赞集合；每批最多 500 个编号，空页不查。帖子标签、最新回复、排序、分页和点赞写入不变，未调整鉴权、表或前端。
- 同一合成 Spring Boot/H2 夹具，教师和学生正常登录，对照分页、筛选、排序、标签、最新回复、评论回复以及取消／重新点赞。16 个响应除了两次动作的五处实际更新时间出现差异，其他字段一致（仅归一化触及记录的更新时间，SHA-256 `fa5790c5c02a6410dd9ade7fc341ec65562e75197ae4a6b27212f15b4e3e1deb`）。两类列表各在一页 20 条时，判定点赞状态的查询各 `20→1`；原标签和最新回复查询仍在。真实浏览器上，学生取消点赞、刷新保留状态、重新点赞均通过。
- 组合树 `1adab6b6bdd09f5cded569cf3469798f6045f5d7` 干净 JDK 17 构建及 27 项测试通过，后端 JAR SHA-256 `33485c1a02b9426489d41bd5c36352da42852c698a2a585fce5e155fd41e9d4b`。保留原前端产物；这是隔离 H2 和局部浏览器证据，不是生产时延或完整发布验收。

#### 社区帖子标签按当前页读取

- [草稿 #5](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/pull/5) `387e647685b95692d41b41b5af34a2734993a5c2` 将普通帖子列表逐条取标签改为按当前页、每批至多 500 个编号查询，仍用原标签映射和数据库内的名称顺序。没有标签仍返回空列表；共享或重复的关联仍能分别读到，帖子详情和最新回复查询未改。未改前端、权限、数据库结构或模型。
- 隔离 Spring Boot/H2 用正常师生登录对照 16 份分页、排序、状态和操作后的响应，仅规范化五处由操作时刻产生的更新时间，结果一致（SHA-256 `861ed630d8d816e15dff4ae274675329c72ec3eaab8ebdabf5446d803d7fb4d1`）。标签读取在 20 条页为 `20→1`，5 条页为 `5→1`，空页两版都是 0。两版最新回复读取次数相同。Chromium 实际打开社区，两张帖子卡片各按顺序显示 Alpha、Zeta，无标签卡片不显示标签；点进详情也得到相同顺序。
- 精确组合树 `249662a64ff821b7aa8281d08396318ddf4a445a`，JDK 17 干净构建及 28 项测试通过，后端 JAR SHA-256 `1d1bb9b2edc8cfde316da529c256c416f4acc7202e286a03aacce46f67822341`。同一前端产物。真实 MySQL 和完整浏览器套件未验收，无线上性能或发布结论。

#### 从远端重新组合，核对浏览器测试证据

- 从重建分支 `b06ba5d`、评分页草稿 `3d45db0` 和 [草稿 #5](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/pull/5) `387e647` 重现组合树 `249662a64ff821b7aa8281d08396318ddf4a445a`。JDK 17 干净构建 28 项全通过（JAR SHA-256 `23c172810a80c9e3dfbf40d0ef6c220ee503484a8a2338422a29812891c9d053`）；Node 24.24.0/npm 11.21.3 按前端锁文件安装，类型检查、构建及 5 项测试通过。210 个前端文件的散列与上次产物逐项相同（清单 SHA-256 `bf7cbc7fc4b812abbf514ac710c7f90212ceb2951ab9f164392608a7864c185f`）。
- 同一后端 JAR 和前端产物，以真实 Chromium 和隔离 Spring Boot/H2 正常登录，教师延长截止并退回，学生上传新附件和重交，教师在界面下载的文件逐字节一致，重新发布后学生看到 88 分和新评语。另独立 HTTP 验证师生正常登录、提交、附件、草稿、发分读回与目录；模型只用了本地假服务。
- 原脚本和仅等待一次重载的试验各只有 5/10；这些失败发生在不同的导航、元素、响应等待处，不能当成已定位的产品回归。确定的一处竞态是登录先切路由、后重载，旧测试有时在将被替换的页面点击。草稿 #5 `f338af03da3d5bccc4dc2b81a92002176e5dc9ec` 只动六个测试脚本：等实际文档重载、适度提高慢环境单步等待，不删断言、不改每用例 120 秒上限。单独串行运行，十项全部通过、退出码 0，覆盖成绩评语/趋势、课程、工作台、附件重试、通知、教师提交/档案、ZIP。测试专用组合树 `b2e81e0dcc6509664ea969bb5541e4ccde52d582` 的前端和后端源码树与上述组合一致。十项是浏览器加合成接口，不是全系统端到端或真实 MySQL 验收。重新从远端提取同一候选后独立串跑，9/10 通过，通知／聊天用例登录后在等待两条连接时只观察到一条并超时；首轮通过有效，但此用例仍不稳定，尚未判定是夹具还是产品问题。

- 通知夹具的诊断复现确认一处误报：旧文档关闭、当前文档打开时，旧断言会把退出前迟到的正常连接算作退出后重连。草稿 #5 `54e9896da9641e709b3eda2af7e51a5bd96fa5d0` 使通知用例等登录文档重载，并统计夹具确认为退出后的新请求；两路连接、正常关闭、重新登录及中断后的断言仍保留。单用例独立三次通过。此改动只涉及测试，组合树 `b1c2b4146f92ab1f3b886f7b21f0f7e03c3ba274` 的应用源码不变。最后独立串跑十项全部通过；仍不等同完整真实后端或上线验收。

#### 真实 MySQL 验收入口（已准备，尚未实跑）

- [完整候选 MySQL 验收脚本及说明](../scripts/engineering/full-candidate-mysql/README.md) 不使用历史旧包叠加。输入已经构建并固定 SHA-256 的完整 JAR，读取包内原生 DDL，在独立的本机 MySQL 8.4 空库加载合成课、作业、账号和模型目录。只接受本机 Docker 与预加载的固定镜像 ID，不拉镜像、不连接外部数据库、不继承生产／AI 凭据。就绪后核对普通师生登录、作业、附件字节、发分回读、发布均分及内库关联，也验证正常管理员读模型目录。
- 针对组合树 `b1c2b4146f92ab1f3b886f7b21f0f7e03c3ba274`，JDK 17 再次干净构建通过 28 项，JAR SHA-256 `724c9b92932999b38f2ce75966b4e7459d98d1ad2dd003e32e63f334716c6ddf`。验收入口的离线预检查识别 45 张表和完整重建类，并拒绝错散列；脚本保护单测 5 项通过。HTTP 与数据库读回断言另在隔离的 H2 文件库跑通。执行环境没有本机 Docker，原生 MySQL 未跑；H2、模拟 Docker 和预检查都不能解除上线 No-Go。

#### 真实 MySQL 暴露的空库初始化问题

- [首次原生验收](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49203530753) 已确认启动 MySQL 8.4.13 空库，但导入阶段失败。另一次诊断运行遇 Maven Central 429，未进入数据库步骤。加上仅报告 SQL 错误码和行号的诊断后，[复验](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49204098209) 记录了 MySQL 1064 / SQLSTATE 42000，输入第 776 行是工单表的 `ADD COLUMN IF NOT EXISTS`。
- 草稿 #5 的两个窄提交 `563964a`、`56d8d30` 移除一个独立的无效 `ON DELETE SET NULL`，和 MySQL 不接受的九条重复加列语句。逐字段比对九条子句与前面的建表定义（数据类型、默认值、可空性、注释均相同）；表定义、索引、现有外键动作不改。应用没有迁移现有库。新旧 JAR 逐条比较，只有打包内 `schema.sql` 的内容不同，源码组合树 `86f37099c02d5eaffe51aeaa39ff383c20d3c9e5`；本地 JDK 17 干净构建 28 项通过，JAR SHA-256 `9e4c39d614959cbaa62b27085c76ee1521099327ce06c5575d8a7d64a770ab27`。
- [最终原生 MySQL 验收](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49204406202) 成功。CI 重建确认同一组合树，28 项后端测试及 6 项验收脚本单测通过；运行的 JAR SHA-256 为 `cb5f410464d253cfc783d60bd85c15ab25d3cc328abe89a9c0339a76ff3849eb`。真实 MySQL 8.4.13 从空库成功加载 45 张表及合成账号。完整 JAR 通过师生正常登录、上传和下载逐字节一致、学生提交、教师发分、均分刷新和学生读回，也核对了数据库里的唯一提交、成绩和附件关联，以及合成管理员模型目录只读。没有使用线上数据、密钥或真实模型。这一项是 MySQL 新建库验证，仍不是完整上线、已有库迁移或真实备份回滚通过。

#### 同一候选的 MySQL 与附件冷备恢复

- [冷备恢复验收](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49204958834) 使用同一组合树 `86f37099c02d5eaffe51aeaa39ff383c20d3c9e5`，应用全部使用合成身份及数据。退出源应用后，保存临时 MySQL 逻辑备份和附件散列；恢复目标必须是 UUID 不同的独立空 MySQL 容器，并从备份重新创建附件目录。这次真 MySQL 8.4.13 跑通测试；CI 后端 28 项和验收脚本 8 项通过，固定 JAR SHA-256 `cb5f410464d253cfc783d60bd85c15ab25d3cc328abe89a9c0339a76ff3849eb`。关闭源应用和源容器后，在第二个空库恢复 45 张表，以同一 JAR 重新启动。正常师生登录、提交内容、已发的 88 分和评语、教师下载的附件字节均与原来一致；数据库里的提交、成绩与文件关联再次核对通过。
- 本步骤不对线上库执行备份、恢复或升级。相同候选版本读回不等于真实生产异版本回滚，线上发布仍为 No-Go。

### 2026-12-14 真实 MySQL 跨版本兼容演练

- [隔离 CI 记录](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49209940443) 在 MySQL 8.4.13 验证两个不同的后端：当前组合树 `86f37099c02d5eaffe51aeaa39ff383c20d3c9e5`（CI JAR SHA-256 `cb5f410464d253cfc783d60bd85c15ab25d3cc328abe89a9c0339a76ff3849eb`）；较早组合树 `758a590b4af52e866d5d5984793e2e6d5d171b9e`（`a56284a08e7d1151bd63579db79a7419fefc441357cd43154368c1de11073446`）。作业服务字节码不同；JDK 17 新版 28 项、旧版 18 项、验收脚本 9 项测试通过。
- 新版产生合成作业、成绩和附件，冷恢复到独立空库。先验同版恢复，再在同一恢复库上先启动旧版、再切回新版。两版均关闭自动 SQL 初始化、分别重新做正常师生登录；同一提交及成绩 ID、原提交正文、已发布的 88 分、评语、附件下载原字节与文件散列都匹配。没有测试旧版写入、迁移或真实生产回滚，发布仍为 No-Go。

### 2026-12-14 真实 MySQL 恢复后退回重交

- 同一组合候选在 [隔离 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49210365633) 再次通过冷恢复与跨版本读回。回到新版后，用正常教师账号退回原作业并设新的期限，合成学生换附件重交。教师读到新正文和新附件原字节，并在同一成绩 ID 上重新发布；学生读到 89 分和新评语。MySQL 确认仍是一条提交和一条成绩，提交次数为 2，新附件与原提交 ID 关联。
- 这是隔离真实后端的 HTTP 与数据库验证，不是浏览器或线上验收。生产数据、模型服务与部署未用。

### 2026-12-14 真实浏览器 × 原生 MySQL 教学验收

- [成功复跑](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49218316420) 使用 Chrome 158.0.8127.88、MySQL 8.4.13、组合树 `86f37099c02d5eaffe51aeaa39ff383c20d3c9e5`，JDK 17 JAR SHA-256 `cb5f410464d253cfc783d60bd85c15ab25d3cc328abe89a9c0339a76ff3849eb`，210 个 Vue 生产文件清单 SHA-256 `bf7cbc7fc4b812abbf514ac710c7f90212ceb2951ab9f164392608a7864c185f`（与本地一致）。临时代理只服务本地，真实 HTTP 请求转发至隔离 Spring，不模拟 API，不改 CORS。
- 师生正常在网页登录；教师选择新期限并退回，学生保留原附件再新增文件重交，教师看到新正文。单文件卡片下载与显示的原附件字节一致；网页导出的 ZIP 包含新正文与两份字节完全一致的附件。教师网页重新发布同一成绩；学生网页看到 89.0 分与精确评语。MySQL 确认是一条提交、一条成绩和正确的新附件关联，尝试次数为 2。单文件卡片并非全部附件列表。
- 这是一个完整教学场景，不是完整浏览器／角色矩阵或生产验收。生产数据、模型网关与部署未用。

### 2026-12-14 班级能力统计真实 MySQL 对照

- [原生 MySQL 8.4.13 基准](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49224936086) 使用旧组合树 `758a590b4af52e866d5d5984793e2e6d5d171b9e`，新版 `86f37099c02d5eaffe51aeaa39ff383c20d3c9e5`。同一个一次性库里有 200 名在读、1 名已完成选课的合成学生与 4,000 名无关学生，五个维度。旧、新 SQL 返回候选记录分别为 **20,805、800**（减少约 96.2%；不是扫描行数或生产流量）。
- 正常教师请求的整班、指定维度和空班响应数值一致，并独立核算了人数、分值和等级分布。数据库空分按原运行时映射为零；唯一原文差异是四个维度的最低分序列化成 `0` 或 `0.0`，均为同一 JSON 数值。规范化响应 SHA-256 `8c2b79956725d3b51a71b64db13398dff3e3b9c65a98819b0198ce44dcc1770c`。
- 同一运行器按旧、新、新、旧顺序重启比较；每轮预热 10 次，请求 30 次，合计每版 60 次串行真实 HTTP 计时。中位耗时 **103.31 → 23.95 ms**，P95 **115.09 → 35.50 ms**。两轮各有同方向结果。这是固定合成数据和环境的应用端到端耗时，非并发压测或线上承诺。没有产品代码变更，不影响发布 No-Go。

### 2026-12-14 真实 MySQL 课堂混合读写基准

- [最终 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49232922383) 使用同一完整组合候选 `86f37099c02d5eaffe51aeaa39ff383c20d3c9e5`、JAR SHA-256 `cb5f410464d253cfc783d60bd85c15ab25d3cc328abe89a9c0339a76ff3849eb`、MySQL 8.4.13 和包内默认 Hikari 上限 10。每波 100 个正常 HTTP 请求（20 个真实登录的合成学生产生 70 次已发布成绩读回，30 名不同合成学生各提交一次）。登录不计时；成绩读取核对身份、分数、评语与发布状态；每次提交核对原文和状态并对账数据库、课程作业人数及未产生意外成绩。
- 本次集中和错峰各两波：集中实际发送跨度 44.9–81.0 ms，错峰约 0.99 秒。查分 P95 389.1–681.9 ms vs 26.8–29.9 ms；提交 P95 418.7–691.0 ms vs 46.9–54.4 ms。错峰降低单请求等待，但在这次运行整批完成约 1.00 秒，比分别 0.44 和 0.70 秒的两次集中波次更慢。此前两次隔离实测也看到错峰单请求 P95 更低（[第一次](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49231937070)、[第二次](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49232253383)）。
- 独立的作业布局对照先预热一个混合波次，再交叉轮换测八波。仅将 30 个提交请求由同一作业改为五项作业各 6 个，同批 70 次查分、实际发车跨度和最大在途请求接近。两组单波提交 P95：同一作业 402.9–508.8 ms，五项 351.1–489.6 ms，范围重叠，尚不能判定收益稳定或归因于数据库行锁。没有实测连接等待／锁等待，故不调连接池或改作业计数。
- 最终 CI 两套实验共成功处理 1,300 个正常请求（其中 100 个预热），核对 390 条唯一首次提交，原有已发成绩未改。该结果不代表生产 SLA、持续 100 RPS 或真实线上压测。不访问生产或火山，不改变 No-Go。

### 2026-12-14 混合读写的借连接与行锁等待

- [原生 MySQL 性能观测](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49240044889) 复用固定组合树 `86f37099c02d5eaffe51aeaa39ff383c20d3c9e5`、JAR `cb5f410464d253cfc783d60bd85c15ab25d3cc328abe89a9c0339a76ff3849eb` 和 MySQL 8.4.13。只记录 Web 线程在 Hikari `ConcurrentBag.borrow` 堆栈中的 JFR park（至少 1ms），并在每个负载波次前后读取该一次性容器的 InnoDB 全局行锁等待次数/累计时间；原始 JVM 记录不会上传。不把 park 次数当成请求数，也不把两类等待简单相加。
- 默认池上限 10，100 个正常查分/首次交作业的各两轮中：集中发送每波有 421–436 个借连接 park、20–24 次 InnoDB 行锁等待；约一秒内错峰发出，两轮均没有记录到达到 1ms 的借连接 park，原生行锁等待为零。独立预热后的布局对照，把 30 次提交从同一项分到五项，行锁等待从每波 17–19 次降到 0–3 次，借连接 park 仍有每波约 400 个且提交 P95 重叠。两种等待同时出现，不能把全部尾延迟归给某一种。
- 此次所有 1,300 个 HTTP 结果与 390 条首次提交的持久数据均按预期。指标只反映测试期间、该独立实例和本地请求，没有验证生产容量，不能据此改线上配置。

- [上限 10→16](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49240607759) 与 [反序 16→10](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49241181991)：同一 JAR 和合成数据形状，临时命令行覆盖，使用两套新建数据库且各自丢弃首波预热；两次分别完成 1,800 个正常请求（含两次预热），各 540 条首次提交正确落库。原生实例最大同时连接数 11 vs 17（含观察连接）。在同一作业集中交作业时，每波借连接 park 次数区间由 386–430 降至 327–350，**但每波累计行锁等待由 77–222 ms 升至 392–1,151 ms**。正序比较的波次提交 P95 中值约 319→320 ms，反序约 404→394 ms，未测出稳定的实质性端到端收益。**不提高默认池上限**；如再优化，先分解事务内的作业计数和附件关联耗时，再验证任何锁顺序调整。
- 方法参考 [JDK 17 Flight Recorder](https://docs.oracle.com/en/java/javase/17/jfapi/flight-recorder-configurations.html) 和 [MySQL 8.4 原生状态计数](https://dev.mysql.com/doc/refman/8.4/en/server-status-variables.html)。

### 2026-12-14 取消课节完成后的课程进度一致性

- [真实 MySQL 8.4.13 前后对照](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49250188326)：旧组合树 `86f37099c02d5eaffe51aeaa39ff383c20d3c9e5` 在两节课里取消一节完成后，课程详情接口 50%，课程卡片数据接口仍为 100%；数据库课节进度已为 0，但完成标志和时间保留。普通选课、退课、两个教师查看各自课程的名单均通过。
- #5 的 `6f6982d1f7fab06a2830ab3f71e767ab4a394103` 只把显式取消动作接到独立服务入口，在原有事务流程里同时保存进度 0、完成 false、完成时间空。普通播放进度写入仍沿用原规则，不变更课程权重、作业提交状态、评分、权限或数据库结构。固定组合树 `88a83e91e8631f217e3374cf122fc6cef16abc1d`、JAR SHA-256 `b8b5e6f6d74de495d6e8eb2f9816007031c549ee728f7172f38065bc9890809b`；31 项 Java 测试通过。
- 修复后详情与卡片数据接口同时回到 50%；重复取消不改变结果，再次完成均回 100%。原有绑定作业的提交 ID 保持，已提交作业按原规则仍计进度。两名合成学生和两名教师的普通流程、未涉及课程的进度，以及既有隔离作业上传/发分/查分验收均通过。这是接口和数据库验证，不是网页交互、完整角色矩阵或生产批准。

### 2026-12-14 最新进度修复候选真实浏览器与 MySQL 复验

- [成功 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49260861655) 在最新组合树 `88a83e91e8631f217e3374cf122fc6cef16abc1d`、JAR `b8b5e6f6d74de495d6e8eb2f9816007031c549ee728f7172f38065bc9890809b` 验证 MySQL 8.4.13，JDK 17 的 31 项测试、验收脚本 11 项保护检查。Chrome 158.0.8127.88 跑的生产前端清单 SHA-256 仍为 `bf7cbc7fc4b812abbf514ac710c7f90212ceb2951ab9f164392608a7864c185f`，未改前端包。
- 最新版本生成合成数据，从冷备份恢复到独立空实例，以早期组合树 `758a590b4af52e866d5d5984793e2e6d5d171b9e` 和当前版本分别读取，提交、成绩、评语和附件字节均保留。Chrome 重新验证退回、重交、双附件 ZIP、发分与学生 89.0 分和评语。这只验证获准的隔离恢复与正常角色读取，不验证真实回滚或线上发布。
- Chrome 学生通过真实课程商店选入和退出合成课程；用已登录的同一学生身份通过普通课节 API 完成两节、取消其中一节，再刷新真实 Vue 卡片，确认 0%→100%→50%。取消由 API 触发，当前 Vue 没有用该动作直接操作的验收；网页点击的是选课、退课。退出后卡片消失，MySQL 同时对账零个有效选课、人数为零以及已清空的课节标记。
- 混合负载、连接池和浏览器早期证据仍保留各自原候选 SHA。此次没有跑所有页面、完整授权矩阵、真实网关或生产流量，不改 No-Go。

### 接续队列与上线门槛

| 优先级／状态 | 接续 | 证据与完成条件 |
| --- | --- | --- |
| P0／候选构建及空库验证通过 | **验证完整可构建候选。** 原件不可用后，依用户授权重建；同一组合候选已用 JDK 17 打包并通过隔离真实 MySQL 空库教学流程。 | 当前候选同一 Git SHA、固定工具链、从干净签出安装、打包、启动；只用隔离依赖。发布产物和构建结果可追溯。恢复基线仍只用于局部验证。 |
| P0／进行中 | **数据正确性与角色授权分开验收。** 先覆盖提交、附件、成绩、报告和导出的数据边界；把权限、隐私与数据保留逐项列清。 | 合成账号和真实 Spring Security 路径检验期望的正常角色行为；覆盖保存/退回/发布/回读、合法重试和历史记录口径。测试身份注入不是鉴权验证；未经证实不得称历史数据已错或已补。问题私下脱敏记录，公开草稿只留可公开证据。 |
| P1／局部已验 | **附件完整流程及资源基线。** 正常网页路径先上传，后提交引用；再由合成教师读取或导出。 | 临时存储和同款 MySQL，固定 256 KiB/1 MiB、4/8 个工作线程，记录分阶段 P95、实际并发、吞吐、堆/GC，核对关联、计数和文件散列/ZIP。补普通中断或失败后重试，不改生产文件大小限制；仅在同环境可重现瓶颈后做改动。 |
| P1／待验 | **从单峰值到课堂工作负载和失败恢复。** 数据边界通过后，测登录、课程列表、能力报告；AI、SSE/通知用确定性 mock 单测长任务、取消和重连。 | 记录 Git SHA、合成数据、负载节奏、P50/P95/P99、失败率、在途及 DB/JVM 指标。200 人为试点验证场景，不是预先承诺的 SLA；待负责人确认硬阈值。零漏写、零错误成功响应。如有错误先停升档。 |
| P1／隔离回退读回通过 | **可回退的发布与运维。** 保留已验证的只读类型检查；区分 ESLint 存量与新增后再评估门槛。补真实候选构建与验收、依赖与许可清单；隔离验证备份恢复、监控、日志脱敏和回滚。 | 生成基准与候选产物；用临时数据库及附件目录备份/恢复，逐项核验关键表行数、提交与级联关系、附件散列、可登录读回、实际恢复时间及回退版本兼容性。故障期间不允许误报成功；日志和指标不能包含学生正文或敏感配置。只演练，不执行生产操作。 |
| P2／随后 | **按影响拆重组件和职责。** 先合并已有证据，不以行数排序；优先移除不必要请求/渲染、重叠职责和资源未清理。 | 改前后同入口功能、契约和视觉回归；依赖不盲升，记录弃用/维护、许可、锁文件和可逆方案。 |
| 冻结／需另授权 | **模型供应商、正式 AI 配置、评分、产品权限/设置、生产数据和部署。** | 离线测试只能使用确定性合成结果。新模型比较另开明示范围和审批；历史成绩禁止自动重评。三份草稿以外不再堆新主题。 |

**Go / No-Go：** 目前 **No-Go**。主分支仍缺三份原始源码；独立重建候选已可打包并用 H2 启动。已覆盖隔离教学、H2 备份回退、目录与模拟语音；测试脚本修正后十项模拟 API 浏览器冒烟通过，非线上通知／聊天验收；空库真实 MySQL 正常教学链、隔离冷恢复、两版读回和一个真实浏览器教学闭环已通过；生产录音配置、真实网关、完整真实后端浏览器回归、同一正式候选的完整角色矩阵、生产备份恢复和异版本回滚仍未验收。只有上述 P0 和必需 P1 的证据在同一正式候选上齐备、未决数据/权限风险处理完，才提交负责人决定是否试点；不自动合并或发布。若要保留历史教学数据，先在合成或另获授权的脱敏副本只读对账，再另批任何更改。

## 审批与停止条件

不直推 main，不自动合并、发布或迁移数据库；不更改评分、业务权限、用户设置和产品流程。公开分支不放真实学生数据、密钥、未脱敏日志或未修复风险的可利用细节。每批改动由执行者先自审实际差异与验证结果，发现问题就在原分支修正并复测。发布后核对远程提交和草稿状态；常规自审不等待负责人逐个发起。独立待审主题不超过三个。仅剩需批准的调整、已完成上线准备、或负责人叫停时，暂停实现，不为保持活跃而制造改动。
