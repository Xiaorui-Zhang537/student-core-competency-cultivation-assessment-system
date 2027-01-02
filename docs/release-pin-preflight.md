# 候选源码钉值的离线复核

完整 MySQL 工作流会校验自己固定的组合树，但上轮的提交、树及工作流若被一起沿用，仍能通过自身校验。先以独立记录核对本轮选中的提交和树，再把运行证据与本轮绑定。后端 JAR 相同、工作流是绿色或显示同一分支名，都不足以区分只改前端的两个候选。

## 核对源码钉值

1. 从已经核实的草稿头、指定浏览器对照及回滚版本，和独立组合记录中，保存完整 SHA 到临时 JSON 文件。不要从**正在检查**的 YAML 抄预期值；如果还没有独立的组合树与子树，先完成组装再核对。无需把临时 JSON 提交到任何分支。
2. 传入拟执行或实际执行的**工作流提交 SHA**，不是最新 README 提交，也不是分支名或短 SHA。使用已经具备所需提交对象的本地仓库。脚本只读取固定提交中的工作流和本地对象，不读取未提交的 YAML，不联网，也不执行工作流。适用于当前固定写法；将来若切换动态配置，先更新检验方式，不要删掉不匹配的字段。
3. 任何缺失、重复、格式错误、SHA 不一致或缺少本地提交对象都先停下来核对来源。它只比较字面钉值，不重新组合源树，不校验构建散列，也不重跑或替代现有 MySQL、浏览器、备份与旧版回滚验证。

以下是 **2026-12-16 已测试版本的例子，不是当前任务的默认钉值**。在新一轮，用该轮的独立记录替换各值。

```json
{
  "reconstruction": "b06ba5dd45fe8605108dfb3ab7191b81334a4e19",
  "grading": "3d45db03d71f807fd276974c0ae39dad9feea7ae",
  "submission": "2bf8045611666aac75d86238aaf62b04406ac2fc",
  "teacher_before": "0bdeb3d3e04729d04749a022bb590ff59dfe0f49",
  "frontend_before": "e42745106b6f2e8a84941fb4002ac44aaf5c7af4",
  "earlier": "151cde61d42a1d76ec80c0236183e348452d1344",
  "expected_tree": "fc0676cd4f4f756b1864b65dc98319415edc6db4",
  "earlier_tree": "758a590b4af52e866d5d5984793e2e6d5d171b9e",
  "candidate_frontend_tree": "b2c2f660254d6f8500eef3f9da88939255adceea",
  "candidate_backend_tree": "13efa3b3b6e780cecd042c16c08ef6344efc2737"
}
```

```sh
python3 scripts/engineering/review_release_pins.py \
  --repo /path/to/local/repo \
  --workflow-commit 9cdb41cc6016bdb75464627c43682d1d5b396be5 \
  --expected /path/to/expected-pins.json
```

该例应匹配 10 项钉值；换成上一轮实际执行的工作流提交 `25e165766bc0a119dc13edba9e45630d4dd17351`，即使上一轮完整验收通过，也会因 #5、组合树及前端树不符而拒绝。

## 核对运行证据

- 摘录实际运行 ID、尝试号、工作流提交和对应 job。先核对运行使用的提交 SHA 与上述检查一致，再确认该次 **完整** job 通过；复跑要核对实际成功的尝试，不用早先尝试或其他 job 的通过代替。
- 对照该次日志的组合源码树、Hosted JAR SHA-256 和干净前端产物清单（记录实际文件数与 SHA-256），并保留该轮浏览器、原生 MySQL、冷恢复及旧版读回证据。只把已通过的部分记为通过。
- 离线核对和隔离验收都不构成合并、试点或上线批准。现有 No-Go、回滚范围与签认要求仍看[发布证据与待办](release-evidence.md)。

离线脚本测试：`python3 -B -m unittest discover -s scripts/engineering -p 'test_review_release_pins.py' -v`。
