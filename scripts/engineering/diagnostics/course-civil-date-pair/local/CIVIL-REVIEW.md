# 课程编辑：保留纯日期的日历语义（第二份独立候选）

首项产品基线 commit `ff871b1312db51a2891bccd2297c095226435aa0`，完整树 `dc6b16420f59dbcefef88843c4cfd2b830e76955`，frontend 树 `76882d1ad39426cee71df7edaa3639c1742b7300`。独立候选完整树 `ac763ab75df1c2f1390e9a42b67ddd4836289afb`，frontend 树 `4006badcfcd716f550252695a355870a58dbaf5d`。只改 `frontend/src/components/ui/inputs/GlassDateTimePicker.vue`，blob `e67dc17f0a34bf0b1b2d80d3f6ccd738ba4cab10` → `055bb30f8521c6a91f39ad10a5c43b565d262d8d`。最终源文件另存为 `civil-verified-GlassDateTimePicker.vue`。

**复现。** 教师课程编辑页，合成存量日期 2099-05-11。香港两版都显示 5/11。洛杉矶原版第一次显示及高亮的是 5/10。显式选择 5/17 并保存，实际合成 PUT 为 2099-05-17，但关闭、刷新列表、再打开后显示 5/16。日期正好在 1 月 1 日时，原版 LA 的日历甚至打开在上一年的 12 月。候选中香港与洛杉矶都正确显示、选中、提交、读回所选日期。

**变更界线。** 仅在 dateOnly 且文本严格为四位年、两位月和日的 YYYY-MM-DD 时，按本地日历构造日期并对年月日反校验。非闰年的 2/29、非法月份等不展示其他日期；显示未选择，不重写存量数据，也不等于新增服务端校验。用户显式选择有效日期并保存，可正常修复。带 UTC 偏移、带时间、旧式非规范输入继续走原解析；未改格式化、舍入、其它时区策略、接口、验证、鉴权或业务数据。

**验证结果（合成数据，仅本地浏览器；不是上线、不是整个平台 SLA）**
- `civil-pair.cjs` 精确前后各 18/18，在香港与洛杉矶各测 9 个课程编辑场景：普通日期、闰日、跨年、无效闰日、无效月份、带时区偏移、带本地时间、存量非规范日期及空值。读取实际高亮、真实导航、正常教师保存入口、模拟 HTTP 请求、刷新后再次打开并读取；对合法提交核对另一端日期未被更改。
- 候选上首份日期时间回归 **13+1** 均通过（双时间窗并行、确认与弃用草稿、快捷输入、空值、非步进分钟等）。
- 另有候选 **4/4** 存量非法日期修复用例（两种无效值 × 两时区）：关闭并不发送请求，显式选择后保存/重开标签与请求一致。
- 首项与第二候选各已验证严格 Vue/Vite + 30/30 原生前端测试。184 个独立产品路径与 198 个现行保护路径无交集。当前未修改 main、个人 Mac 或生产数据；远端 CI/推广由父任务处理。

**文件。** `civil-exact-before.log`、`civil-after.log`、`civil-datetime-regression.log`、`civil-invalid-recovery.log`、`civil-build.log`、`civil-unit.log`、`civil-verification.txt`；`civil-pair.cjs`、`civil.patch`、`post-pr8-course-civil-date-pair.yml`。后者是已锁定首项产品 SHA 的可运行版本（不是模板）。Hosted 流程先复核完整树及路径保护，严格构建两侧，再执行每侧 18+13+1 个浏览器用例。不要用未替换占位符的 .template.yml 推送。
