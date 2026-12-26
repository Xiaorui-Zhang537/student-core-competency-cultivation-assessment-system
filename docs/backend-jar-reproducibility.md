# 候选后端 JAR：相同源码与可复建字节不是同一项证据

2026-12-17 的离线诊断。不改 POM、产品、工作流或依赖，不发布 JAR。**结论：默认重复构建只有 ZIP 时间不同；固定构建时间可在固定 JVM 时区重现同一包，但也改变了相对默认构建的类路径次序。不要自动替换现有候选或把此结果当作放行许可。**

## 对象、条件和结果

按 #4 `74d7b0efc2e0c92985be737b5bcc8e254a3031e4` 的 `.github/workflows/full-candidate-mysql.yml` 原配方组合 reconstruction `b06ba5dd45fe8605108dfb3ab7191b81334a4e19`、grading `3d45db03d71f807fd276974c0ae39dad9feea7ae` 与 #5 `0c2cbc7749d7b2e0539f12f804dced25afc8e40e`：完整树 `f0e392857093c299a9b325a788b662887ec7d45e`、backend `13efa3b3b6e780cecd042c16c08ef6344efc2737`、frontend `c331c7a050b966b3647075ac27ba4399e410d0e9`。只构建后端。已有原生 workflow run 50062734604 是独立证据，未证明其包与以下包二进制相同。

Linux amd64；Azul JDK 17.0.17，Maven 3.9.12。每次从同一 Git archive 提取到独立路径，设相同源码 mtime，复制同一预热依赖缓存到各自空工作区，不复用 target。每次离线 `clean verify`、重新编译 343 个主源文件，均为 44 个后端测试通过、0 跳过。缓存每份 817 个 JAR/POM；相对路径、NUL 与文件 SHA-256 二进制值按路径排序串联后再 SHA-256：`b974c480043b1c20faf567e2f77849f9a63a0b1033f1aef437870c7ef48cefcf`。此指纹证明这些实验缓存一致，不是依赖锁或来源认证。

S 为 #5 提交的 Unix 时间 `1797512923`（2026-12-17 13:08:43 UTC），不是构建运行时间。`.original` 是 Spring Boot 重打包前普通 JAR，不能代替实际交付的可执行 JAR。

| 构建 | 可执行 JAR SHA-256 | .original SHA-256 |
|---|---|---|
| 默认，UTC A | `65acacc13e49798c435c3436567d0ccb979aa0b6ea6dc9a7139959ee14145229` | `e9d48d22294d2159c1cf28a8441aaac40e9e78c19f1c97a5b0d0053c6e9db6a5` |
| 默认，UTC B | `e0ff55679e9e3caa107ac06975f590c6e963a4d9bbbd0a5da501740d1aec5b18` | `7eb8df495544903798f08ca305d75a4812c7f6de7d85989b16fce4448c21d172` |
| 固定 S，UTC A/B（两次） | `e95016d2797d0e1fdb29d3ba864d7794a777d2d3a5a02503d8339d3511d9d4a3` | `c25ed0787bda904615bfe68e0e0507e173765b95adac63feba5a1b4f2e82e4e1` |
| 固定 S，Asia/Hong_Kong | `d7eca9c3750390d781f773448d0897a355b02d237e9023b705334920f64b5863` | 同固定 S UTC |
| 固定 S，Asia/Hong_Kong，Maven JVM 显式 UTC | 同固定 S UTC，可执行 JAR 经 cmp 逐字节相同 | 同固定 S UTC |

- **默认 A/B：**各 96,272,435 bytes，937 个成员顺序、逐个解压 SHA 完全相同。其中 548 个应用 class、65 个资源、160 个内嵌依赖 JAR、98 个启动器文件、8 个打包元数据文件及 58 个目录。659 个成员 DOS 日期/时间不同，646 个成员扩展 mtime 不同。只遮盖本地和中央头的 DOS 时间、已识别的 UT mtime 和 NTFS mtime 后，两包 SHA 相同（`3edc6aba134228ace07fbea3fd6fbaa5af28c0b2143e47ed9b38549273cbef44`）。不遮盖任何 payload、条目顺序、压缩字节或其他元数据。两个普通 JAR 的 654 个成员只有 653 处 DOS 成员时间不同。
- **固定 S：**UTC 两次可执行包均 96,260,728 bytes，原始字节相同。香港时区包成员、顺序、DOS 时间仍相同，但 646 个中央头 NTFS mtime 全都比 UTC 少 28,800 秒。遮盖识别到的时间字段后两包 SHA 相同；在香港 TZ 下再强制 Maven JVM 为 UTC，原始 SHA 也回到 UTC 值。不是跨环境重现性声明。
- **默认 vs. 固定：**937 个成员集合不变，ZIP 条目顺序确实变化；唯一解压内容不同的是 `BOOT-INF/classpath.idx`。160 个依赖名字集合及库字节未变，但 159 个索引位置变化。静态对比未见重复的基础类名（不含多版本条目和 module-info）；9 个共享 SPI 描述符的提供库相对顺序变化，例如 Jackson `JsonFactory`。这不是已观察到的运行故障，也不能推断所有加载、服务发现、资源选择等价。Maven 测试先于 repackage；**若采用新打包选项，应在实际待交付 JAR 上重新验证启动与关键业务路径**，不要沿用原包的原生 CI/浏览器记录。
- **交付建议：**构建一次，记录可执行 JAR 的原始 SHA-256；以同一不可变字节制品完成原生课堂流程、备份/恢复和回滚验证，后续阶段传递同一份制品并核对 SHA，不要部署时重编。若评估固定 S + UTC，应让测试直接消费该可执行 JAR；不要使用经过时间掩码的诊断摘要作为制品身份。
- 未验证跨主机、跨 JDK/插件版本、干净联网解析、正式镜像、真实账号权限、备份回滚或生产行为。这里未改任何发布开关；发布仍 **No-Go**。

## 离线重放（Bash + GNU 工具 + Python 3.9+）

先依上述 workflow 的三个固定提交生成 `tree`；`REPO` 是有该树对象的 Git 目录。`JAVA_HOME`、`mvn` 指向上述工具链；在空目录工作，指定已解析的 `CACHE` 及匹配的 Maven `SETTINGS`（用绝对路径；即使有 mirror 也必须保留 `-o`）。`PROBES` 指向此文档同版本的 `scripts/engineering`。

```bash
set -euo pipefail
tree=f0e392857093c299a9b325a788b662887ec7d45e
sub=0c2cbc7749d7b2e0539f12f804dced25afc8e40e
test "$(git -C "$REPO" rev-parse "$tree:backend")" = 13efa3b3b6e780cecd042c16c08ef6344efc2737
test "$(git -C "$REPO" rev-parse "$tree:frontend")" = c331c7a050b966b3647075ac27ba4399e410d0e9
epoch=$(git -C "$REPO" show -s --format=%ct "$sub"); test "$epoch" = 1797512923
git -C "$REPO" archive "$tree" backend > source.tar
work=$PWD
unset SOURCE_DATE_EPOCH MAVEN_ARGS MAVEN_OPTS JAVA_TOOL_OPTIONS JDK_JAVA_OPTIONS
export LC_ALL=C.UTF-8
mvn -version
for run in default-a default-b stamped-a stamped-b stamped-hkt stamped-hkt-jvm-utc; do
  mkdir "$run"
  tar xf source.tar -C "$run"
  find "$run/backend" -exec touch -d "@$epoch" {} +
  cp -a "$CACHE" "$run/m2"
  (
    cd "$run/backend"
    export TZ=UTC
    case "$run" in stamped-hkt*) export TZ=Asia/Hong_Kong;; esac
    case "$run" in *-jvm-utc) export MAVEN_OPTS=-Duser.timezone=UTC;; esac
    opts=(); case "$run" in stamped-*) opts+=("-Dproject.build.outputTimestamp=$epoch");; esac
    mvn -o -B -ntp -s "$SETTINGS" "-Dmaven.repo.local=$work/$run/m2" "${opts[@]}" clean verify > ../maven.log 2>&1
    sha256sum target/*.jar target/*.jar.original
  )
done
jar=backend/target/student-assessment-system-1.0.5.jar
python3 "$PROBES/test_compare_candidate_jars.py"
for pair in 'default-a default-b' 'stamped-a stamped-b' 'default-a stamped-a' \
            'stamped-a stamped-hkt' 'stamped-a stamped-hkt-jvm-utc'; do
  read -r a b <<< "$pair"
  for artifact in "$jar" "$jar.original"; do
    python3 "$PROBES/compare_candidate_jars.py" "$a/$artifact" "$b/$artifact"
  done
done
python3 "$PROBES/compare_boot_classpath.py" "default-a/$jar" "stamped-a/$jar"
```
