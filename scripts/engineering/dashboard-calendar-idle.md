# 学生工作台：仅在切换日期时运行动画

范围仅 `frontend/src/components/ui/TextMorph.vue`，唯一消费者为 `SpringCalendar.vue`（学生工作台）。既有代码每个显示帧都启动下一帧，并在相同星期文字之间重复变形。现在首次展示为静态文字；点击不同日期仍沿用原时长、模糊及透明度曲线，动画结束后释放帧循环，重新选中同一天不重启。保留卸载取消和现有 props。

## 对照条件
- 产品分支基线：PR #5 `e8cf947cc508d1dc8aaeeccd766dc2fe14648d05`。基础组合树 `c59b25b201dcd50154aa7d0ff565cfbc9b5a9fe5`（后端、评分页与 PR #5 组合），候选组合树 `57ba5b779caf18bed841985d4edc62880e3d444a`。前端树 `e5f0d9e1dc922df07962f762df1eecac256c7c73` → `8d9d548bf08c6618c212ecb4b1c7846290b59f97`。后端 `5621180790c2ae5351de39ed3a0bddebb5cdb2ce` 未变。
- 独立 `VITE_API_BASE_URL=/api npm run build`（含 vue-tsc）；Node 24.24.0，构建依赖使用相同且锁文件一致的安装。每边 210 个文件。GNU 排序 SHA-256 清单哈希 `31bc905902554a3950a1d1a50c60666fafdbfe12be3959d321e3a7f4d60552b3` → `649953244d8ae4e3e088703de21fd7868ca9844e5edee17b45f6832375594868`。
- Playwright 1.65.2 / Chromium 158.0.8127.0，实际 `/student/dashboard`、星期选择按钮、我的课程及返回；拦截所有 API，仅允许合成 GET，不访问服务，拦截外部资源/WS。测试身份仅为临时浏览器上下文中的虚拟学生。启动后等待 900ms，再取 60 个显示帧。对两个星期标题 span 的直接子节点替换与样式属性变化使用 MutationObserver 计数；通过在标题写入期间标记 rAF 回调函数身份，单独跟踪该组件回调（不是页面全部 rAF）。
- 两边都实际画出了从原星期到次日的过渡、正确的次日事件；七个日期、同日重选、快速切换最终回到次日、正在两个不同星期文字之间切换时离开、重进回到第一天均通过。发起离开时的旧/新文字：Sat → Fri。两边仪表盘 GET 均为 2，页面错误及非 GET 请求均为 0。

## 每 60 帧观测
按「组件回调 / 文字替换 / 样式属性变化」列出；旧版在何处进入测量窗口会影响 DOM 计数，非性能时间阈值。

| 场景 | 原始 | 修改后 |
|---|---:|---:|
| initial dashboard | 60 / 106 / 129 | 0 / 0 / 0 |
| changed weekday with event | 60 / 120 / 0 | 0 / 0 / 0 |
| reselect same day | 60 / 120 / 0 | 0 / 0 / 0 |
| rapid changes, latest event wins | 60 / 102 / 169 | 0 / 0 / 0 |
| left while morphing | 0 / 0 / 0 | 0 / 0 / 0 |
| dashboard remount | 60 / 102 / 205 | 0 / 0 / 0 |

变化是消除未切换日期时重复变形、DOM 改写；不是整页 FPS、CPU、电池续航或生产性能结果。没有后端、接口、数据、权限、分数、模型或部署变化。无真实用户/设备验证。

复现：在包含 Playwright 与 Chromium 依赖的环境中，分别运行 `NODE_PATH=<deps>/node_modules node student-dashboard-calendar-idle.cjs <before-dist> base` 与 `... <after-dist> after`。
