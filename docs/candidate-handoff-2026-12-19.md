# 12 月 19 日试点候选验收快照

**No-Go：隔离回归通过，未获试点或部署批准。** 本表记录已完成的一次验收，不随草稿分支移动。历史依据与签认清单见[上一份交接单](candidate-handoff-2026-12-18.md)。

| 项目 | 本次固定记录 |
| --- | --- |
| 组合来源 | 重建 `b06ba5dd45fe8605108dfb3ab7191b81334a4e19` + #3 `3d45db03d71f807fd276974c0ae39dad9feea7ae` + #5 `5dade3cc3f51330601dc9fb80dad6926dd367279` |
| Git 树 | 整体 `00c998928f707151bcc68da1272212dc518bf058`；前端 `6aa02315c04aeef282b8d7f289a88fc618ee2d07`；后端 `9ede350d4921012b80d83b3b35deec9a3a0e2887` |
| 实际验收记录 | #4 工作流提交 `13fead9a1560a3c6e33354d25a868a325466bb49`，[隔离课堂及恢复作业](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50429807937/job/155600190689) |
| JAR SHA-256 | `d7b1548c062589166462e41f7e90711f754527d60c9d5db0f360e7cecdaf880d` |
| 前端逐文件清单 SHA-256 | `cffe65cfd24e2068de9d9d2f40996c1880be8fbbabb34771d76612c08d7beb08`（是清单，不是 ZIP） |

- 52 项 Java、26 项 Python 检查通过；原生 MySQL 8.4.13 与 Chromium 合成课堂回归通过。数据库和附件冷恢复含启动用时 21.2 秒；旧版回滚仍能读回合成提交、成绩、反馈和附件。这是单次隔离演练，不是生产恢复目标。
- 合成浏览器验证批改历史列表首次解析 16→6；同一条记录替换后评分展示更新，详情文本导出不变。不涉及模型、评分规则、生产数据或线上时延。
- 该次运行的 Actions 产物列表为空。日志中的散列不能用于取回文件；也不能用另一次打包替换这一批。先确认留存位置、可见范围和时限，再留存并独立取回同次验收的二进制、前端目录及清单，用[离线核对工具](verify-tested-artifacts.md)核对。角色和数据一致性、目标环境恢复路径及试点负责人授权仍待分别签认。

## 14:18 香港时间补录：最近一批已完成验收的组合

本节仅记录对应运行，不更新上面的历史快照，也不自动认可后续提交。

| 项目 | 记录 |
| --- | --- |
| 固定来源 | 同上重建与 #3，#5 `1edbd569bcb04b1beda22013a1a85f001287e560`；#4 工作流 `777b87e7e8dc8552b577da5403caaebb1973ca16` |
| Git 树 | 整体 `a711cd8d0b0077b68389893f59dd89f1cf8fdd33`；前端 `9a499c86dfdf41425e2ecc9e46138b5c8570740f`；后端 `9b5104692bccbd3fd74d54551612ac04a86b8e53` |
| [验收作业](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50452674684/job/155674163487) | 53 项 Java、26 项 Python，原生合成课堂、14.9 秒冷恢复（含启动）、旧 JAR 回滚读回提交、成绩、反馈和附件均通过。 |
| 被测 JAR SHA-256 | `b1608a3e3e857181efdaf3cced0f59ccceb1ba2badcc9465131637fdaa9323f8` |
| 被测前端清单 SHA-256 | 210 文件，`2d9ee60179528769f2a28388666c43569ee8005385ed4cff79151d73fe84fbfd`（逐文件清单，不是 ZIP） |

该运行的 Actions 产物列表也为空。**不可从本表的散列恢复文件。** 同次产物的批准留存与独立取回核验，以及真实试点角色、数据一致性和回退授权，仍是互相独立的放行条件。
