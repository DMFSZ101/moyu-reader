# 墨玉阅读 1.5.0 计划独立审查（PLAN-1.5.0-REVIEW）

> 审查对象：`docs/PLAN-1.5.0.md`（初版）与 `docs/UTOOLS-DEEP-RESEARCH.md`
> 审查视角：独立审查人（从审核红线、preload 权限、同步库写入、兼容降级、迁移/数据丢失、测试可测性、可交付性挑问题）。
> 结论：**有条件通过**。范围 A–J 的取舍合理、与官方文档边界一致、不含商业化；但必须先闭环下列 M1–M10 后才可进入实现。未发现需要推翻计划方向的根本问题。

## 1. 必须修改项（阻断实施，修订后关闭）

- **M1｜并发定时检查会丢通知（D）**：`checkOnlineBookUpdate` 现有 `if (checking) return []` 在「自动更新 15 分钟定时正在跑」与「每日任务触发」重叠时，会让每日任务空跑、不检查任何书、不发通知；下一次要等一天。计划只说复用幂等锁，没有定义丢失轮次的处理。修订：`checking` 改为保存当前运行 Promise；普通调用仍直接返回 []；`force` 调用若遇到正在进行的扫描，等待它结束后再执行一轮 force 扫描（仍串行，不并发双扫）；测试覆盖「并发 force 不空跑且只扫一次」。
- **M2｜Legado 解密失败后保存会擦除密文（J）**：`saveLegadoConfig` 现有实现是 `{...getLegadoConfig(), ...patch}`。如果密文来自另一台设备解密失败，`getLegadoConfig()` 返回空 token，用户只改 URL 点保存就会把 `accessTokenEnc` 清空，造成不可逆丢失。修订：保存时读取原始存储文档；若传入 `accessToken` 为空且原文档有 `accessTokenEnc`、并且本次没有显式传入新的明文令牌，则**保留原密文**；只有在用户输入非空新令牌、或用户明确清空（提供单独语义/对话框显式清空）时才替换/删除密文。`LegadoDialog` 解密失败时要求重新输入才允许保存带令牌的配置或保留原密文，UI 提示不可静默覆盖。
- **M3｜定时无变化不写同步库需要同时约束 autoUpdate 入口（D，审核红线）**：计划给 `checkOnlineBook` 加 `persistCheck:false`，但 `checkOnlineBookUpdate` 里的 `checking` 锁、通知订阅、`notifyBooksUpdated`、以及未变化时的 `writeOnlineMenuCache`/`saveBook` 路径必须逐条明确。修订：`persistCheck:false` 时，无变化不得调用 `saveBook`、不得写任何缓存（本地也不写）；有变化才写一次 `saveBook` + 本地 menu；`notifyBooksUpdated` 仍按真实更新触发；失败不写。测试用 spy 断言 `saveBook`/`writeOnlineMenuCache` 次数。另明确：**不把 `lastCheckAt` 写回同步库**，所以定时强制扫描每天都会重新检查关注书，这是预期。
- **M4｜导出操作的对象必须严格限定（H，安全/审核）**：`reveal/copy/drag/trash` 若接受路径参数即等于 preload 暴露任意路径/删除能力。修订：preload 维护会话内 `lastExport`，只在 `saveTextFile`/`saveTextFileInExportDir`/书卡保存成功时记录；所有新方法**零路径参数**，只操作该路径；`trashLastExport` 还需 `existsSync` + `statSync().isFile()` + 二次确认，且仅允许回收站（不 `unlink`）。批量导出只记录最近一个文件，不能删除整个目录；文档/UI 明示。新增测试断言 frontend 调用的这些方法不接受参数，且 preload 不新增 `httpGet/readFile/writeFile(path)/trash(path)` 之类通用入口。`pickCurrentFolderBooks` 同样零路径参数，只读 `readCurrentFolderPath()` 返回目录的直接子文件（不递归、`isFile`、≤50 个、扩展名白名单），并在解析前登记 allowedReadPaths。
- **M5｜`lastExport` 可能指向用户未预期/已覆盖的旧文件（H）**：如果上一次操作是备份导出，之后又打开书单导出但取消/失败，`lastExport` 仍指备份；UI 的「在文件夹显示/回收站」可能作用在旧文件上。修订：每次发起保存/导出前先清空 `lastExport`（或新增 `beginExport` 语义由 preload 在打开保存框时重置）；只有本次写成功才记录；`getLastExportInfo` 校验路径存在且 `statSync` 是文件；`trash` 后清空；`ExportResultActions` 仅在本次成功回调后挂载。测试覆盖「取消后 lastExport 不残留」。
- **M6｜备份会把未迁走的旧缓存再次带入（A）**：`backup.ts` 用 `allDocs('reader/')` 收集 `reader/` 前缀文档，迁移失败或用户未重启迁移时，旧 `batch-cache*`/`menu-cache`/`cache` 会被打进备份，恢复后重新膨胀同步库，并可能与本地缓存冲突。修订：`collectBackup` 明确排除可重建缓存键（`reader/<id>/batch-cache`、`reader/<id>/batch-cache/<n>`、`reader/<id>/menu-cache`、`reader/<id>/cache`），同时评估 `ui/ai-cache`、`ui/ai-update-cache`、`ui/daily-recommend` 是否也在备份中；计划要求备份只含用户数据与配置（如果现有测试断言了缓存文档，更新契约测试并在报告中说明，不削弱用户数据/附件备份断言）。恢复旧备份时这些旧缓存即使存在也会在启动迁移中搬走，不丢用户数据。
- **M7｜迁移校验失败/部分成功时的清理时机要更严格（A）**：当前步骤「先写本地→读回比对→删旧键」正确，但 `batch-cache` 的 index 和 entry 是两条独立文档：若 index 迁移成功删除了旧键，而某个 entry 迁移失败留在旧键，回退封装会因本地已有 index 而读本地，导致漏掉那个 entry 且不会重试（因为旧 entry 还在但读路径优先本地）。修订：batch 以单本为一个迁移单元，**只有 index 与全部 entry 都成功写入并校验后，才一起删除旧键**；任一 entry 失败则整本保留旧键（本地已写的可留着，下次覆盖/校验幂等），读路径在本地 index 存在但 entry 缺失时回退检查旧 `reader/<id>/batch-cache/<n>` 旧键（或迁移函数失败时回滚已写本地键，二选一，计划明确选「保留旧键 + 回退封装读旧键」并测试）。其它单键缓存按单键校验删除。迁移失败不写成功标记。
- **M8｜`allAiModels`/`registerTool`/`onMainPush` 等跨版本探测与注册时机（兼容）**：计划多处提「启动即注册」，但未明确模块单例/重置与「uTools 稍晚注入」重试（现有 `installPluginEnterCapture` 最多 1s）。修订：在 preload 统一 `installUtoolsIntegrations()` 轮询等待 `utools`，分别对 `onScheduleTrigger`、`onMainPush`、`registerTool` 做 `typeof` 探测；每项独立重试/跳过，不因一个缺失阻断其它；注册标记可测试重置；`window.__moyuPendingSchedules` / `__moyuQuickAction` 带时间戳、容量上限、消费即清，避免跨测试/跨会话污染。`onPluginEnter` 仍只注册一次，不覆盖 preload 已有回调。
- **M9｜不破坏现有测试与回退语义的加载顺序（A/测试）**：旧测试大量直接 mock `window.utools.dbStorage` 且没有 `window.api.cache*`；若缓存封装在模块加载时缓存了「是否有 API」，会读到旧环境或让测试互相污染。修订：`cacheAvailable()` 每次调用动态探测 `window.api`；回退路径保留旧键读写，旧断言继续通过；新增本地路径测试用独立临时目录 + 假 `window.api.cache*`，并通过模块重置/独立环境隔离。`node/local-cache.ts` 的根目录每次从 `utools.getPluginLocalDataPath()` 获取（可在测试中切换），不缓存全局路径到模块常量。
- **M10｜计划文档自相矛盾/不可验收项需修正（范围）**：
  1. §3.3 写「theme.css 不新增 dark 块」与「组件 dark 覆盖可继续用选择器」需明确 `fuyuRedesign.test.ts` 只断言 `tokens.css` 唯一 dark 块，其他文件可用 `html[data-theme="dark"]`；避免误删现有组件覆盖或新增第二套 tokens。
  2. `ui/theme` 缺省从 light 改 system 是行为变化，必须有发布说明（report 列出）并确认旧手动值不被改写；`main.ts` 挂载前读的是「有效主题」而不是原始 mode。
  3. §8.3 门禁要求「原有 967 用例不能回归」；新增测试后只允许因合法契约变化更新少量断言且不得削弱行为断言。计划里 `readerAi.test.ts`、`pluginManifest.test.ts`、`preload-online.test.ts` 的具体变更要在实施中逐条说明；不得以「回退封装让旧测试过」为由跳过新路径测试。
  4. §2.2 `settings/legado` 写「有加密能力时不再写明文 accessToken」；补充：`LegadoDialog`/`getLegadoConfigDetailed` 的逻辑必须同步，且 `normalizeLegadoConfig` 不能把 `accessTokenEnc` 丢掉（读函数要保留原始字段，否则保存会擦除，与 M2 联动）。
  5. 计划声称 `onScheduleTrigger` 回调「不 reject」以免误报；确认记录 `failureCount` 不是必需；如果异常吞掉，文档写明「回调视为成功、失败仅在诊断日志」，避免 uTools 调度页显示持续失败。或者改为故意 reject 并同步说明；二选一并写死。本计划选「捕获并记录、回调正常完成」。

## 2. 建议项（不阻断，但应落实或在报告中说明）

- **S1**：`pluginSetting.height` 640 是否在 uTools 附着态被尊重需实机确认；文档说默认 544 且「通常无需配置」，height 主要影响动态/分离初始高度。保留 640 并列为实机待验；若实机无效果，不声称已解决。
- **S2**：`utools-api-types` 安装后若只使用局部类型（如 `import type`）更安全，避免与现有 `window.utools: any` 及 DOM lib 冲突；若全局 `types` 冲突，可仅在需要文件用 `/// <reference types="utools-api-types" />` 或直接不加。不要把 Electron 类型带入运行时或构建产物。验收看 `dist` 无该包。
- **S3**：主题 `isDarkColors()` 可能是 uTools 主题而非系统主题，官方推荐 `prefers-color-scheme`；兜底优先级写清：matchMedia > isDarkColors > light。监听仅 `matchMedia` 可监听；`isDarkColors` 无事件，窗口重新进入时重算（可在 `moyu:plugin-enter`/visibility 再解析一次）。计划补充。
- **S4**：`onMainPush` 推送结果 `text` 可能被 uTools 截断或加序号；选择解析不要只依赖整串精确匹配，优先从 `option.text` 取《书名》和关键词「有更新」；解析失败返回 false 或仅打开主窗口，不误开别的书。`__moyuQuickAction` 带 30 秒有效期。
- **S5**：AI 工具默认关，但注册的 MCP handler 仍可被外部 Agent 调用（这是 MCP 授权模型）；需在设置/README/报告明确「开启 uTools MCP 服务即允许外部 Agent 读取你通过工具查询的书架与缓存章节」。工具只读且不返回路径。`moyu_get_chapter_text` 对未缓存在线书返回结构化 `available:false`，不要实时抓网；如未来要抓网需另加网络授权。
- **S6**：书卡 SVG 由我们自己生成，务必对文本做 XML 转义并限制长度；不要把用户输入当 SVG/HTML 原样嵌入。`utools.sharp` 对 SVG 的字体渲染/压缩参数在不同平台有差异，先 `png().toBuffer()` 默认参数，避免依赖未文档化选项；真实输出无法自动测试，截图用 mock 必须明确标注。
- **S7**：`readCurrentBrowserUrl`/`readCurrentFolderPath` 在 Linux 不支持、非活动目标窗口可能抛错或返回空；`systemAssist.ts` 统一 catch 并返回中文可读信息；`readCurrentFolderPath` 返回空/目录不可读时当作可恢复错误，不清空已有导入状态。
- **S8**：`ExportResultActions` 回收站、复制、拖拽在无对应 uTools API 的旧版要禁用并 title 说明；不要静默成功。书卡「保存」后若复用 `lastExport`，确认 `lastExport.kind='card'` 与文本导出分属同一安全白名单。
- **S9**：`plugin.json` tools 的 outputSchema 若与实际返回有偏差会成为 MCP 校验问题；建议第一版至少把必填/主要字段写准，或省略 outputSchema（文档为可选）。四个工具返回都含 `ok`；`moyu_get_reading_progress` 的返回形状在有无 bookId 时不同，schema 用 oneOf/宽 object 描述，避免错误约束。计划在实施时以测试断言 schema 与输出样本一致。
- **S10**：新增 6 个左右测试文件可能让全量时间增长；单测用真实临时目录但简短文本，不调用真实网络/Electron；清理临时目录放 finally；不上传/不打印本机绝对路径到断言失败消息（可用 basename）。
- **S11**：文档不得写入本机用户名/绝对路径/真实密钥；research/plan 已出现一处无意义占位符文本（已清理），提交前再 grep `Users/`、用户名、隐藏 token 格式。截图 fixture 不改，新增截图放 `docs/fuyu-1.5.0-shots/`，1.4.0 旧图保持。
- **S12**：`package-lock.json` 若因 devDependency 变化，报告里说明只增加开发期类型包；不改 `version`。`node_modules` 不提交（gitignore 应覆盖；`git status` 确认只出现预期文件）。

## 3. 缺失风险清单（计划需显式回应）

1. **审核红线**：新增 `tools`、`onMainPush`、`onScheduleTrigger` 都是文档化能力，但 reviewer 可能追查「工具读取书籍正文是否属于数据外传」。需在描述与 UI 中明确：仅用户开启 MCP/工具开关后可读，只读、无网络、无写、输出截断；**不内置书源、不自动抓取**。本轮无支付/商业化。
2. **同步库周期写**：必须用测试证明定时扫描无变化时 `saveBook`/`dbStorage.setItem` 零调用，且通知/待办不写同步库。`onScheduleTrigger` 启动插件时 App 启动流程中 `runJunkCleanupOnce`、主题迁移等不应触发周期写；仅一次性迁移/真实更新写。
3. **preload 权限扩大**：新增缓存、文件夹读取、书卡、导出动作、工具注册都进入 preload；必须保持「零路径参数/零 URL 参数」，用白名单与状态机约束。测试列出禁用 API 名称（httpGet/readFile/writeFile/shellTrashItem 任意路径等）。
4. **旧版兼容 8.0/8.1**：`allAiModels`、`registerTool`、`onMainPush`、`onScheduleTrigger`、`getPluginLocalDataPath`、`localEncrypt`、`sharp` 等均可能缺失；每个入口单独降级，不用一个总开关，也不因缺失影响旧功能。`plugin.json` 的未知字段旧版应忽略，但无法自动验证。
5. **性能**：AI 搜索工具遍历所有本地书附件可能卡住 MCP/AI 调用；限制单本读取 2M 字符、最多检查前 20 本、每本最多 3 条，且不读在线书正文。`cacheStats` 只遍历小缓存目录；截图/构建不打包本地缓存模块到渲染层之外的额外东西。
6. **测试可测性**：uTools 真实 API 不可在 vitest 运行；必须把纯逻辑（主题、缓存映射、迁移、工具 handler、推送构造、SVG、加密包装）与 preload 副作用分开；preload 测试用 `vi.resetModules()` 与独立 window 对象，避免单例/监听器串扰。
7. **迁移丢数据**：除 M7 外，迁移前不要删除任何旧键；对 `rawJson` 对象→字符串转换失败/为空不迁移；`ui/ai-cache` 等对象值经 JSON 往返可能改变键顺序（比较时用规范化 JSON 或迁移后逻辑等值，不要求原字符串逐字节相同）；不要用 `allDocs` 的 `value` 直接比较 `dbStorage.getItem` 结果（两者形态可能不同）。修订为：以 `dbStorage.getItem` 为准；对象值统一 `JSON.stringify`，校验本地读回后 `JSON.parse` 与原对象深度相等（或字符串相等）；测试覆盖对象缓存。
8. **脱敏**：计划/调研/报告不得出现本机用户名、临时目录绝对路径、真实书源/令牌；代码注释保留现有占位符/避免新引入。

## 4. 审查结论与放行条件

- 方向与范围：**通过**。A–J 覆盖高价值项；K 与商业化明确排除；文档边界（主窗口防截屏不可做、localEncrypt 设备绑定、定时用户同意、MCP 授权）表述准确。
- 放行条件：完成 M1–M10 的计划修订并在 `PLAN-1.5.0.md` §12 记录对应修订；实施中按 §7 降级矩阵与 §8.3 门禁执行；对报告中未验证项（真实 uTools 定时触发、Sharp 输出、MCP 调用、加密跨设备、内容保护实际效果、pluginSetting 高度）单独列明，不得写成已验证。
- 若时间/范围需要收缩：优先保留 A/B/C/D/F/G/J 的完整闭环，E 保留模型/思考/工具选项与流式回归，H 保留文件夹导入/导出动作/摘录，I 保留 SVG 逻辑 + 假 sharp 测试 + 实机待验；任何删减都在计划/报告记录，不能静默去掉。
