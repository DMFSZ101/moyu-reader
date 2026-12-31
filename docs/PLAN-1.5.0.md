# 墨玉阅读 1.5.0「浮玉 2.0 智能版」实施计划（1.5 + 1.6 合并）

> 版本号仍由 lead 最后 bump；本计划中的 1.5.0 指交付目标。配套深度调研见 [`docs/UTOOLS-DEEP-RESEARCH.md`](./UTOOLS-DEEP-RESEARCH.md)。
> 原则：一个版本内每项都做到「逻辑 + UI + 降级 + 测试 + 验收」闭环；不做商业化、不做半成品。

## 1. 范围与非目标

### 1.1 纳入范围（A–J）

| 项 | 功能 | 一句话交付 |
|---|---|---|
| A | 存储分层迁移 | 可重建缓存迁 `getPluginLocalDataPath()`，preload 固定用途封装，旧键校验后迁移清理，失败回退 |
| B | 主窗口设置 | `pluginSetting` height/width/autoDetach 适配；评估并（可行时）引入 `utools-api-types` devDependency |
| C | 系统深浅色 | `ui/theme` 三态（system/light/dark），跟随 `prefers-color-scheme`，保留手动覆盖，rail 按钮三态循环 |
| D | 后台定时更新检查 | 用户同意后创建每日 Cron 任务；触发即启动也能工作；无更新不写同步库；通知进插件并落到更新筛选 |
| E | AI 升级 | 模型列表 + 模型选择 + 思考模式 + 只读书架工具（默认关）；复用已有流式/abort；三个 AI 调用点统一选项 |
| F | 只读 MCP 工具 | plugin.json `tools` + `registerTool` 四个只读查询工具，启动即注册，输入校验，无写/无网络/无路径 |
| G | 搜索框直达 | 新 feature `moyu-quick` + `feature.mainPush` + `onMainPush`，显示继续阅读/更新数，选择后打开书或更新筛选 |
| H | 系统导入/分享辅助 | 浏览器当前页填入书源地址、当前文件夹批量导入、文件类型图标、导出文件定位/复制/拖拽/回收站、搜索摘录粘贴到前台 |
| I | Sharp 书卡 | 弹窗生成 3:4 竖版书卡（书名/作者/进度/金句），可保存 PNG、复制图片，纯本地 |
| J | 摸鱼/隐私 | 阅读器窗口内容保护联动摸鱼模式；Legado accessToken 本机加密 + 老明文迁移 + 失败回退 + 换机提示 |

### 1.2 非目标（明确不做）

- 任何商业化：支付、Pro、订阅、付费墙、`openPurchase`、`isPurchasedUser`、能量包。
- 不改 `src/reader/**`；不重做阅读器 UI；不做 AI 自由多轮对话（问这一章由既有「本章速览/前情提要」承担）。
- 不主窗口防截屏（无文档化 API）；不承诺主窗口不被录屏。
- 不纳入 `setSubInput`、`uBrowser`、`simulate*`、FFmpeg、截图/视觉模型、`getUser`、`redirect`、`setFeature`；理由见调研 §12。
- 不做新建书源/书签站点、不内置书源、不做云同步、不新增 npm 运行时依赖。
- 不改 `src/reader/**`，不改 version，不 commit/push，不改 `scripts/ui-shot-fixture.json`，不删既有 1.4.0 截图。

## 2. 架构与数据模型

### 2.1 缓存分层

- **同步库保留**：`reader/book/*`（书架/进度/onlineSync）、`reader/config`、`reader/book-tags`、`reader/source`、`settings/legado`、`reader/<id>/book-source-list`、`ui/theme`、`ui/ai-settings`、`ui/mask`、`ui/update-schedule`、`ui/shelf-columns`、`ui/reading-stats`、原版选书 URL 列表、附件（正文/封面/小图标）。
- **本地数据目录**：`<pluginLocalData>/cache/v1/<namespace>/<sha256(key)>.json`，namespace 白名单 `batch | menu | online | ai | daily | brief`。逻辑 key：`batch` 使用 `<bookId>:index` 与 `<bookId>:<chapterIndex>`；`menu`/`online` 使用 `<bookId>`；`ai`/`daily`/`brief` 使用 `main`。内容就是原 JSON 字符串（AI/每日推荐/速览为对象序列化后的字符串）。
- **元信息**：`ui/cache-migration`（迁移统计，不参与读取路径）、`ui/update-schedule`、`ui/ai-settings`、`ui/theme`、`ui/mask` 都在同步库（小配置）。
- **本地缓存 API（`window.api`）**：

```ts
cacheGet(ns, key): string | null
cacheSet(ns, key, rawJson): boolean
cacheRemove(ns, key): boolean
cacheStats(): { supported: boolean; files: number; bytes: number; namespaces: Record<string, { files: number; bytes: number }> }
cacheClear(ns?): { supported: boolean; removed: number; bytes: number; error?: string }
```

  preload 内实现 `node/local-cache.ts`：只从 `utools.getPluginLocalDataPath()` 取根；namespace 白名单；key 仅用于 sha256 文件名；rawJson ≤64 MB；临时文件 + rename；只返回字符串；stats/clear 只遍历白名单目录。渲染层 `src/main/localCache.ts` 统一读写并在 API 缺失时回退旧 `dbStorage` 键，`cacheKeyMap` 纯函数保证回退语义一致。

- 受影响模块：`batchCache.ts`（batch index/entry/clear）、`chapters.ts`（menu 读/写/clearAll）、`readerOnline.ts`（online/menu）、`importer.ts`（epub 写 menu、回滚）、`autoUpdate.ts`（写 menu）、`searchAll.ts`（读 menu）、`readerAi.ts`（ai cache）、`dailyRecommend.ts`（daily cache）、`newChapterBrief.ts`（brief cache）、`shelfActions.ts`（清 cache）、`backup.ts`（注意：备份仍只备份同步库，**本地缓存不备份**——缓存可重建，需在文档说明；`collectBackup` 的 `reader/` 前缀只包含书籍与配置，迁移后旧缓存键已不在同步库）。

### 2.2 新增/修改的用户配置

- `ui/theme`：`'system' | 'light' | 'dark'`，缺省 `'system'`；历史 `'light'/'dark'` 视为手动。`src/main/theme.ts` 纯逻辑 + App 接入；`main.ts` 挂载前用相同解析（优先 `matchMedia`，再 `isDarkColors`）写 `data-theme` 避免闪白。
- `ui/ai-settings`：`{ enabled:boolean, sendBookTitle:boolean, model:string, thinking:boolean, allowTools:boolean }`，默认 `{true,false,'',false,false}`；`normalizeAiSettings` 向后兼容旧两项。
- `ui/update-schedule`：`{ enabled:boolean, hour:number(0-23), minute:number(0|30) }`，默认 `{false,9,0}`；`enabled` 只表示用户已同意且任务已创建。
- `ui/mask`：不改结构；阅读器内容保护由 `mask.enabled` 派生。
- `settings/legado`：新增可选 `accessTokenEnc`（Base64）；有加密能力时不再写明文 `accessToken`；无加密能力保持旧字段回退。

### 2.3 新增模块（建议文件名）

| 模块 | 职责 |
|---|---|
| `node/local-cache.ts` | 本地缓存固定用途文件实现（preload 与 AI 工具共用） |
| `node/ai-tools.ts` | 只读工具 runtime：schema/校验/handler，适配 dbStorage/allDocs/getAttachment/local-cache |
| `node/share-card.ts` | 书卡输入校验、SVG 生成（纯函数） |
| `src/shared/ai-tools-schema.ts` | 四个工具定义与 JSON Schema（plugin.json 同步） |
| `src/shared/main-push.ts` | 搜索框推送结果与选择解析纯函数 |
| `src/shared/cache-keys.ts` | 缓存命名空间/key 映射共用（node 工具与渲染层） |
| `src/main/localCache.ts` | 渲染层缓存封装 + 回退 |
| `src/main/cacheMigration.ts` | 旧键扫描/校验迁移/清理 |
| `src/main/theme.ts` | 主题三态与解析纯函数 |
| `src/main/aiModels.ts` | allAiModels 探测、归一化、调用选项辅助（可合并进 readerAi） |
| `src/main/updateSchedule.ts` | 定时任务设置、请求/取消/校验、触发队列、强制检查、通知、待办焦点 |
| `src/main/quickActions.ts` | 消费 `window.__moyuQuickAction` 与主入口待处理状态（纯逻辑 + DOM 监听） |
| `src/main/systemAssist.ts` | 浏览器 URL 读取、导出/摘录调用封装（全部能力探测，便于测试） |
| `src/main/components/ExportResultActions.vue` | 导出后的定位/复制/拖拽/回收站操作条 |
| `src/main/components/dialogs/ShareCardDialog.vue` | 书卡生成弹窗 |

## 3. 文件级改动清单

### 3.1 节点 / 共享

- `node/local-cache.ts`（新）：缓存文件 API；导出供测试的 `createLocalCache(root)` 纯工厂与 preload 使用的单例包装。
- `node/ai-tools.ts`（新）：`createMoyuToolHandlers({ utools, cacheRoot })`、`TOOL_NAMES`。
- `node/share-card.ts`（新）：`normalizeShareCardInput`、`wrapText`、`escapeXml`、`buildShareCardSvg`。
- `node/preload.ts`：导入并挂载缓存方法、当前文件夹导入、文件图标、导出后操作、书卡方法、MCP/Function Calling 注册、onMainPush 注册、onScheduleTrigger 捕获（派发 DOM + 队列）。所有 utools 方法在调用点 `typeof` 检查；所有新路径只来源于插件自己弹的对话框、`readCurrentFolderPath` 或本地数据根。
- `src/shared/types.ts`：`PreloadApi` 追加上述明确签名；`AiSettings` 等可按位置放各自模块；不改 `Book`/`ReaderConfig` 既有字段。
- `src/shared/cache-keys.ts`（新）、`src/shared/ai-tools-schema.ts`（新）、`src/shared/main-push.ts`（新）。
- `plugin.json`（**不改 version**）：`pluginSetting` 增加 `height: 640, width: 1040, autoDetach: false`（保留 `single: true`）；新增 feature `moyu-quick`（`mainPush:true`, `cmds: ["墨玉速读","继续阅读"]`, `explain: "墨玉速读 · 搜索框直达"`）；新增 `tools` 四工具（description/inputSchema/outputSchema）。`secret-reader` 的 5 个 cmds 原样不动。
- `tsconfig.json` / `package.json` / `package-lock.json`：仅在 `utools-api-types` 安装后 `tsc` 无冲突且不破坏现有全局类型时保留（devDependency；types 数组追加）；否则仅保留调研结论、不改依赖。`scripts/build.mjs` 不需改（本地缓存模块被 preload bundle 吸收；不增加复制项）。

### 3.2 主窗口逻辑

- `src/main/localCache.ts`（新）、`cacheMigration.ts`（新）。
- `batchCache.ts`、`chapters.ts`、`readerOnline.ts`、`readerAi.ts`、`dailyRecommend.ts`、`newChapterBrief.ts`、`importer.ts`、`autoUpdate.ts`、`searchAll.ts`、`shelfActions.ts`：缓存读写切到封装；**不改变对外函数签名/语义**（除缓存介质/明确新增选项）。
- `autoUpdate.ts`：`checkOnlineBook(book, now, opts?: { persistCheck?: boolean })`（persistCheck 默认 true）；`checkOnlineBookUpdate(books?, now?, paused?, opts?: { force?: boolean; limit?: number })`；force 目标为关注中的在线书；保持既有锁/限流/事件。
- `readerAi.ts`：`AiSettings` 扩展、`normalizeAiSettings`、默认值、`buildAiCallOptions`、`getUtoolsToolsAvailable`/工具 schema 可选传参；`ReaderAiCallOptions` 的 reasoning_effort 可选、model/tools 可选。
- `readerController.ts`：`handleAiRequest` 用 `buildAiCallOptions`；创建阅读器窗口时按 `getMaskSettings().enabled` 调 `setContentProtection`；导出 `applyReaderContentProtection()` 供摸鱼保存后更新；不改协议。
- `dailyRecommend.ts`、`newChapterBrief.ts`：AI 调用用 `readAiSettings` + `buildAiCallOptions`（允许测试注入覆盖仍可用）。
- `legadoSync.ts`：加密读写、`getLegadoConfigDetailed`、`migrateLegadoSecret`；`readerLegado.ts`、`chapters.ts` 等调用方仍用 `getLegadoConfig` 得到明文内存 cfg。
- `theme.ts`（新）。
- `updateSchedule.ts`（新）；`pluginEvents.ts` 或 App 启动时调用 `installUpdateSchedule()`；`quickActions.ts`（新）。
- `systemAssist.ts`（新）：安全调用 `readCurrentBrowserUrl`、`hideMainWindowPasteText`、导出操作。
- `App.vue`：主题三态 + matchMedia 监听；启动迁移、调度安装/清理、Legado 密钥迁移、书卡弹窗、主搜索推送消费、Bookshelf ref `showUpdates`、触摸 `share-card`、`onMaskSaved` 同步阅读器保护、保留全部旧逻辑/弹窗/诊断条。
- `main.ts`：首帧主题解析三态；在挂载前调用 `installUpdateSchedule` / `installQuickActionListener`？——`Preload onScheduleTrigger` 已捕获，渲染层注册可直接在 `main.ts` 调 `installUpdateScheduleRuntime()`（只装监听 + drain，不自动请求权限）；`App` 负责 UI 状态。保留 `initReaderController/installPluginEvents/startAutoUpdate` 顺序。
- `lib/api.ts` 不变（在线搜书）。
- `shelfActions.ts` 使用新清理统计。
- `mask.ts`：不改存储结构；只读 getMaskSettings。

### 3.3 UI

- `App.vue`：rail 主题按钮三态循环，aria-label/title 展示当前有效主题与模式，图标按有效主题；书架 ref 及 `showUpdates`；`ShareCardDialog`、`ExportResultActions` 不直接放 App；`@share-card="shareCardBook=$event"`；`onQuickAction`；`onMaskSaved`；`toast` 复用。
- `Bookshelf.vue`：hero 增加「书卡」按钮（emit `share-card`，独立类 `hero-card-btn`）；`defineExpose({ showUpdates })` 设置 `updateOnly=true`；导出书单成功后显示 `ExportResultActions` 并把结果记录到局部 state（不改原有 flash 字样的核心信息）；`onClearCache` 文案沿用；保留全部 18 个 emit、类名、菜单项。`ExportResultActions` 放在列表顶部或 flash 附近，避免挤压首屏（放 `.tool-panel` 之后、更新提示之前，导出后出现）。
- `ImportButton.vue`：主按钮仍打开文件对话框；新增紧凑下拉按钮（`import-menu-btn`）和菜单（「选择本地文件…」「导入当前文件夹」+ 文件类型图标说明）；「导入当前文件夹」调 `api.pickCurrentFolderBooks()` 后复用 `importPickedLocalBooks`；错误/空目录用现有 importError 区域显示；菜单点击外部关闭/Esc；能力缺失时菜单项给出说明。保持 `.import-btn` 选择器与 `@imported` 语义。
- `SourceManagerDialog.vue`：add-panel 内新增「读取当前浏览器页」按钮（`sm-read-browser`）；调用 `systemAssist.readBrowserUrl()`，成功写入 `addText` 并提示仍需用户点导入；失败显示 `addError`。不改导入主流程/脚本确认。
- `GlobalSearchDialog.vue`：命中行支持「摘录到前台」按钮；调用 `systemAssist.pasteExcerpt(title+chapter+snippet)`；显示提示；不嵌套按钮。
- `ReaderSettingsDialog.vue`：
  - AI tab：模型下拉（加载中/不支持提示；选项显示 label + cost + 视觉标记；默认「跟随 uTools 默认模型」）；思考模式 checkbox；允许 AI 查询书架 checkbox + 隐私提示；保留 `rs-aiEnabled`、`rs-aiSendBookTitle`。
  - 其他 tab：新增「后台更新检查」区（能力不可用时说明；启用 checkbox + 时间下拉 + 当前任务状态/上次执行结果，来自 getSchedules）；新增「本地缓存」区（占用与文件数、刷新、清理按钮，独立于保存）；新增「隐私」提示（令牌本机加密、换机需重输；阅读器内容保护随摸鱼模式生效，主窗口不由本插件 API 保护）。
  - 保存流程：`saveSettings` 异步；先校验 reader config；保存 reader/AI；调用 `applyUpdateScheduleDraft`；调度应用失败（拒绝/不支持/remove 失败）时 `error` 显示并留在面板不关闭（其余设置是否保存？先完整校验调度再写配置，避免半保存：顺序=a 校验 → b 尝试调度 → c 写 reader/AI/theme? theme 在 App 不在本面板 → d 清缓存/重开/通知/关闭）。关闭/取消不改变已生效的调度。`resetSettings` 只重置表单草稿，调度草稿回到默认关闭；点保存时才向 uTools 申请/移除。
  - 403：保持 5 tab 列表不变，不新增 tab 以免改变既有测试/布局契约；新内容都放在已有「其他 / AI 功能」里。
- `MaskDialog.vue`：说明文字更新为「摸鱼模式开启时，阅读器窗口在 Windows/macOS 上启用内容保护（防截屏/录屏）；主窗口不在该 API 保护范围」。不改表单结构。
- `LegadoDialog.vue`：加载时用 `getLegadoConfigDetailed()`；encrypted/decryptFailed/unsupported/migration 状态提示；保存加密失败的错误提示；保留全部既有字段与同步逻辑。
- `ShareCardDialog.vue`（新）：字段 + 预览 + 生成/保存/复制/关闭；Esc 关闭；加载/错误/禁用态。
- `ExportResultActions.vue`（新）：props `{ compact?: boolean }`；挂载/更新时读 `window.api.getLastExportInfo()`；显示文件名 + 4 个动作：在文件夹中显示 / 复制文件 / 拖到外部应用（可拖按钮）/ 移入回收站（confirm，二次确认）；每步失败显示可读提示；被回收后隐藏或显示已移入回收站。emit `trashed`。
- `ChapterListDialog.vue`：在导出成功的 `exportMessage` 附近显示 `ExportResultActions`（`v-if="exportOk"`）；不改导出逻辑。
- `BackupDialog.vue`：如导出成功后有成功提示区域，接入 `ExportResultActions`（只加组件与 import，不改备份逻辑）。若布局复杂可在本轮仅书单/章节导出接入，并在报告说明；计划要求至少书单 + 单本 TXT。
- `theme.css` / `tokens.css`：如新弹窗/组件需要少量样式，尽量 scoped；不新增 dark 块（保持唯一 `html[data-theme="dark"]` 在 tokens.css；组件 dark 覆盖可继续用该选择器但不算 tokens 的「唯一 dark 块」测试只查 tokens；注意 `fuyuRedesign.test.ts` 对 tokens.css 的唯一 dark 块断言）。
- `src/reader/**`：零改动（KPI 门禁检查 `git diff --name-only` 不含）。

### 3.4 脚本 / 文档

- `scripts/capture-fuyu.mjs`：新增输出目录常量 `docs/fuyu-1.5.0-shots`，保留所有原场景（1.4.0 截图目录不再写入、不改旧图）；扩充：
  - 主题三态/跟随系统：mock `matchMedia` + `isDarkColors`，验证默认 system 浅色、系统深色变化后自动深色、切到 light/dark 后不随系统变动；截图 `15-theme-system-dark`（或按新编号；新目录自行编号）。
  - 设置：现有 5 tab 截图 → 新目录；设置 mock `allAiModels` 返回 2 个模型（含 cost/vision），核对 AI tab 显示模型/思考/工具开关；other tab 显示后台更新与本地缓存占用（mock `getSchedules` / `cacheStats`）；调度启用需模拟 requestSchedule 同意，验证 UI 显示任务状态。保留 1280×900 与 800×600 的几何断言（5 tab 均跑）。
  - 书卡弹窗：mock `renderShareCard` 返回内嵌演示 PNG（可用脚本生成的 1080×1440 纯色 SVG/Canvas data URL，明确非真实 Sharp 输出）；点击 hero 书卡按钮，截图弹窗并校验无横向溢出；保存/复制调用 mock API。
  - 导入菜单/浏览器 URL/摘录/导出操作：至少行为断言各入口（可附 1–2 张截图：导入菜单、书卡弹窗、导出操作条）。
  - mainPush 行为：在 mock `window.utools.onMainPush` 捕获 callback 后调用并断言结果文本/onSelect 返回 true；通过注入 `__moyuQuickAction` + 重新加载/事件验证「继续阅读」打开阅读器、「有更新」打开更新筛选（mock 浏览器 API 调用记录）。
  - 继续验证无 console error、无横向溢出、无 `#preload-diag`/`#runtime-diag`；输出 JSON 写入新目录（如 `report.json`）。
  - 不改 `scripts/ui-shot-fixture.json`。
- 文档：`docs/UTOOLS-DEEP-RESEARCH.md`、`docs/PLAN-1.5.0.md`、`docs/PLAN-1.5.0-REVIEW.md`（审查+闭环）、`docs/1.5.0-IMPLEMENTATION-REPORT.md`（交付）。README 如需更新说明版本/功能由 lead 决定，本轮不强制改 README（避免与 lead 发布流程冲突）。

## 4. 存储迁移方案（A 项执行细则）

1. 启动 `App.onMounted` 首先 `migrateLegacyCaches()`（try/catch）；不阻塞、不弹错误。
2. 迁移源：`db.allDocs('reader/')` 中 `batch-cache` / `batch-cache/<n>` / `menu-cache` / `cache`；固定 `ui/ai-cache`、`ui/ai-update-cache`、`ui/daily-recommend`。
3. 每条：读旧值 → 规范成字符串 → 映射 ns/key → 本地已有则跳过（不覆盖）→ 写本地 → 读回比对 → 成功后 `removeItem`；失败保留旧键并计数。
4. 回退封装保证迁移途中/失败时读取不中断；所有缓存消费者不再直接写同步库（当 `window.api.cache*` 存在）。
5. 清理：`clearShelfCaches` 清批量/在线/目录（两处介质）；`clearAllMenuCaches` 调本地清 `menu` + 扫描旧键；设置/书架「清理缓存」清空本地 `cache/v1` 全部命名空间并给条数；AI 缓存清理按钮（若已有）同步。
6. 验收：本地 API 可用时旧键被清、本地文件出现且内容一致；API 不可用时旧键保持、功能正常；迁移幂等；失败不丢旧键；`cacheStats` 反映实际；新写入不再进入同步库（用测试断言 dbStorage 没有新缓存键）。
7. 回滚：关闭本地功能没有开关；如需回滚代码，旧版本 uTools 会重新从同步库读取，但已迁移到本地的数据不在同步库（旧版会丢缓存重新抓取，不影响书架/进度/设置）。发布说明告知「缓存仅本机、不随同步/备份」，清理由用户/设置完成。

## 5. plugin.json 改动草案

```jsonc
"pluginSetting": { "single": true, "height": 640, "width": 1040, "autoDetach": false },
"features": [
  // ...既有 13 个 feature 原样...
  {
    "code": "moyu-quick",
    "explain": "墨玉速读 · 搜索框直达",
    "mainPush": true,
    "cmds": ["墨玉速读", "继续阅读"]
  }
],
"tools": {
  "moyu_get_bookshelf": {
    "description": "只读查询墨玉阅读书架（最多 limit 本），返回书名、作者、分类、阅读进度、更新章数等；不返回本机文件路径，不写数据。",
    "inputSchema": { "type": "object", "additionalProperties": false, "properties": { "limit": { "type": "integer", "minimum": 1, "maximum": 50, "description": "最多返回多少本，默认 20" } } },
    "outputSchema": { "type": "object", "properties": { "ok": { "type": "boolean" }, "total": { "type": "integer" }, "books": { "type": "array", "items": { "type": "object" } } }, "required": ["ok", "total", "books"] }
  },
  "moyu_get_reading_progress": { /* bookId 可选，返回 current + recent */ },
  "moyu_search_books": { /* query 必填 1..80，limit 可选；仅本地书正文 + 全部书架元数据 */ },
  "moyu_get_chapter_text": { /* bookId 必填，chapterIndex 可选；本地书切章/在线书本地批量缓存，未缓存返回 available:false */ }
}
```

约束：四个 tool 键名与 `registerTool` 名称、`src/shared/ai-tools-schema.ts` 一致；`pluginManifest.test.ts` 增补断言（feature cmds ≤5、secret-reader 仍 5 个、moyu-quick mainPush 且 2 个 cmd、tools 四键均有 description/inputSchema/register 一致性）。不修改 `package.json` version。

## 6. UI 交互与可访问性

- 主题按钮：`aria-label` 动态描述模式与有效主题，`:aria-pressed` 保持「当前有效深色」语义；循环顺序 system → light → dark，title 提示下一次；焦点样式沿用 rail。系统变化无动画突跳过大时由 CSS transition 现有处理。
- 设置面板：新控件使用已有 `.check`、`.select`、`.field`、`.btn` 类，新增区块 `.settings-section` / `.section-title`（沿用既有）；窄窗口 800×600 不横向溢出；控件 label 关联 id（`rs-aiModel`, `rs-aiThinking`, `rs-aiTools`, `rs-updateEnabled`, `rs-updateHour`, `rs-updateMinute`, `rs-cacheStats` 等）。保存按钮 busy 时禁用防重复请求。
- 书卡弹窗：`role="dialog" aria-modal="true" aria-label="书卡"`，Esc 关闭，生成中 `role="status"`，错误 `role="alert"`；预览图带 `alt`。
- 导入菜单：`aria-haspopup="menu"`/`aria-expanded`，Esc 关闭，点击外部关闭，与 Bookshelf 菜单模式一致；菜单项是 `<button role="menuitem">`。
- ExportResultActions：图标 + 文本（窄屏可只显图标但保留 aria-label/title）；回收站动作 `window.confirm` 二次确认；拖拽按钮 `draggable="true"` 且 `@dragstart.prevent`。
- `ShareCardDialog` 在 800×600 可滚动、不溢出；截图脚本检查 `.dialog` 及可见元素横向 bounds。

## 7. 失败与降级矩阵

| 场景 | 行为 |
|---|---|
| 旧 uTools 无 `getPluginLocalDataPath` / cache API | 渲染层回退 dbStorage 旧键；设置里本地缓存区显示「当前 uTools 不支持本地缓存，继续使用同步库」；迁移 running result `unsupported` 不报错 |
| 本地目录不可写/磁盘满/文件损坏 | cache 写返回 false，读 null；上层重新抓取/生成；不崩溃；迁移失败保留旧键 |
| `matchMedia` 缺失 | 用 `utools.isDarkColors()`；再失败用 light；无监听 |
| `requestSchedule` 不可用/用户拒绝/创建后未在 getSchedules | 设置显示错误文案并保持面板打开；`ui/update-schedule.enabled` 不乱写；现有 5s/15 分钟 autoUpdate 照常 |
| 定时触发但无网络/无 API/无关注书 | 静默返回；不通知、不写同步库；不 reject（避免误报）；下次触发/自动更新重试 |
| 定时触发时插件未运行 | preload 捕获并排队 → 主窗口 drain → 强制检查；队列超过 20 条裁剪最旧、重复 code 去重 |
| `allAiModels` 缺失/失败/空 | 模型下拉显示说明或仅「跟随默认」；不影响 AI 调用 |
| 所选模型不可用/AI 配额不足/用户取消 | 透传可读错误（保留 cache/stream 行为）；用户可在设置切回默认/关闭思考 |
| `registerTool` 缺失 | 启动不抛；设置中工具开关禁用并说明；AI 不传 tools；MCP 不出现 |
| MCP 调用参数非法/书不存在/章节未缓存 | 参数错误抛清晰 Error；业务失败返回 `{ok:false,error}` 或 `{ok:true,available:false,...}`；都可序列化 |
| `onMainPush` 缺失 | 仅静态 feature 可用；不注册/不崩溃 |
| `readCurrentBrowserUrl`/`readCurrentFolderPath` 不可用、Linux、当前非目标窗口、空目录 | 返回 `{ok:false,error}` 或空结果，UI 在面板/导入错误区提示；不改变状态 |
| `shell*`/`copyFile`/`startDrag` 缺失或文件已不存在 | 返回 `{ok:false,error}`；组件显示提示；无副作用 |
| `utools.sharp` 缺失/输入非法/生成失败/保存取消 | 弹窗显示「当前 uTools 不支持书卡生成」或具体错误；不崩溃；不影响阅读 |
| `setContentProtection` 缺失/非 Win/Mac | 跳过；摸鱼标题/图标仍生效；UI 说明保护范围 |
| `localEncrypt/localDecrypt` 缺失 | 保持旧明文读写并提示；已有密文无法解密时提示重输、不回退明文覆盖 |
| 加密/解密/迁移失败 | 保存失败不写入半截；解密失败保留密文并返回空令牌；迁移失败保留明文待下次重试 |

## 8. 测试计划

### 8.1 新增测试文件（预计）

1. `test/localCache.test.ts`：`createLocalCache`（临时目录）写读删/统计/清空、namespace 白名单、key 路径穿越失效、超大 payload 拒绝、损坏/缺失读取、回退封装在无 API 时读写旧 dbStorage、有 API 时不再写 dbStorage。
2. `test/cacheMigration.test.ts`：五类旧键迁移、本地已有不覆盖、校验失败/remove 失败保留旧键、幂等/第二批同步来的旧键、无 api/db 不支持、元信息写入。
3. `test/theme.test.ts`：三态 normal/resolve/next/label、matchMedia/isDarkColors 回退、监听切换；源码断言 main.ts 挂载前。
4. `test/updateSchedule.test.ts`：设置归一化、请求同意/拒绝/确认缺失、关闭/remove 异常、时间变更需先关、触发队列去重/容量、force 目标、无更新不写同步库、有更新写一次且发通知、失败不抛。
5. `test/aiModels.test.ts` + `readerAi.test.ts` 扩展：normalize 新字段、`buildAiCallOptions`（默认 none、thinking 不带、model、tools）、allAiModels 探测/归一化/失败、无 API。
6. `test/aiTools.test.ts`：四工具全部成功/失败/校验/截断/无写/输出可序列化/不返回路径；在线未缓存提示；全库搜索元数据+本地正文；preload 注册（名称、缺失 API 容错）。
7. `test/mainPush.test.ts`：纯函数与前缀解析、无书/继续阅读/更新/特殊书名、onSelect 设置待办、plugin.json 断言；App 源码或纯逻辑消费。
8. `test/legadoSecret.test.ts`（或扩展 `legadoSync.test.ts`）：加密保存/读取/迁移/校验失败/解密失败/无 API 回退/换机提示。
9. `test/shareCard.test.ts`：SVG 转义、折行、主题、进度夹取、输入校验、无外部 URL；preload `renderShareCard` 假 sharp 成功/无 sharp/非法输入/保存/复制/取消。
10. `test/systemAssist.test.ts` + preload 扩展：当前文件夹导入、图标、导出 locator/copy/drag/trash 包装、当前浏览器 URL 与摘录文本封装。
11. `test/privacyMask.test.ts`：`ui/mask` 启用 → 阅读器窗口 `setContentProtection(true)`，关闭 → false，无方法不抛；App 保存回调同步。
12. `test/settings15.test.ts`（或并入现有 UI 测试）：5 tab 仍在、AI 模型/思考/工具控件、其他 tab 后台更新与本地缓存区、书卡/导入菜单/摘录/导出条源码契约。

### 8.2 现有测试维护

- 只更新**因合法契约变化**的断言：`DEFAULT_AI_SETTINGS`/`normalizeAiSettings` 期望（readerAi.test.ts）；`readerAi.test.ts` `clearAiCache` 若断言旧键（现测试在 store 无 cache API 的环境会回退旧键，保持通过，但新增 tests 用本地 API）；`pluginManifest.test.ts` 扩展而非削弱；`preload-online.test.ts` 的 API 清单增加新方法、不得移除旧安全断言（`httpGet` 等仍 undefined）；`readerController.test.ts` 的 store 断言 `ui/ai-cache` 因无 cache API 回退 dbStorage 仍通过；若有 `SHOTS`/OUT_DIR 断言更新。目标原有 967 用例全部保留并通过，新增用例覆盖新功能。
- 不削弱任何行为断言（如旧 5 个 cmds、仅授权路径、无任意 URL、批量缓存分块等）。

### 8.3 验证门禁（全部必须通过）

1. `npx tsc --noEmit`
2. `npx vitest run`（全量；记录文件/用例数，原有 967 不回归）
3. `node scripts/build.mjs`
4. `node scripts/smoke-file-protocol.mjs`
5. `node scripts/capture-fuyu.mjs`（输出到 `docs/fuyu-1.5.0-shots/`；无 console error/例外、无横向溢出、无 preload-diag/runtime-diag；保留 1.4.0 截图目录不动）
6. 审核红线 grep：无新增 `eval(`/`new Function`/远程脚本；preload 无通用路径/URL 能力；无周期写同步库；无内置书源/上传；`git diff --name-only` 无 `src/reader/**`、无 version 改动、无 `scripts/ui-shot-fixture.json`。
7. 文档脱敏：新增/修改文档不含本机用户名、绝对用户路径、令牌等隐私（用 `<repo>` 等占位）。

## 9. 验收标准（逐项）

- **A**：实际（测试）走 preload 本地缓存 API 时，全部缓存读写只进 `<localData>/cache/v1`，旧同步键被迁移后删除；迁移失败/中断不丢旧键；无 API 时全套缓存功能正常；设置能看到占用并清理；无新增任意文件接口。
- **B**：plugin.json 设置生效（测试断言值）；新增 API 类型与现有 tsc 兼容（或明确不引入并记录）；界面在 640 高度/窄窗不破版（截图脚本用 800×600/1280×900 几何断言，640 高由布局 CSS/无固定像素依赖保证并记录实机待验）。
- **C**：默认跟随系统（深浅自动切换），手动 light/dark 不受系统影响，旧设置保留，备份恢复后正确，首帧不闪浅色（深色系统）。
- **D**：用户同意后 getSchedules 有任务，拒绝不落 enabled；关闭会移除；触发在插件冷启动时可执行；强制检查无变化零同步写、有变化只写必要书；有更新只发一条通知并落在更新筛选；失败回退现有 autoUpdate；测试覆盖。
- **E**：设置可选模型/思考/工具；三处 AI 调用按设置传参（默认保持 non-thinking + 默认模型）；模型列表失败不影响调用；流式/abort 回归通过；无 AI/配额失败提示保持；工具默认不发送。
- **F**：plugin.json 声明四工具、启动注册四 handler；参数校验/输出可序列化/只读无写无网络；未缓存章节明确提示；单测覆盖。
- **G**：新 feature mainPush 且独立 cmds ≤5，secret-reader 仍 5；推送文案包含继续阅读与更新数；选择继续阅读会打开对应书，选择更新会切换到「有更新」筛选；旧版无 onMainPush 不崩。
- **H**：当前文件夹导入只读 API 返回目录的直接子书文件；浏览器 URL 只填输入框不自动导入；类型图标仅在导入菜单展示；导出后可定位/复制/拖拽/回收站（仅最近导出文件、回收站有 confirm）；跨书搜索可摘录到前台并处理不支持/失败；均有测试。
- **I**：书卡弹窗可输入金句、切换主题、生成预览、保存/复制；SVG 转义与无外链测试；无 sharp 降级；真实 Sharp 实机待验已标注。
- **J**：摸鱼模式启用时阅读器窗口调用内容保护（支持平台）；关闭后解除；无 API 不崩；令牌在有加密能力时不以明文入同步库，老明文迁移先校验后写、失败保留，解密失败提示重输；UI 提示清楚。
- **门禁**：§8.3 全部通过；截图索引与报告完成。

## 10. 风险、回滚与后续

| 风险 | 等级 | 缓解/回滚 |
|---|---|---|
| 本地缓存迁移漏键/误删 | 中 | 白名单 + 读回校验 + 失败保留 + 回退读取；测试覆盖；回滚只会丢可重建缓存 |
| 现有 967 测试因缓存介质变更失败 | 中 | 回退封装保留旧 dbStorage 行为；逐文件跑测试；只改合法断言 |
| 定时任务在无用户手势时申请被拒 | 中 | 只在设置保存（用户点击）时请求；拒绝不写 enabled；已有 autoUpdate 兜底 |
| 定时扫描写同步库/通知风暴 | 高（审核敏感） | persistCheck=false 无变化不写；单条通知；force 上限 60；幂等锁；测试断言 |
| preload 能力扩大被审核质疑 | 高 | 固定用途方法、无路径/URL 参数、白名单命名空间、类型/测试/文档写明边界；不暴露 fs/通用读写 |
| AI/MCP 外传数据 | 中 | 默认关工具、默认不发书名、MCP 由用户开启、只读工具输出受控、不返回路径；UI 明示 |
| 旧版 uTools 缺 API | 中 | 全部 typeof 探测与降级矩阵；UI 禁用态说明 |
| `utools-api-types` 引发 tsc 冲突 | 低 | 先验证再加入；冲突则不加并记录 |
| 取消/异步保存导致设置半写 | 中 | 先执行调度申请/校验再写配置，失败不落盘 |
| Sharp SVG 字体/实际效果不可预知 | 中 | 系统字体回退栈、转义/折行单测；实机标注待验；失败提示不崩 |
| 令牌加密设备绑定导致换机不可用 | 中（官方语义） | UI 明确提示重输；解密失败不删密文、不回退明文覆盖 |
| 设置新增内容导致 800×600 溢出 | 低 | 沿用既有单列布局 + 截图脚本几何断言 |

**回滚方案**：本轮不 commit；若实现失败，逐文件回退到 HEAD（不动 `.git` 历史）。功能级回滚：缓存封装可回退到 dbStorage 旧键；调度可关闭并移除任务；AI 设置新字段缺省兼容旧值；MCP tools 可从 plugin.json 移除并停止注册；书卡/系统辅助/内容保护/加密都可独立回退且不影响阅读链路。

## 11. 实施顺序（单代理）

1. 计划审查 → 修订本文件 §12。
2. 基础层：types/cache-keys → local-cache + preload 缓存 API → 渲染封装 + 消费模块改造 + 迁移 → 测试。
3. 共享/工具层：ai-tools-schema/aiTools + preload 注册 → main-push 纯函数 + preload 注册 → share-card 纯函数 + preload 方法 → system 辅助 preload 方法 + 类型。
4. 业务层：theme、ai settings/options/models、legado 加密、updateSchedule + autoUpdate 选项、quickActions、reader 内容保护。
5. UI 层：App/Bookshelf/ImportButton/SourceManager/GlobalSearch/ReaderSettings/Mask/Legado/ChapterList/Backup + 新组件 ShareCardDialog/ExportResultActions。
6. plugin.json、测试补齐/修订、构建、截图脚本、全量门禁、审核自检。
7. 实现报告与交付。

## 12. 计划审查与修订记录

审查记录见 [`docs/PLAN-1.5.0-REVIEW.md`](./PLAN-1.5.0-REVIEW.md)（结论：有条件通过，M1–M10 为阻断项）。以下修订**优先于上文冲突处**，全部在实施前关闭：

| 编号 | 审查问题 | 修订（实施契约） | 状态 |
|---|---|---|---|
| M1 | 并发定时检查返回空、丢通知 | `checkOnlineBookUpdate` 维护当前运行 Promise；普通调用仍直接返回 `[]`；`opts.force` 遇到进行中的扫描先 await 它，再执行一轮 force（始终串行）；测试并发 force 不空跑、只补扫一次 | 已修订 |
| M2 | Legado 解密失败后保存会擦密文 | `saveLegadoConfig` 读取原始存储文档：传入明文为空且原文档有 `accessTokenEnc`（本次未显式清空/换新令牌）则保留原密文；新增 `clearLegadoAccessToken()` 显式清除语义供 UI 需要时使用；`normalizeLegadoConfig` 保留原始字段不丢 `accessTokenEnc`；LegadoDialog 解密失败时提示重输且不静默清密文 | 已修订 |
| M3 | 定时任务无变化仍可能写同步库 | `checkOnlineBook` 的 `persistCheck:false`：无变化时 `saveBook` 与 `writeOnlineMenuCache` 均不调用（本地也不写）；有变化只写一次 `saveBook` + 本地 menu；失败不写；测试用 spy 断言零写 | 已修订 |
| M4 | 导出动作若接受路径即任意路径/删除 | preload 所有新导出动作**零参数**，只操作会话内 `lastExport`；书卡/文本导出都只在自身保存成功时记录；`trashLastExport` 校验 `existsSync` + `statSync().isFile()`，仅移回收站，绝不 `unlink`，UI 二次确认；`pickCurrentFolderBooks` 零参数、直接子文件、`isFile`、≤50、扩展名白名单、登记 allowedReadPaths；测试断言无通用路径/URL API | 已修订 |
| M5 | `lastExport` 残留导致对旧文件操作 | 每次 `saveTextFile`/`pickExportDirectory`/`saveShareCard` 打开对话框前先清空 `lastExport`（取消不残留）；仅本次写成功才记录；`getLastExportInfo` 校验文件存在且为普通文件；操作后按结果清空/保持；`ExportResultActions` 只在本次成功回调后挂载 | 已修订 |
| M6 | 备份会把旧缓存重新带入同步库 | `collectBackup` 排除可重建缓存键：`reader/<id>/batch-cache`、`reader/<id>/batch-cache/<n>`、`reader/<id>/menu-cache`、`reader/<id>/cache`，以及 `ui/ai-cache`、`ui/ai-update-cache`、`ui/daily-recommend`；保留全部书籍、配置、附件、统计等用户数据备份；测试调整对应清单，迁移后/恢复后的旧缓存仍可由启动迁移搬走 | 已修订 |
| M7 | batch index/entry 部分迁移后读不到失败 entry | 以「一本书的 batch（index + 全部 entry）」为迁移单元：全部写本地并读回校验成功后才删除该本全部旧键；任一失败则不删任何旧键，已写本地可留待下次覆盖；渲染层回退封装在本地 index 存在但某 entry 缺失时再查旧键 `reader/<id>/batch-cache/<n>`；单键缓存逐键校验删除。失败不写成功标记 | 已修订 |
| M8 | 集成注册时机/单例/跨会话污染 | preload 新增 `installUtoolsIntegrations()` 统一轮询（最多约 1s，每 50ms），分别探测 `onScheduleTrigger`、`onMainPush`、`registerTool`，单缺失不影响其它；注册标记支持测试重置；`__moyuPendingSchedules` 容量 20 且去重；`__moyuQuickAction` 含时间戳（30 秒内有效）、消费即清；onPluginEnter 仍只由 preload 注册一次 | 已修订 |
| M9 | 缓存可用性缓存/测试相互污染 | `cacheAvailable()`/preload 根目录均按调用时动态探测；不缓存全局路径；旧测试无 cache API 时自动走 dbStorage 旧键回退；新测试隔离 `window`/模块并用临时目录，finally 清理 | 已修订 |
| M10 | 文档矛盾与验收口径 | (1) 只有 `src/main/tokens.css` 保持唯一 `html[data-theme="dark"]` token 块；组件 scoped 的 `html[data-theme="dark"]` 覆盖允许保留/新增；(2) `ui/theme` 缺省改 system 写入报告发布说明；`main.ts` 首帧读「有效主题」；旧 light/dark 不改写；(3) 原有 967 用例保留，合法契约变化逐条记录，不削弱行为断言；(4) Legado 详细读函数保留原始密文（见 M2）；(5) 定时回调捕获异常并记录，回调正常完成（uTools 侧算成功，失败仅内部诊断），不在通知/同步库中体现失败 | 已修订 |

### 12.1 建议项与缺失风险的落实约定

- **S1/S2**：`height:640` 列为实机待验；`utools-api-types` 先安装试跑 `tsc`，冲突则移除并记录；`dist` 不得包含该包。
- **S3**：主题解析优先级 `matchMedia > isDarkColors > light`；除 `matchMedia.change` 外，在 `moyu:plugin-enter` 时重新解析一次以补偿 `isDarkColors` 无事件的问题。
- **S4**：`parseQuickAction` 优先用《》提取书名与关键词「有更新」，不依赖整串匹配；解析失败只进入主窗口；待办 30 秒过期。
- **S5/S9**：MCP/Function Calling 共用四工具，handler 只在用户开启 MCP 或 `allowTools` 后实际提供数据；`moyu_get_reading_progress` 的 outputSchema 用宽 `object` + 必填 `ok`，避免两种返回形状冲突；测试校验 schema 与输出样本关键字段。
- **S6/S8**：书卡 SVG 自生成并转义、长度限制；用 `png().toBuffer()` 默认选项；不把 mock 说明为真实 Sharp；旧版能力缺失时按钮禁用/提示，不静默成功。
- **S7**：`systemAssist` 统一 catch 并返回中文错误，不清空已有状态。
- **S10/S11/S12**：新测试用短文本 + 临时目录并 finally 清理；文档/报告脱敏（提交前 grep）；不打印本机路径；依赖变化只限开发期类型包并在报告记录。
- **缺失风险 1–8**：审核红线（无 eval/new Function/远程脚本、无内置书源、无上传、无商业化）；定时无变化零同步写用测试证明；preload 零路径/URL 参数并保留禁用 API 断言；旧版各能力独立降级；AI 搜索限 2M 字符/前 20 本/每本 3 条；纯逻辑与 preload 分开测试并用 `vi.resetModules()` 隔离；迁移只删校验成功的旧键，对象缓存按 JSON 等值校验（以 `dbStorage.getItem` 为准，`allDocs` 仅用于枚举）；报告与文档脱敏。

### 12.2 范围收敛说明

若实施中发现某项无法在本轮形成完整闭环，按审查 §4 的优先级收缩：保留 A/B/C/D/F/G/J 完整闭环；E 保留模型/思考/工具选项与流式回归；H 至少保留当前文件夹导入、导出定位/复制/回收站、摘录到前台（拖拽在能力可用时提供）；I 保留 SVG 逻辑 + 假 sharp 测试 + 实机待验。任何收缩必须在交付报告「未做/降级」中明确列出，不留半成品入口。
