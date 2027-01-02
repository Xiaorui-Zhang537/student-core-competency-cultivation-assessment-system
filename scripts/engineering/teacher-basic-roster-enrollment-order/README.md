# 基本教师名册：拒绝把选课明细 SQL 缩成两列

**决策：不修改业务代码。** 原查询 `ORDER BY e.enrolled_at DESC` 没有第二排序键；即便保留同一条 LEFT JOIN，MySQL 在时间相等时也可能因 SELECT 列改变而返回另一个行序。基本名册先按此顺序枚举行，再按页截取，所以可观察行为发生变化。擅加按 ID 排序属于定义新行为，不是等价优化。

## 核验基线

- 草稿 #5 `244ec9300dd7373274965dbf99b948722af035cf`；重建树 `b06ba5dd45fe8605108dfb3ab7191b81334a4e19`；评分树 `3d45db03d71f807fd276974c0ae39dad9feea7ae`；组合树 `74ad3bbd8131cb42d22de7eb483ca0412371628c`。
- 候选只将该名册的 enrollment 查询变为 `SELECT e.student_id AS studentId, e.progress`，保留 `FROM enrollments e LEFT JOIN users u ON e.student_id = u.id WHERE e.course_id = ? ORDER BY e.enrolled_at DESC`。其他调用者不变。
- 避免第二处隐蔽变化：原 MyBatis 默认跳过 SQL NULL 的 setter，Enrollment 的初始 progress 为 0.0。裸 record 与之不同。最终拒绝的候选已换成带同一初值的 JavaBean，并测过开/关 callSettersOnNulls 两种情况。

## 为什么通常的检查没有抓到

- Java 17 `mvn clean verify`：原树 51/51，候选 53/53。
- 原/候选打包 JAR 分别接本地 H2，使用合成教师账号登录。9 组常规教师基本名册 GET：201 名册、按昵称和学号搜索、分页、无匹配、空课、越界、501 人/503 行全部及第二页。混合组含三种状态、同一时间重复和第一条 NULL 进度。两个版本均只发了 9 条名册选课查询，9 组完整 data 对象合并成排序键 JSON 后完全相等，SHA-256 `00ab7deb8a94e9c1746299fb59d55c02f8a630740cc6f7ce2e6d071b0541838d`。这不是 MySQL 端到端验收。

## MySQL 8.4.13 离线反例

`python replay.py /path/to/mysql-dist /path/to/backend`。脚本仅用临时数据目录的初始化 SQL，执行后自动清理；无服务监听、无网络连接和真实账号。对照同库的 12 列旧查询与 2 列新查询；结果仅写到临时目录（INTO OUTFILE）。旧查询来自 Mapper XML，重用相同的 FROM、JOIN、WHERE 和 ORDER BY。核对每个 `(student_id, progress)` 含重复的结果集合，再比较逐行顺序和前 10 行。合成 users 表仅含查询使用的字段；两种选课表保留原列及查询索引，一种带原唯一约束，另一种保留历史重复选课。它不是全应用 MySQL 回归、性能基准或线上数据。

- 201/503 行（1/7 个时间桶）：两种缓冲大小下都没观察到差异。
- 1,001 行、97 个时间桶、32 KiB 排序缓冲：**506 个位置变化**；前 10 行成员相同，显示次序不同。带唯一约束和历史重复两种夹具都复现。
- 4,001 行、97 个时间桶、32 KiB：**3,895 个位置变化**，而且前 10 行的成员也变了。具有原唯一约束、每人仅一条选课时同样复现。
- 所有组的行数和含重复的结果集合一致；256 KiB 下这四组未观察到行序差异。这里只报告实测配置，不断言某种排序实现、线上发生频率或总是固定的旧顺序。完整矩阵见同目录 CSV。

不提交候选投影、不改表、不部署。如果另行批准稳定时间并列时的排序和分页契约，应作为独立行为变更评估，而不是作为本轮修复。
