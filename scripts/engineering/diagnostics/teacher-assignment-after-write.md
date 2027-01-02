# 教师作业：表单操作之后列表丢失筛选条件

本条仅记录原有问题。使用真实编译前端、Playwright 以及内存模拟课程、作业和收据；所有网络请求本地拦截，未对实际后端或学生记录发起写入。运行 `node teacher-assignment-after-write.cjs DIST`，指定 `CHROMIUM_EXECUTABLE` 和 `PLAYWRIGHT_MODULE`。对照树 b3b3e4c0954ffb9013241da13a16fcbf3831bb4f 和列表生命周期候选 db3b4e519e37048e8b9ebe10c046c5c02eb0ad4f。两树本地运行结果相同。

选择 Draft、输入 Orbit，确认列表只显示 Orbit brief。通过正常编辑表单把它改名为 Orbit edited，提交后，文本框和状态仍分别显示 Orbit、Draft，但卡片还出现已发布的 Unrelated fixture。重选相同状态会恢复正确的唯一结果。按默认发布模式创建 Orbit new 后，列表同样出现无关行以及不符合 Draft 的新行。再次还原筛选后删除 Orbit edited，按现有条件应当显示空状态，实际显示 Unrelated fixture 与已发布的 Orbit new；重选 Draft 才显示空状态。

两个版本的请求一致。最初组合筛选 GET 携带 courseId=51、page=1、size=10、keyword=Orbit、status=draft。编辑后的读只有 courseId/page/size；创建及发布后的两次读分别只有 courseId，以及 courseId/page/size；删除后的读仅有 courseId。每次手动重选都以原始筛选完整重读。四次浏览器写意图（合成 PUT、创建 POST、发布 POST、DELETE）由夹具逐一确认；没有额外的写意图或页面异常。这个案例不是生产命中率或数据权限核查。

后续只调整写成功后的**列表读取**，而不是改变写 API、发布顺序或确认条件。需要核对当前视图仍存在、查询条件仍是用户最近选择；延迟的表单收据不应把旧列表覆盖到下一个页面。共享 store 的无作用域调用原样保留。不要仅在最后另加一遍带条件的 GET：中间错误结果仍可能短暂出现，且不应增加同义请求。保留未筛选表单、失败、明确重试、附件上传、原有草稿与立即发布行为；应另测第 2 页、非默认页大小和删除最后一条记录，不先假定应跳到哪页。不在此处声称这些额外情况已经复验。

### 编辑成功收据落在页面离开之后

独立运行 `node teacher-assignment-after-write-leave.cjs DIST`（环境变量同上）。在两棵树上分别打开编辑表单，拦截并暂停唯一一次合成 `PUT /api/assignments/11`；利用真实浏览器历史前进到已预热的 `/teacher/help`，等帮助页标题显示后才放行成功收据。两个版本都在**帮助页**多发了恰好 1 个 `GET /api/assignments?courseId=51&page=1&size=10`，由于这个模拟读取返回 503，帮助页都显示了它的 `Fixture departed edit readback failed` 提示。每次都是 1 个拦截的 PUT、离开后 1 个 GET、0 个页面异常；没有真实写入或后端调用。这是既有的写后读取问题，不是本轮列表修改引入的问题。

复验文件的 Git blob：`teacher-assignment-after-write.cjs` = `e91154a44aa1372c317933b300bf2cc72e25ab15`；`teacher-assignment-after-write-leave.cjs` = `87cd76d32ba65cad318e68624aa54f7c7f7df2a9`。下轮只处理写成功后的列表读取：在完成时取仍有效的视图及最新筛选快照，不能把帮助页当作仍在编辑页；不应取消已经发起的合法写入、吞掉写入本身的成功或失败、改动确认流程，或额外发任何写请求。
