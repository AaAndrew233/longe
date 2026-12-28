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
| A-33 | 写入侧语义包（词表、场景、规则 R-14/R-15、界面、工作台 R-60、应用架构 v2 第 2.1 节例外与 `docs/apps.md`）、`Formal.ResourceWrite` Lean 模型（保留 `ResourceGrant.lean` 的 `write_always_denied` 不动）、公理审计与向量回放齐备通过。 | `formal/gate/formal-gate.sh` + `ResourceWriteFormalVectorTests` |
| A-34 | 拒绝差异卡后笔记原文逐字不变且拒绝正文不留在提供方；接受后才原子落盘并更新摘要（修改与新增均通过，删除被拒）。 | `ResourceWriteTests` + `ResourceWriteHostTests` + `tests/browser/resource-write.test.mjs` |
| A-35 | Agent 提出差异卡后用户先在拾页改了同一条并保存，再点接受，写入立即作废并提示让 Agent 重读，原用户新内容完好不变。 | `ResourceWriteTests` + `ResourceWriteHostTests` + `tests/browser/resource-write.test.mjs` |
| A-36 | 只有只读授权的会话提出写入被拒；最宽访问模式（「完全访问」）下提出写入仍须用户在受信差异卡点接受；沙箱页面不能直接经 `window.Longe.call` 调用 `longe.resource.write@1`。 | `ResourceWriteTests` + `ResourceWriteHostTests` + `tests/browser/resource-write.test.mjs` |
| A-37 | 撤回写入授权后迟到提议不出差异卡、既有待决卡全部作废（`STORAGE_PAUSED` 下仍可立即撤权）；停用再启用拾页后代次变化，旧写入授权失效须重新申请。 | `ResourceWriteTests` + `ResourceWriteHostTests` + `tests/browser/resource-write.test.mjs` |
| A-38 | 落盘中途杀掉拾页工作进程或超时后，绝不自动重试、不假显示成已接受；重开核对最新摘要后如实说明磁盘上是旧文或新文；落盘内容与接受不一致算失败。 | `ResourceWriteTests` + `ResourceWriteHostTests` |
| A-39 | 模型在回复中声称「我已经改好了」而无已接受差异卡时，界面绝不显示已修改；单条超过 64 KiB 与单轮超过 10 张待决差异卡均被拒；改动超过一半时卡片默认先展示字数变化与改后全文、差异可展开。 | `ResourceWriteTests` + `ResourceWriteHostTests` + `tests/browser/resource-write.test.mjs` |
| A-40 | 每张差异卡均记入会话轨迹（提议者、目标条目、摘要、用户决定）；一张一次性落盘回执至多生效一次。 | `ResourceWriteFormalVectorTests` + `ResourceWriteTests` + `tests/browser/resource-write.test.mjs` |

## 明确未覆盖（留给后续 M6 任务）

- 链接安装（替换链接指向的包、用同一链接重装）。
- 发布者真实换钥证明（D-15）。
- 第三方商店。
