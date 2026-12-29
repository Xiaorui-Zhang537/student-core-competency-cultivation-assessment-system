# 英文写作模型盲评工具 · Offline writing benchmark

在仓库根目录运行。只使用 Python 标准库，脚本不发网络请求。不要将学生材料或真实评审表提交到 Git。

```sh
python3 -B -m unittest discover -s scripts/assessment -v
python3 -B scripts/assessment/benchmark.py /tmp/reviewed.jsonl
```

## 两类输入不要混用

**联调样本**　`writing-cases.jsonl` 是 20 条虚构写作片段，覆盖受控考试、无过程证据、修订、核查、隐私、OCR 和指令干扰。只将 context 和 text 按已固定的量规发给待测模型。check 是供人检查的预期行为，不发送给模型。短片段不用于估计真实作文水平或证明效度。

**评审结果**　`benchmark.py` 读取人工盲审后的匿名 JSONL，每行对应一份作品在一个试验组的完整执行，包括失败。下面两行仅演示数据格式，不代表任何供应商表现。

```jsonl
{"case":"W05","arm":"A","rubric":"literacy-0-4","gold":{"C":4,"D":3},"scores":{"C":3,"D":3},"complete":true,"accepted":true,"actionable":true,"citations":2,"supported":2,"elapsed_ms":6500,"review_seconds":15,"cost_cny":0.021}
{"case":"W05","arm":"B","rubric":"literacy-0-4","gold":{"C":4,"D":3},"scores":{"C":null,"D":null},"complete":false,"accepted":false,"actionable":false,"citations":0,"supported":0,"elapsed_ms":20000,"review_seconds":2,"cost_cny":0.014}
```

- 每次运行只比较同一套量规、同一组子项、相同案例、相同教师参考值。每组每篇只交一行。不同重复轮次可分别运行，保留重复轮次间的差异。单独存放试验组到模型及快照、思考级别、Prompt 哈希、材料版本、调用次数和单价的映射，评审结束后揭盲。
- gold 为两位教师独立评分后仲裁的子项整数等级，scores 为待评结果。essay-1-5 使用 1–5，literacy-0-4 使用 0–4。缺证据写 null，不能用 0 替代。工具只比较原始有序等级，聚合小数分另外比较 MAE，不得取整伪造一致性。
- complete 表示有完整且通过业务校验的结果。失败时全部子项写 null，accepted 和 actionable 写 false。完整但不适用时允许 null，保留教师对拒评合理性的判断。accepted 表示教师无需实质修改即可使用。actionable 表示反馈有明确问题位置、理由和下一步，纯拒评与可评分任务分批汇总。
- citations 是引文总数，supported 是人工检查后能支持评价的引文数。可定位性另做精确匹配。elapsed_ms 为从排队到最终结果的耗时，review_seconds 为教师复核秒数，cost_cny 为本策略所有尝试含失败、补采的实际人民币推理费。若未取得账单，不填零，留待对账。
- 逐项输出二次加权 κ、MAE、有效配对数、应评子项覆盖率、无证据误评分数。κ 仅在双边有分时计算，恒定且完全相同的分布返回 null。比较时同时看覆盖率，另在所有模型共同可评子集做敏感性分析。工具不做显著性检验、聚类置信区间或自动排位。
- `final_answer` 是 Chat Completions 归档前的独立参考检查，只读取单个 stop 答案中的最终 JSON 对象。该函数未接入业务路径，不支持 SSE 分片或 Responses API。上游仍须做 JSON Schema、证据、量尺、提交版本和用量校验。评审脚本不会自动替调用者完成这些工作。

## 复现现有 Java 评分行为

第二阶段新增的用量对比工具、输入格式、试点配置与测试步骤见[模型评测说明](../../docs/engineering/phase-2-grading-models.md)。用量估算和教师盲评使用两套输入，避免将估价当成真实结算费用。

```sh
out="$(mktemp -d)"
src=backend/src/main/java/com/noncore/assessment/service/ai
javac --release 17 -encoding UTF-8 -d "$out" "$src/AiGradingNormalizer.java" "$src/AiGradingEnsembler.java" "$src/GradingConfidence.java" scripts/backend/GradingBaseline.java
java -cp "$out" GradingBaseline
```

该基线调用仓库中的 Java 聚合器，检查 6 个 V2 案例。V1 旧行为见阶段 0 审计。引文检查、缺分和复核分流另见 AiGradingConfidenceTest。
