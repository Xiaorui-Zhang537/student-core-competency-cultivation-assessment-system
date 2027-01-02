# 学生仪表盘：返回页面时旧快照重复读取并提前解除加载状态（仅诊断）

被测真实编译源树 `119d63f4025451ba40c9bbd5f4060f400192519c`，构建文件清单 SHA-256 `18f385f8b28a2e5bd863442104988cb539391bcea205832fecac4278298d73cd`（221 项）。采用正常 SPA 导航、Playwright Chromium 158，以及本地拦截的合成 GET。没有调用实际服务器、写入业务数据或修改生产源码。

复验：`PLAYWRIGHT_MODULE=... CHROMIUM_EXECUTABLE=... node dashboard-remount-diagnostic.cjs DIST`。夹具 Git blob `fb3f41cee5e8b27139eb219be595c3b632f318de`；SHA-256 `685c05e727ed118fe07eda567c18df2e61c330ce77f205320e1031733136e802`；实际日志 SHA-256 `1f18a07ec6264d5778a9b4abd0494eb028a2b35f0d4486a8c492334392ac7e03`。

1. 第一次访问仪表盘：聚合 GET D1 返回五项待提交作业（101..105），五个作业提交记录查询 S1..S5 均正常完成（后端成功但没有 data 的无记录 envelope）。
2. 导航到我的课程，再返回仪表盘。拦截并持有第二次聚合 GET D2；D2 本应返回新的空待提交列表。仪表盘挂载时立即重发相同的五个旧作业提交记录查询 S6..S10。
3. 在 D2 仍然被明确持有时，五个旧作业卡片再次出现，而且 studentStore.loading 为 false。S6..S10 均完成后才释放 D2；D2 返回后旧卡片消失。
4. 实测 2 个 dashboard GET、10 个 submission GET，其中第二次访问的 5 个从旧快照发出，而新快照不需要任何 submission GET。无写请求、无浏览器错误。

定位：`frontend/src/features/student/views/DashboardView.vue` 的 immediate watch 和每次挂载新建的 `frontend/src/features/student/utils/dashboardSubmissionChecks.ts`。前者可能在本轮聚合尚未接受时对旧数据发起查询；后者仅在单次挂载中去重。提交查询的全局加载状态与本轮聚合所有权不一致。两个主要文件不在用户保护路径清单。

下一轮建议：让所属仪表盘挂载仅在本轮聚合接受后调度检查，明确区分当前有效快照、旧快照的失败提示、检查的阶段性状态；生命周期令牌防止离页发起补读/覆盖当前 owner。保留真实业务过滤、失败再试、当前同 ID 的正确提交状态、成功空列表和老调用者。后端 AssignmentMapper.findPendingAssignments 目前没有与计数查询相同的状态/时间过滤且属于保护路径，不能以去性能开销为由直接删去前端检查或擅改该 mapper。诊断没有推断生产环境影响比例、真实延迟或成功率。
