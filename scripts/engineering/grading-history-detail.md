# 教师批改历史：详情跟随最后一次选择

同一位教师先查看记录 A，再查看 B。原页面按响应完成顺序打开详情：如果 B 先返回，A 随后就会覆盖 B；即使教师已经关闭 B，旧 A 也会重新弹出。这里修复的是已有记录的展示，不执行批改。

只改 `TeacherAIGradingHistoryView.vue`：为当前页面实例的手动选择/关闭设置序号。异步响应只有与当前序号相符时才写入详情。初次访问带 `?openId=` 的页面时，在等待初始列表之前记录序号；若用户已手动选择，就不再发起或采纳该次自动打开。没有增加缓存、重试、取消或全局状态；没有修改列表查询、删除、评分、权限、供应商、后端或数据库。

## 合成浏览器对照

基线组合树 `d4a7a86e9f19701bf0318856759cc624810bac89`，候选组合树 `4a7f2acbbe39f2d3c2444e5df87ce592eb171003`；对应单文件 blob `744a67b0c5f225007c340b5cbc78b86c049cc82c` → `976fdc94af2fd33a5e0be1e66cfc80fdf66a438f`。分别在空目录构建生产前端（Node 24，`VITE_API_BASE_URL=/api npm run build`，各 210 个文件）。使用 Playwright/Chromium 打开真实路由；列表与详情均为该教师的合成数据，拦截 GET，拒绝其他 HTTP 方法，不运行模型。

| 操作 | 原行为 | 候选行为 |
| --- | --- | --- |
| A→B，B 先返回，A 最后成功 | B 被 A 覆盖 | 保持 B |
| A→B，B 仍在途时 A 返回 | 暂时显示 A | 保持关闭，B 完成后显示 B |
| B 请求失败，旧 A 随后成功 | 弹出 A | 保持关闭；手动重试 B 能打开 |
| B 成功，旧 A 返回 503 | 保持 B | 相同；既有 503 诊断保留 |
| B 成功后用底部关闭按钮或标题栏 × 关闭，再收到 A | 两种关闭后均重新弹出 A | 两种均保持关闭 |
| 路由 openId=A 的详情在途，手动打开 B，A 最后返回 | 自动打开 A，覆盖 B | 保持 B；已发出的 A GET 不取消 |
| 初始列表在途，搜索取得列表并手动打开 B，初始列表最后完成 | 又发送自动打开 A 的 GET 并覆盖 B | 无这次多余 GET，保持 B |
| 普通 openId、自动打开 503/空数据、手动重试/空数据 | 正常自动打开；失败或空数据不打开；手动重试成功；手动成功但空数据时回退列表行 | 保持原路径及回退 |

从 `scripts/engineering/full-candidate-mysql/` 执行：

```sh
node grading-history-detail.cjs /path/to/baseline-dist --before
node grading-history-detail.cjs /path/to/candidate-dist
node grading-history-detail.cjs /path/to/candidate-dist --smoke
```

`--smoke` 只跑底部关闭后旧响应到达、初始列表延迟后自动选中与手动选中冲突两组。标题栏关闭单独在全套中验证；不声明点背景关闭已验证。原有 `grading-history-order.cjs` 的八组列表/常规详情行为也在候选构建通过。这里不衡量端到端性能、真实数据并发，也不是发布、部署或授权验证。
