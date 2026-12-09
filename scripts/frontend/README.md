# 前端浏览器冒烟测试

在 Linux x86-64 / Node 24 上，用已构建的本地前端和合成数据验证。先在临时目录安装浏览器依赖，再从仓库根目录运行：

```sh
browser_deps="$(mktemp -d)"
npm install --prefix "$browser_deps" --save-exact playwright@1.65.2 @sparticuz/chromium@158.0.1
node scripts/frontend/run-browser-smoke.cjs /path/to/frontend/dist "$browser_deps"
```

脚本只读取本地 `dist`，七项测试逐个执行，任一失败都返回非零，最后逐项列结果。测试服务器只监听回环地址，不接真实账号、服务或生产数据；此命令不负责构建，也不是上线门槛。教师 ZIP 下载和作业上传失败重试不在这七项内，需要单独验证；上传用例见 `assignment-upload-retry.cjs` 文件头说明。
