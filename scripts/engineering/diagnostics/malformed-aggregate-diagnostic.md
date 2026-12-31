# 学生工作台聚合异常 HTTP 200（仅诊断）
真实编译 SPA，随机合成数据，本地拦截 GET；通过正常侧边栏导航，未改应用源码、后端、权限或生产数据。此测试不推断真实环境出现率。

前一版源树 119d63f4025451ba40c9bbd5f4060f400192519c、构建 221 文件 SHA256 18f385f8b28a2e5bd863442104988cb539391bcea205832fecac4278298d73cd；本轮修复候选树 f6e04b9cd8aac744647812d0a73fe769ad3d3a57、构建 221 文件 SHA256 02b98d9ad4d32d5b24755d49847854e925f2b03ba38802bb4aba69a5d0b1acda。Chromium 158.0.8127.0。脚本运行：PLAYWRIGHT_MODULE=… CHROMIUM_EXECUTABLE=… node malformed-aggregate-diagnostic.cjs DIST baseline|candidate。

1. 首次聚合有效，72% 进度、1 个作业、列表已核对；离页再回。
2. 第二次为真实有效的空待处理列表（保留课程；73%），两版都正常展示 73% 及空状态，无额外课程回退，保证测试不是要求所有空都报错。
3. HTTP 200 但 data={} 或统一成功 envelope 缺 data，两版均把其解析成真实全空的工作台，将已接受的 72% 和作业替换为 0% 和空状态，未显示重试；两版均发起 page=1,size=5 的课程回退。空状态是本轮缺字段解释结果，不是后端真实返回的业务零值。
4. HTTP 200、pendingAssignments 为对象而不是数组，两版仍无重试并显示旧内容，未明确声明当前刷新失败。mapper 假定是数组；运行时错误交由 Vue，未纳入现有显式失败路径。
5. Java StudentDashboardResponse 针对 pendingAssignments/recentGrades/recentCourses 使用 List，服务从 mapper 填充；生产与本地 JSON 配置可省略 null。下一轮应先从真实 DTO/契约梳理哪些空值合法、所需字段、类型及可选字段，避免以“严格”为名拒绝合法空数组或真实历史兼容响应。建议工作台所属读在映射前判别响应，合法空值与错误分开；保留最近完整快照、有明确失败提示和重试、离页与并发版本检查，不调整保护路径及业务权限、评分、统计规则。

夹具只证明异常示例所导致的可见行为。不能声称线上 API 已返回这些异常数据。

复验结果：两个源树各 4/4 断言通过，无写请求；上述异常并非请求成功判定通过。Playwright 的 pageerror 事件未触发，但 nonarray 的 console 明确记录了 TypeError: m.map is not a function（基线）和 TypeError: l.map is not a function（候选），均位于 fetchDashboardData；故不能称无运行时错误。实际日志：malformed-before-final.log SHA256 74140524b6e25cbb06b75943db29e6408e057ca4981217b25cadd944ce5d0a5f；malformed-after-final.log SHA256 7c422904ce680d1e54b41e4d6fa63de8e74502d2dfb0ce6741ba2cc6ea3432cf。脚本 Git blob a54392274e2d8067f88a93af73528c8023e4dda8，SHA256 f9cc1cd2a91a4249eb209f74cd38b3dd4dcfad6d48efd32b3c21169bcc3c0cdf。
