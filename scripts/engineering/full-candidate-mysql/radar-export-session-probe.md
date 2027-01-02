# 全班雷达 CSV：排名阶段会话复用反例

仅诊断，不是可上线改动。基线应用 43fdf662486e2221aa32d5d70040c82a0093af2c；组合树 02234505690bdc841745181237f124ad18b13995。测试仅在独立副本中使用，不修改业务代码、表结构、权限或缓存。

从组合树的独立检查目录根部，应用同目录的 [诊断补丁](radar-export-session-probe.patch)，再运行目标测试。若已备齐依赖，可用 Maven 离线模式；不要应用到产品草稿：
```
mvn -o -f backend/pom.xml -Dtest=RadarExportSessionProbeTest test
```

通过真实 GET 导出 Controller 的 Java 入口（非 HTTP），比较原始 9 参数默认方法和等价参数的 10 参数显式 false 调用。真实 Spring CGLIB 事务拦截、MyBatis SqlSessionTemplate、H2、应用内存缓存和两项服务实现；两名合成学生，业务 mapper 为受控替身。H2 mapper 重复查询同一个序列键，用于判断会话复用，不是业务 SELECT 总数。没有运行真实学生数据或生产连接。

- 正常输入导出的完整字节相等。课程检查依次为排名入口、两名学生排名、两名学生写 CSV；原路径事务只读标志 [false,true,true,true,true]，序列 [1,2,3,4,5]。显式 false 路径 [true,true,true,true,true]、序列 [1,1,1,2,3]。仅排名阶段合并。
- 第一次学生维度读取抛一次异常，排名逻辑捕获。原路径仍正常输出；显式 false 路径的嵌套事务将外层标记为 rollback-only，提交排名时抛 UnexpectedRollbackException。
- 第一名学生排名后，另一独立连接提交班级成绩从 81 到 93。原路径对第二名写入 93；候选写入 81，实际 CSV 字节也不同。即便不加事务，仅把前一名学生的班级成绩跨行复用，也会遇到同类可见性问题。

因此不能把固定数据下的字节一致解释为可以安全修改事务或跨行复用。该反例仅用于当前候选设计，不固定未来实现的查询次数；未来仍可在逐行重新查询后，针对完全一致的有序不可变 JSON 输入做局部计算复用，必须独立测量 CPU 与内存收益，不能将其计作 SQL 减少。
