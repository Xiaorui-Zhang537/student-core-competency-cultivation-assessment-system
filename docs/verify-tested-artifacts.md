# 已验收产物：离线核对

构建维护人从获准的留存位置取回 JAR、展开好的 `dist/` 和原始 `frontend.sha256`，再从**独立可信的验收作业记录**取 JAR 散列、前端清单散列及文件数。不要用待验包内自带的数值充当期望值。此工具不下载、不上传、不解压、不执行产物；仅在静止的本地副本上读取，不改文件。

下面的数值仅属于[运行 50146598868 第 1 次、作业 154632796929](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/50146598868/job/154632796929)，即[交接单](candidate-handoff-2026-12-18.md)的组合树 `4a5a089cc15df14da67c2f0977fdf9f0e80b26da`。换候选或运行必须换期望值。在仓库根目录按实际本地路径替换示例路径：

```sh
python3 scripts/engineering/verify_tested_artifacts.py \
  --jar /local/retrieved/app.jar --dist /local/retrieved/dist \
  --manifest /local/retrieved/frontend.sha256 \
  --jar-sha256 ae6eff715d92e471dda92374740208357e8291e97fae66ea93d91607ec0a0815 \
  --frontend-manifest-sha256 ccd67a762a7dc12b334eb7a6d6b3ef8053aaad7bda7d0a1fe397e6a8972efab1 \
  --frontend-files 210
```

- **退出 0：** 所有请求的比对均相符。工具按 CI 在 Linux 上的规则将所有普通文件的 `./` 相对路径按字节顺序排列，逐项重算内容 SHA-256，再对精确的 GNU 清单字节求 SHA-256；不是比 ZIP 或某个前端入口文件。提供 `--manifest` 时也独立比对原始清单字节；省略时只证明从目录重算的清单匹配，不证明取回了原始清单。
- **退出 1：** 至少一项不符。不要将不同运行的 JAR 和前端拼成通过结果。**退出 2：** 输入缺失、不可读、格式错误或含链接等非普通条目，无法完成核验。先核对路径、范围及来源。
- 只比较文件名、相对目录和内容，不证明签名、来源、权限位、空目录或部署授权。验证不需要上传任何二进制或日志，也不需要账号、凭据或数据库。该次 CI 未留存可取回的 Actions 产物；不能凭此命令宣称已取回或解除 No-Go。新构建仍应记录自己的来源和验收证据。

合成自测（无需 CI 产物）：`python3 scripts/engineering/test_verify_tested_artifacts.py -v`。

### 离线取回演练（仅合成数据）

运行 `python3 -B scripts/engineering/test_offline_handoff.py -v`。演练在临时目录生成两个合成批次，只复制 `app.jar`（不可执行的占位字节）、`dist/` 和原始 `frontend.sha256`；模拟验收收据保存在留存目录外。构建目录消失后，接收方从模拟留存目录另拷一份，用 A 批次收据调用上面的验证命令。A 应返回 0；改取 B 的前端和配套清单，即使 JAR、文件数都相同，也必须返回 1。两次都不执行产物。

实物交接要等机构批准留存位置、访问人员和保留期限后再做。以同一验收作业的编号和尝试次数标识三个交付项；从独立可信的作业记录读取期望值，取回新副本后核验，并记录来源、取回日期和结果。任何一项缺失或不符都停止，不用重建物补位。本演练未测试机构存储、异地恢复或权限隔离，不改变 No-Go。
