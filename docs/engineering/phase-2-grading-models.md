# 第二阶段｜豆包、千问与大学英语作文评测

2026-12-22 · 独立开发分支 · 尚未接入真实教学数据

**English summary**　Teacher grading now uses pinned model snapshots and explicit thinking settings. The price estimates below assume equal token usage. Teacher-blind review and provider billing reconciliation are still required before model selection.

## 教师端变化

教师进入作业批改或独立评分页后，系统从 `GET /ai/models?surface=grading` 读取教师可见模型。深度思考默认勾选。每批作业启动时固定所选模型和模式，复评会使用发起复评时的设置。新评分卡的费用明细会显示请求模式、模型快照、各轮耗时和用量。模式表示请求设置，不能证明模型进行了多少推理。

目录读取失败或没有授权行时，页面阻止提交，教师可以重试读取目录。原有 Gemini、GLM 不再作为新作文评分选项，历史报告保留。聊天、语音与行为洞察继续沿用各自路径。

## 先试哪组

同一模型分别开关思考，固定提示词和作文版本。先用合成作文做接口验收，再由两位教师对已获许可的作品独立盲评。第一轮比较千问 Plus 和豆包 Pro。第二轮让 Flash 和 Lite 接受同样的评测。纳入手写稿时先统一转录，避免把识别错误算成评分差异。

| 内部模型 ID | 请求快照 | 每百万输入 / 输出元 | 估算普通模式，元/千篇 | 估算思考模式，元/千篇 |
| --- | --- | ---: | ---: | ---: |
| qwen/qwen3.7-plus | qwen3.7-plus-2026-05-26 | 2 / 8 | 28 | 60 |
| volc/doubao-seed-2.1-pro | doubao-seed-2-1-pro-260915 | 6 / 30 | 96 | 216 |
| qwen/qwen3.7-flash | qwen3.7-flash-2026-07-15 | 0.2 / 0.8 | 2.80 | 6 |
| volc/doubao-seed-2.1-lite | doubao-seed-2-1-lite-260915 | 0.8 / 2.7 | 10.20 | 21 |
| volc/doubao-seed-2.0-pro | doubao-seed-2-0-pro-260215 | 3.2 / 16 | 51.20 | 115.20 |

每篇仅请求一次，输入 6,000 token，普通输出 2,000，思考输出假设为 6,000，含 4,000 推理 token。若实际平均请求 2.2 次，表中相应成本乘 2.2。仅估算内地在线短文本原价，不含折扣、缓存优惠、OCR、存储与人工费用。旧版 2.0 Pro 仅作迁移对照，启用前核对可用性。

## 部署前核对

1. 在内地测试环境通过服务端注入密钥，不将密钥写入前端、报告或源码。豆包使用 `VOLCENGINE_ARK_API_KEY` 及北京地址 `https://ark.cn-beijing.volces.com/api/v3`。千问使用 `DASHSCOPE_API_KEY` 和 `QWEN_BASE_URL=https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1`，替换工作空间 ID。兼容北京旧地址 `https://dashscope.aliyuncs.com/compatible-mode/v1`。新评分通道采用服务端直连。
2. 将 `AI_GRADING_MODEL` 设为选定的内部 ID，确保该模型有授权。教师页面始终发送明确 ID。未传模型的 API 请求使用服务端配置。旧版自定义 ep 接入点需要另行核实与快照的对应关系，本版不会自动代换。
3. 先检查 `ai_model_visibility` 的 grading / teacher 记录。现有建表脚本不会自动授予评分权限。仅在选定测试库中，用同一连接显式设置 `@pilot_model` 后运行 [grading-policy.sql](../../scripts/assessment/grading-policy.sql)，每次只为一个尚无记录的模型新增可见行。已隐藏模型保持隐藏。撤回试点时仅撤销本次添加的可见权限，保留原有记录和历史成绩。
4. 使用合成作文测试单篇、SSE、批量和文件四条入口。单篇提交仅接受一条 user 正文，文件由 /ai/grade/files 按用户权限读取。服务端固定作文量规，忽略客户端提示词路径。新通道使用 Chat Completions，豆包发送 thinking.type，千问发送 enable_thinking。模型返回快照必须与请求一致，且仅接受一个正常结束的最终回答。
5. 逐项检查缺失证据是否留空、引文能否定位、建议能否指导修改、复评是否记录所有尝试。验证撤销模型可见性后新请求无法调用。生产放量前还需验证队列、并发限额、配额和数据库写入。模型授权只解决调用资格，不承担预算控制。

## 如何比较实际开销

成功返回的报告在顶层 `usage` 保存批改快照、思考设置、系统提示词版本、价格版本、各轮输入与输出 token、可选推理 token 和耗时。估价使用 (输入量 × 输入单价 + 输出量 × 输出单价) / 1,000,000。输出已含推理量。若一轮失败但收到了可核验用量，仍计入费用。缺少用量、超出首档、超时或模型身份无法核实则不展示整篇估价。全部轮次失败、页面断开等未形成报告的调用须另查供应商账单，不能只统计历史成功记录。

仅抽取匿名案例编号及报告的 usage 字段，一行一个 JSON 对象，键为 case 与 usage。按同一取样策略分文件，运行下列命令。记录必须包含相同案例集合，且价格版本与实际系统提示词版本一致。工具不会读取 API 密钥或请求模型。

```sh
python3 -B scripts/assessment/compare_usage.py usage.jsonl
python3 -B -m unittest discover -s scripts/assessment
```

将人工评分与真实结算费用交给 [benchmark.py](../../scripts/assessment/benchmark.py) 分析，详见[评测说明](../../scripts/assessment/README.md)。先看逐项一致性、无依据误评、反馈可执行性与教师改分率，再按每份教师接受的报告成本选择模型。若同一任务的结算费用无法完整核对，保留成本未知。

## References

[1] 火山引擎. [模型支持的参数列表](https://docs.volcengine.com/docs/ark/model-parameter-support?lang=zh)[EB/OL]. [2026-12-22].

[2] 火山引擎. [模型价格](https://docs.volcengine.com/docs/ark/model-pricing?lang=zh)[EB/OL]. [2026-12-22].

[3] 阿里云. [深度思考](https://help.aliyun.com/zh/model-studio/deep-thinking/)[EB/OL]. [2026-12-22].

[4] 阿里云. [模型价格](https://help.aliyun.com/zh/model-studio/model-pricing)[EB/OL]. [2026-12-22].

[5] 阿里云. [OpenAI 兼容接口](https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope)[EB/OL]. [2026-12-22].
