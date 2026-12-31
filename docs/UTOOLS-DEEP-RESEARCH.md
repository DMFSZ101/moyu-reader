# 墨玉阅读 · uTools 能力深度调研（面向 1.5.0 / 1.6 合并版）

> 调研日期：2026-12-31。官方资料为 `https://www.u-tools.cn/docs/` 当日本地抓取全文（30 页，下文以「文档页」标注）；另核对仓库现有实现与 64 个测试文件的基线（967 用例全绿）。
> 运行环境以《插件应用架构》为准：uTools Runtime 基于 Electron 34.5.8 / Chromium 132 / Node.js 20.19.1。它们是**插件运行环境**，不是开发机版本。
> 兼容原则：官方文档对应 8.1+ 的较新能力；本插件不能假设用户 uTools 一定具备。所有新增能力在调用点做 `typeof` 能力探测，缺失时隐藏入口、回退旧实现或给出可读提示，而不是抛错崩溃。

## 0. 结论摘要

本轮把 1.5「基础增强」与 1.6「生态与效率」合并为 **1.5.0「浮玉 2.0 智能版」**，不含任何商业化能力。高价值且文档依据充分、能形成完整闭环的能力全部纳入：A 存储分层、B 主窗口尺寸适配、C 跟随系统主题、D 后台定时更新检查、E AI 模型/思考模式/工具调用、F 只读 MCP 工具、G 搜索框动态推送、H 系统导入与导出分享辅助、I Sharp 书卡、J 阅读器防截屏与 Legado 令牌本地加密。

明确不做或只做到文档允许的边界：
- **主窗口防截屏不可做**：文档里 `setContentProtection(enable)` 仅是 `createBrowserWindow()` 返回的 `BrowserWindow` 实例方法，没有面向 uTools 托管主界面（BrowserView）的顶层 API。本插件只在自建的**阅读器窗口**上启用，并与「摸鱼模式」联动；不声称能保护主窗口。
- **setSubInput、uBrowser、simulate\*、FFmpeg** 不纳入 1.5.0（理由见 §9）。
- **AI 自由多轮对话**不纳入本轮；已有划词解释、本章速览、前情提要的流式输出与取消继续保留并接入模型/思考设置。不碰 `src/reader/**`。
- 所有新增本地/网络能力仍走 preload 固定用途封装，不暴露任意路径、任意 URL、任意文件删除。

## 1. 现有数据流与存储审计

主窗口渲染层（`src/main/**`）通过 `window.utools`、`window.api`（`node/preload.ts`）取数；阅读器窗口（`src/reader/**`）只经 IPC 与主窗口通信。书籍数据、配置、缓存目前全部落在同步库 `utools.dbStorage`（以 `reader/*`、`ui/*`、`settings/*` 文档存在），只能经 `utools.db.allDocs(prefix)` 枚举。文件本体和封面走 `utools.db.postAttachment`（只可创建、单附件 ≤10 MB），本地书按 UTF-8 字节 9.5 MB 分块。

| 存储键 | 产出/读取位置 | 现在 | 性质 | 1.5.0 处置 |
|---|---|---|---|---|
| `reader/book/<id>` | `storage.ts` | dbStorage | 用户数据（书架/进度/在线同步状态） | 保留同步库 |
| 本地书正文 `reader/<id>/contentN`、封面 `reader/<id>/cover` | `importer.ts`、`preload.readBookText` | db 附件 | 用户数据/二进制 | 保留附件（删除、备份逻辑不变） |
| `reader/config`、`reader/book-tags`、`reader/source`、`settings/legado`、`ui/*` 设置 | `storage.ts`、`sourceStore.ts`、`legadoSync.ts` 等 | dbStorage | 配置/用户数据 | 保留；Legado 令牌改加密字段 |
| `reader/<id>/cache`（在线书当前/前后章临时正文） | `readerOnline.ts` | dbStorage | 可重建缓存，体积大 | 迁本地 `online` 命名空间 |
| `reader/<id>/menu-cache`（目录缓存） | `chapters.ts`、`readerOnline.ts`、`importer.ts`、`autoUpdate.ts`、`searchAll.ts` | dbStorage | 可重建索引/缓存 | 迁本地 `menu` 命名空间 |
| `reader/<id>/batch-cache`、`reader/<id>/batch-cache/<index>` | `batchCache.ts` | dbStorage | 批量缓存正文，增长最快 | 迁本地 `batch` 命名空间 |
| `ui/ai-cache`（阅读器 AI 结果，最多 60 条） | `readerAi.ts` | dbStorage | 可重建缓存 | 迁本地 `ai` 命名空间 |
| `ui/ai-update-cache`（新章速览，最多 24 条） | `newChapterBrief.ts` | dbStorage | 可重建缓存 | 迁本地 `brief` 命名空间 |
| `ui/daily-recommend`（当天推荐） | `dailyRecommend.ts` | dbStorage | 可重建缓存 | 迁本地 `daily` 命名空间 |
| `reader/<id>/book-source-list`（换源结果列表） | `sourceSwitch.ts` | dbStorage | 用户可选结果，小 | 暂留同步库（不是缓存索引；迁移收益低） |
| `ui/ai-settings`、`ui/theme` 等 | 设置模块 | dbStorage | 用户配置 | 保留；仅扩展字段 |

官方《数据存储》明确：日志、缓存、搜索索引、临时数据、二进制、操作记录、下载文件**不适合**同步库；应用数据应放 `getPluginLocalDataPath()`，由插件自行负责迁移、兼容、清理和生命周期。因此 A 项的边界不是「所有数据搬走」，而是只搬可重建、体量大、写得频繁的缓存；书架、进度、书源、配置、统计留在同步库。

## 2. A. 存储分层迁移（本地缓存目录 + 固定用途 preload 封装）

### 2.1 官方依据与限制

- `utools.getPluginLocalDataPath(): string`（《系统》）：插件专属本地数据目录，不存在会自动创建；**只保存在当前设备、不参与同步**；卸载后不会自动删除，迁移/清理由插件负责。
- 官方示例是 preload 中 `path.join(utools.getPluginLocalDataPath(), 'cache.json')` 再读写。官方同时要求 preload「仅暴露前端实际需要的接口，禁止直接暴露 Node.js 对象、fs、child_process」。
- 不能把目录路径或任意相对文件名传给渲染层再回传：那等于开放任意路径读写。目录必须只存在于 preload，由固定方法拼路径。
- 同步库 `dbStorage` 没有遍历 API；`utools.db.allDocs('reader/')` 可枚举文档。删除用 `dbStorage.removeItem(key)`。

### 2.2 目标接口（`window.api` 上新增的固定用途方法）

统一缓存服务只接受白名单命名空间和逻辑 key，不接受路径：

```ts
type CacheNamespace = 'batch' | 'menu' | 'online' | 'ai' | 'daily' | 'brief'
cacheGet(namespace: CacheNamespace, key: string): string | null
cacheSet(namespace: CacheNamespace, key: string, rawJson: string): boolean
cacheRemove(namespace: CacheNamespace, key: string): boolean
cacheStats(): { supported: boolean; files: number; bytes: number; namespaces: Record<string, { files: number; bytes: number }> }
cacheClear(namespace?: CacheNamespace): { supported: boolean; removed: number; bytes: number; error?: string }
```

实现约束（`node/local-cache.ts`，供 preload 与 AI 工具复用）：
1. 根目录只来自 `getUtools().getPluginLocalDataPath()`；根目录下固定 `cache/v1/<namespace>/`；目录名、文件名均不是调用方输入。
2. 逻辑 key 先归一化为字符串、限制长度（≤512 字符），文件名取 `sha256(key).hex + '.json'`。原始 key 不拼进路径，因此 `../`、盘符、UNC、保留名都无从生效。
3. `rawJson` 必须是字符串且 UTF-8 字节 ≤64 MB（单章正文远小于此，主要防止异常调用把内存写爆）。是否合法 JSON 由调用方解析器负责；`cacheGet` 原样返回字符串。
4. 写入先写临时文件（固定 `*.tmp-<pid>` 名）再 `rename` 原子替换；失败清理临时文件并返回 false。读取失败/不存在返回 null；对缓存永不抛出未捕获异常到前端。
5. `cacheClear` 只清 `cache/v1` 下白名单命名空间内的文件；不删除本地数据目录里的其它内容。`cacheStats` 只统计白名单目录。
6. 旧版 uTools 缺失 `getPluginLocalDataPath` 时各方法安全降级：`cacheSet` 返回 false，`cacheStats` 返回 `supported:false`；渲染层封装自动回退到 `dbStorage`，功能不消失。

### 2.3 渲染层封装与键映射（`src/main/localCache.ts`）

- `cacheAvailable()`：`window.api?.cacheGet/cacheSet/cacheRemove` 均为函数才走本地缓存，否则回退 dbStorage 同名旧键（兼容旧版 uTools 与只 mock 了 dbStorage 的旧测试）。
- 纯函数 `cacheKeyMap(namespace, key)` 把逻辑 key 映射回旧键，确保回退时语义一致：
  - `batch`: index key `${bookId}:index` ↔ `reader/<id>/batch-cache`；entry `${bookId}:<index>` ↔ `reader/<id>/batch-cache/<index>`。
  - `menu`: `bookId` ↔ `reader/<id>/menu-cache`。
  - `online`: `bookId` ↔ `reader/<id>/cache`。
  - `ai`: 单键 `main` ↔ `ui/ai-cache`。
  - `daily`: `main` ↔ `ui/daily-recommend`。
  - `brief`: `main` ↔ `ui/ai-update-cache`。
- 读写模块（`readerAi.ts`、`dailyRecommend.ts`、`newChapterBrief.ts`、`chapters.ts`、`readerOnline.ts`、`batchCache.ts`、`importer.ts`）全部经封装；不再直接 `dbStorage` 读写这些键。JSON 对象缓存统一序列化为字符串后存本地，读回时兼容字符串/旧对象两种形态。
- `clearShelfCaches`（`shelfActions.ts`）与 `clearAllMenuCaches` 改为经封装删除；本地缓存 API 存在时按命名空间清理，找不到旧键也计入清除统计。`clearAllMenuCaches` 不能再只扫 `db.allDocs('reader/')`，要同时清本地 `menu` 命名空间（通过 `cacheClear('menu')`，或遍历书目删除）。
- 设置面板显示本地缓存占用（`cacheStats`），并允许清空「可重建缓存」；`cacheClear` 不清设置、书籍或附件。

### 2.4 旧数据迁移（`src/main/cacheMigration.ts`）

时机：主窗口 `App.onMounted` 最开始执行一次 `migrateLegacyCaches()`，不阻塞首屏渲染（同步文件量通常不大；异常全部吞掉，仅记日志）。同步库中如果之后又从旧版设备同步来旧键，下次启动同样会捡起，因此**不以一次性标记作为跳过条件**。

算法：
1. 若本地缓存 API 不可用或 `utools.db.allDocs` 不可用 → `{supported:false}`，不改任何数据。
2. 枚举候选：`allDocs('reader/')` 中匹配 `^reader/(.+)/batch-cache(?:/(\d+))?$`、`^reader/(.+)/menu-cache$`、`^reader/(.+)/cache$` 的文档；固定候选 `ui/ai-cache`、`ui/ai-update-cache`、`ui/daily-recommend`。`reader/<id>/book-source-list`、附件与书籍文档不在迁移范围。
3. 对每个旧键 `dbStorage.getItem(oldKey)`：若为空/null 跳过；规范化为字符串（对象→`JSON.stringify`）。映射到命名空间/key。
4. **先读后写再校验**：若本地已有该 key 则不覆盖（本地更新）；否则 `cacheSet` → `cacheGet` 比较字符串一致 → 才 `dbStorage.removeItem(oldKey)`。任何一步失败都保留旧键，计入 `failed`，不删除。
5. 全部处理完记录 `{migrated, failed, skipped, at}` 结果；只有至少迁移成功 1 条或全部无旧数据时，才一次性写 `ui/cache-migration` 元信息（小写入，不参与周期写）。失败下次启动重试。
6. 迁移失败/中断不丢数据：本地缓存是加速层，解析器读不到缓存会重新抓取/切章；旧键仍在时回退封装仍能读到。

失败模式与处置：目录无权限/磁盘满 → `cacheSet` false，留在旧键或直接重抓；本地文件损坏 → 解析器返回 null/空，重新生成；两处同时存在 → 本地优先，不覆盖；删除旧键失败 → 下次重复迁移但本地已有同样值，不会重复增长。测试用临时目录真实读写 + 假 dbStorage，覆盖批量/目录/在线/AI 五类、幂等、读写不一致保留旧键、无 API 回退。

安全/审核：preload 无任意路径参数、无任意删除、无通用文件读写导出；本地目录写入是官方推荐用途。测试和文档不打印本机绝对路径。

风险：**中**。主要风险是迁移逻辑漏键或迁移时误删；用白名单正则 + 只删已校验旧键 + 保留回退路径控制。

## 3. B. pluginSetting 适配与 utools-api-types

官方《plugin.json 配置说明》：
- `pluginSetting.height` 默认 544，只在需要动态高度或自定义初始高度时配置（即分离窗口/动态调整场景）；`width` 默认 800，仅分离时生效；`autoDetach` 默认 false；`single` 默认 true。
- 1.4.0 浮玉布局：左侧 rail + 顶栏 + hero + 更新行 + 书架头；544 高度会把网格压到一两行。计划设 `height: 640`、`width: 1040`、`autoDetach: false`、`single: true`。autoDetach 保持 false 的理由：墨玉是「uTools 搜索框唤起、选书/导入后阅读器独立悬浮窗」的短停留工作流；强制分离会改变既有唤醒与隐藏习惯，且 1.4 主界面已按附着态验证。分离后 1040 宽足够显示 3–4 列书卡。
- 不能靠设置里的「阅读器 winWidth/winHeight」改主窗口；两者分属主界面与自定义阅读器窗口。
- `utools-api-types`：npm 包（当前查到 8.0.0，解包约 110 KB），只作为 devDependency，不进入 `dist`（构建只复制 `NODE_PACKAGES` 运行时闭包）。加入 `tsconfig.json` 的 `types` 后可以约束新写的 utools API；风险是与现有 `window.utools: any`、DOM lib 或 Electron 全局声明冲突。执行期先加包跑 `tsc`，若冲突且无法用类型隔离解决，则**不加入**并在报告说明；无论是否加入，新代码都保留自己的窄接口和能力探测，不依赖类型包运行时。

## 4. C. 跟随系统深浅色 + 手动覆盖

- 官方《系统》推荐判断插件界面主题用 `window.matchMedia('(prefers-color-scheme: dark)')` 并监听 `change`；`utools.isDarkColors()` 判断的是 uTools 自身是否深色，作为兜底。
- 现有 `ui/theme` 只存 `'light' | 'dark'`（缺省 light），rail 按钮在两者之间切换，`main.ts` 挂载前同步设置 `document.documentElement.dataset.theme`，`App.vue` 维护 `theme` ref，备份恢复后重读 `ui/theme`。
- 目标三态：`'system' | 'light' | 'dark'`，缺省 `'system'`；历史 `'light'/'dark'` 原样解释为手动覆盖，不强制改写。有效主题 = 手动值，或 `system` 时 `matchMedia` 结果（`isDarkColors()` 兜底）。`theme` ref 保存**当前手动选择**，另设 `effectiveTheme` 计算值用于 `data-theme`、图标和 aria。rail 按钮点击循环 `system → light → dark → system`；`aria-label` 写明「跟随系统（当前浅色）/ 强制浅色/强制深色」与下一状态。
- 系统主题变化仅在 `mode === 'system'` 时改变 effectiveTheme；手动模式忽略。监听器在 `onUnmounted` 移除；无 `matchMedia` 环境回退 `isDarkColors()` 再回退浅色。
- 迁移/备份：旧值无需迁移；新备份 JSON 多一个 `'system'` 取值；恢复后 `readThemeMode()` 重新计算并同步 `data-theme`。首次缺省从 light 变为跟随系统，属于预期行为变化，在文档说明。
- 测试：新纯模块 `theme.ts`（`normalizeThemeMode`、`resolveTheme`、`nextThemeMode`、`themeLabel`），App/ rail/ main.ts 源码断言，截图脚本模拟 `matchMedia` 深色验证首帧与切换，不碰 `src/reader/**`（阅读器仍有自己的纸张颜色配置）。

## 5. D. 后台定时更新检查

### 5.1 官方 API 与运行语义

- `utools.requestSchedule({ code, label, trigger }): Promise<void>`：`trigger` 可为只触发一次的毫秒时间戳，或 `{ cron: '分 时 日 月 周', startTime?, endTime? }`；**只支持标准 5 位 Cron**。Promise 完成只表示请求流程结束，用户拒绝时不会创建。文档没有返回是否成功，必须用 `getSchedules()` 确认。
- `utools.getSchedules(): ScheduleInfo[]`：每项 `{code,label,trigger,successCount,failureCount,lastExecuteAt?,lastStatus?}`。
- `utools.removeSchedule(code): void`：任务不存在会抛异常，调用需 try/catch。
- `utools.onScheduleTrigger(cb: ({code}) => void)`：触发时回调；**插件未运行时 uTools 会启动插件再触发**。回调正常完成记成功，抛异常或 reject 记失败。
- `utools.showNotification(body, clickFeatureCode?)`：点通知进入对应 feature；`clickFeatureCode` 用 `'secret-reader'`。

### 5.2 设计

- 任务 code 固定 `moyu-daily-update-check`，label `墨玉阅读 · 每日更新检查`，默认每日 09:00（用户可在设置里选 0–23 时、0/30 分）。Cron 形如 `0 9 * * *`（分 时 日 月 周）。仅一个周期任务，避免多触发与审核疑问。
- 设置 `ui/update-schedule` = `{ enabled, hour, minute }`（用户数据）。**enabled 以「用户同意并成功创建」为准**；拒绝时保持关闭。UI 在「其他」tab：开关 + 时间选择；启用时点保存触发 `requestSchedule`，确认 `getSchedules` 中出现该 code 才写 enabled=true；若被拒绝/API 缺失，提示原因且不关闭弹窗。关闭时调用 `removeSchedule`（code 不存在视为已关闭）再写 enabled=false。已启用时修改时间需先关闭再开启（或先 remove 再 request，失败时只能保持关闭），避免旧新任务叠加或悄悄丢任务。
- 触发注册：放在 **preload**（最早执行、插件启动就能接住）。`onScheduleTrigger` 回调把 `{code}` 追加到 `window.__moyuPendingSchedules` 并派发 DOM 事件 `moyu:schedule-trigger`（与现有 `onPluginEnter` 捕获同一模式）。主窗口 `updateSchedule.ts` 监听事件并在启动时 drain 队列；重复 code 去重；仅处理自己的 code，其它忽略。
- 执行逻辑：`runUpdateScheduleCheck(now)` 调 `checkOnlineBookUpdate(undefined, now, false, { force: true, limit: 60 })`。新增 force 选项：目标为 `type === '在线'` 且 `isBookUpdateFollowed(book)` 的关注书，不看 `lastCheckAt` 间隔（否则用户常开插件时 15 分钟自动检查会让每日任务永远挑不到书）。仍然复用总并发 5、同源 2 的限流与 `checking` 幂等锁；已有 autoUpdate 的 5s 首查/15 分钟定时不变，形成兜底。
- **无同步库周期写**：给 `checkOnlineBook` 增加 `persistCheck?: boolean`（默认 true，保留旧 autoUpdate 行为）。定时任务调用时 `persistCheck:false`：目录无变化时**不** `saveBook`（不写 `lastCheckAt`），只更新本地 `menu-cache` 吗？不——无变化不写任何地方；有新增/变化时才 `saveBook` 并写本地目录缓存（这是真实的用户可见更新，属于事件写，不是周期写）。`applyOnlineMenuResult` 纯函数不动。测试断言失败、无变化、有变化三条路径的 `saveBook` 次数。
- 结果与通知：本轮扫描得到 `updated` 数量 > 0 时弹**一条**系统通知，如 `墨玉阅读：3 本书有更新，点击查看`，`clickFeatureCode='secret-reader'`；无更新不通知，不写同步库。失败（网络/缺少 API）不弹恐慌通知，不让回调 reject（只记录）。扫描过程中的 `checkOnlineBook` 异常已由现有循环吞掉并计失败。为缓解网络抖动，回调只执行一次，不重试；下次自动更新或下一天再查。
- 通知点击回到插件：调度检查成功后设模块内 `pendingUpdateFocus=true` 并派发 `moyu:update-ready`；App 在收到 `moyu:plugin-enter`（或挂载时消费）若存在待处理焦点，切到书架并调用 Bookshelf 暴露的 `showUpdates()`，把「有更新」筛选打开；若插件已被用户直接打开而非点通知，不强制抢视图（`consumePendingUpdateFocus` 带上时间窗，例如 10 分钟内有效且只在进入事件消费一次）。说明：通知 API 不传自定义 data，无法区分具体哪本书或是否点击；所以统一落到更新筛选，不承诺「直达某一本」。
- 兼容/降级：任一 `requestSchedule/getSchedules/removeSchedule/onScheduleTrigger` 缺失则设置项显示不可用，不改变现有 autoUpdate。触发回调注册失败（老版本）不崩溃。插件未运行时由 uTools 启动插件进程：preload 捕获 + 主窗口 drain 可工作；若窗口尚未挂载，队列保留到 `installUpdateSchedule` 执行。
- 测试：`updateSchedule.test.ts` 用 mock utools 验证启用/拒绝/关闭/缺少 API/时间合法性/触发队列去重；`autoUpdate.test.ts` 补 force 与 persistCheck 不写同步库；preload 测试验证 `onScheduleTrigger` 注册与 DOM 转发。真实定时触发无法在单测/无头环境验证，列为实机待验。

## 6. E. AI 能力升级

官方《AI 能力》：
- `utools.allAiModels(): Promise<AiModel[]>`，`AiModel = { id, label, icon, cost?, vision? }`；`cost` 是单次调用消耗的 AI 能量，`vision` 是否支持图片。
- `utools.ai(options[, streamCallback])`：`AiOptions = { model?, messages, tools?, reasoning_effort? }`，`reasoning_effort` 取值 `'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'`，文档明确「默认模型通常启用思考模式会变慢，建议界面提供模型与思考模式切换，常规任务用非思考模式」。本插件保持默认 `reasoning_effort: 'none'`；开启「思考模式」时**不传** `reasoning_effort`，让模型用自身默认，避免硬编码某个模型不支持的档位。
- 流式调用返回 `AiPromise<void>` 且回调给 `Message`；非流式返回 `AiPromise<Message>`；均带 `.abort()`。现有 `readerController.handleAiRequest` 已用流式回调 + `promise.abort()`，`aiCancel` 与新请求会取消旧任务；保留并扩展选项，不改协议与 `src/reader/**`。
- 现有 `ui/ai-settings` 只有 `{enabled, sendBookTitle}`（默认 `true/false`）。扩展为 `{ enabled, sendBookTitle, model, thinking, allowTools }`：`model` 空字符串表示跟随 uTools 默认（非法/空白归零，≤120 字符）；`thinking` 默认 false；`allowTools` 默认 false。`normalizeAiSettings` 对旧设置补默认值，备份恢复兼容。
- `src/main/aiModels.ts`：`loadAiModels()` 探测并调用 `allAiModels()`，把结果归一化为 `{supported, models:[{id,label,icon,cost?,vision?}], error?}`；只接受字符串 id/label，限制数量（如 80）和字段长度，失败返回 supported=false + 错误，不抛。模型列表仅保存在设置面板内存，不进同步库。若用户所选 model 不在当前列表，仍允许保存 ID（模型可能稍后可用），面板提示「当前列表未找到」；实际调用若失败，按原有错误提示并可由用户切回默认。
- 调用选项助手 `buildAiCallOptions(settings, messages, extra?)`（放 `readerAi.ts`）：始终带 messages；`model` 非空才带；`thinking=false` 带 `reasoning_effort:'none'`，true 不带；`allowTools=true` 且 extra.tools 有值时带 `tools`。`readerController`、`dailyRecommend`、`newChapterBrief` 都改用它，保证三处一致。类型上 `ReaderAiCallOptions` 的 `reasoning_effort` 改为可选，`DailyRecommendAiOptions` 扩展可选 model/reasoning/tools。已有测试断言的默认 `reasoning_effort:'none'` 保持不变。
- Function Calling：`AiOptions.tools: Tool[]`，`Tool = { type:'function', function:{name, description, parameters: JSONSchema} }`；handler 由 `utools.registerTool(name, fn)` 注册（与 F 共用四个 `moyu_*` 只读工具）。**默认不把 tools 传给 AI**（`allowTools=false`）；设置里明确写「允许 AI 在回答时查询你的书架、进度与章节片段（查询在本机执行，结果会交给所调用的 AI 模型）」。`registerTool` 本身不发送任何数据，仅在 AI 要求时读本地并返回；没有写操作。模型/思考/工具开关在「AI 功能」tab：模型下拉（默认跟随 + 带 cost/vision 标签）、思考模式 checkbox、允许查询书架 checkbox；加载失败/缺 API 时说明并保留默认模型。
- 降级：无 `allAiModels` → 模型下拉隐藏/提示不支持；无 `utools.ai` → 原有 unsupported 提示；AI 关闭 → 原有提示；配额/调用失败 → 原有错误消息原样透出（含 uTools 返回的错误文本前 80 字），不伪造结果。启用 tools 但 `registerTool` 缺失 → 应由 uTools 自行处理；若 `utools.registerTool` 缺失则设置页提示工具能力不可用且不传 tools（`toolsAvailable()` 探测）。
- 性能/隐私：思考模式可能显著更慢，UI 标注；`sendBookTitle` 默认关；`allowTools` 默认关；缓存继续本地化（A 项），流式/abort 已存在，测试保留。
- 测试：`aiModels.test.ts`、`readerAi.test.ts` 扩展 normalize/build options；`readerController.test.ts` 增 model/thinking/tools 断言；`dailyRecommend.test.ts`/`newChapterBrief.test.ts` 最少回归；`aiTools.test.ts` 覆盖工具 schema 与只读契约。

## 7. F. MCP / AI Agent 只读工具

官方《MCP 集成》《plugin.json》《AI 能力》：
- 插件在 `plugin.json` 顶层 `tools` 对象声明工具（键名即工具名，小写 snake_case 推荐）：每个 `{description, inputSchema(必填, 合法 JSON Schema 对象, 非 null), outputSchema?}`。声明只用于发现，**必须**在运行时 `utools.registerTool(name, handler)` 注册同名 handler。
- `registerTool(name, handler: (params, ctx?) => any | Promise<any>)`；异常会作为工具调用失败返回。MCP 由用户在「uTools 设置 → AI 设置 → MCP 服务」开启；调用时若插件未运行，uTools 启动插件并初始化执行环境。`ctx` 只在 MCP 调用时提供（requestId、sendProgress）。
- 本地运行，不需要插件上传数据；处理器应返回可序列化 JSON 对象，不返回函数/Buffer/Node 对象。

实现：
- 新模块 `node/ai-tools.ts`：`createMoyuToolRuntime(deps)` 返回四个纯同步/可 await 的 handler，依赖注入 `{ utools, readCache }` 等，方便单测。工具名固定：`moyu_get_bookshelf`、`moyu_get_reading_progress`、`moyu_search_books`、`moyu_get_chapter_text`。所有 handler 只读 `reader/book/*` 文档、本地书附件与本地 `batch` 缓存；**不写任何存储、不发网络请求、不接受文件路径/URL**。
- 注册位置 `node/preload.ts`：`installAiTools()` 在 `utools` 可用后调用（和 onPluginEnter 捕获一样重试最多约 1s），`registerTool` 不存在则静默跳过。启动即注册，所以 MCP 触发插件启动时 handler 可用。用全局标记避免重复注册；测试可 `resetAiToolsForTests` 或通过导出函数直接测。
- 参数校验（`validateToolParams` 纯函数）：`additionalProperties:false` 语义，拒绝未知字段（或忽略未知？对 MCP 严格拒绝并抛中文错误更安全）；`bookId` 字符串 1–128；`query` 1–80；`limit` 整数 1–50（默认 20/8）；`chapterIndex` 整数 0–100000 可选；类型错误一律抛出可读 `Error`，由 uTools 作为失败结果转给 Agent。
- 输出契约：
  - `moyu_get_bookshelf({limit?})` → `{ok:true,total,books:[{id,name,author,kind,type,progressPercent,chapterCount,newChapters,lastReadAt}]}`。不返回 path/cover/source/本地路径。默认按 `lastReadAt` 降序，无则按书架顺序；默认 20，最大 50。
  - `moyu_get_reading_progress({bookId?})` → 有 bookId 时 `{ok:true,book:{id,name,progressPercent,chapterIndex,chapterCount,chapterTitle?,lastReadAt}}`；无 bookId 返回最近在读 `current`（同上）与 `recent`（最多 10 条同结构）。找不到书返回 `{ok:false,error:'未找到书籍'}`（不抛，Agent 易处理）还是抛？参数错误抛；业务找不到返回可序列化错误对象，文档允许 handler 抛出异常作为失败；两者均可。约定：校验错误抛 Error；查询不到返回 `{ok:false,error}`。
  - `moyu_search_books({query,limit?})` → `{ok:true,query,total,results:[{bookId,bookName,type,source:'metadata'|'content',snippet?,chapterIndex?,chapterTitle?}]}`。元数据匹配所有书（name/author/kind，片段是脱敏的书名/作者/分类摘要）；本地书（txt/epub/mobi）额外读附件全文搜索关键词，每个命中给前后各 30 字片段与章序号（用 `splitChapters` + `chapterIndexAt`）；单本最多读前 2,000,000 字符，超出置 `truncated:true`；每个书最多 3 条命中；总结果受 limit 限制。在线/阅读书不抓网，仅元数据（及目录名？可选：读本地 menu 缓存匹配章名也很有用，但可后续；本轮元数据即可）。排序 metadata 在前/内容命中在后？按书架顺序稳定即可。
  - `moyu_get_chapter_text({bookId,chapterIndex?})` → 本地书：读附件全文 + 切章（默认规则，未用用户自定义 chapterRegex；说明中标注）；未传 chapterIndex 时用当前进度对应章（本地书 `progress` 是字符下标；`chapterIndexAt`）；返回 `{ok:true,available:true,bookId,bookName,chapterIndex,chapterTitle,chapterCount,text,truncated}`，正文截断到 20,000 字符，`truncated=true`。在线/阅读书：从本地 `batch` 缓存读取指定/当前章；命中返回同结构；未缓存返回 `{ok:true,available:false,reason:'该章节尚未在本地缓存，请先在墨玉阅读中打开或批量缓存后再试',bookId,chapterIndex}`。缓存由 preload 通过同一 `local-cache` 命名空间/键映射读取（namespace `batch`，key `${bookId}:index` / `${bookId}:${index}`），不暴露给前端任何路径。
- 与 Function Calling 共用 schema：`src/shared/ai-tools-schema.ts` 导出 `MOYU_TOOL_DEFS`（name/description/inputSchema/outputSchema 或 AiTool function schema）供 `plugin.json` 手写保持一致、`aiTools.ts` 生成 `utools.ai` 的 `tools` 数组；单测断言 `plugin.json.tools` 键名、描述、schema required、handler 注册名一致。`plugin.json` 的 inputSchema 不手写 `additionalProperties` 漏掉。
- 隐私/审核：工具不暴露任意文件/URL、不写数据、无脚本执行；用户通过开启 MCP 服务或设置里的 `allowTools` 授权；输出不含本地路径。工具数 4 个，不与现有 features/cmds 限制冲突。
- 测试：`test/aiTools.test.ts` 构造假 utools（allDocs/getAttachment/dbStorage?）+ 临时本地缓存，覆盖四个工具、参数校验、找不到书、本地章节截断、在线未缓存提示、无写调用、输出可 `JSON.stringify`；preload 测试验证 `registerTool` 被调用四次且名称正确、缺失 API 不抛。MCP 全链路（外部 Agent 连接 uTools）无法在单测验证，列实机待验。

## 8. G. 搜索框直达 onMainPush

- 官方《plugin.json》`feature.mainPush: true`：该功能匹配用户输入时可持续向搜索结果区域推送动态结果；每个 feature 的**功能指令≤5**（多个指令时超出忽略）。《事件》`utools.onMainPush(callback, onSelect?)`：callback 收到 `MainPushAction{code,type,payload}`，同步返回 `MainPushResult[] {icon?, text, title?}`；`onSelect(action)` 返回 `true` 才进入插件并触发 `onPluginEnter`，`action.option.text` 是用户选中的推送文本。
- 不能改动 `secret-reader` 的 5 个 cmds（`pluginManifest.test.ts` 与审核约束）。新增独立 feature：`{ code:'moyu-quick', explain:'墨玉速读', mainPush:true, cmds:['墨玉速读','继续阅读'] }`（2 个，≤5）。用户输入这两个词时出现动态项。
- 共享纯函数 `src/shared/main-push.ts`：
  - `buildMainPushItems({books, now})`：无书 → `[{icon:'logo.png', text:'打开墨玉阅读 · 导入第一本书', title:'书架为空'}]`；有书 → 先 `继续阅读《书名》 · 第 N 章 · 已读 P%`（最近 `lastReadAt` 最大，没有则第一本；本地书章号由 `chapterProgress`/`progress` 估算？为避免读全文/附件，纯函数只用 book 字段：本地书 `progress` 是字符下标，没有 chapter 信息，则显示「已读 P%」不带章号；在线/阅读书 `progress` 是章序号 +1 即第 N 章）。再在 `hasUpdate` 时加 `有更新 N 本 · 查看更新书架`。最多 2–3 条，无书 1 条。`updatedCount` 用 `hasBookUpdate` 规则（在线 && followed!==false && newChapters>0）；纯函数内实现或复用 `src/main/bookUpdates.ts`（纯 TS 可被 preload 打包）。
  - `parseQuickAction(optionText)`：识别 `继续阅读《…》` / `有更新 N 本` / `打开墨玉阅读` → `{kind:'continue',bookName}` / `{kind:'updates'}` / `{kind:'open'}`；按名称找书（`option.text` 中的书名可能含特殊字符，取《》之间）。
- 注册位置：preload 的 `installMainPush()` 与 plugin-enter 捕获一起重试。`onMainPush(action => action.code==='moyu-quick' ? build(...) : [], (action) => { 解析 option.text; 若为空返回 undefined/false 不进插件；否则 window.__moyuQuickAction = parsed; return true })`。数据读取直接用 `readShelfBooks()`（与 AI 工具共用的只读逻辑），同步，无需等渲染层；插件未运行时调用回调，preload 已加载即可返回。
- 选择后回到插件：`__moyuQuickAction` 是易失的会话内传递（不写同步库）。App 在 `onMounted` 与 `moyu:plugin-enter` 事件上调用 `consumeQuickAction()`：`continue` → reload 后按书名/ID 找书 → `openBook(book)`；`updates` → 切到 shelf 并调用 Bookshelf 的 `showUpdates()`（暴露方法，设 `updateOnly=true`）；`open` → 仅停留在主窗口。若目标书已删除，toast 提示。若插件此前已在运行，onSelect 仍会进入并触发事件；我们监听 event 而非只依赖 onMounted。`__moyuQuickAction` 的清理要防重复打开（消费一次即 delete）。
- 限制：`onMainPush` 的 callback 是同步返回；不能在这里等待异步附件读取，因此动态项不读正文。`onSelect` 返回 true 后实际进入的 feature code 由 uTools 决定，本方案不依赖它，靠 `__moyuQuickAction` 传递。旧版 uTools 无 `onMainPush` 时只保留静态功能指令；搜索框推送结果里 icon 用相对路径 `logo.png`。
- 测试：`mainPush.test.ts` 纯函数（空书架/继续阅读/更新/解析书名含特殊字符/无更新）；preload 注册与选择回调；源文件断言 plugin.json 新 feature 有 `mainPush:true`、`cmds.length<=5`、secret-reader 仍 5 个；App 源码断言 `showUpdates` 与消费路径。截图脚本 mock 一个 `mainPush` 状态展示（UI 不直接画搜索框；至少校验 App 消费 updates/continue 行为）。

## 9. H. 系统导入 / 分享辅助

文档逐项核对：

| API | 签名/返回 | 限制与风险 | 本插件落点 |
|---|---|---|---|
| `readCurrentBrowserUrl()` | `Promise<string>` | 仅活动窗口是浏览器时有效；Linux 不支持；官方只列 Windows Chrome/Edge/Firefox，macOS Safari/Chrome/Edge。返回的是浏览器当前 URL，不能自动导入任意页面。 | `SourceManagerDialog` 新增「读取当前浏览器页」按钮，填入地址/JSON 输入框，**由用户再点导入**；现有导入逻辑只接受公网 http(s) 且响应必须是 JSON 数组，脚本书源仍需确认。不是书签功能，不做隐式加书源。失败/不支持时显示提示。 |
| `readCurrentFolderPath()` | `Promise<string>` | 仅活动窗口为系统文件管理器时有效；Linux 不支持。 | preload 新 `pickCurrentFolderBooks()`：只从 uTools API 取得目录，读取该目录**直接子文件**中 `.txt/.epub/.mobi`（不递归、最多 50 个、非隐藏/普通文件），逐个加入 `allowedReadPaths` 后解析，返回与 `pickLocalBooks` 同结构 `{ok,canceled,files,folder?,error?}`。渲染层只调用该固定方法，不传路径。ImportButton 菜单「导入当前文件夹」→ `importPickedLocalBooks`。空目录/无支持文件/当前不是文件管理器给出可读提示。 |
| `getFileIcon(filePath)` / `getFileIconAsync` | 返回 Base64 Data URL | 传路径可探测文件存在，但公开图标本身不敏感；为最小化暴露只接受扩展名/固定类型。 | preload `getBookFileIcons()`：`utools.getFileIcon('.txt'/'.epub'/'.mobi'/'folder')`，失败字段缺省；ImportButton 菜单展示三种格式图标与文件夹图标，让用户知道支持类型。不接收任意路径。 |
| `shellShowItemInFolder(fullPath)` | `void` | 需要真实路径；暴露任意路径等于让前端探测存在性。 | preload 记录自己通过保存对话框/导出目录写出的**最近一次导出文件**（`lastExport`）；`revealLastExport()` 只对该路径调用；组件「在文件夹中显示」。文件不存在时返回 `{ok:false,error}`。 |
| `shellTrashItem(fullPath)` | `Promise<void>` | 移入回收站，有破坏性；不能任意路径。 | `trashLastExport()` 只对 lastExport 操作，要求仍存在且是普通文件；UI 二次 `window.confirm`，成功后清空 lastExport；失败返回 error。不把目录移入回收站。 |
| `copyFile(filePath)` | `boolean`；写入剪贴板文件列表，不复制内容 | 任意路径同样敏感。 | `copyLastExport()` 只复制 lastExport；UI「复制文件」；失败提示（不支持/不存在）。 |
| `startDrag(filePath)` | `void`；须在 dragstart 中调用 | 任意路径敏感。 | `startDragLastExport()` 只拖 lastExport；导出结果条里的可拖拽按钮/芯片在 `dragstart` 时 `preventDefault()` 后调用；不支持时无动作/提示。 |
| `hideMainWindowPasteText(text)` | `boolean`；先隐藏主窗再把文本粘贴到先前外部窗口 | 会隐藏插件窗口、往当前焦点应用输入；返回 true 仅表示已执行复制+粘贴，不保证目标接收；文档提醒分离独立窗口时可能失败。 | `GlobalSearchDialog` 每条命中新增「摘录到前台」按钮（不嵌套在命中按钮内）：`window.utools.hideMainWindowPasteText(摘录文本)`；未成功时对话框内提示。文本只含章名 + 局部片段，不发送整章/整本。 |

导出结果条 `ExportResultActions.vue` 用在同一轮产生的最后导出文件上：`Bookshelf.exportBookList` 成功、`ChapterListDialog.runExport` 成功、`BackupDialog` 导出成功后展示（至少在书单与单本 TXT 导出接入；备份可复用同组件）。导出按钮仍由 preload 弹保存对话框，渲染层不传路径。`pickExportDirectory` 的批量导出每个文件都会更新 lastExport；「在文件夹中显示」定位最后一个文件；如果要清理多个文件，用户可在文件夹里操作（不在本轮增加多选删除接口）。

测试：preload 测试用临时目录覆盖 `pickCurrentFolderBooks`（忽略子目录、非书文件、超过上限、unavailable、未选目录）、`getBookFileIcons`（假 utools getFileIcon）、导出结果 locator/copy/drag/trash（假 utools 方法 + 真实临时文件），并断言没有新增 `readFile/writeFile/shellTrashItem(path)` 之类的任意路径 API。渲染层源码断言（按钮、调用固定方法、二次确认）。

## 10. I. Sharp 书卡 / 金句分享图

- 官方《Sharp》：`utools.sharp(input?, options?)` 创建 Sharp 实例，uTools 内置 Sharp **v0.35.6**，无需 npm 安装；支持 Buffer/Uint8Array/string/Object/Array 输入、`resize/rotate/...`、`png()/jpeg()/webp()/toBuffer()/toFile()/metadata()` 等；文档也给出字符串/Obejct 输入示例，但用**自绘 SVG 字符串作为 Buffer 输入**最可控，中文排版和折行不依赖 sharp 内置文字渲染。文档是 8.1+，旧版 uTools 可能没有 `utools.sharp`。
- 设计：1080×1440（3:4 竖版）PNG，深/浅两套主题（松玉绿 + 暖宣纸），包含书名（自动折行≤3 行、超长省略）、作者、进度环/条、金句（用户输入，≤160 字、折行≤6 行）、品牌落款「墨玉阅读 · 浮玉」。纯函数 `buildShareCardSvg(input)` 用 XML 转义所有用户文本，校验 theme ∈ {light,dark}，progress 夹到 0–100，空标题回退「未命名」，空金句用中性默认句。禁用外部字体/图片/网络请求，只使用系统字体族回退。
- preload：`renderShareCard(input)` → 校验并调用 `utools.sharp(Buffer.from(svg))`（若 sharp 不可用返回 `{ok:false,error:'当前 uTools 不支持书卡生成'}`）→ `.png({ compressionLevel: 9 }).toBuffer()` → 保存到内存 `lastShareCard={buffer,width,height}`（不落盘）；返回 `{ok:true,dataUrl,width,height}`（Data URL 用于预览）。`copyLastShareCard()` 调 `utools.copyImage(buffer)`（data URL/Uint8Array 均支持，传 Buffer 或 data URL 均可；文档支持 Uint8Array），`saveLastShareCard()` 用 preload 自己的 `showSaveDialog`（PNG 过滤）写入 lastShareCard，**不接受渲染层传路径**；写成功可复用 `lastExport` 以便定位（但书卡 buffer 不是文本导出，lastExport 结构可扩展 kind）。文件大小限制 buffer ≤20 MB。
- 渲染层：`ShareCardDialog.vue`。入口：书架 hero 的「书卡」按钮（`Bookshelf` emit `share-card`，App 打开弹窗并传 `book`）。弹窗字段：书名/作者只读展示、进度（由书籍计算）；金句 textarea（可编辑，默认「读书，是在别人的故事里，照见自己。」）、主题切换（浅玉/深墨）；「生成书卡」调用 `renderShareCard` 显示 `<img>`；「保存 PNG」「复制图片」调用固定方法并显示结果。保存或复制失败显示错误；旧版无 sharp 时按钮给出提示。生成不调用网络、不上传。
- 权限/审核：Sharp 是官方内置模块，插件自身无需声明额外权限；SVG 完全由我们生成，文本已转义，不接受用户 SVG/HTML/外部图片。没有付费/导出水印等商业化。
- 测试：纯 SVG 测试（尺寸、转义 `<>&"'`、折行/省略、主题、进度夹取、禁用外链）；preload 测试用假 `utools.sharp` 链式对象断言 png/toBuffer 调用、buffer 返回 data URL、无 sharp 降级、输入非法拒绝、保存/复制固定路径；**真实 Sharp 渲染无法在本机自动测试**（uTools 运行时才注入），列实机待验。截图脚本用 mock 的 `renderShareCard` 返回演示 PNG（非真实 Sharp 产物），仅验证弹窗布局与交互；报告中明确区分。

## 11. J. 摸鱼 / 隐私增强

### 11.1 阅读器内容保护

- 只有 `createBrowserWindow()` 返回的 `BrowserWindow` 实例有 `setContentProtection(enable)` / `isContentProtected()`（Windows、macOS；文档未说明 Linux 效果，按平台探测）。uTools 托管的主窗口没有文档化的内容保护 API，因此不在主窗口伪装实现或调用未公开方法。
- 方案：`readerController` 创建阅读器窗口后，如果 `getMaskSettings().enabled === true` 且 `typeof win.setContentProtection === 'function'`，调用 `win.setContentProtection(true)`；否则调用 false（或不动）。`MaskDialog` 保存后 App 调用 `syncReaderContentProtection()`（readerController 导出），对已打开窗口即时更新。Windows/macOS 外或 API 缺失静默跳过。这样「摸鱼模式」不仅改标题/图标，也让阅读器窗口对截屏录屏隐藏；主窗口不受保护这一点在 UI 提示与报告里写明，不夸大。
- 测试：`readerController.test.ts` 的 makeWin 增加 `setContentProtection` mock，保存 `ui/mask` 启用后打开书断言调用 true；关闭后调用 false；mock 无方法时不抛。`MaskDialog` 文案提示阅读器窗口保护范围与平台限制。

### 11.2 Legado accessToken 本地加密

- 官方《本地加密》：`utools.localEncrypt(data: string | Buffer | Uint8Array): Uint8Array`；`utools.localDecrypt(data: Uint8Array | Buffer): Uint8Array`。加密与当前设备绑定，通常只能在原设备解密；官方明确**不适合直接加密业务数据**，适合 API Key/访问令牌等「重要且可重新获取」的敏感信息；密钥损坏不可恢复。文档是 8.1+，旧版可能没有这两个方法。
- 存储设计（`legadoSync.ts`）：`settings/legado` 仍保存 `{open,showIcon,type,accessTokenEnc?,accessToken?,url}`。有加密能力时：保存时把明文令牌按 UTF-8 编码为字节后调用 `localEncrypt`，再 Base64 成 `accessTokenEnc`，对象中 `accessToken` 置空字符串/缺省（不写明文）；读取时若 `accessTokenEnc` 存在则 Base64 → Uint8Array → `localDecrypt` → UTF-8 文本；解密抛错/空则视为 `decryptFailed`，`accessToken` 返回 ''，**不删除密文**。无加密能力时：回退旧行为，明文 `accessToken` 读写（功能保留，UI 提示当前环境不支持本地加密）。
- 迁移：`migrateLegadoSecret()`（启动时调用一次，也可由 `getLegadoConfig` 读取时发现）针对旧版 `settings/legado` 含明文非空且无密文：先加密 → 再读回解密校验与原值完全一致 → 才写回加密对象（不含明文）。任一步失败保持旧明文不动，返回 `{status:'failed'}`；无加密 API 返回 unsupported；无令牌 nothing。后续读取遇到旧明文且有加密能力时可再次尝试迁移。跨设备：`settings/legado` 会同步，密文到了另一台设备解密失败，UI 提示重新输入访问令牌，**不会回退成明文上传**；新输入保存后覆盖为该设备密文。备份 JSON 也只含密文（或旧明文，若来自旧数据），恢复后按同样逻辑读取/迁移。
- `getLegadoConfigDetailed()` 返回 `{config, encrypted, decryptFailed}`；`getLegadoConfig()` 保持旧签名返回 config。`LegadoDialog` 打开时显示提示：encrypted →「访问令牌已用本机加密保存，仅当前设备可解密；换机或备份恢复后需重新输入」；decryptFailed → 提示「已保存的访问令牌无法在当前设备解密，请重新输入」且令牌输入为空；unsupported →「当前 uTools 不支持本地加密，访问令牌将以明文保存在同步配置中」；迁移失败 → 提示稍后重试。保存仍先校验 URL/token。
- 风险：设备绑定不可迁移是官方语义，不是 bug；密文同步到其它设备会互相覆盖，先到先得，用户重输即可；`localEncrypt`/`localDecrypt` 是同步调用，令牌很短不会卡顿。测试：`legadoSync.test.ts` 扩展 mock `localEncrypt/localDecrypt`（可逆 XOR/偏移假实现）验证保存后 `settings/legado` 不含明文且解密等于原值、get 恢复、迁移幂等、解密失败返回空且不删密文、无 API 回退明文、业务请求收到解密后的 cfg。真实 uTools 加密无法在单测验证。
- 正确性注意：`syncLegadoBooks` 等使用 `getLegadoConfig()` 拿到的内存对象仍包含明文（网络请求需要），不得把该对象回写 dbStorage 时带明文；仅 `saveLegadoConfig` 写存储。

## 12. K. 可选/谨慎能力结论

| 能力 | 结论 | 理由 |
|---|---|---|
| `setSubInput` / `setSubInputValue` | 不纳入 | 原生子输入框会替换/叠在自绘 topbar 搜索上，破坏 1.4 浮玉视觉与已测搜索交互；收益低。 |
| `uBrowser` | 不纳入 | 可编程浏览器自动抓取涉及第三方站点风控、版权与审核红线；现有书源引擎已满足自备书源阅读，不需要自动化登录。 |
| `simulate*` 键鼠模拟 | 不纳入 | 输入到外部应用不可控、易误操作；摘录场景用官方明确的 `hideMainWindowPasteText` 即可。 |
| `runFFmpeg` | 不纳入 | 本插件无音频转码/视频处理核心场景；首次调用引导下载扩展，增加审核面与体积，收益低。 |
| `captureDisplay` / `screenCapture` / 视觉模型 | 不纳入 | 封面 OCR/截图问书与阅读场景非刚需，截屏权限与隐私说明成本高。 |
| `getUser`、`redirect`、`setFeature` | 不纳入 | 本轮无登录/跳转需求；动态功能与 mainPush 重叠，先做好静态 feature + mainPush。 |
| 支付（`openPurchase`/`isPurchasedUser`） | **明确不做** | 用户要求不含商业化内容；不引入 Pro/付费墙/能量套餐文案。 |

## 13. 兼容性、审核与验证矩阵

| 能力 | 8.1+ 文档能力 | 旧版缺失时行为 | 风险等级 |
|---|---|---|---|
| A 本地缓存 | getPluginLocalDataPath + preload 文件 API | 回退 dbStorage 旧键 | 中 |
| B 窗口设置 | pluginSetting 全字段 | 旧版未知字段忽略（配置层面无法探测） | 低 |
| C 系统主题 | matchMedia（浏览器能力） | isDarkColors → light | 低 |
| D 定时任务 | requestSchedule/getSchedules/removeSchedule/onScheduleTrigger | 设置项不可用；现有 autoUpdate 兜底 | 中 |
| E AI 模型/思考 | allAiModels、model、reasoning_effort | 模型下拉隐藏；继续默认调用 | 低–中 |
| E/F 工具 | registerTool、allAiModels/ai tools | 不传 tools；MCP 不出现/由 uTools 决定 | 中 |
| G mainPush | feature.mainPush、onMainPush | 仅静态指令可用 | 中 |
| H 系统辅助 | readCurrentBrowserUrl/readCurrentFolderPath/getFileIcon/shell*/copyFile/startDrag/hideMainWindowPasteText | 各按钮/入口显示不可用说明，不崩溃 | 低–中 |
| I Sharp | utools.sharp | 书卡弹窗提示不支持，不影响阅读 | 中 |
| J 内容保护 | BrowserWindow.setContentProtection | 跳过；阅读器照常可用 | 低 |
| J 本地加密 | localEncrypt/localDecrypt | 回退明文并明确提示（仅旧版） | 中 |

**审核红线自查口径**（实现后逐条 grep/测试复核）：
- 不新增 `eval(` / `new Function` / `setTimeout(string)` / 远程脚本加载；书源脚本既有机制不动。
- preload 不新增通用 `fs`/`http`/任意路径参数；新方法全部固定用途、白名单校验。
- 不新增周期写同步库：定时任务扫描无变化不 `saveBook`，通知/待办不写同步库。
- 不内置书源、不自动抓取未授权内容。
- 不上传用户数据：AI 调用仍需用户显式触发；`allowTools` 默认关；MCP 由用户开启且工具只读；书卡完全本地。
- 新 AI/MCP 不绕过授权；只读工具无写操作。
- 不改 `src/reader/**`、不动 `package.json`/`plugin.json` 的 version、不改截图 fixture 真实书单、不改历史 git 提交。

**仍需实机验证（不能在无头单测证明）**：真实 uTools 中的 pluginSetting 高度、requestSchedule 用户同意与后台唤醒、MCP 服务外部 Agent 调用、utools.sharp 实际输出画质与字体、localEncrypt 跨重启/跨设备行为、setContentProtection 在 Windows/macOS 的实际防截屏效果、各系统 readCurrent* 兼容性。报告中单列，不写成已验证。
