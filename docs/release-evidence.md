# 试点发布证据与待办

更新：2026-12-16，香港时间。**No-Go：不合并、不部署。** 只使用隔离合成数据；未修改生产环境、模型配置和评分规则。

## 先确认是哪一版

| 版本 | 源码固定值与证据 | 不能据此放行的事项 |
| --- | --- | --- |
| 主分支 | `103fda81101cc4c3b1543ac7f760fdd2d96a57b5`。缺失的三份原始 Java 文件不在主分支，候选使用独立重建实现。 | 主分支可构建或线上就是该版本。 |
| 最新候选（完整隔离验收通过） | #5 `43fdf662486e2221aa32d5d70040c82a0093af2c`；组合树 `02234505690bdc841745181237f124ad18b13995`，后端树 `17a18279d55006610df82d855db24ab227c72045`，前端与轻量名单版相同；Hosted JAR SHA-256 `9e7f0856364afb5809e0dd8ba4596fff5a24af0fe8a0cf42b806c91b14cfee10`，210 文件前端清单 SHA-256 `5107e1b3fe3f3e3793c9847bc71003f00537379bca5a1c6d2bbadc69677019e9`。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49751512171)：41 项 Java、17 项 Python、隔离 MySQL/Chrome 和合成恢复、回滚均通过，冷恢复 15.1 秒含启动。 | 单人导出继续沿用原权限、名单与 CSV 内容；不构成真实账号、真实数据、生产表现或上线批准。 |
| 此前完整通过（轻量名单） | #5 `aa823ea5206004858f7a3564b70a1c632027bd47`；组合树 `a3fefa50c3fa1e65de8de7471053fef67e94760b`，后端树 `463fd28eafcc83d5f66e5fed92eb818c0bfd95b6`，前端树 `ce5f298ead57d483f4a7c6b2eb24cfd4c792b82a`；Hosted JAR SHA-256 `28b3eaa97d9cdf40838a50065d4111389b4dbc024eee477d2b73952a29809eb1`，210 个前端文件清单 SHA-256 `5107e1b3fe3f3e3793c9847bc71003f00537379bca5a1c6d2bbadc69677019e9`。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49740686661) 通过 37 项 Java、12 项 Python、MySQL 8.4.13 与 Chrome 的教学、报表、名单、恢复及回滚；合成冷恢复 15.3 秒。 | 旧接口兼容测试模拟缺少名单字段，再向原生数据库发出旧形态请求；与独立的真实旧 JAR 回滚测试区分。未做真实账号、真实模型、生产容量与获准试点。 |
| 此前完整通过（导出修正） | #5 `900a9295ec86262446bf7ea58eb9a417dad05967`；组合树 `bb188edca1d586f9b8446cd0f6864dfb35c50f1a`；前端树 `14a5d2fb96270bd9a1e3c98eb09fabfceb0c02c8`，前端文件清单 SHA-256 `4ed13123935b0a5875cba05ece2d0b737b9bfc2305771a8974f6edf2f8e45633`；Hosted JAR SHA-256 `c3b63a9dc6801f21c1360f7f6a0aa950a8c27752cca8cdc908daa8fa1fa31919`。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49698413469)：36 项 Java、11 项脚本、Chrome 与 MySQL 8.4.13 教学、排行、报表、附件、恢复及回滚通过。三个导出入口在切课后仍以发起时的课程和学生命名。 | 文件名专项用延迟的合成 CSV 响应；同一 CI 另有原生报表导出检查。仍未做生产数据、真实模型及获准试点验收。 |
| 上次完整隔离通过 | #5 `9760085e5520ac55c27b5f7ad747020048a38408`；组合树 `93724b0e113d3dfc81d79e173f4bb60934440042`；前端树 `f34b4ea5d63707a81318d02e1eab7563a6e3f9b9`、前端文件清单 SHA-256 `83e9cc67e19a3df5c3e5aa29e39d3122289b5438516d3fa3d6548b4f7bffaa60`；后端 JAR 与 `ed8bb9ff` 的 Hosted JAR 相同。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49670316999) 在原生 MySQL 8.4.13 与真实浏览器通过 36 项 Java、11 项脚本测试及师生教学、报表、冷恢复、回滚。教师分析入口由两次同排序报表请求合并为一次；11 人夹具验证首页 10 人、下一页 1 人、正常切课、旧响应不会覆盖及大列表不完整时回退。 | 首屏承担原有大列表响应，未测真实课堂时延；并非减半全部页面请求，也不是生产验收。 |
| 上一候选（报表重构，完整隔离验收通过） | #5 `f5d03eb062d8c34e1c51173ab92848a58abb6e59`；组合树 `ed8bb9ffafb20a0d723e4f085b049e132af4a620`，后端树 `39fa96b1bb92bd6f578f211538687bf6eee69b5a`，Hosted JAR SHA-256 `c3b63a9dc6801f21c1360f7f6a0aa950a8c27752cca8cdc908daa8fa1fa31919`。[专项 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49658717299) 对照同一批 200/501 名合成学生、空课和无作业课，报表 JSON/CSV 完全一致。总课时每次报表只调用一次 mapper；MyBatis 会话缓存已消除重复数据库读取，原生 SELECT 数不变。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49659234581) 在同一组合树通过浏览器、MySQL 8.4.13、36 项 Java 与 11 项脚本测试，含教师选课、教学/评分/附件、合成备份冷恢复与旧版回滚。 | 不把 mapper 调用减少说成数据库或延迟收益；仍无生产数据、真实模型和试点批准证据。 |
| 上一完整候选（隔离验收通过） | 重建 `b06ba5dd45fe8605108dfb3ab7191b81334a4e19` + #3 `3d45db03d71f807fd276974c0ae39dad9feea7ae` + #5 `7b02f462032d4afaa159dd5e7d75cbf851260652`；组合树 `e70957f1d30b2143ae696ae073c14409b014749e`；Hosted JAR SHA-256 `7d9618f28c708ee9e8bf2e13c6c0d7e181c70e904ee082387ff6861cdee5ee4f`；前端文件清单 SHA-256 `d81ed4425abbf5222ac1293971968703ac61d5aefd3175980507c74fa2492ef5`。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49646470926) 使用 MySQL 8.4.13 和 Chrome 158，通过 36 项 Java 测试、11 项脚本测试、教学与报表浏览器流程、冷恢复及回滚。新回归覆盖工作台和排行的迟到响应、真实选课与作业选项、手动切课清除旧学生及 A/B 作业、有效直达链接与缓存。 | 部分图表和维度解析响应为模拟；没有生产账号、真实数据和真实模型调用证据。 |
| 此前待验版（Maven 限流） | 重建 `b06ba5dd45fe8605108dfb3ab7191b81334a4e19` + #3 `3d45db03d71f807fd276974c0ae39dad9feea7ae` + #5 `2651f26985adf5c3b5ad8de0e45b3bdc60c2f8c2`；组合树 `c2afb3d4bdd46d24ea99c0a8ce97fc4c504cc49a`。JDK 17 的 36 个测试和固定前端版本的生产构建通过。Chromium 用合成排行响应验明：切课时首屏排行请求 2→1，迟到的旧排行不覆盖当前课程，正常翻页。 | [本版完整 MySQL 回归](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49569481964) 固定源码校验通过，但 Maven Central 下载依赖返回 429，未进入浏览器和原生 MySQL 阶段。 |
| 上一份待完整复验版 | #5 `55bae1fb74c33a8f35fabd8c585b75a4672ebabf`；组合树 `ce138a6f52ccc9fb06cb47a1db87475b8f7d9e8e`。实际 Spring Boot/H2 + Chromium 验证了工作台切课：旧版迟到响应显示 11 人，新版保持空课的 0 人。 | [本版完整 MySQL 回归](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49526071962/attempts/3) 同样在 Maven 下载阶段受限。 |
| 此前完整通过版 | 同一重建和 #3，#5 为 `0bdeb3d3e04729d04749a022bb590ff59dfe0f49`；组合树 `08525c4a1e4763b9c2941e00ff5a33e9d154b775`，Hosted JAR SHA-256 `7d9618f28c708ee9e8bf2e13c6c0d7e181c70e904ee082387ff6861cdee5ee4f`。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49513689537)（MySQL 8.4.13、Chrome 158）：师生教学/评分、附件、通知、管理员报表、冷恢复、旧版回退读回、历史雷达通过。 | 教师切课补丁之后的完整回归、真实账号与数据、真实备份恢复时间和生产容量。 |

截至 `e70957f1` 的候选使用后端树 `bbf7a3efef5e662db4c3d32689e1be8933e3942b`；`ed8bb9ff` 包含报表课时重构；`93724b0e` 使用同一后端，更新教师分析前端。H2 本地包的散列不等于 Hosted JAR 散列。

## 实测范围

- **单人雷达 CSV 去掉全班排行**：[原生 MySQL 8.4.13 对照](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49751153919) 用同一个 11 人历史夹具，重新启动应用分别测首读和重复读。单人普通雷达 CSV 的 `Com_select` 首读 147→17、重复 107→7（计数区间含 1 次探针），首次 latest 回退 11→1 次；全班 CSV 仍为 237/197、排行仍为 73/53。普通和对比 CSV 共 14 个 UTF-8 输出与旧版逐字节一致，覆盖同名、已修完、跨课学生、空 ID 及全班排序。仅代表隔离请求，不推断生产耗时或模型表现。
- **教师排行轻量名单（原生 HTTP 字节对照）**：[MySQL 8.4.13 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49741765503) 在同一固定后端的真实任课教师端点比较 `size=1000` 和 `size=10&includeStudentOptions=true`，各做 4 次暖机后的交错测量。200 人：84,364→15,436 字节（−81.7%），SELECT 1,018→1,018，HTTP 读取和客户端 JSON 处理的中位值约 301→296 ms；501 人：203,549→28,832 字节（−85.8%），SELECT 2,533→2,533，约 647→661 ms。两组实际名单 ID 与顺序、首 10 行和四个汇总字段一致。比较的是两种单次请求，不重复计算此前两次合一次的 SQL 收益；不是浏览器首屏、线上耗时或 SLA。
- **教师分析首屏 HTTP 对照**：[完整定向 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49705827640) 使用固定后端 JAR，按“先取 10 人再取完整下拉池”和“只取下拉池”各做 8 次暖机后交错测量，首页与下拉排序和汇总一致。MySQL SELECT：200 人 2,035→1,018，501 人 5,065→2,533。两部分所需 HTTP 响应收齐的中位耗时分别 531→265 ms、1,221→627 ms。首个 HTTP 响应约 267→265 ms、610→627 ms；未压缩首包从约 4.4→84.4 KB、4.3→203.5 KB。只代表隔离 HTTP 请求序列，不代表真实浏览器首屏、网络或生产容量。空计数区间实测计入 1 次探测，故不把分两次测量的数字直接相加。

- **课程报表筛选**：500 人以上的合成课按学号导出单条结果时，MySQL SELECT 从 2,533 次降为 25 次；按高活跃度筛选的 200 人合成课，从 1,018 次降为 23 次。JSON 和解析后的 CSV 行一致，未筛选的全量导出不变。[姓名/学号对照](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49476048634) · [活跃度/进度对照](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49503213351)
- **历史雷达**：保留旧作业和提交关联、快照优先、补缺、非百分制成绩及滚动历史；教师与管理员结果一致。对于含两份 50 KB 合成长评语的课，首次报表读取中教师路径 MySQL 发送量 318,833→99,496 字节，查询次数和结果不变。[传输量对照](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49513689415) 这不是 API 响应大小、生产时延或容量。
- **运行配置**：在隔离写入负载中，连接池从 10 扩至 16 未稳定改善尾延迟，部分等待转为同作业行锁。候选未更改线上池大小。测试也没有授权改火山供应商、提示词、评分逻辑或生产配置。

## 放行时逐项签认

| 尚未完成 | 需要留下的证据 | 不通过就怎么处理 |
| --- | --- | --- |
| 后续候选变更后的完整回归 | 最新通过记录对应 `bb188edca1d586f9b8446cd0f6864dfb35c50f1a`。如继续修改，重新固定组合树及构建散列，复验原生 MySQL 和浏览器流程。 | 不借用旧版结果为新候选放行，也不自动部署历史版。 |
| 角色与数据范围 | 按批准的测试课程核对学生、授课教师、管理员各自应看到的名单、成绩、附件、导出与通知；用合成身份，记录操作者与预期范围。 | 有错课、错人、越界数据或记录写错就停止试点。 |
| 备份、存储和回退 | 由获准环境的维护人核对 DB 和附件的可恢复备份、文件关联及散列、恢复时长、旧版读回，并记录执行人与回退批准人。 | 未确认恢复件、挂载路径或处置人，不发布。 |
| 试点批准与监控 | 负责人确认试点范围、使用日期、网关与凭据来源，明确观测错误率、提交一致性、P95 及连接和行锁等待；阈值按获准试点负载另定。 | 未明确授权不启动。出现错写、丢写或错权限立即停写复核；按签认方案决定回退。 |

这里的签认清单不是对生产执行的授权。历史版本与过程记录见 [工程路线图](engineering-roadmap.md)；复验入口见 [隔离 MySQL 验收说明](../scripts/engineering/full-candidate-mysql/README.md)。
