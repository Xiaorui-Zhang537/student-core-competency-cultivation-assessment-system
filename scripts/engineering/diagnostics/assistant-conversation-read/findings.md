# AI 助手会话列表读取：下一轮基线诊断（未改产品）

精确产品 6cef18532faf51999dc43b0f80d2fcc440f39831 tree1245eb580144504f19bd0dd36725e5863161380d，FE 461d376c6ac10fad32dc1a5642098f47dfb50549，编译清单 1015ecc6d9a22e35ef3e5dc291ee6723366fad0d7004d2f9c3fc78d201e9cec1。源码 frontend/src/features/shared/views/AIAssistantView.vue e4b575cdebe60877dc01ec9172f9971994828f42 与 frontend/src/stores/ai.ts dbbc1150dbeb62b4a9441dcc26ec9d8bb2ab72ad 均非保护路径。

实际正常师生助手合成浏览器 GET，旧结果在 300ms 新查询尚未发出时覆盖当前列表；新查询确认后旧失败清空最新列表；当前空/失败及后续恢复操作实际完成。师生正常头像菜单→Help 离开时，未发的搜索在退出后仍发 1 次 GET。两角色 search 实测零意外/JS 页面错误，无非 GET、模型调用、流、录音或真实服务。原产品未改。两角色 search 与 leave 共4/4 实际 clean，分别保存完整日志。这里不是候选修复或发布证据。

冻结 baseline-only runner 00978c598ad1f76ff8564525980698ecec6079d5 / SHA256 85c95a40c7eec6697271c7ddf15f59a5e31db9a5bad6c07f11b25484c7a49ac9。CLI: node assistant-read-diagnostic.cjs <exact dist> before search [leave-debounce]，默认两角色，ASSISTANT_FIXTURE_ROLE=student|teacher 可选。PLAYWRIGHT_MODULE / CHROMIUM_EXECUTABLE 同既有隔离工具。测量用真实 DOM、实际路由与仅显式输入时持有 300ms 计时回调；保留原逻辑。下一轮先在实际 compiled 精确树重跑，版本化 candidate runner 单独记录，评估共享 Pinia store 请求身份、挂载/离开、过期结果与错误 toast/加载状态。保留模型目录、查询分页参数、语音历史标题过滤、共享数据/cache/drafts/attachments、连接和 stream/abort 及所有写入路径。不新增业务，禁止真实模型调用、权限/评分/配置修改，不触碰无关消费者。未授权更改任何缓存语义；只在正常入口配对证明后考虑最小改动。
