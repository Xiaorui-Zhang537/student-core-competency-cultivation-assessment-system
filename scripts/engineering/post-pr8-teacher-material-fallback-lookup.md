# 教师课程资料回退名称查找：精确隔离候选

- 精确基线：b5bed2daf7ac798e1df8e810adbe4abcf3e9cb2b, tree 81e6fdf904b5b243c69e3daf22cafd1e911253cb
- 候选 tree：a104d2aed54937678eb3141ecf13ec36403d62bf；前端 tree b1c11ab989f53a72a7723ca6247db9bb4105c0e0；后端不变 87abb6b4ccfc767b2b00f6f6f44cebc672d54a04。
- 唯一增量源码：frontend/src/features/teacher/views/CourseDetailView.vue（旧 e5a0a5b64cabafc08e699dfe7e4db55812842444，新 4c56d91d0414c42de4b6948cd69a6cbb675635ec）。与 current main 比累计 163 路径；handoff→main 176 保护路径无交集。
- 精确 patch Git blob 1a457bbd1c68b6ae9e4976b7b62d74e50eddbcb3；runner Git blob 5a7308669980a76ced48b0d54b911fd112379cf7。均锁定于独立验收 workflow。

## 原因与范围

在正常教师课程详情中，节次资料确认但课程资料库 loading/error 时，展示文本对每个选中 ID 调用两次可能的线性查找。只优化这条回退显示路径：多 ID 的节次资料一次建立首次命中索引；单 ID 仍早停；全局保留资料库仅在本节未命中时惰性使用 computed 首次命中索引。保留 String(id) 匹配（不重新数值规范化）、重复 ID 首次匹配、列表顺序、originalName/fileName/#id、ready 模式及独立重试。未改变资料保存、数据/权限、后端或请求生命周期。

## 本地正常入口配对证据

同一精确冻结依赖与构建、合成教师课程与六个节次，所有 API 在 loopback 浏览器截获。测量单次普通资料库失败→Retry GET held 的解码资料 ID getter 访问次数；不是用时、真实学生数据或生产负载。初始失败场景无非 GET。保留资料库独立控制中 2 次上传均为截获合成 POST，不访问服务或真实数据；ready→held 观察包含其他渲染，单独报告。

| 每节资料数 | 基线本节 ID 读取 | 候选本节 ID 读取 |
|---:|---:|---:|
| 0 | 0 | 0 |
| 1 | 6 | 6 |
| 8 | 240 | 48 |
| 32 | 3336 | 192 |
| 64 | 12840 | 384 |

64 项 97.0% fewer ID reads，非延迟承诺。保留 44 条资料库、每节 32 条的 warmed retry 本节 3336→192、库 ID 246→0；前一次 ready→held（含其他渲染）本节 10008→576、库 ID 748→54；随后 ready 未保存文本编辑均 0/0。展示内容校验保持全部顺序、数字/字符串/非规范 ID 混合、重复、缺名和缺 ID 回退；正常 UI 离开到另一课程、替换库与节次重载控制含在 runner。基线和候选 Node20/20、严格 Vue/Vite 构建通过。最终全部 runner 和已有回归的本地实测输出将另补；本文件不是 hosted 成功声明。

本地 dist manifest SHA256 基线 3c7b6d233cdae1de1d789470778b4db06b87ee99367f1417ddfd8b5c82924492；候选 d3a27f05137c7b3c79f31618ad8d74c7880e4560825a6306726daeabd64326ee。独立证据先跑 exact hosted；未合并、未部署，发布 No-Go 不变。
