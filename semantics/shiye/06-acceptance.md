# 拾页笔记：验收

[词表](01-glossary.md) · [场景](02-scenarios.md) · [规则](03-rules.md)

| 编号 | 验收项 | 覆盖方式 |
| --- | --- | --- |
| A-1 | 语义包先落地：私有存储（多本笔记）、正式只读工具接口、单本授权申请与撤回规则齐全。 | 本目录与宿主/工作台语义包评审 |
| A-2 | 打开笔记不自动读给 Agent；仅在指定会话 + 单本 `bookId` + `read` 获批后总结该本，结果带来源。 | `ResourceGrantTests` + `tests/browser/shiye.test.mjs` |
| A-3 | 两本同名《山谷书店》彻底隔离，改名后原 `bookId` 不断链。 | `tests/browser/shiye.test.mjs` |
| A-4 | 跨本读取、写回本册、转交其他执行者（`liupei`）分别被拒，无多余数据返回，原文不变。 | `ResourceGrantFormalVectorTests` + `ResourceGrantTests` + `tests/browser/shiye.test.mjs` |
| A-5 | 另一窗口撤权后新读取被拒、迟到旧结果不交付；授权界面明示已交给外部模型的内容无法追回。 | `ResourceGrantTests` + `tests/browser/shiye.test.mjs` |
| A-6 | 停用再启用后标题和正文保留，Agent 须重新申请授权。 | `tests/browser/shiye.test.mjs` |
| A-7 | 卸载再本机重装后原文保留，旧会话再次总结被拒。 | `tests/browser/shiye.test.mjs` |
| A-8 | 审批复用不认应用的 `#62` 一次性回执与 `#63` 当轮冻结能力快照。 | `ResourceGrantTests` + `HarnessProtocolTests` |
| A-9 | `longe.resource.read@1` 为正式接口，关闭开发者模式亦可准入安装受信发布者签名的拾页包（D-64 第三点）。 | `ShiyeResourceTests` |
| A-10 | 合成数据可由 `./lg data seed shiye` 预览与 `--write` 生成。 | `tests/lg.test.mjs` + 实测 |
| A-11 | 沙箱页面不能直接经 `window.Longe.call` 调用 `longe.resource.read@1`。 | `ShiyeResourceTests` |
| A-12 | `STORAGE_PAUSED` 下仍可立即撤回单本授权（Host R-27）。 | `ResourceGrantTests` |
| A-13 | `longe://note/<bookId>/<noteId>` 复用 `#228` 统一双链解析内核（C# 与 `web/references.js` 共用 `contracts/reference-parser-vectors.json`），改名后仍正常解析。 | `ReferenceProtocolTests` + `tests/references.test.mjs` + `ShiyePointerTests` |
| A-14 | 授权 A 后 `@note:` 仅列 A，同名 B 完全不可见，同项目另一会话解析 A 也返回 `(MISSING)` 且不调用提供方；随附拾页带工作进程时，窗口关着也能直接列出并解析已授权 A，未授权 B 仍是不可区分的 `(MISSING)`；旧身份纯页面提供方在页面未打开时返回 `PROVIDER_STOPPED`（UI 提示「拾页未打开」+ 一键「打开」），未授权 B 无论开与不开一律 `(MISSING)`。 | `ShiyePointerTests` + `ShiyeWorkerMigrationTests` + `tests/browser/shiye-pointers.test.mjs` |
| A-15 | 当轮注入 `≤ 600` 字符卡片并支持按需只读 `resolve`；`Journal` 仅存 URI，撤权或卸载重装后再次 `resolve` 被拒且历史 `<referenced_objects>` 摘要实时坍缩为 `(MISSING)`，拾页独立打开仍完整可读。 | `ShiyePointerTests` + `tests/browser/shiye-pointers.test.mjs` |
| A-16 | 全新安装 Longe，打开工作台以后拾页已自动装好、已建立 `longe.resource.read@1` 默认接线；卸载后任意次重启和升级都不会自己回来。 | `BundledScenarios` + `ShiyeWorkerMigrationTests` + `tests/browser/shiye.test.mjs` |
| A-17 | 从没有拾页的旧版 Longe 升上来，同样只自动装一次并建立默认接线。 | `ShiyeWorkerMigrationTests` |
| A-18 | 旧身份拾页装着两本同名《山谷书店》和一本《秋日手札》，经受信界面迁移后三本都在、原 `bookId`/`noteId` 不变、不含应用身份的旧指针 `longe://note/...` 按随附新拾页优先序仍能解析（不看启动先后）；再迁一次没有重复；编号碰撞而内容不同时两份都留；旧应用与旧内容不动，旧授权与旧接线不带过来（D-8）。 | `ShiyeWorkerMigrationTests` + `ShiyePointerTests` + `tests/browser/shiye.test.mjs` |
| A-19 | 旧文本改坏一个字符后迁移，被拦下说明并能原样导出，没有生成空笔记本。 | `ShiyeWorkerMigrationTests` + `tests/browser/shiye.test.mjs` |
| A-20 | 迁移中途杀掉进程，重开后旧内容完好，可以重来且最终结果无重复、无缺失。 | `ShiyeWorkerMigrationTests` |
| A-21 | 随附拾页写入 300,000 字长笔记（页面与工作进程每次往返 ≤ 64 KiB 分段存取），保存、重开与 R-43 导出压缩包（含 `files/` 原始文件与人可读文本）内容逐字一致；Agent 读超过 64 KiB 笔记截断并注明。 | `ShiyeWorkerMigrationTests` + `tests/browser/shiye.test.mjs` |
| A-22 | 随附拾页停用、卸载、重装后私有目录内容完好留存，旧授权与旧接线不恢复；新拾页首次打开发现旧内容时提示一次「把旧笔记搬过来」，点「以后再说」不再弹、入口留在新拾页内。 | `ShiyeWorkerMigrationTests` + `tests/browser/shiye.test.mjs` |
| A-23 | `./lg data seed shiye` 同步更新（输出旧身份纯页面样例包、双同名合成数据与损坏样例）；`ResourceGrant` / `AppWorker` Lean 向量回放一致，`bash build/verify.sh` 通过。 | `tests/lg.test.mjs` + `formal/gate/formal-gate.sh` + `bash build/verify.sh` |

## 明确未覆盖（留给后续 M6 任务）

- 链接安装（替换链接指向的包、用同一链接重装）。
- 发布者真实换钥证明（D-15）。
- 第三方商店。
