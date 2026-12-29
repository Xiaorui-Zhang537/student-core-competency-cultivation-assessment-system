# 大学英语开放性写作的五维评价

2026-12-23 · 试点设计 · 课程口径 `competencies-v2` · 写作证据量规 `writing-ai-v1`

**English summary.** Course profiles combine four existing competencies with AI literacy. Academic grades remain separate. Teachers confirm evidence from the current submission. An essay alone may support writing feedback while providing no evidence of AI literacy. The official index requires all five competencies.

## 1. 现有作文怎样使用

学生只交英语作文时，可以照常批改。流畅的英文、与考试作文的差异、字体变化和书写速度都不能证明学生用了 AI，也不能据此评 AI 素养。只有照片的作业先按原有人工流程处理。当前素养接口读取提交正文，不读取附件中的图片。后续 OCR 需保留原图定位，并允许教师先核对识别结果。

若已有作文含原稿、AI 建议、资料节选和修改说明，教师可直接在批改页复核。系统可生成一次候选建议，也允许纯手工填写。教师需核对原文、取舍和理由。未提供可核查材料时保留缺项。学生没使用工具或作业禁止使用工具，不应因此失分。

可选任务需要教师同意。给全班相同的来源节选和一条有问题的 AI 建议，请学生用 5–10 分钟圈出问题、引用依据、写出修改及理由。允许说明是否使用其他工具。该任务主要覆盖 C、D，不能单靠一次任务推出五项都已掌握，也不能证明独立完成。

## 2. 量规和算例

以下权重为待验证的试点参数。参考框架见原计划的研究资料。各指标及阈值由项目拟定，不代表高校统一标准。

| 指标 | 分量 | 可核查的行为 |
| --- | ---: | --- |
| A 任务边界 | 20% | 结合课程规则区分可求助环节与应独立完成的判断 |
| B 提问与迭代 | 20% | 针对具体写作问题设置限制或追问，并解释目的 |
| C 核查 | 30% | 以原始材料纠正建议中的事实错误、范围扩大或错误推断 |
| D 取舍与修订 | 20% | 说明为何接受、改写或拒绝建议，并保留作者意图 |
| E 责任与披露 | 10% | 说明本次贡献归属、引用、隐私处理或使用披露 |

对实际观察到的判断，0 表示有直接证据表明判断错误，1 表示发现问题但处理不当，2 表示基本得当，3 表示有具体依据，4 表示核验了结果并说明局限。其余状态为不适用、证据不足或待复核，分值留空。每个有分项需附原文连续引文和理由，引文至少 8 个字符。C、D 还需另一段可定位的来源或建议。引文匹配只验证文字存在，教师还需判断它能否支持结论。

例如，材料写着 “The study surveyed 12 volunteers.”，AI 建议写成 “The findings apply to every university student.”。学生写道 “I changed every university student to the 12 volunteers surveyed because this sample was not representative.”。这可支持核查与修订的讨论，教师仍需核对材料和建议。仅有终稿中的 “12 volunteers” 无法判断核查过程。

同一作业至多计一次。先分别取 A–E 有效观察的均值，至少两份不同作业有证据且合计覆盖 A–E，才计算 AI 素养分。假设 A–E 的均值依次为 3、2、4、3、2，素养分为 (20×3 + 20×2 + 30×4 + 20×3 + 10×2) ÷ 4 = 75。

| 展示场景 | 结果 |
| --- | --- |
| 道德认知 80、学习态度 85、学习能力 90、学习方法 75，缺 AI 素养 | 等权阶段均分 82.50，权重覆盖 80%，正式均分留空 |
| 补齐 AI 素养 75 | 等权正式均分 81.00，权重覆盖 100% |
| 学业成绩由 60 改为 95 | 单独展示更新后的成绩，能力均分仍为 81.00 |

课程可配置五项相对权重，各项范围 0–10，最多两位小数，不能全部为零。默认每项 1。阶段均分只按有分项的有效权重重新归一。正式分要求五项齐全，即使某一权重为零也要看缺项提示。班级正式均分只对完整学生的正式分平均。展示时同时看覆盖人数，不能将完整学生视作全班无偏样本。权重使用 V2 前缀，与历史权重分开。调整后会影响重新查询的历史结果，正式计分前要冻结学期参数。

## 3. 复核与发布

| 操作 | 入口 | 约束 |
| --- | --- | --- |
| 查看当前复核 | GET /ability/teacher/literacy/{submissionId} | 任课教师，读取内容摘要、提交次数、复核版本和已保存项 |
| AI 建议 | POST /ability/teacher/literacy/{submissionId}/preview | 校验提交版本与模型权限，默认请求思考，返回候选项和用量，不直接计分 |
| 教师确认 | PUT /ability/teacher/literacy/{submissionId} | 核对摘要、次数、复核版本及五项引文，并发冲突需刷新 |
| 课程分析 | /teachers/ability/radar、/weights、/radar/compare | 当前提交、已发布成绩和教师确认材料共同决定覆盖范围 |

保存复核时若成绩已经发布，下一次分析查询即可反映更改。教师修改同一提交的确认记录会增加版本号，尚未实现逐版审计历史。打回、重交或正文变化会使不匹配的材料失效。V1 的成绩字段不转写为 AI 素养。

作文评分卡的置信参考百分比用于决定是否复核，当前反映引文和轮次一致性检查，尚未按教师盲评校准。AI 素养分、证据覆盖比例与该百分比分开。素养单次预览不提供虚构的概率。

## 4. 试点操作顺序

1. 在独立 MySQL 环境备份并演练 [migrate_ai_literacy_v2.sql](../../backend/src/main/resources/migrate_ai_literacy_v2.sql)。先建表后切换后端。新库的 schema 已包含这张表。回滚应用时保留新表，禁止用覆盖式建库脚本更新旧库。
2. 先用合成学生验证无证据、真零分、退回、重交、跨班访问、双窗口确认冲突和成绩独立变化。
3. 用同一批匿名作业开展双教师盲评，记录适用率、缺证据误评分、加权 κ、引文支持率及教师复核时长。按文本与手写识别来源分层。质量过线后再比较推理费用。
4. 课程负责人确认权重、材料说明和申诉流程后，才将五维正式均分用于真实课程。试点阶段保留教师终审。

## References · 参考文献

[1] MIAO F, SHIOHIRA K, LAO N. [AI competency framework for students](https://www.unesco.org/en/articles/ai-competency-framework-students)[M/OL]. Paris: UNESCO, 2024[2026-12-22].

[2] 项目组. [英文写作 AI 素养提示词](../../backend/src/main/resources/prompts/ai_literacy_writing.txt)[CP]. 2026-12-23.

[3] 项目组. [作文评分置信参考与复核](phase-1-grading-review.md)[R]. 2026-12-23.
