# 完整候选 MySQL 验收（仅临时合成环境）

用**已打包的完整重建 JAR**和其内建的原生 `schema.sql`，而不是历史恢复 JAR 的局部源码叠加。脚本不改产品、DDL 或配置，不访问生产库，不发真实 AI 请求。不要把 H2 或离线预检查记作真实 MySQL 通过。

## 1. 先校验候选包

从指定三个草稿的固定提交重建候选，并用 JDK 17 干净构建。先在构建出处记录组合 Git 树和 JAR SHA-256。下面的 SHA 是那个独立记录值；不要为了让不同包通过而改预期值。

```sh
python3 scripts/engineering/full-candidate-mysql/check.py /path/to/candidate.jar \
  --expected-sha256 '<build SHA-256>'
```

默认只检查散列、重建类、MySQL 驱动及包内原生 DDL，不访问 Docker、JDBC 或 HTTP。

## 2. 在获准的本地 MySQL 运行时验收

需要 Python 3、JDK 17、本机标准 Unix socket 上的 Docker，以及**已经加载且可信**的 MySQL 8.4 镜像。使用已验证镜像的完整本地 `sha256:...` ID：

```sh
python3 scripts/engineering/full-candidate-mysql/check.py /path/to/candidate.jar \
  --expected-sha256 '<build SHA-256>' \
  --mysql-image 'sha256:<local image ID>' \
  --java /path/to/jdk17/bin/java
```

脚本不拉镜像、不用远程 Docker context、不接受外部数据库地址。它创建并标记一个随机命名的容器，只发布本机回环端口，确认确实是 MySQL 8.4 且应用库为空，才用临时普通账号加载 JAR 原生 DDL 和合成种子。即使 DDL 使用产品默认 schema 名，实际目标也是新容器。应用和文件存储在临时目录，AI 和邮件指向禁用的本地端口。只清理带本次唯一标记的容器及其临时卷。运行账户需要既有本地 Docker 授权，遇到环境拒绝应停止，不改权限。

验证范围：正常学生、教师与管理员登录；合成作业提交；教师下载同一附件；草稿不算入已发布均分，发分后学生读回原分数和评语；按师生和使用场景读取模型目录；数据库内的提交、成绩及附件关联与 HTTP 结果一致。只在看到 `PASS complete candidate on disposable MySQL` 且退出码为 0 时记这一层验证通过。保留组合树、JAR SHA、镜像 ID、MySQL 版本及结果；账号、令牌、真实数据不写报告。它不覆盖生产网关、完整授权矩阵、真实流量或备份回滚，也不是部署批准。

```sh
python3 -m unittest discover -s scripts/engineering/full-candidate-mysql -p 'test_*.py' -v
```

上面的单测只验证脚本保护条件和模拟 Docker 交互，不是 MySQL 实跑。

可在同一条原生 MySQL 命令末尾加 `--verify-restore`。它先退出合成应用，保存 MySQL 逻辑备份和附件散列，关闭第一台临时容器，再在第二台空白容器（服务器 UUID 必须不同）恢复。附件从备份复制回旧路径，不能继续使用原文件夹。恢复后重新启动同一 JAR，用正常师生身份验证作业、成绩、评语和附件原字节。所有备份只存在本次临时目录；此步骤不执行已有库升级、异版本回滚或生产操作。

在 `--verify-restore` 之外，可同时传入 `--rollback-jar /path/to/earlier.jar` 和 `--rollback-sha256 '<earlier build SHA-256>'`。两个 JAR 都要通过包完整性检查，且作业服务的编译后代码须不同。先照常恢复隔离快照，再依次启动旧版和新版；两次都关闭自动 SQL 初始化并使用同一恢复库与附件，不导入旧版 DDL。每次正常登录后校验提交、成绩、评语和附件，停机后核对附件散列。它只验证此对候选和这些业务数据的兼容性，不验证线上回滚、旧版写入或数据库迁移。

还可传入 `--verify-revision`（需要 `--verify-restore`）。在恢复及任何跨版本读回之后，仅在当前版本正常登录、退回作业、换附件重交并重新发布成绩。核对 MySQL 内唯一提交和成绩、新附件关联及提交次数。它不是浏览器端验收。

可用 `--browser-dist`、`--browser-chrome`、`--browser-driver` 一起替代 `--verify-revision`，仍需要 `--verify-restore`。分别给出生产前端 dist、已安装且启用沙箱的 Chrome、用该目录锁文件安装的 playwright-core。测试服务仅绑定回环地址，保留真实同源 Host；生产 Vue 前端的 API 请求直达隔离应用，外部页面资源被拦截。此流程检查浏览器正常师生操作、原卡片下载、新旧附件 ZIP、学生读分以及真实数据库对应关系，不测线上。

班级能力统计的 `compare_class_stats.py` 是独立基准：需传入两份完整 JAR 及其 SHA-256、本地可信 MySQL 镜像 ID、JDK 17。它在独立空库导入新版 DDL 和合成数据，用两版正常教师登录，在同一库对照已预热的串行请求与实际结果。它不覆盖并发流量、超过 1,000 名学生的后备路径或生产数据库。

`mixed_classroom.py` 是固定完整候选的混合读写验证。传入 JDK 17、完整 JAR 与其 SHA-256、已安装的可信 MySQL 镜像 ID；只对脚本自己的全新回环容器执行。默认四波各 100 个请求，比对集中发车和 10ms 错峰；`--compare-layout` 则在独立一次性库预热一波，再用八波比较同一作业和五项作业的写入布局。每波必须通过 HTTP 响应和持久记录核验。读的是已发布的合成成绩，写的是无附件的首次作业。波次不是长时间持续流量，指标不用于承诺生产容量。

`mixed_classroom.py --profile-waits` 在上述同一回环测试中启用 JDK 17 JFR（HTTP 线程的 Hikari 借连接堆栈，park 至少 1ms），同时读取目标容器专属实例每波前后的 InnoDB 全局行锁计数。只有合计会写到日志，不上传原始记录。这不是逐请求分摊或数据库查询响应时间。仅在此选项和 `--compare-layout` 同时开启时，`--test-pool-size` 才允许临时选择 10 或 16 作为试验上限；它不会写回产品配置，严禁用在生产环境。

`course_progress.py` 使用同样的全新隔离 MySQL 保护，覆盖正常选课、两门课各自教师名单、手动课节完成/取消/再次完成、普通退课及保留绑定作业提交贡献。需传入完整已验证 JAR 与 SHA-256、Java 17 路径、可信本地 MySQL 镜像 ID。`--baseline-witness` 只用于固定旧版本确认已知差异，不视为新版本验收通过。

`--browser-course-progress` 需完整浏览器参数和恢复选项。在还原后的独立数据库再加入合成课程；当前浏览器流程会通过课程商店选课、由正常身份调用手动进度接口、验证真实卡片更新、浏览器退课和数据库状态。它不声称当前前端提供取消完成按钮，也不指向真实课程或外部网络。

`--verify-lesson-materials` 需启用原生 MySQL 和冷恢复。在备份前，用正常教师账号把一份 PDF 和一份 TXT 上传至自己的合成课程，再关联到课时；已选课的合成学生通过正常登录读取清单，逐字节核对 PDF 预览和 TXT 下载。数据库同时对账两个文件 ID、所属课程、上传教师与课时关联。独立库恢复后，旧版读回和新版重启都重复这些断言。启用浏览器参数时，另查真实课时页面的 PDF iframe 收到 inline PDF，以及点击 TXT 下载取得完整文件；浏览器不测试 PDF 工具栏的渲染和打印，也没有用浏览器执行教师上传。

**2026-12-14 验收：** [CI 第二次尝试通过](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49272418108/attempts/2)，job `151595309190`；测试树 `1e9f78c6ece098ac72c7e35c33775d1ef0147b8f`，未修改产品代码。组合树 `88a83e91e8631f217e3374cf122fc6cef16abc1d`，JAR SHA-256 `b8b5e6f6d74de495d6e8eb2f9816007031c549ee728f7172f38065bc9890809b`，MySQL 8.4.13、Chrome 158.0.8127.88。31 项 JDK 17 单测、11 项脚本保护检查，以及隔离教学、课时材料、恢复与跨版本读回全部通过。只验证合成账号和正常已选课读取，不把它记为完整角色授权、真实数据恢复或生产发布验收。

`--verify-course-report` 在同一浏览器恢复场景加验教师课程表现 CSV。教师正常登录后，通过 HTTP 读取自己课程的分页列表和真实 CSV 下载响应；用原生 MySQL 已发布成绩对账学生 ID 和均分，并核对 CSV 的五个维度分数/评级与列表一致。验证带逗号、双引号的合成中文姓名可以正确解析，搜索命中和零结果均正确。首次发布 88 分、真实浏览器退回重交后重新发 89 分，两次均通过；没有在浏览器里点击 CSV 按钮，也没有验证未发布成绩的导出行为。

**2026-12-14 成绩报表验收：** [CI 49280711206](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49280711206)，job `151622495584`，测试树 `308f4bf0faef805ee5e1b120e350b6ba319cb6ea`。仍为同一组合树 `88a83e91e8631f217e3374cf122fc6cef16abc1d`、隔离 MySQL 8.4.13；仅加验收，不变更成绩或报表规则，不涉及生产数据或发布批准。

### 200 人课程报表查询基线

[原生 MySQL 基准通过](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49294029818)，job `151668567899`，测试树 `af321fca0e3beb36246009efe2089d4c99203e10`。固定候选 `88a83e91e8631f217e3374cf122fc6cef16abc1d`、隔离 MySQL 8.4.13，用 200 个选课学生、200 条已发布成绩和 800 条课时进度对账真实教师列表与 CSV。分页 20 人、导出 200 人或搜索后仅导出 1 人，每次原生 `Com_select` 增量均为 **2,212**；分页和搜索在当前实现中没有减少前置计算。默认执行器且不打开语句日志，预热三次后各取八次：成功轮分页中位 806 ms、全量 CSV 771 ms。此前同候选两次探索轮的延迟更短，不能作为线上 SLA 或将微小差异归因于某个改动。

`report_scale.py` 用独立临时参数启用 SIMPLE 作诊断（默认 REUSE 的 `Preparing` 数不能代表查询执行数），保持相同合成数据和业务返回：SESSION 下每请求实际准备课时总数查询 1 次、完成率查询 200 次；STATEMENT 对照为 200 次、400 次，总 `Com_select` 上升至 4,006。两种诊断模式结果一致。默认配置已经合并相同参数的重复查询，不把删除重复 Java 调用算成数据库提速。不改变默认缓存，下一步测批量取各学生数据，保留分页、筛选、五维口径与报表字段。

### 最近提交时间批量读取

[原生 MySQL 对照通过](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49304409954)，job `151704919447`。#5 `0c1bd431e288eb3e0e2e96bf27a2635ed60f3299` 汇总这次报表既有的课程作业 ID，分组读取每个学生最新的非空提交时间，不读提交正文。分别对学生、作业 ID 按 500 分批；仍计入旧逻辑读取的退回及有时间的旧草稿，仍排除其他课程与已删除作业；学习及选课访问时间的比较未改。

在 200 人、MySQL 8.4.13、同一合成数据和正常任课身份下，前后交错运行两版，对账最近活动排序的分页、全量 CSV、按学生筛选的 CSV，三者返回完全一致，原生 `Com_select` 均由 **2,212 降至 2,013**（减少 199，约 9.0%）。覆盖同一学生多项作业、其他课程/已删作业、没有提交时间而退回选课访问时间、有时间的旧草稿。此组 200 人试验没有覆盖超过 500 ID 边界或在线并发写入。分页耗时未显示稳定改善，不把小样本的 CSV 时间差用于生产估计。

[同一完整组合候选复验](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49305197295) job `151707666051`：组合树 `b03f360f071ea0fd7fe410a9c794cc3247d1fc5c`，JAR SHA-256 `9190772d7891b60e3b52122e60e3957b73d86b4d2caa7f5c802d0bf0f0802e36`，与对照候选 JAR 相同。31 项 Java 测试，原生 MySQL 教学闭环、冷恢复和回退读回、Chrome 作业与课程、教材预览下载、首次发分及重交后 CSV 对账均通过。仍然不是完整授权矩阵或生产验收。

[501 名学生 × 501 项有效作业的边界回归](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49316284406)，job `151747065097`，测试树 `2991e1c9e6b85109a7c2a6e5fbdae322a00ce169`。独立 MySQL 8.4.13 使用同一候选 JAR；经正常任课教师登录，两版分页、最近活动排序及完整 CSV 一致。覆盖学生和作业两侧都跨分批边界、跨批取最大时间、非空旧草稿和退回状态、空提交时间、跨课程与软删除作业；无学生或无作业时返回保持一致。分页与导出的原生 SELECT 均为 **5,523→5,026**；空班 **6→6**，无作业但有两名学生 **34→32**。仅为隔离合成数据验证。

### 课程报表的课时活动批量读取

[真实任课教师对照 CI 通过](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49317315360)，job `151750750249`，测试树 `b4dbc4a06b0b163df21024855744073aefbbbfb7`。#5 `e06641986c849edb01577347a478acfc094feba2` 只对已选中的学生按课时活动原字段聚合“完成课时数／最近学习时间”，不回传笔记正文，不改变课程完成率、周学习时长、雷达或权限。保留 JDBC 的旧布尔转换、空进度和空时间回退、状态为已删的历史行，以及报表课时计数与绑定作业贡献的区别。

在同一隔离 MySQL 8.4.13 的 200 人合成课中，教师分页、完整 CSV、按学生筛选 CSV 的结果逐项一致，各比上一候选少 199 次 SELECT（**2,013→1,814**）。前一轮 200 人形状原始实现 2,212 次；本次夹具另覆盖了旧布尔值、空时间、时间来源优先级和口径差异。单元测试及对照不等同生产表现，尚无延迟或并发结论。

[完整候选通过](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49317905439/attempts/2)，job `151754920481`；首次 CI 因 Maven Central HTTP 429 未进入测试，第二次同源重跑成功。测试树 `e8925a6aa6532308ff045cf2273751cbc46db508`，组合树 `0946acc3a4a7b9d751b8110d94f86b62259521e3`，JAR SHA-256 `297b6a1d1e0af95c3a639b401c3cf0a90e3d9f4053c99b2252bc70d3632a59e2` 与 MySQL 对照候选相同。32 项 Java 测试、11 项脚本保护检查、隔离 MySQL 8.4.13 冷恢复及跨版本读回、Chrome 158 作业/附件/课程/材料、成绩 88→89 与报表对账通过。此结果不是生产授权或上线批准。

[课时活动 501 人边界通过](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49329788332)，job `151795470351`，测试树 `aa03d0275ffcfeaf3b0735a8e2f5a935043dbaf9`；同一候选 JAR `297b6a1d1e0af95c3a639b401c3cf0a90e3d9f4053c99b2252bc70d3632a59e2`。在 501 名学生、501 项作业的隔离课堂，课时活动聚合前后的分页、完整 CSV 和筛选 CSV 逐项一致，数据库 SELECT 均由 **5,026 降到 4,527**。覆盖学生分批两侧、同一学生正负与空标记、课时与作业时间优先级、其他课程排除、空班及无作业的班。空班 6→6，无作业班 32→31；未比较生产延迟。

### 近七天观看时长批量读取

[501 人教师报表对照通过](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49330638357)，job `151798512824`，测试树 `d2d18a0916fd0efa21ae0b4e767f88a47e892a05`。#5 `1f978f12d1601b785a173724dbe959d5ef39f460` 将原有逐学生近七天观看时长查询改成限制在当前名单、每批最多 500 人的聚合；仍按数据库时间与 `updated_at` 计算近七天，并统计学生的所有课程，不改变秒数阈值、显示的整分钟、空值回退、课程/评分或权限口径。

实际 MySQL 8.4.13 中分页、完整 CSV 与筛选 CSV 逐项一致，原生 SELECT 都从 **4,527 降至 4,028**；空班 6→6，无作业班 31→30。检验跨课程累加、两侧七天边界、活动阈值、空值及空数据和第 501 人。候选 JAR SHA-256 `035cfcaf60f27e70b057fa7ff67c6533dba3d537e81904dc80259a8af0d2edc4`；未测试生产流量或页面延迟。

[完整候选通过](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49331272447)，job `151800796077`，测试树 `30df9c1c3ecdd56328425cffc0616532baec8bfa`。组合树 `6be897f9a0a539b982bd13af58401725e7d39411` 与 MySQL 对照的候选 JAR SHA-256 `035cfcaf60f27e70b057fa7ff67c6533dba3d537e81904dc80259a8af0d2edc4` 一致；32 项 Java 测试、11 项脚本保护检查、隔离 MySQL 8.4.13 冷恢复与前后版本读回，以及 Chrome 158 师生作业、课时材料、课程与成绩 88→89 对账通过。生产尚未验收或上线。

### 教师课程报告数据库开销与完成率批量读取

[原生查询归因通过](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49343009353)，job `151843188529`。在上一轮组合树 `6be897f9a0a539b982bd13af58401725e7d39411`，用两组独立合成数据（501 人边界班和 200 人已评分班），以正常任课身份重复请求列表和 CSV。MySQL 8.4.13 的 Performance Schema 覆盖每次请求 **4,027/4,028**、**1,614/1,615** 个全局 SELECT；各一次未归到应用 schema 的语句不分摊。两组分页旧完成率分别执行 501、200 次，三次有预热样本的数据库累计计时中位数 97.64、45.63 ms，属数据库开销而非页面响应时间。选课最后访问时间也分别查询 501、200 次；雷达回退中有多项逐学生读取，此轮不改变其规则。

[501 人批量完成率对照通过](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49343009468)，job `151843190113`，测试树 `50bd224e9b565fbc2e32a1303a8ceb7de34bab9a`。#5 `b7a9727a57f6cd9a19e2e6108f53c41f6e72c58e` 按已选中名单每批最多 500 人读取课程完成率。批量和单人 SQL 共享原公式，按进度行实际关联的课时课程计入分母，保留软删除课时历史数据、空进度归零、整数截断、旧标记的原始 `completed=1` 判断，以及绑定作业已提交或已评分贡献。它不等同于按进度行自身课程字段统计的“完成课时数”。正常教师分页、全量 CSV、筛选 CSV 逐项相同，原生 SELECT 各为 **4,028→3,529**；空班 **6→6**，无作业班 **30→29**。不与不同夹具的历史查询数直接相减，不推断生产页面加速或并发容量。

[完整候选复验通过](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49343655502)，job `151845471521`，测试树 `54f21ba06ace103f35db85790d52ac0cc482f85e`。组合树 `44ec629af325aefe724c357aa4a89594f127a356`，与对照同一 JAR SHA-256 `4636668711bc49611f51cc3697f71872bc9aa1dff54579336e2121d42c0549ea`。32 项 Java 测试、11 项脚本保护检查、隔离 MySQL 8.4.13 冷恢复、旧版读回及新版重启，Chrome 158 师生作业、课程、备份前后教材和成绩 88→89 CSV 对账均通过。未改数据库结构、评分、权限、模型接入或生产配置，未上线。

### 课程报表的选课访问时间批量读取

[501 人任课报告对照通过](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49355117661)，job `151886698657`，测试树 `15c6219dde899a2a6e714aa61f9f232e40401ef3`。#5 `7b060d7d7648a196440c9a1f67755095d13cbb98` 从原本逐个查选课整行及三个关联表，改为读取当前课程且当前名单的最近访问时间，每批最多 500 人。原生 DDL 的 `uk_student_course` 保证单课程学生选课行唯一。保留已完成选课、其他课程隔离、已退课不进名单、空时间回退，以及和最近课时/提交时间取最大；授权、数据结构、状态规则均未改。

MySQL 8.4.13 下，列表、完整 CSV、按学生筛选的 CSV 逐项相同，原生 SELECT 各由 **3,529 降至 3,030**；空班 **6→6**，无作业班 **29→28**。覆盖第 501 名学生和数据库时间秒数、访问晚于提交、课时或提交晚于访问等情况。不将查询数差异换算成页面时延或生产容量。

[相同数据的累计对照通过](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49355695726)，job `151888782946`，测试树 `db8b6a1ccce9be113411fd6de9c7a13d222f44d2`。早期组合树 `88a83e91e8631f217e3374cf122fc6cef16abc1d`（JAR `b8b5e6f6d74de495d6e8eb2f9816007031c549ee728f7172f38065bc9890809b`）与候选 `0264224c07e235404f93cb172831ce3e9efbdce1`（JAR `949fe259f744d867a4d69db8a0b37722a119311b0d8a37ebd88288d51114d3dc`）分别在同一份数据上对照。501 人边界夹具的分页、全量 CSV、筛选 CSV 各为 **5,523→3,030**，空班 6→6，无作业班 34→28。200 人已发布成绩、800 条课时进度的独立夹具三种请求为 **2,212→1,217**；两组的完整结果均相同，查询数减少约 **45%**。两组分别按旧→新和新→旧顺序复测，预热后计数；不把查询数当成端到端提速、生产吞吐或授权证据。

[完整教学与恢复复验通过（第 2 次）](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49355695623/attempts/2)，job `151890233013`，同一测试树 `db8b6a1ccce9be113411fd6de9c7a13d222f44d2`。首次因 Maven Central 未能解析已经在其他构建使用的父 POM，未进入测试；未换源，普通重跑通过。组合树 `0264224c07e235404f93cb172831ce3e9efbdce1`、JAR `949fe259f744d867a4d69db8a0b37722a119311b0d8a37ebd88288d51114d3dc` 与报表对照一致；32 项 Java 测试、11 项脚本保护检查、Chrome 师生业务、隔离 MySQL 8.4.13 冷恢复和旧版读回、新版重启、材料及评分 88→89 对账均通过。主分支和生产环境未改，仍未上线。

### 课程报表的备用均分批量读取

[原生混合成绩对照通过](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49367673906)，job `151931695319`，测试树 `ce57ed71c646ae306c4038deb9bfccf5552293fd`。#5 `a9c084f550d448c7d14ba6fffa817bf057b75c28` 用已选中的学生及当前作业 ID 各按 500 分批，从成绩表读取非空分数总和和匹配行数，不回传评语、评级或历史成绩详情。历史规则中的未删除草稿、退回和已发布成绩均可进入备用均分；兼容旧环境中空分计入分母，分批结果先合并再按两位小数四舍五入；正常雷达学业成绩仍优先。不改变写入、评分、权限或课程报表字段。

501 人混合成绩夹具下，原生 SELECT 在列表、全量 CSV、按学生筛选 CSV 均为 **3,030→2,533**，结果逐项一致；空班 **6→6**，无作业 **28→26**。覆盖作业与学生两侧跨批、软删除成绩及其他课程作业；本地 MyBatis 和服务测试另对账旧空分、跨批合并和雷达覆盖。不把请求查询数当生产延迟。

[同一夹具累计查询数复测通过](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49368217967)，job `151933618735`，测试树 `13dd2add3a70b207526b1642f383bb0513f9c491`。同一早期组合树 `88a83e91e8631f217e3374cf122fc6cef16abc1d` 对照最新组合树 `ca5d69b2f35cf000a70493f80d5d48b23ecd914c`（JAR `cdbcf3837b00280354d49e420808c413255c15635dc5951c3bd6c10ff533c36d`），501 人 **5,523→2,533**，200 人已发分 **2,212→1,018**，均约少 **54%** 查询。两组的分页、完整 CSV、筛选 CSV 全部相同。未测生产响应时间、生产容量或真实数据。

[完整教学与恢复验收](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49368218068)，job `151933619590`。组合树与报表对照相同，JAR `cdbcf3837b00280354d49e420808c413255c15635dc5951c3bd6c10ff533c36d`；34 项 Java 测试、11 项脚本保护、隔离 MySQL 8.4.13 冷恢复、旧版读回和新版重启，以及 Chrome 教学、教材和成绩 88→89 对账均通过。仅为合成数据，未上线。

### 固定候选的报表 HTTP 请求耗时

[分块对照 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49380439611)。旧树 `88a83e91e8631f217e3374cf122fc6cef16abc1d`（JAR `b8b5e6f6d74de495d6e8eb2f9816007031c549ee728f7172f38065bc9890809b`）与新树 `ca5d69b2f35cf000a70493f80d5d48b23ecd914c`（JAR `cdbcf3837b00280354d49e420808c413255c15635dc5951c3bd6c10ff533c36d`）同机同库对照。每组在隔离 MySQL 8.4.13 保留同一合成夹具，只轮换应用版本，正常任课教师登录后串行调用回环 HTTP。每个 JVM 块先预热六次，每条路径再记录十次；每版每路径 20 个样本。耗时包括读取和解析整个响应，不含登录，不测浏览器渲染、外部网络、并发或生产容量；描述性 P95 仅供复盘，不作为指标承诺。分页、完整 CSV 和不计时的筛选 CSV 结果核对一致。

| 固定夹具 | HTTP 路径 | 中位数（旧 → 新） | 描述性 P95（旧 → 新） |
| --- | --- | --- | --- |
| 200 名学生、已发布成绩（job `151977329209`，新旧旧新） | 分页 20 人 | 726.8 → 365.5 ms | 742.0 → 383.8 ms |
| 同上 | 全量 CSV | 732.1 → 365.8 ms | 755.4 → 378.9 ms |
| 501 名学生、边界作业夹具（job `151977329892`，旧新新旧） | 分页 20 人 | 1,349.6 → 692.1 ms | 1,371.1 → 715.5 ms |
| 同上 | 全量 CSV | 1,351.2 → 696.5 ms | 1,372.8 → 720.3 ms |

四项的两组相邻、反向顺序配对均较快，合并中位数降低 **48.5%–50.0%**。不同规模各自同宿主机比较，不横向用绝对耗时推断容量。只有测试与文档变更：应用候选、数据库生产配置、主分支及发布状态均未改。

### 教师报表界面翻页及实际下载（2026-12-15 香港时间）

[完整候选 CI 49394220987](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49394220987)，job `152026320698`，测试树 `ad55bd705f410da73c9bb6ac3df8ab00e4337721`；组合树仍为 `ca5d69b2f35cf000a70493f80d5d48b23ecd914c`，JAR SHA-256 `cdbcf3837b00280354d49e420808c413255c15635dc5951c3bd6c10ff533c36d`。34 项 Java 单测、11 项脚本守卫、原生 MySQL 8.4.13、Chrome 158.0.8127.88。

`--verify-course-report` 在上述已有的 HTTP 成绩与搜索对账之外，保留原教学、备份和回退流程，待正常重交并发布 89 分后，才在同一临时恢复库加入 10 个合成选课学生。以新的教师浏览器会话打开自己的课程分析：排行第一页 10 人、下一页 1 人，界面显示姓名与对应分页一致；停在第二页点击「导出报告」，浏览器实际保存的 CSV 与网络响应逐字节相同，包含全班 11 人而非只含当前页，逗号／双引号姓名和 89 分完整。独立 HTTP 与 MySQL 再对账两页学生 ID 和已发成绩，关键词命中／零结果仍通过。排行界面没有文本搜索控件，搜索结论仅限 HTTP。此项不是生产权限、真实数据或压力验收；未改产品代码、主分支或模型。

### 三端聊天共用一个抽屉（2026-12-15 香港时间）

[完整候选 CI 49405058468](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49405058468)，job `152064884361`，测试树 `54506b12ff2a70e1b6ef503b3f97f2e32660b85c`。草稿 #5 `648c301a08066322ae79cfc03b406d2b6e80449a` 仅移除教师、学生、管理员布局中重复的聊天抽屉，保留 `App.vue` 唯一挂载及各端原入口和未读显示，不调整消息接口、权限或后端。组合树 `e38f666cd336fe8253606a03110f2bf5e27bbd44`，前端子树 `c3e9b5c87400885388679c262d636228e42c8dad`，JAR SHA-256 仍为 `cdbcf3837b00280354d49e420808c413255c15635dc5951c3bd6c10ff533c36d`。

本地真浏览器在同一合成场景见旧版教师点击一次出现两个抽屉，新版三个角色各只出现一个。原生 MySQL 8.4.13、Chrome 158.0.8127.88 上对三个角色逐个点击和按 Esc 关闭，教师向本课合成学生发送一次、学生重载后读到同一正文，SQL 确认仅保存一条目标消息。34 项 Java 单测、11 项脚本守卫，以及教学、报表、冷恢复和旧版读回同时通过。局部运行请求减少不等于稳定生产提速；无真实学生或网关测试、合并或发布。

### 作业提醒实时通知与独立已读（2026-12-15 香港时间）

[同源码 CI 49415556765 第 2 次通过](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49415556765/attempts/2)，job `152103597677`，测试树 `4e8e4a0eed66372b923843b4f52caf83551dc3fd`。首轮 Maven Central 返回 429 未执行验收；用同源码和依赖重跑，未更换仓库。候选仍为 `e38f666cd336fe8253606a03110f2bf5e27bbd44`，JAR SHA-256 `cdbcf3837b00280354d49e420808c413255c15635dc5951c3bd6c10ff533c36d`，Chrome 158.0.8127.88、MySQL 8.4.13。

任课老师从已验收的作业页提醒未提交者。11 个合成选课账号中 1 人已有提交，原生库只新增其余 10 人的提醒；一个选定学生无需刷页面便收到提示和未读角标，点击通知变为已读，刷新后仍为已读，且可打开正确作业。数据库仅该读者被标记已读，其余九条仍未读。同一轮继续通过作业、成绩、进度、资料、报表下载、三端聊天和冷恢复／旧版读回。不涵盖长时间打开的通知面板、新旧浏览器兼容、真实网关或生产数据。

### 管理员课程检索与按名单筛选导出（2026-12-15 香港时间）

[完整候选 CI 49425743126](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49425743126)，job `152137516760`，测试树 `86135a6494c95e985953e1a02df77532e5c76dea`。同一候选树 `e38f666cd336fe8253606a03110f2bf5e27bbd44`、JAR SHA-256 `cdbcf3837b00280354d49e420808c413255c15635dc5951c3bd6c10ff533c36d`、Chrome 158.0.8127.88、MySQL 8.4.13。

以合成管理员正常登录，按课名在课程目录搜索，打开指定课程并核验全部 11 人名单和已发 89 分。按合成中文姓名搜索，从页面下载的 CSV 与 HTTP 响应字节一致，只含命中的一行，保留姓名的逗号和引号及分数；找不到的搜索显示空名单。结束后用正常教师身份和 MySQL 独立复核名单与分数。全部既有教学、报表、聊天、通知和冷恢复路径同时通过。只验证管理员正常只读使用，不是权限矩阵、真实学生数据访问或上线批准。

### 管理员名单首屏请求去重（2026-12-15 香港时间）

[同库两版 Chrome 对照 49436524343](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49436524343)，job `152174819115`，测试树 `eccf60d3abd5790dd7a9001e063ff4d57893e01f`。旧 Vue 树 `e38f666cd336fe8253606a03110f2bf5e27bbd44`、候选 `a2c3880f283934582765430b32d17dbf4105550d`，同一锁定前端依赖、同一 MySQL 8.4.13 恢复库及同一后端 JAR `cdbcf3837b00280354d49e420808c413255c15635dc5951c3bd6c10ff533c36d`。

打开课程时，旧版名单面板在详情加载前及加载完成后各挂载一次，每次又分别在监听器与挂载钩子请求名单。仅保留已有监听器，且详情加载结束后才首次挂载面板。从真实浏览器记录首屏同参数名单请求（第 1 页、每页 20、未筛选），由 **4 次降至 1 次**；独立的课程概览请求不在计数中。两版完整名单响应 SHA-256 相同（`0c83be2437eb7cc266ac823638f3e10c9c229ce9335ab3040a4f3d1958c15a47`），各自核验 11 人、89 分、实际筛选 CSV 和空结果。整套教学、聊天、通知、备份恢复仍通过。只测浏览器请求数，未测渲染、并发或线上端到端耗时；无生产、权限或评分变更。

### 管理员连续搜索的响应乱序（2026-12-15 香港时间）

[同库两版 Chrome 对照 49443068764](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49443068764)，job `152197157045`，测试树 `a0820c16cbe97ebb087e0d20daa92e388c3767ab`。基线 `a2c3880f283934582765430b32d17dbf4105550d`、候选 `1daf3c76f3c901eed53bd1009c58487a047790a2`，后端 JAR SHA-256 仍为 `cdbcf3837b00280354d49e420808c413255c15635dc5951c3bd6c10ff533c36d`，原生 MySQL 8.4.13、Chrome 158.0.8127.88。

同一个管理员先查合成中文姓名、再查另一个账号。测试仅延后第一条真实成功响应的送达，第二个结果先正常渲染；释放旧响应后，旧版在新关键词下错误显示第一个学生，候选仍显示新结果。产品只允许当前请求更新名单、统计和错误／加载状态，条件变更或离开面板时旧响应失效，不变更服务器数据或接口。两版首屏仍各 1 次请求，未筛选的完整 API 响应 SHA-256 一致；真实筛选 CSV、教学、聊天、通知及备份恢复同轮通过。该场景不代表生产流量或并发容量。


### 已打开的通知列表即时更新（2026-12-15 香港时间）

- [旧版原生 MySQL / Chrome 验收](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49452127252/attempts/2)，job `152229064100`、测试树 `bf4b01a6b5f8b0034dc00b3c7d9395d1fb3bacea`。学生已打开通知列表，教师点击正常作业提醒后，学生收到弹出提示和未读角标，但列表仍空；关闭重开才看到已存通知。第一次运行遇到 Maven Central HTTP 429，未执行业务场景；同源码重跑通过基线观察。
- [当前原生 MySQL 8.4.13 / Chrome 158.0.8127.88 验收](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49452706005)，job `152229882106`、测试树 `1ddd7d1ced9b18ca9f6bd97398d5e3e876311476`。草稿 #5 `a336b0f66b851c7bfac6d4378655f0628a35d667`、组合树 `16800c81a8231388822afd01375c96cf7af59110`、前端子树仍为 `f1996b09171a7ff91be50bfcc29c7f4d8e888b76`，JAR SHA-256 `84d0b62dce6198ce8b8423b08939af35114374bd55d36b3190ed3aa46688f806`。保持原批量插入，读取数据库生成编号，提交成功后清理未读缓存并推送，复用现有前端更新逻辑；不新增轮询、列表请求或改表。
- 两名合成学生在教师发送前已打开空列表，均即时看到一条提醒，列表各仍只有打开时发出的 1 次查询。第一人点选后实际标为已读，刷新仍可打开正确作业，第二人仍未读。SQL 对账确认仅 10 名未提交者有记录，只有第一名学生已读。36 项 Java 测试、11 项脚本保护检查、教学、进度、资料、报表、聊天、管理员名单及冷恢复／旧版读回同轮通过。不涉及真实账号、模型或线上发布。


### 管理员课程概览复用学生总数（2026-12-15 香港时间）

[完整 MySQL / Chrome 对照](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49460331091)，job `152255513564`、测试树 `2b840ac265bdc76fcbe54da9543c9bcd4761147e`，草稿 #5 `3a04be70eeec5c8743992256264c4365d4caf69f`。候选组合 `f2c3510049312e1d86d594210d9906c7dca20ebd`、前端 `febd130769571839577e5253058db1f589287c03`，同一后端 JAR `84d0b62dce6198ce8b8423b08939af35114374bd55d36b3190ed3aa46688f806`。

旧版概览为人数发出每页一人的学生表现请求，即使分页只返回一人，后端仍算全班。新版从原本就获取的课程分析复用同口径总人数，学生页面仍使用自身筛选及名单结果。课程有在读、已修完、已退课和已删除合成行，导航 3 人、独立在读数 2 不变；空课仍显示占位。两版真实浏览器跳转中，内容和空课报告页的名单请求 1→0，学生页 2→1；列表、筛选与导出原规保持。本次只测请求次数，并非生产耗时或高并发结论；整套教学、通知、管理员名单、隔离恢复与旧版读回通过，未合并或上线。


### 管理员能力雷达兼容中文历史字段（2026-12-15 香港时间）

- [原候选对照](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49468288437)，job `152282020098`、测试树 `52ff9d2f5f90bd0f9251684b8d385125aa78249c`。空库的正常管理员请求成功；冷恢复后有课堂数据、以及加上合成历史报告数据后，两种时间窗口均返回 HTTP 500。原包 SQL 在 MySQL 8.4.13 报 3143；只引用四个中文 JSON 字段名的对照在同一数据上返回五维。
- [完整修复验收](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49469165464)，job `152284907993`、测试树 `482f88815d47c34884b36a139378675a1c5a4f68`。草稿 #5 `7984a6778f5c7bd6465169aa576e87a3f9781041`，组合树 `f8cb82254df3e28e9e6f592c2b3933ab847638d9`，前端子树仍为 `febd130769571839577e5253058db1f589287c03`，JAR SHA-256 `4b0031ee38d876ddc74c2e2f51256189a86327e24f499ec03c74981fb774eb68`。产品差异仅四个中文 JSON 字段的路径引号，不改旧字段优先顺序、分值换算、时间窗口、成绩汇总、权限或 DDL。
- 正常管理员 API 验证空数据返回有序五维和零样本，恢复后的课堂数据可读。独立合成库验证 180 天和全时段的数值与样本数，含英文别名优先、中文回退、5 分制换算、月报／已删除账号排除和学业成绩对账。Chrome 验证管理员控制台实际读取全时段五维结果并渲染雷达图。既有教学、通知、报表和隔离冷恢复/旧版读回通过。无真实学生、生产部署或模型变动。

### 课程学生报表：先搜索，再计算

在已经鉴权的课程名单上按原展示姓名/学号匹配，再执行进度、成绩和雷达计算；没有搜索时仍处理全部名单，不改变筛选、排序、评分与汇总。对照 MySQL 8.4.13 原生 `Com_select`：200 人搜索一人（列表及 CSV）1018→23，无匹配 1018→6；501 人搜索一人（CSV）2533→25。未搜索的分页和全量导出查询数不变，配对 JSON 与解析后的 CSV 行一致。见 [配对验收](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49476048634)。这些是合成课堂中的数据库查询次数，不是生产延迟或上线许可。

### Teacher course and comparison selection

Add `--verify-teacher-selection` to a full isolated restore run that already
uses `--verify-course-report` and all three browser paths. This seeds one
additional course in the owned restored database after the other classroom
checks. The browser verifies manual course changes, same-course selection,
explicit student deep links, and delayed assignment lists from the real
authenticated assignment API. It also verifies that course-specific A/B
selection is absent from the next compare body, and that in-flight and cached
assignment lists do not cause another request. Ranking, radar, compare, and
insight bodies in these two targeted checks are controlled synthetic browser
fixtures; the regular classroom suite independently tests real data paths.
