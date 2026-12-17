# 单附件 ZIP：读文件与压缩的隔离对照

对照 #5 `5318200b79211cef258477ad8df5c84cefc32c61`，组合树 `9f35be5f4ac0cbb018050a5ef98ac9ca5d60f3db`，后端树 `13efa3b3b6e780cecd042c16c08ef6344efc2737`。不改产品源码或默认压缩配置。上次 [MySQL/JAR 交错基准](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/49956032895) 测的是另一个环境的完整 HTTP 请求，不能用这里的数字从中相减或估算线上收益。

## 离线复验

从已准备好上述组合树的独立临时目录执行，`PROBE` 指向本目录下的 [SubmissionZipStagesTest.java](SubmissionZipStagesTest.java) 的绝对路径。使用本地依赖齐全的 HotSpot JDK 17 和 Maven，不要把测试副本加入业务分支。

```sh
set -eu
cd backend
test "$(git hash-object src/main/java/com/noncore/assessment/service/impl/SubmissionServiceImpl.java)" = 47bb306008c48bd7e9a1b94c33446b1250bd59e6
mvn -o clean verify
dest=src/test/java/com/noncore/assessment/service/impl/SubmissionZipStagesTest.java
test ! -e "$dest"
cp "$PROBE" "$dest"
mvn -o -DargLine="-Xms256m -Xmx512m" -Dtest=SubmissionZipStagesTest compiler:testCompile surefire:test
for run in 2 3; do
  mvn -o -DargLine="-Xms256m -Xmx512m" -Dtest=SubmissionZipStagesTest surefire:test
done
```

- JDK 17.0.17，Maven 3.9.12。原始后端 44 项测试通过后才加入诊断。每个新测试 JVM、每种尺寸及内容先直接调用一次真实 `SubmissionServiceImpl.exportSubmissionZip`。使用受控 mapper 和文件关联，单一未批改提交，无 AI 报告，仅一个本地临时文件。计时的是提取出的同序 JDK 操作，**不是给真实方法埋点**。每份结果都在计时外解包，检查 3 个条目的顺序、名称、DEFLATED 方法及解压后所有字节；默认压缩的 ZIP 长度也必须与真实方法一致。不要求原始 ZIP 时间戳逐字节相同。
- 固定种子：Base64 可打印数据（与交错基准同类分布，非同一随机序列）、规则变化的合成 CSV、已用 zlib 压缩的高熵字节。每种尺寸和内容交替先测默认压缩或仅附件 DEFLATED level 0（不是 STORED），各预热 6 次，正式各 24 次。每次重读同一个热文件，单线程，不含并发、SQL、HTTP、鉴权、冷盘或真实上传。
- `read` 包括 `Files.readAllBytes` 的分配；`writeClose` 包括压缩、CRC、输出缓冲增长和关条目；`finish` 写中央目录；`copy` 是 `toByteArray()`。总计从创建流前到返回拷贝后，不含资源关闭、验证；计时含采样调用。CPU 为同一线程写入与关条目的 CPU 时间。分配量是该线程累计分配的 Java 堆字节差值，不是存活内存、堆峰值或原生压缩器内存。

## 三次独立 JVM 结果

表内时间为各 JVM 的中位数范围（ms），仅末列为每轮第 23/24 位的 P95 范围。分位数分别计算，不相加。绝对值随机器与调度波动，尤其是小样本尾部，不能当作验收阈值。

| 输入 KiB / 内容 | 读文件 | 默认写入及关条目 | 其中线程 CPU | level 0 写入及关条目 | 默认总计 P95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 256 Base64 | 0.33–0.72 | 12.03–14.05 | 12.02–14.03 | 0.69–0.84 | 20.11–52.77 |
| 256 CSV | 0.21–1.23 | 5.39–9.92 | 5.34–9.91 | 0.19–2.89 | 12.06–16.79 |
| 256 zlib | 0.18–0.19 | 9.35–10.20 | 9.34–10.19 | 0.21–0.24 | 22.00–66.69 |
| 1024 Base64 | 0.86–2.16 | 47.31–57.93 | 46.94–57.75 | 1.09–1.72 | 72.19–81.21 |
| 1024 CSV | 0.71–1.59 | 24.16–42.74 | 24.14–42.73 | 1.19–3.43 | 40.33–118.40 |
| 1024 zlib | 0.76–1.07 | 32.86–53.77 | 32.81–52.93 | 1.18–2.00 | 50.05–87.35 |

1 MiB Base64 默认 `finish` 中位数为 0.020–0.021 ms，`copy` 为 0.156–0.357 ms。单次线程累计分配中位数 4,009,144 B（读文件 1,049,096 B，写入及关条目 2,161,808 B，最后拷贝 794,776 B，另含流初始化、前两个条目等）。level 0 对照仍分配 4,263,624 B，降低压缩开销不等于解决分配问题。

| 1 MiB 附件 | ZIP 总字节（默认 → level 0） | 线程累计分配中位数 MiB（默认 → level 0） |
| --- | ---: | ---: |
| Base64 | 794,756 → 1,049,233 | 3.823 → 4.066 |
| CSV | 134,508 → 1,049,233 | 1.389 → 4.066 |
| zlib | 1,049,393 → 1,049,233 | 4.066 → 4.066 |

**结论**：这组热文件的典型耗时主要在压缩写入，不在读文件。全局关压缩会让本组 1 MiB CSV 的传输量变为约 7.8 倍；已压缩样本则几乎没有体积收益。保留默认策略，后续如评估已压缩附件的单独策略，应在真实 JAR 上用混合合成输入同时核对体积、解包内容、分配和端到端延迟，不根据扩展名或本表直接上线。
