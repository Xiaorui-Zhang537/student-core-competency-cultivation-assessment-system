# 试点发布证据与待办

## 当前候选：2026-12-22 17:20（香港时间）

**隔离验收通过，生产发布仍为 No-Go。** [完整验收作业](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/51018029513/job/157510660277) 固定 #5 `fd80c8a528ac40860cca61201704c47deb20c41f`、工作流 `bbb186ef2463f5638198430f7cf36672a157bf69`、组合树 `24d9363bef5f81da7d3ca02d4994c7e2ce22f6e4`，前端 210 文件清单 SHA-256 为 `5b07afbb3df3657cc01fedc96eb3ab6956ad6e53130e8bd6fcffebca5e1f61ce`。

- 学生课时笔记仅在成功读取字符串内容后开放编辑和保存；暂时读取失败或响应不合契约不再误显为空笔记，支持中英文提示及仅重读笔记。真实空笔记可正常保存。[合成浏览器对照](../scripts/engineering/full-candidate-mysql/student-lesson-notes-recovery.cjs) 前后各 7 组，连续两次 503 后第三次 GET 恢复原笔记，才允许用户编辑；旧版失败时仍可编辑。全部保存请求均为本地拦截模拟，无真实写入或进度 POST，七条其他课节读取各一次。空/非空、异常格式、网络错误、离页和语言切换通过；8 个既有元数据重试检查通过。非跨设备并发防覆盖保证。
- 54 项 Java、26 项 Python、原有 27 条浏览器检查及追加专项通过，包含笔记恢复与合法空笔记冒烟。隔离 MySQL 8.4.13 冷恢复含启动 17.3 秒，较早版本回滚及雷达角色、缓存和 CSV 对照通过。
- 该次运行未列出留存产物。真实角色与数据范围签认、独立的恢复与回滚验证、在获准位置留存及独立核对同一候选产物仍待完成。管理端模型可见性保存接口未恢复，真实模型联调未获验收。本次仅为隔离候选，未部署生产。

## 上一候选：2026-12-22 16:21（香港时间）

**隔离验收通过，发布仍为 No-Go。** [完整验收作业](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/51007243468/job/157474392713) 固定 #5 `b9b45fb1ee353cb3e5c7cda652fa5e806ebd6d39`、工作流 `31b8dd187e1d6afe339f5c90aeb4fc028ffa0b7b`、组合树 `e85c5c43c3db854acdf5e76bbc86937fde60410e`，前端 210 文件清单 SHA-256 为 `e468b50f71f556c91bf7c203fa6b575f71444b83e753aed98c6c70f9b5eedf97`。

- 教师作业提交名单的课程学生读取失败时，保留已取得的行并明确提示名单可能不完整，避免误报暂无提交。仅重试缺失名单，不重读成绩、提交或统计，恢复后仍保留状态与关键词筛选。较新整页读取和离页优先。[合成浏览器对照](../scripts/engineering/full-candidate-mysql/teacher-submission-roster-retry.cjs) 前后各 7 组；连续两次失败后恢复目标 GET 5→7，仅名单 1→3；无提交但有学生 5→6；真实空、无课程编号、主要列表失败重试仍分别 5、4、9。另验证离页和更新后的旧名单不覆盖新列；后者使用完全拦截的现有提醒响应，未发真实通知。既有 5 组状态/搜索、6 组初始加载及 10 行四次语言输出通过。不改评分、权限或提醒逻辑。
- 54 项 Java、26 项 Python、原有 27 条浏览器检查及追加专项通过，包含新增三条仅读名单冒烟。隔离 MySQL 8.4.13 冷恢复含启动 15.3 秒，较早版本回滚及雷达角色、缓存和 CSV 对照通过。
- 该次运行未列出留存产物。真实角色与数据范围签认、独立的恢复与回滚验证、在获准位置留存及独立核对同一候选产物仍待完成。主分支、火山和生产未改。

## 较早候选：2026-12-22 15:55（香港时间）

**隔离验收通过，发布仍为 No-Go。** [完整验收作业](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/51002193878/job/157457729017) 固定 #5 `72658fa2d1b52179748e63cadf45ed94e21e511c`、工作流 `9dc0b7e165b2f1398398c7024df22e6789d2b7c1`、组合树 `d817e8e51917c67a516814dab77187b79a088ad3`，前端 210 文件清单 SHA-256 为 `31002a54cad02cd04c8596f76d27af229cdaf1ce35f0ab7b079b0a2e30ebda38`。

- 学生「我的作业」首屏两项独立读取并行，课程筛选选项不再阻塞列表并造成误显暂无作业。带 courseId 深链仍只读一次指定课程列表。[合成浏览器对照](../scripts/engineering/full-candidate-mysql/student-assignment-initial-load.cjs) 前后各 9 组，普通入口选项慢、503、空与选项先返回，课程深链、搜索、迟到旧搜索响应、列表重试、离页。正常首屏仍一次列表和一次选项 GET；候选在提前搜索/离页时可能多一次已启动的默认列表读取，旧列表迟到不再继续读徽章。原 10 个筛选/徽章及 3 个状态/按钮控制通过；无非 GET 请求或页面错误。不宣称总请求减少或生产延迟，接口、评分及权限不变。
- 54 项 Java、26 项 Python、原有 27 条浏览器检查及追加专项通过，包含新增首屏慢选项与搜索竞态。隔离 MySQL 8.4.13 冷恢复含启动 18.8 秒，较早版本回滚及雷达角色、缓存和 CSV 对照通过。
- 该次运行未列出留存产物。真实角色与数据范围签认、独立的恢复与回滚验证、在获准位置留存及独立核对同一候选产物仍待完成。主分支、火山和生产未改。

## 较早候选：2026-12-22 15:21（香港时间）

**隔离验收通过，发布仍为 No-Go。** [完整验收作业](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50996621197/job/157439521629) 固定 #5 `de610b4d77774b0c65e25a8457ea2214de87a523`、工作流 `ff0e2fef999d73a77c2ccd64b08f02427a59360b`、组合树 `61de85e8c73bbf784a61df0affafff027ba5463d`，前端 210 文件清单 SHA-256 为 `3295feff7e144fffedf459bb7379e2df016eb6321ac59db9cbaed2aab37c441a`。

- 学生课程详情的目录遇暂时性读取失败可独立重试，不重读课程、课时进度、资料、作业和参与者；重试期间禁用重复操作，恢复目录后复用进度，继续学习等待课时进度并选择正确的下一课。真正空目录、非暂时错误以及详情失败的整页重试保持各自行为。中英文错误提示。[合成浏览器对照](../scripts/engineering/full-candidate-mysql/student-course-lesson-list-retry.cjs) 前后各 12 组，连续两次 503 后恢复合成课时 12（目录 GET 3 次，课程和两类进度仍各 1 次）；整体进度失败时以已读课时进度显示 50%。另有延迟进度、离开页面、408、429、业务 503、404 和空目录；没有非 GET 或页面错误。原有 13 组详情及 8 组继续学习检查通过。不改提交、权限、评分或模型。
- 54 项 Java、26 项 Python、原有 27 条浏览器检查及追加专项通过，包含新目录重试冒烟。隔离 MySQL 8.4.13 冷恢复含启动 22.2 秒，较早版本回滚及雷达角色、缓存和 CSV 对照通过。
- 该次运行未列出留存产物。真实角色与数据范围签认、独立的恢复与回滚验证、在获准位置留存及独立核对同一候选产物仍待完成。主分支、火山和生产未改。

## 较早候选：2026-12-22 14:19（香港时间）

**隔离验收通过，发布仍为 No-Go。** [完整验收作业](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50986955482/job/157408137071) 固定 #5 `e08eec9d9413ebe7c7684431797de1f476e6eed0`、工作流 `fb098dd014ce45ec21e5496afa83e9ca3bb32cc0`、组合树 `5d3769025a958cbafa63722ab415807d4df25944`，前端 210 文件清单 SHA-256 为 `9fc993664d8d801b430caeaecd01000f9aa105fa765cdd4b02271efc7f67c387`。

- 管理员课程成绩排行读取失败不再误显示无内容，支持原地重试；保留页码、每页数量和已选学生编号，排行失败仍清空旧列表；已有右侧分析不重复读取。首屏失败恢复有默认学生时补读一次雷达和解析，恢复为空不补读。[合成浏览器对照](../scripts/engineering/full-candidate-mysql/admin-grades-ranking-retry.cjs) 前后各 7 组，首屏、第二页、每页 20 条、恢复空、真实空及整页重试后迟到成功/失败，旧排行不覆盖新结果。重复失败及恢复仅重试原排行参数（首屏新增必要的默认学生分析），无非预期请求或页面错误；四组既有首屏检查与姓名刷新检查通过。不改导出、排名算法、评分、权限或模型。
- 54 项 Java、26 项 Python、原有 27 条浏览器检查及追加专项通过，包含新增三个排行冒烟；隔离 MySQL 8.4.13 冷恢复含启动 15.0 秒，较早版本回滚及雷达角色、缓存和 CSV 对照通过。
- 该次运行未列出留存产物。真实角色与数据范围签认、独立的恢复与回滚验证、在获准位置留存及独立核对同一候选产物仍待完成。主分支、火山和生产未改。

## 较早候选：2026-12-22 13:18（香港时间）

**隔离验收通过，发布仍为 No-Go。** [完整验收作业](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50977160117/job/157376274897) 固定 #5 `81973743e41bcdf36e10b6a4a875956f2e3df33d`、工作流 `22b698ccd6397aba82808ca07a67c37e55b0ed0f`、组合树 `cc7f47df1064f802c872805e6a29e75ccb8ec65d`，前端 210 文件清单 SHA-256 为 `5a636ed1fd2718ae7c4bcfdca1e9316d3b21598d2f9f96283527707309ef3bed`。

- 教师和管理员分析页共享学生选项构建，移除仅按学生编号和语言判断命中的手写缓存。同一批学生名称刷新后，下拉选项及选中标签随数据更新，保持原排序、空选项、教师完整名单优先及回退规则。[合成浏览器对照](../scripts/engineering/full-candidate-mysql/analytics-student-option-labels.cjs) 前后各 5 组，覆盖两角色当前页、完整名单、空名单及语言更新（含同语言更新）；名称刷新只发原有排行请求，四组既有学生切换检查通过。独立 Vue 响应式计数中，1,000 条选项首次编号读取 2,000→1,000，连续四次无变动读取合计 1,000→0；同编号替换仍读取 1,000 次并正确刷新名称。不代表生产延迟或所有情况下的分配开销下降。
- 54 项 Java、26 项 Python、原有 27 条浏览器检查及追加专项通过，包含新增师生两角色冒烟；隔离 MySQL 8.4.13 冷恢复含启动 20.2 秒，较早版本回滚及雷达角色、缓存和 CSV 对照通过。
- 该次运行未列出留存产物。真实角色与数据范围签认、独立的恢复与回滚验证、在获准位置留存及独立核对同一候选产物仍待完成。主分支、火山和生产未改。

## 较早候选：2026-12-22 12:17（香港时间）

**隔离验收通过，发布仍为 No-Go。** [完整验收作业](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50968590355/job/157348155703) 固定 #5 `ddd7855a61883b997f38ee1ea31075420c184a45`、工作流 `a2ef194bd8701f07d7dc3ccddd4f6c8384851a92`、组合树 `a1597d722911ada9c6ed8f8c5c4887475c3c1a9a`，前端 210 文件清单 SHA-256 为 `5722d8b249c3b74ec0b0afbaf8b14fef4bcac7aecc0188adf5c08aa5d9a9453a`。

- 管理员课程成绩面板从学生下拉框切换时，雷达和维度解析一起读取；旧学生、旧对比模式的迟到响应不覆盖当前结果。切换或清空学生立即移除前一学生的展示，已过时的串行刷新不再补发解析读取。[合成浏览器对照](../scripts/engineering/full-candidate-mysql/admin-grades-student-selection.cjs) 前后各 10 组，包含快速切换、清空、普通失败、比较模式、卸载及刷新；下拉切换全页请求 16→17（补齐当前学生的解析），重叠刷新 19→18（减少旧续读），其余八组计数不变，无非预期请求或页面错误。原 4 组首屏检查及同学生对比刷新通过。不改导出、排名、评分、权限或模型；不泛化到其他参数或页面。
- 54 项 Java、26 项 Python、原有 27 条浏览器检查及追加专项通过，包含新增四个冒烟场景。隔离 MySQL 8.4.13 冷恢复含启动 14.9 秒，较早版本回滚及雷达角色、缓存和 CSV 对照通过。
- 该次运行未列出留存产物。真实角色与数据范围签认、独立的恢复与回滚验证、在获准位置留存及独立核对同一候选产物仍待完成。主分支、火山和生产未改。

## 较早候选：2026-12-22 11:25（香港时间）

**隔离验收通过，发布仍为 No-Go。** [完整验收作业](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50960534982/job/157321596790) 固定 #5 `cce416af786af030b972cfdb684abab360b6216d`、工作流 `7a7c9500187a32d61b6e1ed159625fed384adcfb`、组合树 `24c37ea4eaaee1cd102ec59831dc98f61753f27e`，前端 210 文件清单 SHA-256 为 `41cd4fde7f1038c5a45fd44e141dc23b0851baecff96513f13c100fd86bbde4c`。

- 课程参与者接口复用原有课程头查询，不再读取完整课程及教师显示名。[独立 MySQL 对照](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50960179843/job/157320396682) 比较 9 组普通任课教师或选课学生的完整 HTTP 响应，课程查询每次仍一次，JDBC 结果由 26 列减至 3 列；原选课检查、教师和同学查询、搜索、姓名与列表顺序、空名单均一致。不改权限或评分，未测扫描量、网络字节或生产延迟。另经审查保留教师排名原逐人读取，不改变其原有并发成绩发布可见性。
- 54 项 Java、26 项 Python、已有 27 条浏览器检查及追加专项均通过。隔离 MySQL 8.4.13 冷恢复含启动 20.3 秒，较早版本回滚及雷达角色、缓存和 CSV 对照通过。
- 该次运行未列出留存产物。真实角色与数据范围签认、独立的恢复与回滚验证、在获准位置留存及独立核对同一候选产物仍待完成。主分支、火山和生产未改。

## 较早候选：2026-12-22 10:23（香港时间）

**隔离验收通过，发布仍为 No-Go。** [完整验收作业](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50951528315/job/157291832768) 固定 #5 `32eaea6a1bc9bd8cd0581e6572a9b72a73f6eddc`、工作流 `4c9018fd50b5ff36fd9f2a4a87dfeaae8409cf5a`、组合树 `90c6dfd91df2abbcad81349f4b286e9d8a328503`，前端 210 文件清单 SHA-256 为 `41cd4fde7f1038c5a45fd44e141dc23b0851baecff96513f13c100fd86bbde4c`。

- 学生学习分析只读取已选课程的编号，复用原有课程 ID 查询。已有学习进度同步也沿用该查询；课程条件与逐课程作业读取不改。[独立 MySQL 对照](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50951128991/job/157290500828) 比较同一合成数据集的 8 组完整 HTTP 响应（7 天／30 天），结果一致。每门课程读取字段从 26 列减为 1 列；三门课共 78 → 3 个 JDBC 结果值，两门课 52 → 2，空及筛除课程仍为 0。课程查询仍一次，逐课程作业读取及完成率、趋势不变。未测数据库扫描、网络字节数或生产延迟。
- 54 项 Java、26 项 Python、已有 27 条浏览器检查及追加专项均通过。隔离 MySQL 8.4.13 冷恢复含启动 14.6 秒，较早版本回滚及雷达角色、缓存和 CSV 对照通过。
- 该次运行未列出留存产物。真实角色与数据范围签认、独立的恢复与回滚验证、在获准位置留存及独立核对同一候选产物仍待完成。主分支、火山和生产未改。

## 较早候选：2026-12-22 09:17（香港时间）

**隔离验收通过，发布仍为 No-Go。** [完整验收作业](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50941144019/job/157257276309) 固定 #5 `df706d8a0ffcf6f7f717d5537589081ba6213e1a`、工作流 `8bb48610e7fdd93f322d1b843953e2c43720821d`、组合树 `c7865bfdbf04fce02c89e9bccbf7a35d2b94edf3`，前端 210 文件清单 SHA-256 为 `41cd4fde7f1038c5a45fd44e141dc23b0851baecff96513f13c100fd86bbde4c`。

- 教师从学生名单打开未指定课程的详情时，列表回来后显示首门课程的能力雷达，而不是空白。仅补上现有首门课回退，不是全课程汇总；成绩、学习活动和下拉选择不改。已有课程链接仍并行加载，无课程、列表失败或离开页面不补读；切课后，迟到的首门课结果不会覆盖新图。[合成浏览器对照](../scripts/engineering/full-candidate-mysql/student-detail-course-reads.cjs) 前后各 8 组，每组只读一次课程列表，无写请求。
- 54 项 Java、26 项 Python、27 条原有浏览器检查及已追加专项通过，包含新增首屏雷达和切课顺序检查。隔离 MySQL 8.4.13 冷恢复含启动 14.8 秒，较早版本回滚及雷达角色、缓存和 CSV 对照通过。
- 该次运行未列出留存产物。真实角色与数据范围签认、独立的恢复与回滚验证、在获准位置留存及独立核对同一候选产物仍待完成。主分支、火山和生产未改。

## 较早候选：2026-12-22 08:20（香港时间）

**隔离验收通过，发布仍为 No-Go。** [完整验收作业](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50931510900/job/157224775711) 固定 #5 `a744d35ee79a6fd1523446782e0740a017b33658`、工作流 `5c157d1e95c9f57705117157cccaa37c64d9593c`、组合树 `e043e5797ccaf6f3a397f3b8a29294b5fd79f275`，前端 210 文件清单 SHA-256 为 `e037dd94ea8f96f85a3f4216f046a1e0c2a8854ab789fe623a9c0067c65dc80b`。

- 学生「我的课程」只对筛选后的当前页每门课判定一次难度，保留同难度次序。[浏览器对照](../scripts/engineering/full-candidate-mysql/student-my-courses-difficulty.cjs) 中，12 门合成课升序从 60 次判定降到 12 次，降序从 58 次降到 12 次；缩至 6 门时分别从 22 和 16 降到 6。默认顺序和单门课仍不判定。卡片、顺序、未知难度规则和六条非轮询读取不变，切换排序或分类不发新请求。不是生产延迟测量。
- 54 项 Java、26 项 Python、27 条原有浏览器检查及附加专项均通过，包含新课程排序冒烟。隔离 MySQL 8.4.13 冷恢复含启动 18.2 秒，较早版本回滚及雷达角色、缓存和 CSV 对照通过。
- 该次运行未列出留存产物。真实角色与数据范围签认、独立的恢复与回滚验证、在获准位置留存及独立核对同一候选产物仍待完成。主分支、火山和生产未改。

## 较早候选：2026-12-22 07:18（香港时间）

**隔离验收通过，发布仍为 No-Go。** [完整验收作业](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50921252010/job/157190271976) 固定 #5 `72e2148f3da8524b6b2279b97ec401ac2524ab83`、工作流 `1cc8667a9e8c465ab3a534c8e98136217617186b`、组合树 `7d1dd2dfc4abb540cdb605e608d1d987b129f79b`，前端 210 文件清单 SHA-256 为 `97bd086a5e47591b247e5d400afa9dfa3b3dcb3f8174d1eb8843c2bf6981ff34`。

- 学生作业列表同一轮只查询一次已成功读取的提交状态，有效的空响应也不再重复读；可见作业首次失败仍补查一次，下一轮加载重新读取。[浏览器对照](../scripts/engineering/full-candidate-mysql/student-assignment-filter-page.cjs) 中，10 条合成作业从 20 条状态请求降到 10 条；含临时失败、持续失败及隐藏定时作业的混合场景从 19 降到 12，后续筛选仍读到最新状态。作业列表查询、分页、按钮、隐藏规则不变；未测生产时延。
- 54 项 Java、26 项 Python、27 条原有浏览器检查及已追加的专项冒烟通过，提交状态断言并入现有筛选检查。隔离 MySQL 8.4.13 冷恢复含启动 22.6 秒，较早版本回滚及雷达角色、缓存和 CSV 对照通过。
- 该次运行未列出留存产物。真实角色与数据范围签认、独立的恢复与回滚验证、在获准位置留存及独立核对同一候选产物仍待完成。主分支、火山和生产未改。

## 较早候选：2026-12-22 06:12（香港时间）

**隔离验收通过，发布仍为 No-Go。** [完整验收作业](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50909320723/job/157149637626) 固定 #5 `0ecca632937bd69e3ef65ac40f374364a91428e7`、工作流 `3b3f406f6c1dde282387b922e130b586e65c7e6a`、组合树 `75fcd6d609098976f573d7edf05bc30ff51cfeca`，前端 210 文件清单 SHA-256 为 `c976524d76f75da265f785580b4b00688bef61d7c3de6a6606a2c03b974ba096`。

- 管理员工具页三张工单统计卡改为一次遍历。[浏览器对照](../scripts/engineering/full-candidate-mysql/admin-recipient-search.cjs) 中，20 条合成工单的统计遍历由 60 次行访问降为 20 次。混合、空列表和刷新后的统计值相同，列表及详情读取次数与参数不变。仅减少前端工作，不代表接口或生产延迟下降。
- 54 项 Java、26 项 Python、27 条原有浏览器检查及已追加的专项冒烟通过，新统计断言并入原有收件人搜索检查。隔离 MySQL 8.4.13 冷恢复含启动 14.8 秒，较早版本回滚及雷达角色、缓存、CSV 对照通过。
- 该次运行未列出留存产物。真实角色与数据范围签认、独立的恢复与回滚验证、在获准位置留存及独立核对同一候选产物仍待完成。主分支、火山和生产未改。

## 较早候选：2026-12-22 05:21（香港时间）

**隔离验收通过，发布仍为 No-Go。** [完整验收第 2 次作业](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50898687127/job/157117592851) 固定 #5 `74f4a1457224033c7a98ea632b6ed5f95f957a2e`、工作流 `fc74931a2257d43938da68bfebfd0568be4a4401`、组合树 `3b266cfb629928d2e33f1a6839020c19801e90fb`，前端 210 文件清单 SHA-256 为 `1ab730fd0bb82d68c159b7081ef9cb9ae6a597fca17f94447acfa013205de2bd`。

- 管理员课程报告每轮分组内复用相同原始时间的解析结果。[浏览器对照](../scripts/engineering/full-candidate-mysql/admin-report-group-order.cjs) 使用 50 条含重复时间的合成报告，实际日期解析 438 → 7 次，行比较仍为 217 次，分组、历史、并列顺序、分页和读取请求一致。50 个不同时间的独立对照为 452 → 50 次。不改变排序规则，不代表线上时延。
- 54 项 Java、26 项 Python、27 条浏览器检查和已追加的专项冒烟均通过，新断言复用原有报表检查；MySQL 8.4.13 冷恢复含启动 14.6 秒，较早版本回滚及隔离雷达的角色、缓存和 CSV 对照通过。首次作业在下载依赖时遇到 Maven Central 429；冷却后原样重试通过，未改依赖或校验。
- 该次运行未列出留存产物。真实角色与数据范围签认、独立的恢复与回滚验证、在获准位置留存及独立核对同一候选产物仍待完成。主分支、火山和生产未改。

## 较早候选：2026-12-22 04:16（香港时间）

**隔离验收通过，发布仍为 No-Go。** [完整验收作业](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50887388780/job/157074480547) 固定 #5 `e3e9c279142abeba40b0f649fa4ddb4aca39ac07`、工作流 `2ac8e94051925538a49d8c2c57f22beb8a472ba9`、组合树 `b4ba47e1b610a7217f01f300612c927b1c652557`，前端 210 文件清单 SHA-256 为 `87770ca456a2fc7c6795d01f26361248b9508cdd0d80133fc9db7118e9f414af`。

- 教师及管理员在同一学生详情切课时，旧成绩响应不再覆盖最新课程的列表、总数或加载状态。[合成浏览器对照](../scripts/engineering/full-candidate-mysql/student-detail-grade-order.cjs) 前后各 11 组，共各 27 条成绩读取，课程与分页参数相同。覆盖最新列表为空、普通失败后重选、分页及快速切回；不改评分、权限或导出逻辑。此前 22 个相邻浏览器阶段保持通过。
- 54 项 Java、26 项 Python、27 条原有浏览器检查、三条切课对比作业、三条工作台重试及两条学生详情冒烟均通过。一次性 MySQL 8.4.13 冷恢复含启动 14.9 秒；较早版本仍能读回提交、成绩、评语和附件。隔离报表角色、缓存和 CSV 对照通过。
- 运行日志不是可下载的发布产物。该次运行未列出留存产物。 试点仍须签认真实角色与数据范围，由维护人复验恢复和回滚，并从获准位置独立取回、核对同一候选产物。主分支、火山和生产未改。

## 较早候选：2026-12-22 03:24（香港时间）

**隔离验收通过，发布仍为 No-Go。** [完整验收作业](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50877837722/job/157041327137) 固定 #5 `bd5d29b335e88b0b2ef4dbd699381865d20a0026`、工作流 `cd0f99a78243de38a802d4d79b676a2548da2240`、组合树 `862add133cf92bb2ee984cf278679bd323eac335`，前端 210 文件清单 SHA-256 为 `608e0e7ab570924ff451b1bcd6728b4134efa079eefc0344e3f2e4b7da111c5f`。

- 教师及管理员在学生详情切换课程时，能力雷达、学习活动各从两次读降为一次，成绩仍读一次。相关非轮询请求从 7 降到 5。[合成浏览器对照](../scripts/engineering/full-candidate-mysql/student-detail-course-reads.cjs) 前后各通过 22 个阶段，覆盖原地重选、首次加载、路由课程回退、范围切换和失败恢复。本次只去掉重复读取，不改变数据范围、成绩、模型或后端，也不是生产延迟测量。
- 54 项 Java、26 项 Python、27 条原有浏览器检查、三种切课对比作业、三条教师工作台重试场景及新增学生详情冒烟均通过。一次性 MySQL 8.4.13 冷恢复含启动 27.4 秒；较早版本仍能读回提交、成绩、评语和附件。隔离报表角色、缓存和 CSV 对照通过。
- 运行日志不是可下载的发布产物。该次运行未列出留存产物。 试点仍须签认真实角色与数据范围，由维护人复验恢复和回滚，并从获准位置独立取回、核对同一候选产物。主分支、火山和生产未改。

## 较早候选：2026-12-22 02:17（香港时间）

**隔离验收通过，发布仍为 No-Go。** [完整验收作业](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50865435992/job/156998113083) 固定 #5 `167290f123259bf8cdb4d6379f2b1be34f92ca8a`、工作流 `12407832e486edadc3fdf4dbf6f80c7ecc958e90`、组合树 `6633e4d9c9064ed58746ef545ef104cd58774810`，前端 210 文件清单 SHA-256 为 `2a93dd65208829e479f3a184dd65cd2cce0eca738046eed41e0a0bb09e3ca9c2`。

- 教师工作台区分课程列表加载失败和确实没有课程，可原地重试。失败不再自动用上次的列表选课；当前页选择不被上一轮迟到的列表覆盖。[合成浏览器对照](../scripts/engineering/full-candidate-mysql/teacher-dashboard-course-list.cjs) 前后各 10 组，真实空列表、无本人课程、课程顺序和原请求参数不变。连续两次失败后重试成功，共三条课程列表 GET，只有成功后的一对指标／成绩分布 GET。原 9 项面板重试及图表生命周期结果一致。此变更不涉及后端、数据范围、评分或火山。
- 54 项 Java、26 项 Python、原有 27 条浏览器检查、三种切课对比作业、两条独立面板重试和一条新列表重试冒烟均通过。一次性 MySQL 8.4.13 冷恢复含启动 13.9 秒；较早版本仍能读回提交、成绩、评语和附件，隔离报表角色、缓存和 CSV 对照通过。
- 运行日志不是可下载的发布产物。该次运行未列出留存产物。 试点仍须签认真实角色与数据范围，由维护人复验恢复和回滚，并从获准位置独立取回、核对同一候选产物。主分支和生产未改。

## 较早候选：2026-12-22 01:23（香港时间）

**隔离验收通过，发布仍为 No-Go。** [完整验收作业](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50854615112/job/156960193423)固定 #5 `228fb39b9a6a101b5422ed28aec45d12c56aac7d`、工作流 `49d84d8a9ffe4fe472586ccaaa7267b51c807b84`、组合树 `ebfcf2e4218b767040629e2e154091819b8ddd75`，前端 210 文件清单 SHA-256 为 `524a5c4bc29588b4e241bbff2ef64e015e7f0feda5a5617202c29dc4eadd7845`。

- 新增教师工作台的两条失败重试冒烟：只重试失败的课程统计或成绩分布，不重读另一项。真实空数据仍按原样显示；同课程重新选择或离开再回来时，迟到的重试不能覆盖新结果。[完整本地对照](../scripts/engineering/full-candidate-mysql/teacher-dashboard-section-retry.cjs)前后各 9 组，含中文、英文、连续失败、切课和离页；原图表生命周期输出一致。仅用合成业务响应，不改后端、评分、权限或火山。
- 54 项 Java、26 项 Python、原有 27 条浏览器检查、三种切课对比作业场景及两条新重试冒烟通过。一次性 MySQL 8.4.13 冷恢复含启动用时 19.5 秒；较早版本仍能读回提交、成绩、评语和附件。隔离报表角色、缓存和 CSV 对照通过。
- 运行日志不是可下载的发布产物。该次运行未列出留存产物。 试点仍须签认真实角色与数据范围，由维护人复验恢复和回滚，并从获准位置独立取回、核对同一候选产物。未触及生产或主分支。

## 较早候选：2026-12-22 00:25（香港时间）

**隔离验收通过，发布仍为 No-Go。** [完整验收作业](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50842654345/job/156918609155)固定 #5 `4c92b4600d87566dc75c130ac44de450ec10b9c8`、工作流 `41f09350cebfa31a38e02e2439381910d60e4e08`、组合树 `394dc900f8bf51bb3b16ef67219312b5e5a32d07`，前端 210 文件清单 SHA-256 为 `016bb5d14bfac6044567280b3c83f5d53f2644d02dbf59570adb2de2433bbaec`。

- 54 项 Java、26 项 Python、原有 27 条浏览器检查及三种切课对比作业场景通过。一次性 MySQL 8.4.13 冷恢复含启动用时 21.4 秒；较早版本仍能读回提交、成绩、评语和附件。隔离报表角色、缓存和 CSV 对照通过。
- [教师工作台接口对照](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50842039428)前后 8 组完整响应一致。混合合成班级中，课程指标读取的名单与作业结果行数从 33+17 变为两个计数，班级表现从 33 行变为一个计数。查询条数没变；空列表的计数仍各返回一行。这不是数据库扫描量或线上速度结论。
- 运行日志不是可下载的发布产物。该次运行未列出留存产物。试点仍须签认真实角色与数据范围，由维护人复验恢复和回滚，并从获准位置独立取回、核对同一候选产物。未使用真实学生数据和模型网关，主分支、火山与生产未改。

> [上一候选](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50830753529)已完成学生工作台时长查询优化验收。下文为 2026-12-17 至 12-18 的历史证据，“最新”指当时；另见[当时的候选验收交接单](candidate-handoff-2026-12-18.md)，不据此放行新版本。

## 先确认是哪一版

| 版本 | 源码固定值与证据 | 不能据此放行的事项 |
| --- | --- | --- |
| 主分支 | `103fda81101cc4c3b1543ac7f760fdd2d96a57b5`。缺失的三份原始 Java 文件不在主分支，候选使用独立重建实现。 | 主分支可构建或线上就是该版本。 |
| 最新完整通过（管理员人员名单隔离） | #5 `5318200b79211cef258477ad8df5c84cefc32c61`；组合树 `9f35be5f4ac0cbb018050a5ef98ac9ca5d60f3db`，前端树 `f10ee73ffe77e97eca9c4ab3fad8d537895602d8`，后端树 `13efa3b3b6e780cecd042c16c08ef6344efc2737`；工作流提交 `105f22def5137ccf58190c70f687322e7b75e80d`。独立前端构建 210 文件清单 SHA-256 `0c7ebce2975658dba6f15c4e35b9fa87e929682eae1b0c1434e9a91f47cafc3e`。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49946973419)：通过 44 项 Java、21 项 Python、隔离 MySQL 8.4.13 与 Chrome 教学及课程目录回归、冷恢复（含启动 14.3 秒）和旧版回滚；Hosted JAR SHA-256 `1596a139c24dcda08d7d8e47695170cc3f078d9ad8f1589a6f6ea1b540b3c9f4`，前端清单与独立构建一致。 | 浏览器专项仅使用合成只读列表，未验证真实账号、生产数据或上线。 |
| 此前完整通过（管理员课程搜索隔离） | #5 `6a7f1c549ab23e9fb86760ea7434751bc7a4221f`；组合树 `78a861586989fa355a6bbcd12e6c458b0d74eebc`，前端树 `06676bf781042ee6f4476c580570c71e50f7f816`，后端树 `13efa3b3b6e780cecd042c16c08ef6344efc2737`；工作流提交 `058bb564a643dcfba1747a7b61154ce66fc86e41`。独立前端构建 210 文件清单 SHA-256 `7706ab575dcbc204bdca1f4eb5c0f6444975277f3ee5e74cccc32639b92f54af`。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49938795893)：通过 44 项 Java、21 项 Python、隔离 MySQL 8.4.13 与 Chrome（含管理员搜索和名单）、冷恢复（含启动 20.6 秒）与旧版回滚；Hosted JAR SHA-256 `1596a139c24dcda08d7d8e47695170cc3f078d9ad8f1589a6f6ea1b540b3c9f4`，Hosted 前端清单与独立构建一致。 | 仅隔离合成样本，无真实数据、生产容量或发布批准。 |
| 此前完整通过（聊天历史隔离，终版） | #5 `c996cee33c9c0b0994643ecee289575325a699c7`；组合树 `bd4ed2b7c615eb466c4aa4b51fcac8706521bc0a`，前端树 `3e01b6c010c4f06daf8e565f9b115d7d4f2f5ffd`，后端树 `13efa3b3b6e780cecd042c16c08ef6344efc2737`；工作流提交 `050df45a88f0f40671625a88dd8bf52f939e8adf`。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49929255671) 通过 44 项 Java、21 项 Python、隔离 MySQL 8.4.13 与 Chrome、冷恢复（含启动 19.7 秒）及旧版回滚。Hosted JAR SHA-256 `1596a139c24dcda08d7d8e47695170cc3f078d9ad8f1589a6f6ea1b540b3c9f4`，前端 210 文件清单 SHA-256 `34f8f2ab3b44fa77fe1f1d4555a8285f0ff27b2fe827c9463766ee40c35aa05e`。 | 本轮专项浏览器测试拦截合成响应，完整 CI 另跑原生 MySQL 和真实浏览器流程；不构成真实试点或生产放行。 |
| 此前完整通过（聊天切换时去除重复加载） | #5 `85381e869fec704d6691ea8e9bf8a32019427570`；组合树 `954a6e6b71c25895df07c3969377ec4258ced104`，后端树 `13efa3b3b6e780cecd042c16c08ef6344efc2737`，前端树 `c4b8b231f91897953c5cf9eac66a8f45b29f5745`。前端 210 文件清单 SHA-256 `aa6f0125e2a0fe22e70bd198bd52fad3154aa00d362ff3fe39a2727cc1c38208`。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49915982344/attempts/2)：原样第二次通过 44 项 Java、21 项 Python、完整隔离 MySQL 8.4.13 / Chrome、师生聊天与提醒、冷恢复（含启动 18.7 秒）和旧版回滚。Hosted JAR SHA-256 `1596a139c24dcda08d7d8e47695170cc3f078d9ad8f1589a6f6ea1b540b3c9f4`。 | 仅隔离合成样本，未批准发布。 |
| 此前候选（全部已读后保留新通知） | #5 `554012f5bf5cc3d1959d2aaed4f8eaf50ea6b29d`；组合树 `b8e13aaa3937bf7037750146e0de799d2ef397b9`，后端树 `13efa3b3b6e780cecd042c16c08ef6344efc2737`，前端树 `3ad69adbad2631d23580ff8026da6fdbc79b4f58`。前端 210 文件清单 SHA-256 `863a6e3481b5b728b738d7aac3b57c805f94b32eb86c6ffef6fa8a410dc99bca`。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49905494053/attempts/2)：两次均通过 44 项 Java、21 项 Python、源码及产物校验；Hosted JAR SHA-256 `1596a139c24dcda08d7d8e47695170cc3f078d9ad8f1589a6f6ea1b540b3c9f4`。首次拉固定 MySQL 镜像被 Docker Hub 限制，原样复跑仍在镜像拉取被拒（认证失败），两次均未开始原生 MySQL、完整 Chrome、冷恢复或旧版回滚。 | 仅隔离合成样本，未批准发布。 |
| 此前候选（通知未读响应顺序，完整验收通过） | #5 `d064a8efb327ed09deefc486aedd86209b91f188`；组合树 `99b65b3de722375b07602464c9ded0916145669c`，后端树 `13efa3b3b6e780cecd042c16c08ef6344efc2737`，前端树 `f6359098b0c20005757d7bce11731a33c231bd4c`。Hosted JAR SHA-256 `1596a139c24dcda08d7d8e47695170cc3f078d9ad8f1589a6f6ea1b540b3c9f4`，前端 210 文件清单 SHA-256 `de4f6145f996aa3e823dff960ffdb99c1a8e60ac5749601aed2fb1fb05ed729c`。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49892933701)：44 项 Java、21 项 Python、隔离 MySQL 8.4.13 与 Chrome、合成冷恢复（含启动 18.5 秒）及旧版回滚通过。 | 不是生产验证，不批准发布。 |
| 此前完整通过（聊天对象头像隔离，原样复跑） | #5 `84057803bf64e7fecf51615c8eb73698489c2e68`；组合树 `902bb86e03528a311169d93df6261a3b99e757bc`，后端树 `13efa3b3b6e780cecd042c16c08ef6344efc2737`，前端树 `218f0eb7b84b70528729aaaea9331c094026730a`。Hosted JAR SHA-256 `1596a139c24dcda08d7d8e47695170cc3f078d9ad8f1589a6f6ea1b540b3c9f4`，前端 210 文件清单 SHA-256 `c3f83c6492bc1e4af1933a2f9463b5264738431ef7aa5a09fcf6bbc36a9dd40e`。[第 2 次验收](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49879506011/attempts/2)：44 项 Java、21 项 Python、隔离 MySQL 8.4.13 与 Chrome、合成冷恢复（含启动 15.2 秒）及旧版回滚通过。 | 不是生产验证，不批准发布。 |
| 此前完整通过（聊天头像请求合并） | #5 `fb3dd280a847301fcc7d3a477d31ce90ed5a67f5`；组合树 `a1afaafa6306e9522db59491bb06308711e79503`，后端树 `13efa3b3b6e780cecd042c16c08ef6344efc2737`，前端树 `dd220bc350b911837b797eaf71ec4e2b142e3b43`。Hosted JAR SHA-256 `1596a139c24dcda08d7d8e47695170cc3f078d9ad8f1589a6f6ea1b540b3c9f4`，前端 210 文件清单 SHA-256 `747ead648c7937376c45403fc9a678a504084e53f35660ea1335dd83d124f003`。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49868106632)：44 项 Java、21 项 Python、隔离 MySQL 8.4.13 与 Chrome、合成冷恢复（含启动 18.8 秒）及旧版回滚通过。 | 不是生产验证，不批准发布。 |
| 此前完整通过（学生课程切换隔离） | #5 `7bcf7391164222d0b6cc1c7c945dcdd5ef983584`；组合树 `79127e66c0a52b9178c629a8cb661a46bdfc3c0f`，后端树 `13efa3b3b6e780cecd042c16c08ef6344efc2737`，前端树 `4aa1cc730f32920ab08ca728a344b326e4506dda`。Hosted JAR SHA-256 `1596a139c24dcda08d7d8e47695170cc3f078d9ad8f1589a6f6ea1b540b3c9f4`，前端 210 文件清单 SHA-256 `8aba14843f097fd9a47d4ecbecd340d289d8f2cf44ab59590590c84a020e31d1`。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49856357385)：44 项 Java、21 项 Python、隔离 MySQL 8.4.13 与 Chrome、合成冷恢复（含启动 14.9 秒）及旧版回滚通过。 | 不是生产验证，不批准发布。 |
| 此前完整通过（学生课程进度并行） | #5 `2bf8045611666aac75d86238aaf62b04406ac2fc`；组合树 `fc0676cd4f4f756b1864b65dc98319415edc6db4`，后端树 `13efa3b3b6e780cecd042c16c08ef6344efc2737`，前端树 `b2c2f660254d6f8500eef3f9da88939255adceea`。Hosted JAR SHA-256 `1596a139c24dcda08d7d8e47695170cc3f078d9ad8f1589a6f6ea1b540b3c9f4`，前端 210 文件清单 SHA-256 `d17727dab67b4711f179cc8f4e5f6d5e474545b709b23dd75bcc3023adfbbae6`。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49828580036)：44 项 Java、21 项 Python、MySQL 8.4.13、Chrome、合成冷恢复（含启动 15.4 秒）与旧版回滚通过。 | 不等于真实试点或生产放行。 |
| 此前完整通过（学生课程封面） | #5 `5cb401346367c3137ca75eade5d18a2605b50cd8`；组合树 `495763d5b42abf5181a8af4e663f550a82d97c51`，后端树 `13efa3b3b6e780cecd042c16c08ef6344efc2737`，前端树 `8a034e83c87ed6cd21c933eaae1bc151e9d4b168`。Hosted JAR SHA-256 `1596a139c24dcda08d7d8e47695170cc3f078d9ad8f1589a6f6ea1b540b3c9f4`，前端 210 文件清单 SHA-256 `8c180bf2530a14ce154f51c0829d13d25753e0e279d63744e7a3baae9f2b2c03`。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49814790553)：44 项 Java、21 项 Python、MySQL 8.4.13、Chrome、合成冷恢复（含启动 15.4 秒）与旧版回滚通过。 | 不等于真实试点或生产放行。 |
| 此前完整通过（教师工作台图表） | #5 `968c9c6f56fb9d4d14b83170da3813afcab87f5b`；组合树 `f15cd35cd7b9e53821fd9b3538f18b27d39634bb`，后端树 `13efa3b3b6e780cecd042c16c08ef6344efc2737`，前端树 `7ee335a1803f91c933766e9363dce0eeb546b7d7`。Hosted JAR SHA-256 `1596a139c24dcda08d7d8e47695170cc3f078d9ad8f1589a6f6ea1b540b3c9f4`，前端 210 文件清单 SHA-256 `fd0116cf1698496f5c2b83d666ac11812c2179df5e08b2d4b91af460f17ba4fb`。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49804459882)：44 项 Java、21 项 Python、MySQL 8.4.13、Chrome、合成冷恢复（含启动 20.9 秒）与旧版回滚通过。 | 不等于真实试点或生产放行。 |
| 此前完整通过（教师雷达自动请求去重） | #5 `17d9ac787dc85ecbecbb77636520e13b17409a6d`；组合树 `cd12c783a69f6aecc7cf65009c5c5b0667929284`，后端树 `13efa3b3b6e780cecd042c16c08ef6344efc2737`，前端树 `ba61b0c77f74118199c19331a96fdbd2bcb65af3`。Hosted JAR SHA-256 `1596a139c24dcda08d7d8e47695170cc3f078d9ad8f1589a6f6ea1b540b3c9f4`，前端 210 文件清单 SHA-256 `e5c273086a4fb5f9b7607811996e86f46d275a69623a64e16c6032cfed5f91af`。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49792715139)：44 项 Java、21 项 Python、MySQL 8.4.13、Chrome、合成冷恢复（含启动 20.9 秒）与旧版回滚通过。 | 不等于真实试点或生产放行。 |
| 此前完整通过（雷达解析） | #5 `bc0c34411b18604838e84ac16d7aafcececef64c`；组合树 `3444077ee543b2df5a6f8b1822d39758918e7d2d`，后端树 `13efa3b3b6e780cecd042c16c08ef6344efc2737`。Hosted JAR SHA-256 `1596a139c24dcda08d7d8e47695170cc3f078d9ad8f1589a6f6ea1b540b3c9f4`，前端 210 文件清单 SHA-256 `5107e1b3fe3f3e3793c9847bc71003f00537379bca5a1c6d2bbadc69677019e9`。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49781744424)：44 项 Java、21 项 Python、MySQL 8.4.13、Chrome、合成冷恢复（含启动 14.3 秒）与旧版回滚均通过。 | 不是生产放行。 |
| 此前完整通过（单人导出） | #5 `43fdf662486e2221aa32d5d70040c82a0093af2c`；组合树 `02234505690bdc841745181237f124ad18b13995`，后端树 `17a18279d55006610df82d855db24ab227c72045`，前端与轻量名单版相同；Hosted JAR SHA-256 `9e7f0856364afb5809e0dd8ba4596fff5a24af0fe8a0cf42b806c91b14cfee10`，210 文件前端清单 SHA-256 `5107e1b3fe3f3e3793c9847bc71003f00537379bca5a1c6d2bbadc69677019e9`。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49751512171)：41 项 Java、17 项 Python、隔离 MySQL/Chrome 和合成恢复、回滚均通过，冷恢复 15.1 秒含启动。 | 单人导出继续沿用原权限、名单与 CSV 内容；不构成真实账号、真实数据、生产表现或上线批准。 |
| 此前完整通过（轻量名单） | #5 `aa823ea5206004858f7a3564b70a1c632027bd47`；组合树 `a3fefa50c3fa1e65de8de7471053fef67e94760b`，后端树 `463fd28eafcc83d5f66e5fed92eb818c0bfd95b6`，前端树 `ce5f298ead57d483f4a7c6b2eb24cfd4c792b82a`；Hosted JAR SHA-256 `28b3eaa97d9cdf40838a50065d4111389b4dbc024eee477d2b73952a29809eb1`，210 个前端文件清单 SHA-256 `5107e1b3fe3f3e3793c9847bc71003f00537379bca5a1c6d2bbadc69677019e9`。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49740686661) 通过 37 项 Java、12 项 Python、MySQL 8.4.13 与 Chrome 的教学、报表、名单、恢复及回滚；合成冷恢复 15.3 秒。 | 旧接口兼容测试模拟缺少名单字段，再向原生数据库发出旧形态请求；与独立的真实旧 JAR 回滚测试区分。未做真实账号、真实模型、生产容量与获准试点。 |
| 此前完整通过（导出修正） | #5 `900a9295ec86262446bf7ea58eb9a417dad05967`；组合树 `bb188edca1d586f9b8446cd0f6864dfb35c50f1a`；前端树 `14a5d2fb96270bd9a1e3c98eb09fabfceb0c02c8`，前端文件清单 SHA-256 `4ed13123935b0a5875cba05ece2d0b737b9bfc2305771a8974f6edf2f8e45633`；Hosted JAR SHA-256 `c3b63a9dc6801f21c1360f7f6a0aa950a8c27752cca8cdc908daa8fa1fa31919`。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49698413469)：36 项 Java、11 项脚本、Chrome 与 MySQL 8.4.13 教学、排行、报表、附件、恢复及回滚通过。三个导出入口在切课后仍以发起时的课程和学生命名。 | 文件名专项用延迟的合成 CSV 响应；同一 CI 另有原生报表导出检查。仍未做生产数据、真实模型及获准试点验收。 |
| 上次完整隔离通过 | #5 `9760085e5520ac55c27b5f7ad747020048a38408`；组合树 `93724b0e113d3dfc81d79e173f4bb60934440042`；前端树 `f34b4ea5d63707a81318d02e1eab7563a6e3f9b9`、前端文件清单 SHA-256 `83e9cc67e19a3df5c3e5aa29e39d3122289b5438516d3fa3d6548b4f7bffaa60`；后端 JAR 与 `ed8bb9ff` 的 Hosted JAR 相同。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49670316999) 在原生 MySQL 8.4.13 与真实浏览器通过 36 项 Java、11 项脚本测试及师生教学、报表、冷恢复、回滚。教师分析入口由两次同排序报表请求合并为一次；11 人夹具验证首页 10 人、下一页 1 人、正常切课、旧响应不会覆盖及大列表不完整时回退。 | 首屏承担原有大列表响应，未测真实课堂时延；并非减半全部页面请求，也不是生产验收。 |
| 上一候选（报表重构，完整隔离验收通过） | #5 `f5d03eb062d8c34e1c51173ab92848a58abb6e59`；组合树 `ed8bb9ffafb20a0d723e4f085b049e132af4a620`，后端树 `39fa96b1bb92bd6f578f211538687bf6eee69b5a`，Hosted JAR SHA-256 `c3b63a9dc6801f21c1360f7f6a0aa950a8c27752cca8cdc908daa8fa1fa31919`。[专项 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49658717299) 对照同一批 200/501 名合成学生、空课和无作业课，报表 JSON/CSV 完全一致。总课时每次报表只调用一次 mapper；MyBatis 会话缓存已消除重复数据库读取，原生 SELECT 数不变。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49659234581) 在同一组合树通过浏览器、MySQL 8.4.13、36 项 Java 与 11 项脚本测试，含教师选课、教学/评分/附件、合成备份冷恢复与旧版回滚。 | 不把 mapper 调用减少说成数据库或延迟收益；仍无生产数据、真实模型和试点批准证据。 |
| 上一完整候选（隔离验收通过） | 重建 `b06ba5dd45fe8605108dfb3ab7191b81334a4e19` + #3 `3d45db03d71f807fd276974c0ae39dad9feea7ae` + #5 `7b02f462032d4afaa159dd5e7d75cbf851260652`；组合树 `e70957f1d30b2143ae696ae073c14409b014749e`；Hosted JAR SHA-256 `7d9618f28c708ee9e8bf2e13c6c0d7e181c70e904ee082387ff6861cdee5ee4f`；前端文件清单 SHA-256 `d81ed4425abbf5222ac1293971968703ac61d5aefd3175980507c74fa2492ef5`。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49646470926) 使用 MySQL 8.4.13 和 Chrome 158，通过 36 项 Java 测试、11 项脚本测试、教学与报表浏览器流程、冷恢复及回滚。新回归覆盖工作台和排行的迟到响应、真实选课与作业选项、手动切课清除旧学生及 A/B 作业、有效直达链接与缓存。 | 部分图表和维度解析响应为模拟；没有生产账号、真实数据和真实模型调用证据。 |
| 此前待验版（Maven 限流） | 重建 `b06ba5dd45fe8605108dfb3ab7191b81334a4e19` + #3 `3d45db03d71f807fd276974c0ae39dad9feea7ae` + #5 `2651f26985adf5c3b5ad8de0e45b3bdc60c2f8c2`；组合树 `c2afb3d4bdd46d24ea99c0a8ce97fc4c504cc49a`。JDK 17 的 36 个测试和固定前端版本的生产构建通过。Chromium 用合成排行响应验明：切课时首屏排行请求 2→1，迟到的旧排行不覆盖当前课程，正常翻页。 | [本版完整 MySQL 回归](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49569481964) 固定源码校验通过，但 Maven Central 下载依赖返回 429，未进入浏览器和原生 MySQL 阶段。 |
| 上一份待完整复验版 | #5 `55bae1fb74c33a8f35fabd8c585b75a4672ebabf`；组合树 `ce138a6f52ccc9fb06cb47a1db87475b8f7d9e8e`。实际 Spring Boot/H2 + Chromium 验证了工作台切课：旧版迟到响应显示 11 人，新版保持空课的 0 人。 | [本版完整 MySQL 回归](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49526071962/attempts/3) 同样在 Maven 下载阶段受限。 |
| 此前完整通过版 | 同一重建和 #3，#5 为 `0bdeb3d3e04729d04749a022bb590ff59dfe0f49`；组合树 `08525c4a1e4763b9c2941e00ff5a33e9d154b775`，Hosted JAR SHA-256 `7d9618f28c708ee9e8bf2e13c6c0d7e181c70e904ee082387ff6861cdee5ee4f`。[完整 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49513689537)（MySQL 8.4.13、Chrome 158）：师生教学/评分、附件、通知、管理员报表、冷恢复、旧版回退读回、历史雷达通过。 | 教师切课补丁之后的完整回归、真实账号与数据、真实备份恢复时间和生产容量。 |

截至 `e70957f1` 的候选使用后端树 `bbf7a3efef5e662db4c3d32689e1be8933e3942b`；`ed8bb9ff` 包含报表课时重构；`93724b0e` 使用同一后端，更新教师分析前端。H2 本地包的散列不等于 Hosted JAR 散列。

## 2026-12-17：附件上传、提交、下载与 ZIP 交错基准

[独立原生 MySQL CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49956032895)（应用仍是 #5 `5318200b79211cef258477ad8df5c84cefc32c61`，组合树 `9f35be5f4ac0cbb018050a5ef98ac9ca5d60f3db`，工作流提交 `f6dd12998aace1451a566f3b6eccf091bd1ae99c`）。44 项 Java、26 项 Python 测试通过；原生 MySQL 8.4.13 / 完整 Spring Boot JAR 上，192 次正式流程及 4 次预热全部通过。附件同名而内容不同；逐一比对教师下载、ZIP 内容和元数据，并在每轮结束核对数据库关联、实际文件数和每个文件的散列。正式 384 次教师请求中，338 次与至少一个学生上传或提交请求在客户端计时上重叠；每轮观测到在途峰值等于配置的 4/8。

| 附件 KiB | 工作线程 | 流程/秒 | 上传 P95 ms | 提交 P95 ms | 下载 P95 ms | ZIP P95 ms |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 256 | 4 | 25.0–40.6 | 25.0–40.5 | 45.6–73.9 | 22.8–39.7 | 38.9–60.1 |
| 256 | 8 | 39.1–42.6 | 42.2–44.9 | 76.2–88.8 | 41.2–44.9 | 70.5–77.1 |
| 1024 | 4 | 23.7–30.0 | 30.1–44.5 | 34.7–47.0 | 30.7–38.0 | 76.7–108.1 |
| 1024 | 8 | 31.3–35.0 | 45.3–56.3 | 45.4–66.3 | 31.8–47.9 | 139.6–146.6 |

表内是每个配置两轮（每轮 24 个样本）的最小–最大值，排除预热；每轮 P99 等于上界样本，不拿来估计生产尾延迟。吞吐含客户端调度和 ZIP 核验，不含轮后 SQL/磁盘核对。正式轮 InnoDB 行锁等待 4–15 次、累计 13–239 ms/轮；有记录时 GC 后堆的轮内采样最大值为 52–100 MiB，不是堆峰值。1 MiB 场景 ZIP P95 高于 256 KiB，值得在下一步区分 ZIP 压缩、内存分配与 I/O 后再决定是否优化。仅单次隔离 runner、24 名合成学生、不同作业轮次；不是 200 人容量测试、失败重试验证或 SLA，不改产品代码、不合并、不部署。

可复跑入口：[附件交错基准](../scripts/engineering/full-candidate-mysql/profile_attachment_overlap.py)，输入已核对 SHA 的 JAR、JDK 17 与本机固定 MySQL 镜像；工具会创建并清理自己的隔离容器。原本的课程浏览器、回滚与恢复另见上面的完整候选 CI，本轮专项不替代它们。


## 2026-12-17：ZIP 热文件的阶段耗时

[隔离 Java 17 分测](../scripts/engineering/full-candidate-mysql/submission-zip-stages.md)验证了未改动的导出实现，并对 256 KiB 与 1 MiB 的三种合成内容分别隔离计时。1 MiB Base64 的三轮中位阶段范围：热文件读入 0.86–2.16 ms，默认压缩写入并结束条目 47.31–57.93 ms，且同线程 CPU 时间接近；结束目录、拷贝更短。仅附件设为 level 0 的诊断对照压缩阶段降到 1.09–1.72 ms，但 CSV 包体积约 7.8 倍。保留生产默认压缩，不把本地热文件结果外推到 HTTP、冷盘或生产容量。

## 2026-12-17：ZIP 读入失败与压缩等级

[导出边界和压缩等级对照](../scripts/engineering/full-candidate-mysql/submission-zip-policy.md)确认：不能把整文件读入直接替换为边读边写。模拟读到一半失败时，后者会把残缺内容写成可解压的条目。两张合成 JPEG 在不压缩时，一份 ZIP 只增加 519 B，另一份则变为 22.4 倍。保留现有代码和默认压缩；附件不可读时仍需单独确定导出提示与完整性要求。

## 实测范围

- **学生「我的作业」列表**：带课程编号直达或第 2 页切换「仅显示待处理」，10 条作业时各从 2 次列表和 40 次状态读取降为 1 次和 20 次；普通分页不变。较早发出的加载不再覆盖当前列表和分页。[浏览器对照](../scripts/engineering/student-assignment-list.md) 前后各通过 19 项；不改后端和已发出的共享状态写入。

- **管理员人员名单乱序**：给各人员页签的列表加载各自编号，旧列表、错误及结束信号不能覆盖当前加载。实际浏览器合成对照涵盖快速搜索（包括 A → B → A）、旧页 2 晚于新页 1、隐藏页签的旧响应、当前请求失败后恢复、筛选、各标签独立分页与全局统计。[前后对照脚本](../scripts/engineering/admin-people-order-diagnostic.cjs) 各通过 13 组；不涉及账号写入，不声称减少请求量。
- **管理员课程搜索乱序**：延迟的旧列表、列表错误和统计响应不再覆盖当前查询；A → B → A 后翻页不再从 12 秒缓存读回迟到值。保留状态筛选不改变统计口径、难度筛选、正常分页和页大小。合成浏览器中，旧列表引发的提前或离页后统计请求均从 4 次降至 0 次；不是正常操作请求数或生产时延指标。[前后对照脚本](../scripts/engineering/admin-search-order-diagnostic.cjs) 各通过 16 组；候选精确构建独立重跑也通过。
- **聊天历史与当前会话隔离**：终版专项受控 Chromium 覆盖切换、迟到历史、空列表回退、附件元数据、同一对象不同课程、失败重试；最终 21 个合成用例通过。表示方式不同但等价的会话 ID 不会清掉同一会话正在发送的消息。已发出的旧请求允许完成，但旧响应不再改写当前聊天历史或触发后续回退；不声称取消既有网络请求。

- **学生课程总进度与课时并行读取**：Chromium 158 合成接口对照中，故意延迟课时明细，旧版要等明细才发总进度请求；新版可先显示总进度。主接口返回零仍请求百分比接口，主接口失败仍等本课程课时明细后计算；四个正常或降级场景的最终结果一致。经课程列表切到新课或退出后，迟到的旧总进度不再触发备用请求或覆盖当前状态。此为受控顺序对照，不是生产延迟或同一路由参数切换的全面修复。[对照脚本](../scripts/engineering/student-course-progress-order-diagnostic.cjs) 使用 `playwright@1.65.2` 和 `@sparticuz/chromium@158.0.1`（或 `CHROMIUM_EXECUTABLE`），参数为生产构建 `dist` 路径、旧版加 `--before`，只拦截合成地址。
- **学生课程封面请求和资源清理**：用 Chromium 158 和合成接口对照两份生产构建，慢封面在两次筛选往返中的预览请求从 6 次降到 1 次；换封面、离页或退出登录后，迟到的旧请求不会再触发下载回退。新版创建的 3 个临时图片链接在离页或退出时全部释放，迟到响应不会重新创建。当前封面的预览失败仍走下载，保留外链与占位图，不预拉课程商店未显示的封面。以上是合成浏览器请求和资源数量，不是生产延迟。[对照脚本](../scripts/engineering/student-course-cover-diagnostic.cjs) 使用 `playwright@1.65.2` 和 `@sparticuz/chromium@158.0.1`（或 `CHROMIUM_EXECUTABLE`），参数为生产构建 `dist` 路径，旧版加 `--before`，新版可加 `--logout`。
- **教师工作台成绩图表生命周期**：两份生产构建在 Chromium 158 以合成接口对照，首次进入、切换至同分布／不同分布课程、快速切课和返回工作台时，完整图表配置各 3→1 次；连续切课再离开时，未释放的脱离页面实例 4→0。空成绩不残留、语言／主题、窗口缩放、迟到响应及接口调用次数保持原行为。仅验证事件与实例数量，不推断线上速度。[对照脚本](../scripts/engineering/teacher-dashboard-chart-diagnostic.cjs) 用 `playwright@1.65.2` 和 `@sparticuz/chromium@158.0.1`（也可设置 `CHROMIUM_EXECUTABLE`），参数为生产构建 `dist` 路径；旧版加 `--before`。所有接口请求均为拦截的合成数据。
- **教师雷达重复自动请求**：两份生产构建在 Chromium 158 用合成接口验证，直达学生（含延迟排行）、下拉切换（普通 GET 与对比 POST）和从已选学生切到另一课程，每种操作的对应雷达请求从 2 降为 1。学生解析仍各请求一次；手动刷新、同一学生重选、失败重试和迟到响应保护保留。该测试不测 SQL 或线上延迟。[本地对照脚本](../scripts/engineering/teacher-radar-request-diagnostic.cjs) 使用 `playwright@1.65.2` 和 `@sparticuz/chromium@158.0.1`；分别传入前端生产构建 `dist` 路径，旧版加 `--before`，脚本拦截合成地址，不连接真实服务。完整 CI 另外验证 MySQL 教师排行、切课、对比选项和导出流程。
- **雷达报告解析减少临时分配**：复用原字段归一化的同一正则，不改读取、评分、字段优先级或回退规则。加入 Unicode／中文别名、嵌套／扁平格式、损坏 JSON 和历史回退回归。JDK 17 本地仅解析基准（32 份合成输入、每版本 3 个预热 JVM、18 组测量、结果校验和一致）：单份内存分配中位数 6,532→3,064 B（约 −53%）。此为解析函数开销，不是导出或线上延迟。
- **班级成绩查询计划对照**：[隔离 MySQL 8.4.13 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49781024326) 复验同一教师 CSV 与排行，41 项 Java、21 项 Python 通过。导出结束后单独重放同一 SQL 摘要并核对班级均分；增加 4,000 条其他课程成绩，200 人夹具实际扫描 155→4,155 行，仍有 153 条参与均分；501 人夹具实际扫描 396→395 行，仍有 394 条参与均分。前者继续全扫成绩表，后者改走作业索引。`EXPLAIN` 估计行数与实际扫描分开记录。仅说明优化器会随数据分布选不同路径，不是发布候选提速；暂不强制索引，不改均分规则、数据库结构或业务代码。
- **全班雷达 CSV 的查询成本**：[隔离 MySQL 8.4.13 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49771325878) 在同一业务候选、同一 200/501 人合成夹具汇总各查询族的数据库语句耗时和扫描行数，41 项 Java、20 项 Python 通过。501 人首次／重复：班级成绩 266.2／191.5 ms，扫描 330,660／264,528 行（约占所归因语句耗时 20%）；班级报告 186.1／121.3 ms，返回 137,775／110,220 行。最近报告回退调用 672／668 次但仅命中 4／0 次，约占语句耗时 10%／12%，不是首要优化目标。两种规模的查询次数与前轮一致，同一轮首读与重复 CSV 字节相同，并与真实排行对账；跨次建库因并列顺序未固定，不比较整文件散列。数值是单轮语句计时累加，不是 HTTP、生产时延或提速。后续优先检查班级成绩查询形状，在保持读时点、权限和评分口径的前提下评估改进。
- **全班雷达 CSV 的大班基线**：[隔离 MySQL 8.4.13 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49758665891) 复用历史报告边界，扩展至 200/501 名合成学生。首次／重复导出 `Com_select` 计数分别为 3,684／3,207 和 9,212／8,035（每个区间含一个观察命令）；班级能力明细的同类查询分别为 333／266 和 835／668。完整名单、排序、雷达分数及各行班级均值与排行榜对账，首次与重复 CSV 逐字节相同。此为固定合成夹具的开销基线，不是生产读量或延迟。
- **不采用把排行读法切到事务重载**：两名合成学生的 Spring CGLIB/MyBatis/H2 探针中，静态数据 CSV 相同，重载也能在排行榜阶段复用读；但注入一次已被旧路径降级处理的雷达读取异常时，新路径使整单回滚。另一次在两名学生之间提交合成班级值，新旧的第二份缓存结果和最终 CSV 不同。因此不改生产实现或缓存规则，也不把整次导出包成长事务。探针是受控行为对照，不是线上故障。 [离线复验说明](../scripts/engineering/full-candidate-mysql/radar-export-session-probe.md)。
- **单人雷达 CSV 去掉全班排行**：[原生 MySQL 8.4.13 对照](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49751153919) 用同一个 11 人历史夹具，重新启动应用分别测首读和重复读。单人普通雷达 CSV 的 `Com_select` 首读 147→17、重复 107→7（计数区间含 1 次探针），首次 latest 回退 11→1 次；全班 CSV 仍为 237/197、排行仍为 73/53。普通和对比 CSV 共 14 个 UTF-8 输出与旧版逐字节一致，覆盖同名、已修完、跨课学生、空 ID 及全班排序。仅代表隔离请求，不推断生产耗时或模型表现。
- **教师排行轻量名单（原生 HTTP 字节对照）**：[MySQL 8.4.13 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49741765503) 在同一固定后端的真实任课教师端点比较 `size=1000` 和 `size=10&includeStudentOptions=true`，各做 4 次暖机后的交错测量。200 人：84,364→15,436 字节（−81.7%），SELECT 1,018→1,018，HTTP 读取和客户端 JSON 处理的中位值约 301→296 ms；501 人：203,549→28,832 字节（−85.8%），SELECT 2,533→2,533，约 647→661 ms。两组实际名单 ID 与顺序、首 10 行和四个汇总字段一致。比较的是两种单次请求，不重复计算此前两次合一次的 SQL 收益；不是浏览器首屏、线上耗时或 SLA。
- **教师分析首屏 HTTP 对照**：[完整定向 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49705827640) 使用固定后端 JAR，按“先取 10 人再取完整下拉池”和“只取下拉池”各做 8 次暖机后交错测量，首页与下拉排序和汇总一致。MySQL SELECT：200 人 2,035→1,018，501 人 5,065→2,533。两部分所需 HTTP 响应收齐的中位耗时分别 531→265 ms、1,221→627 ms。首个 HTTP 响应约 267→265 ms、610→627 ms；未压缩首包从约 4.4→84.4 KB、4.3→203.5 KB。只代表隔离 HTTP 请求序列，不代表真实浏览器首屏、网络或生产容量。空计数区间实测计入 1 次探测，故不把分两次测量的数字直接相加。

- **课程报表筛选**：500 人以上的合成课按学号导出单条结果时，MySQL SELECT 从 2,533 次降为 25 次；按高活跃度筛选的 200 人合成课，从 1,018 次降为 23 次。JSON 和解析后的 CSV 行一致，未筛选的全量导出不变。[姓名/学号对照](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49476048634) · [活跃度/进度对照](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49503213351)
- **历史雷达**：保留旧作业和提交关联、快照优先、补缺、非百分制成绩及滚动历史；教师与管理员结果一致。对于含两份 50 KB 合成长评语的课，首次报表读取中教师路径 MySQL 发送量 318,833→99,496 字节，查询次数和结果不变。[传输量对照](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49513689415) 这不是 API 响应大小、生产时延或容量。
- **运行配置**：在隔离写入负载中，连接池从 10 扩至 16 未稳定改善尾延迟，部分等待转为同作业行锁。候选未更改线上池大小。测试也没有授权改火山供应商、提示词、评分逻辑或生产配置。

- **学生课程详情切换**：实际浏览器从旧详情返回「我的课程」再打开另一课，旧版在迟到响应后混用旧课标题／课时和当前课讲师；修复后只显示当前课。当前课详情读取失败时保留错误提示和返回按钮，不用旧课数据顶替；课时单独失败时不显示前一课的课时。快速换课、浏览器后退、课程作业及继续学习链接按当前课程工作；普通切课每类请求一次，改查询串或片段不重查。使用合成数据及延迟响应对照；运行 [浏览器诊断](../scripts/engineering/student-course-scope-diagnostic.cjs) 时传入干净的候选 dist，旧版加 `--before`。这不代表生产时延或 SLA。

- **聊天抽屉头像查询去重**：在真实浏览器中延迟合成头像读，学生和教师首次打开时，同一个会话头像并发查询 3→1；教师端通用查询失败后的备用查询同为 3→1。另一个联系人仍可先加载，已有头像不发请求；错误或无头像后可重试。未读角标、置顶、取消置顶、移除会话及正常登录退出保持原流程；旧账号退出后不再触发多余头像查询。列表和名单读取未改。 [配对诊断](../scripts/engineering/chat-avatar-diagnostic.cjs)：传入干净候选 dist，旧版加 `--before`。这里是隔离请求计数，不是线上时延、容量或 SLA。

- **切换聊天对象时保留正确头像**：实际点击最近会话和联系人，旧版切到无头像的人时，列表、会话标题和消息气泡可能显示上一人的头像；候选版显示占位符或查到的新头像。同一人以数字／字符串 ID 重选时仍可沿用已知头像，带新头像时更新；直接调用打开会话与无参打开也分别验证。头像请求去重专项复测通过；消息读写及标为已读未改。[配对浏览器诊断](../scripts/engineering/chat-peer-avatar-diagnostic.cjs)：传入干净候选 dist，旧版加 `--before`；夹具和身份均为合成。

- **通知角标待定位**：[第 1 次验收](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49879506011/attempts/1) 在读取提醒后等待未读角标清零超时；相同源码、工作流、夹具和超时原样复跑后通过。没有弱化断言或修改通知代码。原因未确认，保留两次结果；后续用隔离夹具核对通知读状态、接口计数和响应顺序。

- **通知未读计数响应顺序**：在合成浏览器夹具中真正点击铃铛提醒，已读后角标先清零；分别释放迟到的旧未读查询和旧统计查询时，旧版角标重回 1，候选保持隐藏。较新查询失败时仍允许较早的成功计数，单项计数也不会阻止其他统计字段刷新。已验证单条／全部已读、删除及新提醒的相关对照，未改后端缓存和写入规则。[配对诊断](../scripts/engineering/notification-badge-order-diagnostic.cjs)：传入干净候选 dist，旧版加 `--before`。这里证明一种前端回弹路径，不证明上一次完整 CI 超时的根因。
- **全部已读后仍显示新通知**：Chromium 用真实铃铛按钮执行全部已读，服务器合成写入成功后，挂起统计或未读查询；新通知推送确认未读数为 1，再放行旧响应。另一刷新成功或 503 的四组对照中，旧版降为 0，新版保持 1。保留无新通知的归零、8 秒保护边界、失败重试及同一时钟下重叠操作。会话测试只替换合成会话标记，不代表真实账号登录。脚本见 [通知批量已读顺序诊断](../scripts/engineering/notification-bulk-order-diagnostic.cjs)。单文件前端差量，不改通知发送、数据库或服务端缓存；不指认早先原生通知超时的根因。
- **聊天切换请求去重**：真实抽屉用合成账号点选最近会话和联系人。正常换人时历史 GET 2→1，最近与课程名单刷新各 2→1，重复已读请求 4→2；单次实际加载保留原有的已读路径。空课历史仍回退，显式重选、同人换课、慢头像不阻塞、侧栏计数及失败后手动重试通过。被去重的请求遇到网络失败或 5xx 仅在同一次当前选择上补查一次；验证换人后迟到的失败不补查。本轮不处理迟到的成功历史，也不合并其他入口直接打开抽屉的读取。见 [聊天切换诊断](../scripts/engineering/chat-switch-diagnostic.cjs)。不是生产时延或权限结论。
- **管理员课程搜索测试只匹配列表响应**：[第一次 CI](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49915982344/attempts/1) 同时已通过聊天、通知、冷恢复及回滚，但搜索断言实际读到 0 而预期 1。独立合成 Chromium 让初始化列表迟到，复现旧匹配抓到同查询的草稿数响应（size=1，total=0）；列表响应（page=1、size=20、无状态筛选）仍返回 ID 7，页面正确显示。原工作流未记录查询参数，无法确定第一次收到的是哪条响应。草稿测试现限定真实列表请求，保留原计数/课程 ID/页面断言和等待上限，仅本机诊断验证该测试调整；上表绿色记录来自原脚本原样复跑。参见 [课程搜索诊断](../scripts/engineering/admin-catalog-response-diagnostic.cjs)。

## 放行时逐项签认

在记录新一轮验收前，用[候选源码钉值离线复核](release-pin-preflight.md)对照独立记录，避免以旧候选的通过结果替代本轮验收。

| 尚未完成 | 需要留下的证据 | 不通过就怎么处理 |
| --- | --- | --- |
| 后续候选变更后的完整回归 | 最新通过记录对应 `99b65b3de722375b07602464c9ded0916145669c`。如继续修改，重新固定组合树及构建散列，复验原生 MySQL 和浏览器流程。 | 不借用旧版结果为新候选放行，也不自动部署历史版。 |
| 角色与数据范围 | 按批准的测试课程核对学生、授课教师、管理员各自应看到的名单、成绩、附件、导出与通知；用合成身份，记录操作者与预期范围。 | 有错课、错人、越界数据或记录写错就停止试点。 |
| 备份、存储和回退 | 由获准环境的维护人核对 DB 和附件的可恢复备份、文件关联及散列、恢复时长、旧版读回，并记录执行人与回退批准人。 | 未确认恢复件、挂载路径或处置人，不发布。 |
| 试点批准与监控 | 负责人确认试点范围、使用日期、网关与凭据来源，明确观测错误率、提交一致性、P95 及连接和行锁等待；阈值按获准试点负载另定。 | 未明确授权不启动。出现错写、丢写或错权限立即停写复核；按签认方案决定回退。 |

这里的签认清单不是对生产执行的授权。历史版本与过程记录见 [工程路线图](engineering-roadmap.md)；复验入口见 [隔离 MySQL 验收说明](../scripts/engineering/full-candidate-mysql/README.md)。
