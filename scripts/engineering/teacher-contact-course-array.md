# 教师通讯录：课程列表回退

未指定课程时，聊天抽屉优先读聚合通讯录。聚合请求失败或没有分组，才加载教师自己的课程，再逐课读学生。原版把课程列表当成有 `data` 或 `items` 字段的对象，遗漏实际接口返回给调用方的数组，因而显示空名单。

`TeacherController#getMyCourses` 将列表放在成功响应的 `data`；前端响应拦截器返回这个 `data`，`teacherApi.getMyCourses()` 声明返回数组。修复只限于此处：先识别数组，保留旧的两种包装数组；非数组不当作课程遍历，无编号成员跳过。没有改变接口、角色规则、逐课顺序或查询大小。

回归脚本 `scripts/engineering/full-candidate-mysql/drawer-course-array.cjs` 使用双课程合成教师和真实聊天按钮，拦截 HTTP，不读取真实用户数据。聚合 503 时，实际形状下，原版读取一次课程列表却没有逐课请求；候选读取课程 25、26，各一次，显示对应的两组学生。课程 25 的学生也在课程 26 时保留其两次归属。较慢课程不阻止先到的学生被读取；某门课程暂不可用，不阻断后续课程。已有课程上下文直接查该课，聚合正常时不增加请求。该变化恢复缺失数据，不是延迟或吞吐优化。

运行：`node drawer-course-array.cjs <dist> [--before] [--smoke]`；与同目录的聊天回归共用 `PLAYWRIGHT_MODULE` 及 `CHROMIUM_EXECUTABLE`。默认验证 13 种情形，`--smoke` 只验证 5 种核心情形。
候选组合树：`2e0e4091f1662cf88bd5a2d4ef4d296f02dc70bd`。
原生 MySQL 验收独立检查课程列表与逐课名单的实际 HTTP 响应形状。
