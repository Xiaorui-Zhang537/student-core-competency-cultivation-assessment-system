# 验收证据与生产门槛

[完整前期记录（截至2026-12-30 19:29 HKT）](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/blob/a3ebc34bd95551544b550f35ad22608ff38db65a/scripts/engineering/archive/release-readiness-pr4-through-2026-12-30-1929.md) 原文逐字符核验，保留历次实际CI、失败和修复记录；历史测试不等于本次候选验收。

[12月30日19:29至12月31日01:29完整原文](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/blob/dee48879847cc01d35d20fe64601cb5bced5dbc8/scripts/engineering/archive/release-readiness-pr4-through-2026-12-31-0129.md)，两份旧PR正文逐字符、远端git show逐字节核验，含前一归档指针、所有实际CI结果及失败处置；历史测试不等于最新候选。

[12月31日01:29至10:04 HKT完整原文](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/blob/7f4e360625cc04a1ea2dcb9c3803f32b301b3a19/scripts/engineering/archive/release-readiness-pr4-through-2026-12-31-1004.md)：两份PR原文逐字符存档，远端git show逐字节核验，包含历次准确CI、失败/修复/实测记录与此前归档指针。

- 产品 [PR #10](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/pull/10) head `1af71f6fbe33707db07db3b468fd66d676474bf3` tree `7b2604290e558f1270e131061fd949021d88207d` FE `17b22322e147ff9e1ca9d5d270958c0f8fc3e018` BE `87abb6b4ccfc767b2b00f6f6f44cebc672d54a04`，163路径与176用户保护路径无重叠。main `ffce5af22f1422e205ca1027818a445e82e51c8a`、个人 `f965ae04ff4ee929466d93a69a3c876b1dc732fc`、冻结PR7 `bf618927097ba417b43fb95f8afc80b7b84d6070` 不动。
- 验收 [PR #4](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/pull/4) head `0e4308f205e2411bc9ede30ad73e4e7885d2e0c7` tree `f50c14ea27083910b8b6ebdd002cc85771fc0beb`（本轮隔离验收与补充）。最新累计 [52900034842](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/52900034842) 实际双绿，jobs163772306576/163772306992，163 Java零失败/错误/跳过、24 Python、20 Node、严格Vue/Vite、原生MySQL、H2 27批。

## 发布边界：No-Go
主线只读发现 AnalyticsQueryServiceImpl.java 作业统计、活跃人数、时间趋势及活动为固定/估算值，LessonServiceImpl.getLessonStatistics 的 totalViews=totalLessons×150、averageCompletionRate=75.5；不是实测，不擅自定义指标或改保护路径。实际上线前以复核指标替换或明确隐藏。真实角色/权限、数据完整性、备份/恢复/回滚、批准制品独立取回、试点范围/窗口/负责人、P95/错误/等待阈值、停写及回滚责任未签核。两草稿未合并，禁止部署、自动合并、修改main/个人分支/Mac、真实调用/学生数据，改变评分/权限/模型。每次合并需要用户明确批准。


- 当前仍有受保护的教师AI评分历史PDF/PNG导出错误（两精确树真实点击均报unsupported color function oklab）；通知详情URL切换后旧响应与503错显前一正文（两精确树确认），不能把这些页面当作已验证可发布。不得未经授权修改用户保护路径。


## 最近已验收
- 教师课程弹窗遮挡 [52819839248](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/52819839248)：双主题四尺寸全部采样命中，Dock隐藏/恢复偏好、分类/日期、编辑/创建/离页/缩放通过；累计52820821526双绿。
- 教师作业关键词 [52821050049](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/52821050049)：9次真实UI合成读取与真实MVC→Mapper/H2七案例，legacy17，累计52822421644双绿。
- 教师作业离页/重复 [52831431753](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/52831431753)：同义GET2→1、离页待发1→0、旧成功/失败不污染，正常失败及重试保留，累计52832366812双绿。
- 写后筛选与分页 [52878498002](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/52878498002)：延迟收据用最新条件，离页不读回而保留真实写收据。真实Java分页契约：删除后非空回page1、零匹配API仍echo page2；UI单次读正确处理，合成编辑/创建/附件/发布/删除顺序不变，累计52880663791双绿。05轮因模型额度中断、09轮找回原13个Git对象复验成功；6.3 Ultra平台拒绝，实际6.2 Ultra，全部精确记录在归档。
- 学生仪表盘只读诊断：两次新Chromium日志一致，返回时D2尚未完成，旧快照重复5个提交GET且显示旧作业，已保存 `scripts/engineering/diagnostics/dashboard-remount-diagnostic.{cjs,md}`，本轮待修复，不声称已解决。


## 12月31日10:00 HKT轮
Astra6.3 Ultra平台拒绝，实际6.2 Ultra。仅非保护学生DashboardView、dashboardSubmissionChecks及student store。当前聚合/必要课程回退接受后才核对当前去重作业ID；旧快照不触发读、不提前解除本页等待、不误报离页错误、不污染其他页面共享提交缓存。成功无提交与失败分开，失败保留上次完整快照并标示/Retry；当前同ID仍核对、原统计及状态/内容/文件/时间/截止语义保持，无后端/权限变更。保留原默认调用方逻辑和当前课程回退503时的可用聚合及通知。
- [52884139821](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/52884139821) job163719884138 实际成功；双20Node、严格Vue/Vite；本地2次候选构建221文件清单一致且与托管同SHA。真实sidebar SPA前后11组：空重入提交GET10→5（仅旧5消除），重叠5→4（新同ID仍检查），当前无记录不被旧GRADED缓存遮盖，失败/重试/旧成功或503、离页/空值均正确，无写入/pageerrors。primary9、fallback15两模式、日历DST/空组、Hosted日历idle6全通过。新增独立本地第12对照同实际另页在途请求，旧Dashboard503造成global loading假清除，候选不影响；原11不改，新脚本及说明在 7d370d9c43ae1c39495824707afb3263a4908f73。
- 如实记录继承的本地Calendar idle计时边界：原冻结脚本8d413ce…中前三个60帧窗口0 callbacks，第四快速选择之后固定900ms窗口实测1而非0，旧精确构建一次与候选两次相同，三个日志SHA256 18890a11d16dc40c8f1aaf4558d5da33fdc2af1d8549e97b9a5cf98253365588逐字节相同。后续窗口本地未达，托管同精确候选6/6。未修改阈值、未宣称本地该项全绿；属相同环境继承计时敏感而非本次功能差异。
产品b78c23e5b2d84e371b68e135c6f27ab4a2216538 tree f6e04b9cd8aac744647812d0a73fe769ad3d3a57，162/176路径无交集；证据e516f62f3532260cda76d90ffeeb97586d9886e6，累计CI待核验。No-Go不变。

- 最终累计[52886085267](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/52886085267) 实际双绿，jobs163726490219/163726489750，163 Java零失败/错误/跳过、24 Python、20 Node、严格Vue/Vite、原生MySQL、H2 27批。main/个人/冻结分支复核不变，两草稿未合并/部署。
- 下轮只读诊断：两确切编译树各4场景真实SPA。先有效72%/1作业；HTTP200 data={}或缺data的success envelope误变0%/空状态、额外回退GET且无Retry；pendingAssignments为对象引发Vue接收的TypeError（console、无pageerror事件），旧72%无失败标记。合法空列表73%正常无回退。证据 920a1b7b11bff088bede10ba8742d74b6baed28d 下 `scripts/engineering/diagnostics/malformed-aggregate-diagnostic.{cjs,md}`；此轮未修。需先核实真实DTO/Java NON_NULL可选字段契约，保留合法空与既有兼容、明确失败/重试、避免修改保护后端。无真实数据或生产发生率推断。


## 12月31日11:00 HKT轮
Astra6.3 Ultra平台不支持，实际6.2 Ultra。学生仪表盘异常成功响应：仅非保护 `frontend/src/stores/student.ts`（38增2删），聚合映射前验证实际消费的字段，拒绝无有效内容、根/列表/行/数据类型异常；保留合法稀疏、0及空数组、NON_NULL可省略字段。当前失败保留上次完整快照并显式Retry，首次失败不显示假0，离页旧响应无效，无额外C5或作业GET；合法主聚合+异常可选回退按原回退失败语义保留聚合。其他调用方、后端、评分、权限、模型均不动。
- [52891057250](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/52891057250) job163742889494实际成功；独立证据52675e5d0a501a6dfafae35088621e5da8a7c1db，冻结补丁75f01a53f8bb67d86081a0ce69ab0a36cb3dd589、runner8953c0e03e6d909f8f6ba443abe41cc3c999446f，双20Node/严格Vue/Vite，221文件清单本地与托管一致（old 02b98d9ad4d32d5b24755d49847854e925f2b03ba38802bb4aba69a5d0b1acda/new 4ba40c5b83799bf77d3f1e298cdf7e184c2cf4575a097b542a33ddc9bd58327d）。实际SPA对照旧8/8、新16/16；HTTP200假0与额外C5消除，当前异常标记旧72%/作业并Retry→73%，初次不显示假0；候选全部0 console/page errors/写入。实际历史primary9、fallback15×2、remount11×2、calendar index2、idle6托管全绿；本地额外owner共12、旧新idle6/6分别均绿（10轮历史计时敏感记录不抹除）。
- 补充证据4f3c9005d7e33340c4fe719c8704d703c4782451：实际JDK17/Jackson2.19.2序列化精确DTO NON_NULL，两个合成记录直接喂入双编译SPA均成功（不是运行后端）。只读诊断发现已有abilityOverallScore字段84.6/0/省略均被现有映射丢失，双树各3/3；实际服务查询AVG(current_score)未证明只含已发布评分，不能据此展示新的可见KPI、改变评分或推断安全性/数据来源；仅保留证据，需独立产品/权限核实。
- 产品9e668b924781c0c0de335ec57f588772cc8199bc tree 24a3a6aed324db023b6d953e1392da4648ac272e、FE9f0e9f241740387bb8a1ae77fb666c39204aef27、BE unchanged；162累计路径与176保护无交集，累计CI待核验。No-Go不变。
- 最终累计[52891646736](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/52891646736) 双绿，jobs163744835748/163744836124，163 Java零失败/错误/跳过、24 Python、20 Node、严格Vue/Vite、原生MySQL、H2 27测量批。
- 下一轮只读证据：两精确编译树正常学生界面顶部Chat→Contacts各2/2；隐藏挂载A1等待，打开抽屉当前A/B已显示后旧A1完成发起多余B2并覆盖为旧A/B，平面名单混入两组；逆序旧完成提前清除正在等待的新读取loading，完成后仍混合。真实synthetic GET序列C1,A1,C2,A2,B1,B2，无写入或console/page errors。证据[脚本+原始日志](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/tree/f896d194ef9c5f672fa49f6e0f9e0719cc7da689/scripts/engineering/diagnostics/student-chat-contacts)，只读核验，非生产数据/权限结论。下一轮仅非保护chat.ts学生分支当前所有者、旧请求停止后续读取、原子名单和loading；保护ChatDrawer不修改，保留既有教师行为和权限。

## 12月31日12:00 HKT轮
Astra6.3 Ultra平台不支持，实际6.2 Ultra。仅非保护学生聊天store：每次学生名单读取拥有唯一代次及当前模拟会话键，旧请求不能发布最近会话/系统通知/联系人、继续逐课读取或清除新加载状态，当前flat/groups一起发布；保留同一人跨课两次、排序/自己排除、当前失败/空与逐课部分失败后重开的原语义。教师/Admin既有逻辑、保护ChatDrawer、权限/API/后端不改。163累计路径与176保护无交集。
- [52898863951](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/52898863951) job163768461773：实际主测试旧6/新12、合成同身份token更新、教师跨课2/同课5/回退13全部通过，两个先后次序旧B GET2→1（当前必要读取保留），旧recent/system响应不再触发后续fanout，第三代只读当前B；无真实数据/写入/意外页面错误，503的正常HTTP诊断保留。整个初次验收**失败**于历史头像阈值1323≠51，未宣称全绿。精确补丁8abc7f8050cfd348702e2422a02e287852a1cfc4、runner82cdff22553051652c03271797ec0ed3b23907a2、证据a50e6d37fd5ec0a3b3c182fa4e241d73df59124c，双严格构建/20Node，221文件清单与本地一致 old4ba40c5b83799bf77d3f1e298cdf7e184c2cf4575a097b542a33ddc9bd58327d / new80778584a21f1175fd6ea691081d2e3488fdca00cae44856d8ab63b8f3906296。
- [52899668405](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/52899668405) job163771113495：独立对照实际成功；原不可更改的avatar/timeline门槛分别在双精确树**均失败**1323≠51、544≠200，与本地重复完全相同；保护ChatDrawer blob71c1883effac24eee8214117c9cfa098fefbee5e，仍逐行查找/重复日期解析。原历史before模式保留功能断言，双树实际均通过且逐字节相同：avatar 1323/149、重绘+50、0 profile GET/写；timeline100行544/+302与9行76/+43、两个本地拦截的失败模拟发送路径一致。没有降阈值、没修改原脚本、没修保护路径；只确认本次学生store不引入这两个继承缺陷。实际Dashboard malformed16托管通过，本地primary9通过。此两项性能门槛依旧未满足，列入生产No-Go复核。
- 本地补充证据5f8ae8717b75e60370f2b141d0cd057e31696f5e：B2响应未完成时旧版只有A2 flat、分组为空，候选仍保存完整A1/B1，B2完成后一起显示A2/B2，当前两课503空、重开恢复。实际token mock控制非真实登录/角色切换测试。另本地current异常列表结构/部分失败双方语义一致。
- 下一轮实际只读：教师社区→帖子递归回复(parent8,page1)503无提示、无Retry/Load more，另一线程正常；page2旧结果保留且Load more重试成功；离页无后续读。双精确树各3例，原始日志逐字节相同。证据[57e36c9c](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/tree/57e36c9c16ede330de48d3b11115502dce228c3f/scripts/engineering/diagnostics/recursive-reply-read)，非保护CommentThread.vue。仅下一轮修当前子回复读取状态并保留既有写入、分页和线程隔离，不覆盖老独立分支。
- 产品1af71f6fbe33707db07db3b468fd66d676474bf3 tree7b2604290e558f1270e131061fd949021d88207d FE17b22322e147ff9e1ca9d5d270958c0f8fc3e018，BE不变，累计CI待核验，未合并/部署。
- 最终累计[52900034842](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/52900034842)实际双绿，jobs163772306576/163772306992，163 Java零失败/错误/跳过、24 Python、20 Node、严格Vue/Vite、原生MySQL、H2 27测量批。额外[受保护抽屉性能对照记录](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/tree/0e4308f205e2411bc9ede30ad73e4e7885d2e0c7/scripts/engineering/diagnostics/chat-protected-performance)，模板化临时路径已规范化，保留原始哈希及两版一致测量；性能门槛未满足。No-Go不变。