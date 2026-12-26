# 修复开发环境 Swagger 规范生成失败（2026-12-18 HKT）

此前[打包对照](backend-jar-classroom-acceptance.md)中，两个 JAR 的 Swagger 页面都能打开，但真正读取生成规范时都返回 500。旧包内的 springdoc 2.3.0 调用了 Spring Web 6.2.9 已不存在的 `ControllerAdviceBean(Object)` 构造方法。此处验证的是独立启动的实际 Spring Boot JAR，不是 MockMvc、IDE classpath 或在线服务。

## 两行修复

- `backend/pom.xml`：springdoc 2.3.0 → **2.8.17**。上游[兼容矩阵](https://springdoc.org/v2/)将 Boot 3.5.x 与 2.8.x 列为兼容，[问题 3045](https://github.com/springdoc/springdoc-openapi/issues/3045)单独记录了相同的构造方法错误；2.8.9 已有解决该问题的报告。选择的是本轮 [Maven Central 版本列表](https://repo.maven.apache.org/maven2/org/springdoc/springdoc-openapi-starter-webmvc-ui/maven-metadata.xml)内该小版本线最新的固定补丁 [v2.8.17](https://github.com/springdoc/springdoc-openapi/releases/tag/v2.8.17)，不是“所有 springdoc 的最新版本”。项目本身仍运行 Boot **3.5.4** / Spring Web **6.2.9**，没有跟随上游自己的构建版本升级。
- `backend/src/main/resources/application.yml`，只在现有的 `springdoc.api-docs` 下增加 `version: OPENAPI_3_0`。旧 2.3.0 字节码默认未设版本且 3.1 条件为假；新版 2.8.17 默认声明 3.1。实测仅升级依赖会返回 **3.1.0**，因此明确保持原来的 3.0 系列。没有将故障中的旧文档伪作完整可比较的契约。

## 可核对的构建与 HTTP 对照

来源：重建 `b06ba5dd45fe8605108dfb3ab7191b81334a4e19` + 前端 `3d45db03d71f807fd276974c0ae39dad9feea7ae` + #5 基准 `0c2cbc7749d7b2e0539f12f804dced25afc8e40e`；复合基线完整树 `f0e392857093c299a9b325a788b662887ec7d45e`。最终复合完整树 `5805b7e14434925696596338005daf88aa4ebc60`，backend `5621180790c2ae5351de39ed3a0bddebb5cdb2ce`。不能只构建缺少重建叠加的 #5 分支。下表 SHA 为本轮各自从干净源码构建和启动的 JAR；原始字节依赖这一次使用的工具链和打包参数，不是其他构建的固定摘要。

| 独立构建 | JAR SHA-256 | 测试 | 普通 GET `/api/v3/api-docs` |
|---|---|---|---|
| 2.3.0 基准 | `28a91ddda2effd8c15bac0d651d01de9a5496a2a5b035e9b7dc8563e49f3e9b6` | 44/44 | 500，业务码 500，日志出现旧构造方法链接错误 |
| 只升级 2.8.17（未采用） | `f9538018689017dff622425ef4f910eaf7a5f2c961b6f3dc49e12eb2a07e0059` | 44/44 | 200 / 3.1.0；同一 JAR 单独启动并用临时 3.0 覆写时为 200 / 3.0.1 |
| 最终，2.8.17 + 显式 3.0 | `a829d8cfb8e2088d6aefd19f40da1125bd28367f1e65978060509329dbb12ad6` | 44/44 | 200 / **3.0.1**；未传任何文档版本覆写，日志不再出现该错误 |

最终文档含 279 个 path、317 个 operation、263 个 schema；544 次本地引用逐一解析，无重复 operationId。核验了普通作业列表和详情的操作标识、参数、成功状态，以及应用定义的标题、版本和全局 JWT 文档声明。再次 GET 得到同一份结构。分别启动的临时 3.0 控制包与最终包，按键排序后的规范 JSON SHA-256 也完全一致（`8361e33ced78b1729ea5c64230e5884c0b76e10630135a9332cd27b5c9954df3`）；未保存原始规范。旧／新包的 UI 首页、CSS、JS bundle 和 Swagger 配置均返回 200；配置仍将 UI 指向本地生成接口。CSS 和 JS 随依赖升级改变，不能以“静态页面能打开”代替实际生成成功。

**包内容核查。** 最终 JAR 与基准的 548 个应用 class 和 153 个共同第三方 JAR 逐项 SHA-256 相同。3 个 springdoc starter 2.3.0→2.8.17，3 个 swagger Jakarta 组件（annotations/core/models）2.2.19→2.2.47，Swagger UI 5.10.3→5.32.2，另增 jspecify 1.0.0 和 webjars-locator-lite 1.1.0。除此之外，同名条目只有基础 application.yml、嵌入 POM 和 classpath 索引发生变化。没有升级框架、数据库驱动或应用实现。

**访问边界。** 基础配置原已将 Swagger UI 和规范路径列为公开，并由 SecurityConfig 对这份名单执行 permitAll。本次只恢复已公开的开发文档正常生成，不扩大规则；仍需把可能返回路由和模型元数据的开发环境留在合适网络。两个 JAR 的生产配置字节一致，SHA-256 `8b2264cd3497ce22e8580a7b799f320ff93253aaa42a10b76c877780264a843d`；其中 `springdoc.api-docs.enabled` 和 `springdoc.swagger-ui.enabled` 均为 false。这里是对**打包配置**的检查，不是生产实例验证，部署时的外部覆写未验证。

## 重跑

在各自准确复合树的 backend 下用 JDK 17.0.17（Zulu 17.62+17）和 Maven 3.9.12 单独 `mvn -B -ntp -Dproject.build.outputTimestamp=2026-01-01T00:00:00Z clean verify`。新依赖第一次从官方 Maven Central 解析，缓存之后最终构建可离线 `-o`。在 #4 的验收工具目录，传入刚构建、已核对 SHA 的本机 JAR（不要使用历史摘要启动不同的 JAR）：

```sh
python3 scripts/engineering/full-candidate-mysql/check_openapi.py \
  --java "$JAVA_HOME/bin/java" --jar "$CANDIDATE_JAR" --sha256 "$CANDIDATE_SHA256" \
  --expect generated --require-dialect 3.0.1
```

复现旧包使用 `--expect old-error`。探针复用隔离启动工具，清空继承的配置与账户，仅对新启动的随机 localhost 端口执行指定文档 GET。SQL 初始化关闭，未运行数据库，服务依赖指向未使用的回环地址，不写出生成的 JSON。它不检验实际账号、授权、生产数据、数据库或整套课堂流程；不能据此批准上线，也不能据此断言所有外部客户端契约不变。
