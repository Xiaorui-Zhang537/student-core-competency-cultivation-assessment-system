# 教师批改历史：当前页只计算一次展示分数

**范围**：源树 `4a7f2acbbe39f2d3c2444e5df87ce592eb171003`，只改 `frontend/src/features/teacher/views/TeacherAIGradingHistoryView.vue`；原 blob `976fdc94af2fd33a5e0be1e66cfc80fdf66a438f`，候选 `94cec695a55df3e0f5090c403da09dacb93004f0`。原模板依次判断能否展示、计算进度条宽度、计算一位小数。候选用 computed 投影当前列表，三处共用同一结果；没有按 ID 保留旧页、改变解析器或将列表分数用于详情/导出。

**原生契约**：列表接口直接返回服务层的 AiGradingHistory 实体；Mapper.listByTeacher 同时映射 raw_json 和 final_score。正常写入优先提供数值 finalScore，其原始 JSON 本来就不必解析。这里的收益主要是没有数值 finalScore 的兼容路径，不代表所有原生记录、数据库或网页的加速；真实占比未知。

**方法**：基线和候选使用同一组合树、依赖与构建命令（vue-tsc + Vite），各 210 份生产输出。真实 Chromium 加载生产页面；仅返回合成教师、列表和详情，所有 API 只允许 GET。包裹原生 JSON.parse 只统计以本测试独有行标记开头的输入，原样委托底层，排除 HTTP 包装和其他应用请求。没有计时或对资源消耗作推断。

| 观察（基线 → 候选） | 原生 JSON.parse 行调用 |
|---|---|
| 首次显示 5 个可解析回退样本 | 每行 3 → 1 |
| 首次显示 1 个损坏样本 | 1 → 1（页面仍为短横线） |
| 直接数值 3.5、0，附与其矛盾的有效原文 | 0 → 0 |
| 输入查询并打开删除确认框，未确认；列表快照不变 | 额外 16 → 0；仅输入查询未证明列表重绘 |
| 取消弹窗、搜索换回同 ID 新快照后，含此前互动的累计调用 | 64 → 12 |

**业务对照**：9 行（直接值、直接零、嵌套、finalScore 字符串回退、缺少原文、坏原文、旧评价数组、代码围栏、不可转数值）逐行核对文件名、显示精度、条宽或无进度条；无 rawJson 显示 0.0，不误变为短横线。items/list 两种包装；同一 id 替换后显示从 4.5/90% 更新到 2.5/50%。选中后读取的详情为 3.25，实际浏览器下载的 TXT 文件名和内容来自详情，不是列表快照；取消删除后行不变。两次列表 GET、一次详情 GET；无模型请求、数据写入或运行时错误。未实际删除、未执行 PNG/PDF 导出、未测生产性能；真实权限/分数/模型与发布配置不变。

**复验**：`node grading-history-score.cjs <baseline-dist> --before`；`node grading-history-score.cjs <candidate-dist>`。可用 `--smoke` 保留 9 类显示、解析计数与同 ID 换版对照，跳过详情及文本下载。可通过 PLAYWRIGHT_MODULE、CHROMIUM_EXECUTABLE 选择已安装的引擎。

候选组合树：`00c998928f707151bcc68da1272212dc518bf058`。
