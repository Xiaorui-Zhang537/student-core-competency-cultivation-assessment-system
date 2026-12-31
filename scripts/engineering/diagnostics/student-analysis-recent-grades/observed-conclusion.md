# 学生分析近期成绩投影：原生验证结论（未改产品）

精确产品 11ef64f07e4e8ac77b91bfe645f88f241e3255bb / backend 87abb6b4ccfc767b2b00f6f6f44cebc672d54a04。合成独立 MySQL 8.4.13、46 表。两个 workflow 均实际构建并完成原生诊断，不涉及真实数据或生产。

- 基线 [52936097506](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/52936097506) job163890524516 **成功**；16 JDBC 列，0/1/1000 历史记录，9 个正常认证 HTTP 请求每次 1 SELECT，返回记录分别 0/1/1000，DTO 0/1/10。1000 行合成记录中的 feedback 总长度 3,276,800 bytes（不是网络传输量或生产数据量）。原有 Map/DTO 映射观测保持不变。163 Java 通过；JAR SHA256 456d217efa5c1e548b9ec0fced2f309356bafb754539676ae84ba1c2cb0ca4a9。
- 独立 what-if [52936415296](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/52936415296) job163891585750 **严格比较失败**：原查询和 4 列投影全部 0/1/1000 行与保留键值、null、重数均相同；1000 行原始布局全序列首个差异 offset=30，前十相同；反转合成主键布局并 ANALYZE 后首个差异 offset=0，前十也不同。该失败是实际反例，不是基础设施错误。仅合成测试，反转 ID 和 ANALYZE 只发生在一次性 fixture。
- 决策：相同 JOIN/WHERE/ORDER BY 也不能保证同序键的返回顺序；不采用 16→4 投影、不加 LIMIT、不改变排序、评分、权限、可见性或接口成品。后续若授权明确排序政策可另立任务。产品仍保持已通过累计 CI 的精确版本。发布 No-Go 不变。
