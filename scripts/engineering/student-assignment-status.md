# 学生作业页：第二次读取是否可省

**结论：两种减请求方案均未采用。** 每条作业只取一次提交记录，或只重试首轮失败项，在固定数据下都能减少请求，但在等待其他作业时已读条目的状态可能改变。新版列表去重不等于允许共享同一次提交记录读数。

## 复验结果

固定组合树 `2cf18f055a27ede1d39a51a9b2a3a00f61f127d5`，前端树 `d898855dd1ab81634df8835d938807ed2d74f3dc`。用三个独立的前端生产构建各打开三次「我的作业」。三组都只发一次作业列表 GET，表内数字只计逐条提交状态 GET。每次都从空的页面状态开始，验证请求顺序、每项次数、实际中文状态及按钮、加载结束和分页总数。脚本按各自预期断言，试验通过表示**确认差异**，不表示可以合入。

| 合成场景 | 原版：可见项再查 | 仅重试失败项 | 只查一次 |
| --- | --- | --- | --- |
| 10 项无变动 | 20，显示相同 | 10，显示相同 | 10，显示相同 |
| 等待中 3 项状态变化 | 20，显示 3 项新状态 | 10，仍显示旧状态 | 10，仍显示旧状态 |
| 2 项首轮失败，另 1 项定时未到 | 19，2 项恢复 | 12，2 项恢复 | 10，2 项都显示待提交 |

拦住第 10 项的首轮响应，等前 9 项请求都结束。确认仍在加载且每项恰好查过一次，再改变合成数据并放行第 10 项。不用定时器碰运气模拟发布。

- 变化组：第 1 项由已提交变已评分，原版显示「查看评分」，两种试验仍显示「查看」。第 2、3 项由空变已提交，原版显示「查看」，两种试验仍显示「提交」。两种空分别为成功返回 `data: null` 与成功响应无 `data` 字段；它们都没有被当作网络失败。后端 `GradeServiceImpl.publishGrade` 有同步提交状态为 graded 的路径，学生提交查询读取当前记录。本次未实际操作教师发分。
- 恢复组：第 5、6 项第一次分别模拟断连和 HTTP 503，重试后可取到已评分和已提交。第 7 项定时未到，三版都查一次且不显示。取空、失败和定时条件互不混淆。
- 这不证明原版会捕获所有并发变更，也不代表真实发生比例或数据库、网络时延。暂保留第二轮；如另做批量读取，需先验证刷新时点、逐项失败恢复和显示字段与当前记录一致。

## 离线重跑

在上述组合树的独立前端副本中安装锁定依赖。以副本的 `frontend` 目录为当前目录，将 `SCRIPT` 设为[诊断脚本](student-assignment-status-diagnostic.cjs)的绝对路径。确保脚本能找到 Playwright 1.65.2、@sparticuz/chromium 158.0.1（本次 Node 24）。脚本的 `emit` 仅向标准输出写入试验用 Vue 源码，先校验原文件的 Git 对象编号。命令只在新临时目录内修改两份试验副本。

```sh
set -eu
: "${SCRIPT:?set absolute path to the diagnostic script}"
tmp=$(mktemp -d)
export TMPDIR="$tmp"
view=src/features/student/views/AssignmentsView.vue
for policy in baseline retry single; do
  cp -a . "$tmp/$policy"
  if [ "$policy" != baseline ]; then
    node "$SCRIPT" emit "$policy" "$view" > "$tmp/$policy/$view"
  fi
  (cd "$tmp/$policy"; VITE_API_BASE_URL=/api npm run build)
  node "$SCRIPT" run "$policy" "$tmp/$policy/dist"
done
```

三份 Vue 文件的 Git 对象依次为 `f924a3f8fd142faf7e81b5193a3ee0abf1a6315b`、`6d204bad74c173fdd14f1e7ec5ce3f1e97332c2f`、`573aa82000450078e8a6cb511e4967d0ec7422bc`。均使用合成学生和浏览器拦截响应，无真实后端、数据库、学生数据或模型调用。这一项不能替代原生验收。
