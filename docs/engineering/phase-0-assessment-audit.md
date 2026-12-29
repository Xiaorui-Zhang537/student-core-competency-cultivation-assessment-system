# Phase 0 · 大学英语写作评价系统审计

**Assessment reliability and migration baseline** · 2026-12-22 · `dev/xiaorui-20261222@a3bd65b`

**先验证评分，再选择模型。** 对大学英语开放性写作，先用高能力模型开、关思考做配对试验，具体比较分数、反馈和证据三项。V2 的能力雷达只纳入道德认知、学习态度、学习能力、学习方法、AI 素养。学习成绩从原成绩表单独展示。此次产出为静态审计、离线工具与测试，尚未切换生产逻辑。

**English summary.** The current ensemble always includes the third score when triggered. In a reproducible 2, 3, 5 case it returns 4.0 instead of 2.5. Freeze legacy reports. Compare reasoning modes on the same evidence, report invalid or unsupported scores separately, and keep academic grades outside the new five-competency index.

- [总体规划与评分 Prompt](optimization-roadmap-v0.1.md)
- [114 组 HTTP 方法与路径](phase-0-routes.md)
- [盲评工具、输入格式和复现命令](../../scripts/assessment/README.md)
- [20 条合成英文片段](../../scripts/assessment/writing-cases.jsonl)

## 1. 三项最需要先解决的评分问题

### 1.1 V1 聚合会改变分数，单次结果也可显示满置信度

`AiController.generateStableJsonOnly` 在两次有效总分之差超过阈值时补采。默认阈值为 0.8。文件和普通作文接口默认只请求一次，`GradeAssignmentView.vue` 有明确传入两次的路径。SSE 另写了一套同类逻辑。请求两次不等于有两个有效报告。

`AiGradingEnsembler.ensemble` 只比较第三次与前两次的距离，未把第一次与第二次放回候选集。以下是 JDK 17 直接运行实际 Java 类得到的合成数据结果。

| 各次总分 | V1 选中的轮次 | V1 最终分 | V1 confidence | 全局最近两次的均分 |
|---|---|---:|---:|---:|
| 4 | 1、1 | 4.0 | 1.0 | 不适用 |
| 3、3 | 1、2 | 3.0 | 1.0 | 3.0 |
| 1、4、5 | 2、3 | 4.5 | 0.8 | 4.5 |
| 1、5、2 | 1、3 | 1.5 | 0.8 | 1.5 |
| 2、3、5 | 2、3 | 4.0 | 0.6 | **2.5** |

第六个用例验证空报告不展示。V1 的 confidence 按所选两次分差计算，单次的分差被传入 0。它既没有反映有效次数，也没有用教师标签校准。单次时展示“仅一次有效”，多次时展示原始分差和有效次数，避免解读成正确概率。

**建议独立版本化。** 保存 V1 历史选择和原分。V2 比较三对绝对差，量化到同一精度后再判断阈值和并列。例 2、3、5 虽然最近均分为 2.5，但最小差仍超过 0.8，应保留草稿并转教师复核。对 1、3、5 这种并列且结论不同的结果同样复核。还应测试总分相同而子项相反、第三次失败、仅一份有效、同一子项缺失和 0.8 边界。新算法是否提升可靠性需回放验证，不能重算已发布历史。

### 1.2 现有请求无法保证采用了指定的思考模式

| 证据位置 | 当前行为与影响 | 建议处理 |
|---|---|---|
| `AiServiceImpl.java` 238、333 与 `LlmClient.java` 102–142 | 火山分支传入 `!useVolc`，走提示词约束 JSON。请求体固定 max_tokens=8192，未显式配置思考开关。真实行为取决于上游模型默认值 | 通过后端场景策略设置模式、输出上限、可用结构化能力、超时。保存请求模式、实际模型快照与用量 |
| `LlmClient.java` 225–264、520–577 | 最终正文为空可能读取 reasoning_content，未提取到正文时还会尝试返回整份响应。没有按完成状态拒收截断答案 | 评分只接受已正常完成的最终答案。拒答、截断、空结果、仅有推理信息时记录错误，不评分、不入历史、不回显原始包 |
| `AiController.java` 684、724、831–838 | 部分失败路径将原始输出或片段传给客户端。无效样本被忽略后可能只剩一次 | 统一错误码、追踪 ID、有效样本数、失败类别与可重试性。不要直接展示原始输出 |
| `AiGradingNormalizer.java` 与 `AiGradingEnsembler.java` | 旧结构兼容 evaluation、evaluation_result、四维对象，聚合固定四组十二项。单、双次反馈生成方式不同 | V1 仅作兼容读取。V2 验证逐项证据及状态，评分与反馈分别验收。避免把聚合器重写的反馈当作原始模型输出 |
| `AiModelRegistryService.java`、`AiModelCatalogReader.java` | 教师批改目录与 normalizeGradingModel 的候选集合不同，后者使用聊天集合并会回退默认值 | 目录、运行及配额统一检查。试验模型请求若被替换即标为无效，禁止悄悄切换供应商 |

`scripts/assessment/benchmark.py` 的 final_answer 已为 Chat Completions 编写参考拒收规则并测试。它是独立工具，不会改变 Java 客户端。生产改造需要 Java 级集成测试，包括流结束标记及 Responses API 的独立适配。

### 1.3 有些反馈由代码直接生成，换大模型解决不了

`AbilityServiceImpl.generateTrendsAnalysis` 只要评估记录数量大于零，就会生成“整体呈现稳步提升的趋势”。单次、下降和波动数据都可能得到同一句反馈。应先按照同课程、同量规、相同覆盖项、时间顺序计算真实变化。单次只描述现状。趋势结论由程序给出证据，模型负责把它转为可执行的写作建议。

原作文 Prompt 的证据缺失规则也会直接影响分数。先冻结当前 Prompt，旧作文评测与新的“允许缺证据”评测分组进行。材料不足不能归咎于模型。三份系统提示词在此版本的 SHA-256 前 12 位分别为作文 `3728dd96f1cf`、行为 `2f30095b14fc`、口语 `63e2e9641c22`。运行时可能被环境配置覆盖，正式实验需记录渲染后量规和提示词的完整版本标识。

## 2. 深度思考实验

### 2.1 先同模型对照，再比较强模型与低成本策略

Yoshida 在 EMNLP 2025 Findings 报告的特定英语作文实验中，两种推理模型与人类参照的吻合度和重复稳定性均未优于文中的普通模型 [1]。研究比较了不同模型，无法直接判断同一豆包或千问快照切换思考后的变化。

1. **主测。** Qwen3.7-Plus-2026-05-26 与 Doubao Seed 2.1 Pro 260915 分别开、关思考。固定上下文、量规、角色和输出结构，每次只调整一个变量。方舟按所选 API 与快照核对思考开关和推理强度。百炼核对 enable_thinking，避免发送模型不支持的参数组合 [2–4]。
2. **成本对照。** 加入 Qwen3.7-Flash-2026-07-15、Doubao Seed 2.1 Lite 260915。盲测前验证模型可用性、实际 ID 和计费字段。比较低成本模型常规处理后对有争议样本再调用强模型的策略。每个试验组固定厂商和版本，未经许可不把学生数据交给第二家。
3. **分离评分与反馈。** 先评子项分数与证据，另用相同的教师核准分数、原句和量规，让不同模式只写反馈，禁止改分。教师盲评能否指出具体问题、解释影响、给出可执行下一步并保留作者原意。对比同一模型一次完成两项任务的效果与成本。
4. **再测采样策略。** 比较一次强模型、双次加分歧复评、单次低成本模型加疑难件复评。候选疑难条件包括子项矛盾、证据不支持、重要数值或否定词存疑。OCR 未读清先核对材料，无观察机会直接返回未测。禁止把两种模式得分简单平均来解决缺证据。
5. **统一评审。** 先跑合成片段验证流程，再用获得许可的真实作品。计划按学生划分 40 份开发集与 80 份留出集，两位教师先独立标注再仲裁。选择时先看逐项可靠性、误评分、引文支持率、评分覆盖和反馈可执行性，最后看复核人时与推理费。按学生聚类估算不确定性，报告手写与电子稿的分组差异。样本不足时保持教师复核。

### 2.2 每 1,000 份作业预算

内地常规在线短输入原价，人民币。每次 6,000 输入与 2,000 最终输出 token。思考组额外假设 4,000 个计费输出 token，仅用于敏感性分析。实际输入输出长度由账单校准。未计优惠、缓存、OCR、语音、存储及人力 [5–6]。

| 模型 | 输入/输出单价（每百万） | 单次普通 | 单次思考 | 思考平均 2.2 次 |
|---|---:|---:|---:|---:|
| Qwen3.7 Flash | 0.2 / 0.8 | 2.80 | 6.00 | 13.20 |
| Doubao Seed 2.1 Lite | 0.8 / 2.7 | 10.20 | 21.00 | 46.20 |
| Qwen3.7 Plus | 2 / 8 | 28.00 | 60.00 | 132.00 |
| Doubao Seed 2.1 Pro | 6 / 30 | 96.00 | 216.00 | 475.20 |

例如 1,000 份全部由千问 Flash 普通模式初评，再抽 20% 用同厂商 Plus 思考模式独立复评，估算 2.80 + 0.2 × 60 = 14.80 元。若初评遗漏的问题无法触发复评，这个策略会损失质量。对未触发组也要随机抽检并计入费用。应比较每份教师最终接受的报告费用，失败和补采一起计费。思考内容无需保存，统计计费用量即可。

## 3. 从提交到发布的改造清单

| 优先级 | 入口及文件 | 当前风险 | 下一步与验收 |
|---|---|---|---|
| P0 | `SubmissionController`、`SubmissionServiceImpl`、`SubmissionMapper.xml` | JSON 与 multipart 都可提交。重交更新原记录，提交 ID 不能唯一标记内容。草稿、打回、重交会改变状态 | 每次正式提交锁定 revision、文件列表及内容标识，事务内签收，重试复用同一回执。旧任务在重交后完成不得覆盖 |
| P0 | `AiController.grade/files`、`DocumentTextExtractor` | Tika 解析后再截取前 12,000 字符。BodyContentHandler(-1) 在截取前会接收完整文本。解析失败后复用同一输入流，可能已读到中途 | 分离电子文档和手写 OCR。限制页数、解压与提取总量，必要时重新打开输入流，记录可用范围。缺页、乱码、截断不得当完整作文评分 |
| P0 | `AbilityController` 的 `teacher/report/from-ai`、`GradeServiceImpl.publishGrade` | 同学生、同作业可能满足旧报告的补写条件，不能证明对应本次提交版本。部分路径缺值转 0，单维异常只记录警告 | 按学生、课程、作业、提交版本、报告版本校验。区分缺失、不可读、明确低分。发布指定报告或显式手工发布，失败不得表现为全部完成 |
| P0 | `GradeAssignmentView.vue` 2264–2350 附近 | 前端发布后还有多项写入，另有把成绩写为能力项的分支 | 后端作为唯一发布入口。前端保留预览、编辑与确认。双击、重试、同时发布和撤回回归 |
| P1 | `AiController`、`aiGrading.api.ts`、`TeacherAIGradingView.vue` | 长请求与 SSE 使用不同流程，cached thread pool 缺少固定并发上限。上游单次读超时默认 300 秒，部分前端非流式超时 360 秒，串行补评可能超过一次请求寿命 | 统一任务 ID、重试和终止状态。先限制线程池和每课程并发，异步排队。模拟断连、限流、负载突发与重启 |
| P1 | `AiConfigProperties`、`AiConversationServiceImpl`、`AiQuotaService`、`AdminAiQuotaController` | 提供商判断、别名和周配额分散；旧名称 deepseekClient 仍在承载兼容调用 | 统一按场景和实际模型 ID 记用量、预算与授权。梳理别名后删除停用客户端，保留历史 ID 展示 |
| P1 | `BehaviorInsightGenerationServiceImpl`、`AiLiveWebSocketHandler`、`AiVoicePracticeServiceImpl` | 行为洞察缺省仍引用 Gemini。语音有独立会话和 WS 协议，不会随作文模型自动迁移 | 行为总结只作反馈，不纳入均分。另验 `/ai/live/ws` 连接、配额、断线、回放与鉴权。配置缺失时显式停用 |
| P1 | `frontend/src/stores/ai.ts`、`ai.api.ts`、`aiGrading.api.ts` 及教师两处批改页面 | 目录、默认模型、任务进度和错误处理存在多入口 | 共用模型目录、可取消任务、批改结果解析和错误码。先抽出任务状态与发布，再拆预览、编辑和证据组件 |

### 3.1 数据库核对

- `schema.sql` 中 submissions 的 idx_submission_assignment_student 和 uk_assignment_student 都覆盖 (assignment_id, student_id)。grades 对 assignment_id 存在 idx_assignment_id 和 idx_grade_assignment，对 status 存在 idx_status 和 idx_grade_status。先在隔离 MySQL 上取实际索引、外键和 EXPLAIN ANALYZE，再决定移除冗余普通索引。保留唯一约束。未执行 DDL。
- `ability_assessments.score` 不可空，现有 status 表达审核流程。建议未评项单独记录 evidenceStatus，原数值表只写已确认数值。不要将 0 用作缺失占位。`migrate_dedupe_ability_assessments.sql` 有删除及加唯一键步骤，基础建表脚本与已有部署可能不同，先只读核对，不能直接套用。
- `AbilityAnalyticsMapper.xml` 为兼容历史 related_id 同时关联 assignments、grades 和 submissions。三表 ID 数字可能重合，需构造跨课程相同数字 ID 的隔离回归。新记录使用明确的 assignment_id、submission_revision 与 report_id，歧义历史行单列，不能按数字猜测。
- `course_ability_weights` 目前按课程与维度唯一。V2 保存课程、量规、权重版本与生效时间，兼容旧读路径。缓存键和导出元数据带版本，教师改权重后校验缓存立即更新。先加新结构，影子计算，核对后按课程开启，回滚时关闭 V2 读取。

### 3.2 学习成绩独立展示的验收表

| 位置 | 需调整的行为 |
|---|---|
| `AbilityAnalyticsServiceImpl` 的 DIMENSIONS、CODE_TO_NAME、weightedComposite、compare、previous | 第五项改用 AI_LITERACY。按有效权重归一化阶段分，返回覆盖率和正式分状态。课程成绩独立查询，不能挤进雷达。按 code 对齐而非位置 |
| `AbilityServiceImpl.calculateWeightedOverallScore` | 目前直接求算术平均，和课程加权入口不同。V2 合并到同一计算服务，拒绝无效量尺、负权重与全零权重 |
| `UpdateAbilityWeightsRequest`、`AbilityWeightsDialog.vue`、`AbilityRadarLegend.vue`、中英文词条 | 成绩权重不继承给 AI。说明未测原因与单列成绩来源。显示有效学生数、参与任务数和量规版本 |
| `AnalyticsView.vue`、`AnalysisView.vue`、`ConsoleView.vue`、`GradesPanel.vue`、`AdminDashboardMapper.xml` | 分别核对教师、学生和管理员。成绩变化只更新成绩卡与趋势，历史雷达按原版显示。无证据呈现空缺 |
| `AnalyticsQueryServiceImpl`、`CourseStudentsView.vue`、`StudentsPanel.vue`、`TeacherController`、`AdminExportsController` | 班级排名和两处导出仍有雷达面积或固定维度。能力排序只比较同量规、同覆盖的正式综合分，成绩排序独立。旧报告不重算 |

**固定例。** 能力为 80、75、85、70、未测时，等权阶段分 77.5，覆盖率 80%，正式分为空。补齐 AI=90 后正式分 80。只把成绩从 88 改成 50，能力分仍为 80。再把 AI 改为已核实的 0，五维分应为 62，覆盖率为 100%。无有效项时不生成数值。AI 权重若为 10%，原四项各 22.5%，AI=90 时应为 78.75。

## 4. 本轮验证范围

| 验证项 | 结果和限制 |
|---|---|
| 真实 Java 类独立编译 | JDK 17.0.16，6 个 V1 评分行为用例通过，包含已知边界。只验证归一化与聚合 |
| Python 离线工具 | 20 个单元测试通过，另验 20 条合成片段结构和示例 CLI。未调用云模型，不能推断模型能力 |
| 前端 | Node 22.9.0 加 `--experimental-strip-types` 运行 `frontend/tests/*.mjs`，5 项通过。Node 20 默认不能直接加载这些 TS 文件。npm 缓存缺 zrender 5.6.1 等依赖，联网安装未完成，完整类型检查和打包未通过验证 |
| 原版后端 | JDK 17、Maven 3.9.11，无 springdoc 2.8.17 缓存，Maven Central 域名解析失败，无法按原依赖完成构建 |
| 隔离诊断 | 临时目录使用本机已缓存 springdoc 2.8.9、webjars-locator-lite 1.0.1，54 项测试通过，临时 JAR 的提交服务冒烟通过。未更改仓库依赖。不能据此批准生产发布 |
| 实际材料与性能 | 只查看 uploads 的扩展名统计，发现 2 份 DOCX 和 2 份 PDF，无法确认是否为毕业项目的配对作文。没有读取学生正文、使用真实凭证、操作生产库或做真实并发压测 |
| 隔离 JDBC | 修复 macOS Bash 3.2 在开启 nounset 时空数组展开报错。使用上述临时 JAR 和 H2 2.3.232，提交、重交、回滚与草稿恢复通过，50/100/200 名不同学生、最多 16 个工作线程的记录与计数一致。另验无参数和双参数传递。非真实 MySQL、HTTP 或线上容量结论 |

**尚缺的实证资料。** 课程教师确认可用的匿名配对材料、题目和考试条件，手写页人工转录对照，独立教师逐项评分与复核耗时，以及获准的厂商测试端点及实际用量。未取得这些信息前，可以完成工程回归及合成联调，不能报告千问或豆包在真实课程胜出。

## 5. 建议的首批变更与停止条件

1. 把最终答案校验前置，评分链路拒收截断、空正文、仅推理字段、错误包和不符合 Schema 的报告。用模拟 HTTP 响应测试，禁回显 raw。聊天、语音另测。
2. 为评分策略增加版本。抽取统一采样与计量服务，保留历史读取，用 V2 独立处理第三次离群、总分相同但维度分歧、教师复核和单次状态。不能改变已发布报告。
3. 为提交、报告、成绩和能力记录绑定不可变版本，发布幂等，消除前端补写。加入重交、延迟返回、重复发布、部分失败和成绩单独变动测试。
4. 按课程开启 V2 影子计算。并行核对学生、教师、管理端和导出，缺项不参与正式排名。确认旧报告显示一致后再对试点教师开放。
5. 原依赖可构建后，跑独立 MySQL、浏览器端到端、真实模型小样本和三档负载。错人、错稿、重复计分、未授权外发或已确认作品丢失任一发生，停用新路径并对账。

## References · 参考文献

[1] YOSHIDA L. [Are the reasoning models good at automated essay scoring?](https://aclanthology.org/2025.findings-emnlp.445/)[C]//Findings of the Association for Computational Linguistics: EMNLP 2025. Suzhou: Association for Computational Linguistics, 2025: 8388-8394.

[2] 火山引擎. [深度思考](https://docs.volcengine.com/docs/ark/deep-thinking?lang=zh)[EB/OL]. [2026-12-22].

[3] 阿里云. [深度思考](https://help.aliyun.com/zh/model-studio/deep-thinking)[EB/OL]. [2026-12-22].

[4] 阿里云. [OpenAI 兼容 Chat API](https://help.aliyun.com/zh/model-studio/qwen-api-via-openai-chat-completions)[EB/OL]. [2026-12-22].

[5] 阿里云. [百炼模型价格](https://help.aliyun.com/zh/model-studio/model-pricing)[EB/OL]. [2026-12-22].

[6] 火山引擎. [火山方舟模型价格](https://docs.volcengine.com/docs/ark/model-pricing?lang=zh)[EB/OL]. [2026-12-22].
