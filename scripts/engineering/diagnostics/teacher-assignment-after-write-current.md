# 教师作业：写收据期间的最新筛选与页码（仅诊断）

独立于已经发布的列表生命周期修复。测试运行真实编译前端、真实浏览器操作、原生防抖时间和本地 Playwright 路由拦截；不连接业务后端，不写学生数据。对照已测源码树 b3b3e4c0954ffb9013241da13a16fcbf3831bb4f（优化前）和 db3b4e519e37048e8b9ebe10c046c5c02eb0ad4f（对应产品 63b4c454d7251ebc113981f7a31d316408465bdf）。两树均退出 0，得到相同旧缺陷。

复验：`node teacher-assignment-after-write-current.cjs DIST`；指定环境变量 `CHROMIUM_EXECUTABLE` 和 `PLAYWRIGHT_MODULE`。脚本 blob `00d9b0229cac8afa4c4a9ce6575e4451b477a874`。

夹具在内存中删除指定作业，返回 `{code:200,message:"Success"}`，并非假定存在 `data:true`。此形状有当前 `AssignmentController.deleteAssignment`、`ApiResponse.success()`、两个 application yml 的 Jackson `default-property-inclusion: non_null` 和前端响应拦截器为依据。所有写意图均拦截并核对路径、数量；没有实际后端写入。

## 场景 A：最新筛选已发出，旧写成功才落地

1. 列表共 3 条：Orbit draft、Latest published、Other published。用真实界面筛选 Draft 与 Orbit，确认唯一匹配项。
2. 删除 Orbit draft，确认对话框关闭，暂停唯一的合成 `DELETE /api/assignments/1` 收据。用户仍可用真实搜索和状态选择器，把条件改为 Latest 与 Published。
3. 暂停此新条件的 GET；其响应应只有 Latest published。放行旧的 DELETE 成功收据，观察写后读只带 courseId=51。其余两条 published 记录都返回。
4. 再放行最新组合条件 GET，证实成功响应也无法修复已被无作用域读回覆盖的列表。最终文本仍为 Latest、状态仍为 Published，界面却显示 Latest published 和 Other published。

实测自挂起写后的读取：
- `{page:1,size:10,courseId:51,keyword:"Latest",status:"published"}` → 1 条（已有正确条件，后返回）。
- `{courseId:51}` → 2 条（写成功引发的错误无筛选读取，先返回）。
- 1 个合成 DELETE，2 个上述 GET，最终 2 条，0 页面异常。并未把合法删除本身当作错误。前后两个版本一样。

## 场景 B：第 2 页唯一匹配项删除与服务端页码归一化

夹具有 21 条 Orbit Draft、6 条不匹配 published。选中每页 20 条，导航第 2 页，仅显示 Orbit 21。删除此行之后，实际自动回读只带 courseId；服务端控制器默认 page=1、size=10，故返回 26 条总数的第一页 10 条，但界面依旧显示页 2 和每页 20。
重选相同 Draft 状态，显式重读现有完整条件，发出 page=2,size=20,courseId=51,keyword=Orbit,status=draft。此时剩下 20 条匹配。当前后端配置 `pagehelper.reasonable: true`，因此夹具模拟非空结果时将越界页归一到实际页 1，且响应元数据 page=1,total=20,totalPages=1。前端确实接受 20 个正确行，但显示页码仍为 **2/1**，下一页按钮不可用。此处验证的是客户端收到该响应时的行为，不声称本次运行了真实 PageHelper/MySQL。
实测每棵树 1 个 DELETE、删除后 1 个默认读和 1 个手动重试、0 页面异常。无需假定“删除后总应跳首页”：非末页或仍有效的当前页应原位保留；服务端确认的归一页才决定是否调整显示。

## 下轮改动建议（本文件不改产品代码）

- 显式、可选的 teacher-only 列表回读所有权。让 create/delete 可接收回读 callback，在确认原有成功条件后调用；没有 opts 保留原路径、成功/失败判断与返回值。若调用者提供 callback 但所属 view 已离开，callback 明确 no-op；**不要**回退到原无作用域 GET。实际写请求没有 AbortSignal，不取消已授权的写入、不改变写成功/失败提示。Create 的真实 receipt 继续交给附件上传和原有发布流程。
- 编辑及立即发布后的两个现有显式回读用同一作用域 helper。延迟读取时按该时刻最新的课程/关键词/状态/页码/大小组装查询，不复用写入时快照；取消刚输入留下的旧防抖 timer，由同一次受控读取承接。确认写后旧的同条件 pending GET 也可能早于提交，不能直接拿其读结果当作最新回读。保留默认 store 客户端的行为。
- 不再让 teacher-only update/publish receipt 直接把行补丁合并进共享的可能已换筛选的列表（可显式 opt-in deferListPatch，默认不变）；先保留原 selectedAssignment 详情合并及真实提示。只有作用域读取被 store 的 version/signal 判定仍当前时更新列表。评估这项最小范围是否必要：用编辑移出当前条件、发布改变状态、离开后新 owner 的结果/等待状态做回归，不扩展到其它写 API。
- 复用当前成功的 scoped read ownership。若需要页码变化，仅向调用方返回本次 **accepted** 的页面元数据；view 再核对本次 controller 和活跃性，采纳服务端明确且有效的 page（零匹配时可归一至 1），不触发第二个 GET；保持 pageSize 代表用户选项。不要用旧缓存 total、失败或 stale 响应来纠正页码。现有 page watcher 不监听 currentPage 自身。
- 优先原有读次数上限与原有阶段顺序：create 初次回读在 receipt 后、附件上传前，立即发布的第二次回读在 publish 后；这些时点若需要合并节省一次，只作为另一个经验证的优化。不可仅额外补发带条件 GET，前一个错误结果仍会覆盖或误报。
- 后续复验：以上两场景、原先两诊断（组合筛选错、离开后回读错误）、合法当前写失败/读失败与手动重试、草稿及立即和定时发布、附件条件、非默认页大小、未筛选表单、当前页仍存在与最后一项删除、不同 read owner。回读生命周期不能吞掉真正的写失败提示。
