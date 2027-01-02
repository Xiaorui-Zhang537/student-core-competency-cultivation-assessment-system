# 口语训练会话读取与离开生命周期：精确验证

精确基线 7078f76c50fae0b5e5d33702a2a620f4c8ef8aa8，tree 98132ff54ce2927697b04e563bbd817dc41f9b08；候选 tree 1245eb580144504f19bd0dd36725e5863161380d，FE 461d376c6ac10fad32dc1a5642098f47dfb50549，BE 87abb6b4ccfc767b2b00f6f6f44cebc672d54a04 不变。唯一增量路径 frontend/src/features/shared/views/VoicePracticeView.vue，旧 dac358843287c5bc93bd8b17108dae2b400e06fb → 068fb7fc571fb99f7d015c7a575bbc642a496861。累计 165 文件与 176 用户保护路径无交集。

独立列表/会话内容请求版本；输入改变时、下一次搜索真正 GET 之前使旧列表失效；同 ID 连续选择通过请求身份判断；当前选中 ID 与活跃页面共同守护响应；离开时取消尚未发送的搜索定时任务及链式读取。当前失败清空、正常回读、空列表、后续重试和已选会话语义保持。原模型目录、closeSession、音频处理、replay/save、metadata 写入及调用链逐段字节一致。此次范围仅读取；未更改权限、评分、模型、供应商、数据、接口或页面结构。

在合成回环 Chromium 中直接打开正常师生 /assistant/voice，真实角色头像菜单→Help RouterLink 离开。拦截并持有实际 GET，所有第三方请求拦截；显式 gated 250ms 的搜索计时器，仅在测试输入时持有其回调，导航、其他计时器及实际 Vue DOM 照常。前期独立诊断有布局 GET 未设桩、选择器及全局虚拟时钟非稳定尝试，最终冻结 fixture 已校正正常路由和精确 GET 桩。未修改产品以迎合测试。历史 metadata fixture 的旧期望未作为本轮通过依据；原文件保留，不声称其已跑通。

Hosted 精确 [52946803581](https://github.com/Xiaorui-Zhang537/student-core-competency-cultivation-assessment-system/actions/runs/52946803581) job163926297102 实际成功：旧/新各 10/10（student/teacher 各 5），0 意外请求、0 JS 页面错误。Node 20/20 各、strict Vue/Vite 各，产物清单与本地一致 fd9e7d44417b4c43d80cd99495e6d4833d0025d8a42196d2764944f77fbea631 / 1015ecc6d9a22e35ef3e5dc291ee6723366fad0d7004d2f9c3fc78d201e9cec1。

| 正常入口控制（两角色相同） | 原版 | 候选 |
|---|---|---|
| 选择新会话后旧成功回包 | 显示旧会话文本 | 保持所选会话 |
| 连续重选同 ID 后旧失败 | 清空新内容 | 保留最新内容 |
| 搜索新输入，等待 debounce 前旧成功 | 错写旧查询结果 | 保持最后有效结果 |
| 最新搜索确认后旧失败 | 清空最新列表 | 保持最新列表 |
| 离开时初始列表未回 | 2 次额外链式 GET（turn/memory） | 0 |
| 离开时 turns 未回 | 1 次额外 memory GET | 0 |
| 离开时待发搜索 debounce | 1 次额外 GET | 0 |

当前失败后重选恢复、正常成功/空/失败/回读、选中会话按原逻辑保持均为冻结 runner 控制的一部分。此为合成浏览器回归和请求计数，不推断吞吐/延迟、真实学生或实际麦克风/音频。未发真实服务、录音、模型调用或非 GET 写入；真实发布 No-Go 不变。

本地同一冻结 runner 最终前后各 10/10 行，严格构建及 Node 20/20，两个完整日志 SHA256 ddeb0742370cf67d35ca8d823664e83d71ce0f3576ebbaf16c0cd74987ae9d00、f6ba407385016dafbec3f37d31c144f2067c5269ef04da6c0a2b1796dbb2288f；均零 unexpected/pageErrors。Hosted 原始提取日志 SHA256 e834317d6351b45b3617798be1c7925f038e45e540fe46c0c0e642537ec993bb。
