# 墨玉阅读 1.4.0「浮玉」测试迁移对照表（W4 / 阶段 1 草案）

> 基线：`67dd91e`（1.0.12，63 测试文件 / 930 用例）
> 依据：`docs/FUYU-1.4.0-PLAN.md` §3 契约 + §8 修订（v2）、`docs/FUYU-1.4.0-PLAN-REVIEW.md` §4.2 对账表 / S11 / M1–M9
> 范围：W4 独占 `test/**`；阶段 1 只新建 `test/fuyuRedesign.test.ts` + 本对照表，**不改旧测试、不改 `src/**`**。
> 阶段 1 快照：新测试 380 行 / 33 用例；全量 `npx vitest run` 为 64 文件 / 963 用例（961 通过、2 失败，失败点即下表 §1 两处）。快照时 `BookCard.vue` / `EmptyState.vue` / `main.ts` 仍在收尾，**阶段 2 需在 lead 确认实施完成后重跑并复核**。

## 0. 迁移原则

- 只改**位置 / 类名 / 选择器**断言；行为语义（过滤、更新规则、批量操作、统计/书源逻辑、只滚动书目区等）与功能覆盖一条不删。
- 旧测试里属于「App 新外壳」的断言，迁移时直接对 `App.vue` 断言（与 `test/fuyuRedesign.test.ts` 同风格）；不把新结构硬塞回旧测试的 Bookshelf 断言。
- 能保留的原文断言（如 `v-model:query="shelfQuery"`、`显示 <b>…</b> / <b>…</b> 本`）原样保留，减少测试改动面。
- 新测试只锁契约级类名 / 文案 / tokens 存在性，**不锁像素与具体色值**；与计划举例有合理出入的类名按实现 + 契约行为调整（见 §3）。

## 1. 必须迁移的旧断言（预计红 → 阶段 1 已实测红）

### 1.1 `test/homeRedesign.test.ts`（4.2 行 1；当前 :31 红）

| 行 | 原断言 | 为什么受影响 | 迁移方向（阶段 2 执行） |
|---|---|---|---|
| :28 | `it('toolbar lives at the top of Bookshelf: search leftmost, action row, more + close-reader')` | 用例描述已过时（搜索/导入上移 topbar） | 仅改描述为「toolbar retains tool-panel / action row / online search；search + import live in App topbar」 |
| :29-30 | `expect(bookshelf).toContain('class="tool-panel"')` / `'class="toolbar-line"'` | 保留（8.3） | **不动**（实测通过） |
| :31 | `expect(bookshelf).toContain('class="search"')` | Bookshelf 本地搜索框已删（8.3-19），搜索上移 App topbar（当前实现 `tb-search-input`，无 `class="search"`） | 改为对 `app` 断言 topbar 搜索：`aria-label="搜索书架"` + `placeholder="搜索书名、作者或分类"`；并在 Bookshelf 一侧反向断言不含本地搜索框（`not.toContain('aria-label="搜索书架"')`、`not.toContain('placeholder="搜索书名、作者或分类"')`） |
| :32 | `expect(bookshelf).toContain('placeholder="搜索书名、作者或分类"')` | 同上 | 迁到 `app`：`expect(app).toContain('placeholder="搜索书名、作者或分类"')` |
| :33 | `expect(bookshelf).toContain('@input="onQueryInput"')` | Bookshelf 的 `onQueryInput` 已删；App topbar 用 `v-model="shelfQuery"` 实时过滤 | 改为 `expect(app).toContain('v-model="shelfQuery"')`（+ 保留 App→Bookshelf `v-model:query="shelfQuery"` 断言） |
| :34 | `expect(bookshelf).toContain('@keydown.enter.prevent="onSearchEnter"')` | `onSearchEnter` 已删；Enter 在 App topbar 触发跨书搜索 | 改为对 `app` 断言：`@keydown.enter.prevent="openGlobalSearch(shelfQuery)"`（或等价正则 `/@keydown\.enter\.prevent="[^"]*openGlobalSearch\([^)]*shelfQuery/`） |
| :35 | `expect(bookshelf).toContain('class="action-row"')` | 保留（在线搜书按钮仍包在 action-row） | **不动**（实测通过） |
| :36 | `expect(bookshelf).toContain('导入书籍')` | ImportButton 已从 Bookshelf 上移 App topbar（Bookshelf 不再含 ImportButton），App topbar 按钮有 `title="导入书籍"` / `aria-label="导入书籍"` | 改为对 `app` 断言：`expect(app).toContain('ImportButton')` + `expect(app).toContain('@imported="reload"')` + `expect(app).toContain('导入书籍')` |
| :37 | `expect(bookshelf).toContain('在线搜书')` | 保留（地球按钮仍在 Bookshelf 工具行，8.3-3） | **不动**（实测通过） |

> 说明：`:33/:34/:36` 在当前实现下会随 `:31` 修复后继续暴露（同用例内顺序断言），阶段 2 一并迁走。

### 1.2 `test/shelfSearch.test.ts`（4.2 行 2；当前 :39 红）

| 行 | 原断言 | 为什么受影响 | 迁移方向（阶段 2 执行） |
|---|---|---|---|
| :37 | `it('Bookshelf (v11 tool row) emits update:query on input and keeps Enter → global-search')` | 用例名/语义过时：本地输入框与 Enter 监听已迁 App topbar；Bookshelf 仅保留 `update:query` 类型与清空搜索 emit | 改描述为「App topbar search wires shelfQuery + Enter→openGlobalSearch；Bookshelf keeps update:query emit for clear」 |
| :38 | `expect(bookshelf).toContain("(e: 'update:query', value: string): void")` | 保留（8.3-19；当前 Bookshelf 仍有该 emit 类型） | **不动**（实测通过） |
| :39 | `expect(bookshelf).toContain('@input="onQueryInput"')` | Bookshelf 本地搜索输入已删 | 改为 App 断言：`expect(app).toContain('v-model="shelfQuery"')`；`expect(app).toContain('aria-label="搜索书架"')`；并保留 Bookshelf 反向断言不含搜索输入 |
| :40 | `expect(bookshelf).toMatch(/onQueryInput[\s\S]*emit\('update:query'/)` | `onQueryInput` 已删；Bookshelf 现仅在 `clearQuery()` 里 `emit('update:query', '')`（当前 :242-243），类型声明 :45 仍在 | 替换为：`expect(bookshelf).toContain("emit('update:query'")`（保留清空搜索行为覆盖）+ `expect(app).toContain('clearShelfQuery')`（可选，App 端清空）；实时过滤由 App `v-model="shelfQuery"` + App→Bookshelf `v-model:query` 覆盖 |
| :41 | `expect(bookshelf).toContain('@keydown.enter.prevent="onSearchEnter"')` | `onSearchEnter` 已删；Enter 在 App topbar | 改为对 `app`：`expect(app).toContain('@keydown.enter.prevent="openGlobalSearch(shelfQuery)"')`（或等价正则） |
| :42 | `expect(bookshelf).toContain('placeholder="搜索书名、作者或分类"')` | placeholder 已迁 App topbar | 改为 `expect(app).toContain('placeholder="搜索书名、作者或分类"')`；Bookshelf 反向不含 |
| :44 | `expect(header).not.toContain('placeholder="搜索书名、作者或分类"')` | Header 仍只含品牌（搜索在 App topbar，不在 Header） | **不动**（实测通过） |
| :47-50 | `expect(app).toContain('shelfQuery')` / `expect(app).toContain('v-model:query="shelfQuery"')` | 契约明确保留（8.1 / M3） | **不动**（实测通过） |
| :52-57 | `expect(bookshelf).toContain('defineProps<{ books: Book[]; query?: string }>')`、`filterBooksByQuery(…props.query`、计数原文、`没有找到匹配的书` | Bookshelf 仍以 props.query 过滤并保留计数/空态 | **不动**（实测通过） |

### 1.3 可选稳定性加固（不改语义）

| 文件:行 | 现状 | 建议 |
|---|---|---|
| `test/readerTypography.test.ts:56` | `const shelf = bookshelf.slice(bookshelf.indexOf('.shelf {'), bookshelf.indexOf('.tagrow {'))`；仓库本无 `.tagrow {`，`indexOf` 恒为 −1，实际一直切到文件末尾；只要 `.shelf {` 块后有 `overflow: hidden;` 就过 | 当前实现仍通过。若阶段 2 发现 W2 后续改样式导致误判，可把右哨兵改为 `bookshelf.indexOf('</style>')`（或 `.list-scroll {`），**仅提高定位稳定性**，`overflow: hidden;` 语义断言保留；不改也可 |

## 2. 4.2 表其余测试逐条对账（预计无需改；阶段 1 实测全部通过）

| 测试文件 | 关键断言（行号） | 结论 / 原因 | 阶段 2 复核点 |
|---|---|---|---|
| `test/homeRedesign.test.ts` | :19-26 Header 仅品牌；:40-47 cat-menu / view-switch / i-sort；:50-65 更多菜单 emit 与文案；:67-70 App `@close-reader` / `closeReader()`；:73-83 每行本数滑块；:103-120 BookCard 列表字段；:141-165 封面 3:4 / ≥24 hex / cover-title-box；:167-178 `getStats()` / `todayMinutes` / 计数原文 | 全部通过；W1/W2 守约保留 | 最终全量重跑 |
| `test/shelfSearch.test.ts` | :38 `update:query` 类型；:44 Header；:47-57 props / filter / 计数 / 空态 | 全部通过 | 同上 |
| `test/readerTypography.test.ts` | :51-58 `class="list-scroll"`、`.list-scroll {`、`overflow-y: auto;`、`.shelf {` 区间 `overflow: hidden;` | 通过；仅右哨兵脆弱（见 §1.3） | 复核 `.shelf {` / `.list-scroll` 仍在 |
| `test/bookUpdates.test.ts` | :90-96 BookCard `update-badge` / `update-chip` / `updateText` / `toggle-follow` / `关注更新`；:98-106 Bookshelf `upd-filter` / `有更新 ({{ updatedCount }})` / `update-notice` / `本书有更新` / `filterUpdatedBooks` / `updateOnly` / `@toggle-follow="onToggleFollow"`；:108-110 App `onBooksUpdated` / `offBooksUpdated = onBooksUpdated(reload)` | 全部通过；W2 保留更新条标记（新增 `v-if="showUpdateNotice && !updatedCount"` 去重）；W1 未改绑定原文 | 复核更新条去重后 `update-notice`/`本书有更新` 仍在源码 |
| `test/dailyRecommend.test.ts` | :539-544 Bookshelf `daily-recommend` / `head-daily` / `每日推荐` / `i-sparkle`；:546-551 App `DailyRecommendDialog` / `dailyRecommendOpen` / `@daily-recommend="dailyRecommendOpen = true"` / `v-if="dailyRecommendOpen"` | 全部通过；按钮仍在书架头（不在 hero） | 旧测试未锁 `@open-sources`；新测试已补 `@open-sources="… view = 'sources'"` |
| `test/newChapterBrief.test.ts` | :385-390 BookCard `new-chapter-brief` / `新章速览` / `pick('new-chapter-brief')` / 精确 click 绑定；:392-400 Bookshelf `topUpdatedBook` / 转发事件 / App 弹窗绑定；:402-407 两文件不含 `generateNewChapterBrief` | 全部通过；新更新行 `看新章` 只 `emit('open', b)`，未引入 AI 自动调用 | 复核新更新小卡未写 `generateNewChapterBrief` |
| `test/designReviewRound2.test.ts` | :62-66 Stats `getStats(range.value)` / `percentText`；:69-82 空态文案；:108-135 Source `hostOfUrl` / `safety-note` / `allUntested` / `i-zap` / `.st-ok` + `var(--success-50)`；:160-198 ReaderSettings `colorDisplayName` / `bgColorName` / 2 处 `adv-box` / `padding: 18px 24px 68px` / `scroll-padding-bottom` 等 | 全部通过；W3 只改外壳/样式，文案未动；`.body` padding 原文保留 | 最终复核 padding 与 `.st-ok` / `var(--success-50)` 未被后续改动 |
| `test/uiPolishReview.test.ts` | :113-119 App `runJunkCleanupOnce` / `junk cleanup` + Bookshelf 忽略名单；:122-129 空态 `es-ico`/`empty-actions` 等；:204-216 Source 搜索 / `全部测速` 恰好 1 次；:219-239 帮助弹窗三段 + `key-table` + `Ctrl+K` + `feedback-link` / `copyFeedbackTemplate` | 全部通过 | 复核 `全部测速` 仍为 1 次（W3 若再动书源弹窗需重跑） |
| `test/bookshelfSelection.test.ts` | :8-20 BookCard `(e: 'toggle-select', book: Book)` / `emit('toggle-select', props.book)`；Bookshelf 模板 `<BookCard … @toggle-select="toggleSelect($event.id)">` | 全部通过；主网格 BookCard 绑定保留，hero/up-card 未复用 BookCard | 复核主网格绑定未变 |
| `test/iconSystem.test.ts` | :20-29 sprite 恰好 49 个 symbol；:31-39 Icon.vue；:41-51 main.ts 注入 sprite + 组件无 `lucide-vue-next` | 全部通过；App.vue 用内联 SVG 画太阳/月亮，未改 sprite | 复核 `src/shared/icon-sprite.ts` 未变（49） |
| `test/preloadDiag.test.ts` | :63-71 App `id="preload-diag"` / `preload 未生效：window.api 未定义` / `window.api.parseLocalBook` / error 与 unhandledrejection 监听 / `__moyuPreloadError` | 全部通过；诊断条与启动逻辑原样保留 | 复核 App 重构未删诊断逻辑 |
| `test/ipcMessageClone.test.ts` | :21-27 `fnBody(appVue, 'onUnhandledRejection')` 含 `stackBrief(reason)`；`stackBrief` 含 `.stack` / `slice(0, 3)` | 全部通过；函数名与函数体未重构 | 同上 |
| `test/importError.test.ts` | :26-51 ImportButton `importError` / `class="import-error" role="alert"` / `imported.length === 0` / `pickLocalBooks` / `getLastImportErrors` / `writeImportErrorLog` 等 | 全部通过；W1 只改样式与错误色，未动模板/逻辑 | 复核 ImportButton 逻辑字符串未变 |
| `test/readerAiUi.test.ts` | :58-68 ReaderSettingsDialog AI tab：`aria-label="AI 功能"` / `rs-aiEnabled` / `启用 AI 功能` / `rs-aiSendBookTitle` / `发送书名` / 隐私文案 / `saveAiSettings` / `readAiSettings` | 全部通过；W3 只改 `<style>` | 复核未动模板/逻辑 |
| `test/pluginManifest.test.ts` | :8-23 每个 feature `cmds ≤ 5`；secret-reader 恰好 5 个 cmd | 不属 W4 改动；lead 发布时只改 `version` 不应动 features | lead bump 1.4.0 后复核仍绿 |
| 其余读 `src/reader/**` 的测试（`readerChrome` / `readerAppTtsControls` / `readerController.*` / `readerTypography` 前半等） | — | `src/reader/**` 本次不改；`tokens.css` 虽为 reader 共用，但既有变量值保留（M6-A） | 全量重跑即可 |

## 3. 需要等实现完成后确认的项（阶段 2 首轮核对）

1. **实施收尾**：阶段 1 快照时 `BookCard.vue` / `EmptyState.vue` / `main.ts` 刚被修改、`ReaderSettingsDialog.vue` 刚落样式；阶段 2 需在 lead 确认 W1/W2/W3 全部完成后重跑新测试与全量，避免边改边测的假绿/假红。
2. **更新行容器类名偏差**：计划 8.4 举例 `<section class="updates-row">`，当前实现为 `class="updates-area"`（`Bookshelf.vue:687`，内含 `updates-head` / `up-row` / `up-card`）。新测试已放宽为 `/updates-(row|area)/`；若 reviewer 要求严格对齐计划命名，由 W2 改类名后新测试无需再改（仍匹配），或阶段 2 收敛为实际类名。
3. **ReaderSettingsDialog（W3）**：阶段 1 快照时已落盘并通过新测试（`.mask` `justify-content: flex-end`、`.dialog` `width: min(...)` + `var(--glass-2)` + `backdrop-filter`、`.body` `padding: 18px 24px 68px`、`.appearance` 单列无 270px、`.preview-col` `position: static`、`.foot` `flex-wrap: wrap`、`.tabs` `flex-wrap`）。阶段 2 需在 W3 最终版上复核，并确认 `designReviewRound2:178-182` 仍过。
4. **tokens.css 哨兵**：新测试先剥 CSS 注释再数 `[data-theme="dark"]`（计划 8.6 要求唯一 dark 块，当前 `html[data-theme="dark"]` 唯一、含 `--success-50` / `--accent-600` / `--jade-800` / `--paper-400` / `--glass` 等；注释里也有同名文本，故必须剥注释再断言）。若 W1 后续再调 tokens，重跑新测试。
5. **App 行为契约**：新测试已覆盖 rail 三视图 + 可访问名、`v-show` 常驻、旧 `sourceManagerOpen`/`statsOpen` 删除、三处书源入口（`@sources`、`@open-sources`、`openSourcesFromSearch`）落 `view='sources'`、embedded 挂载与关闭回 shelf、topbar 搜索（aria-label / placeholder / `v-model="shelfQuery"` / Enter `openGlobalSearch` / Ctrl/Cmd+K）、`ImportButton` + `@imported="reload"`、`ui/theme` + `dataset.theme` + `aria-pressed`、备份恢复重放主题、诊断条、`sr-only 墨玉` 模板首节点。阶段 2 对照最终 `App.vue` 再确认一次（尤其 Ctrl/Cmd+K 正则与 rail 可访问名）。
6. **Bookshelf 契约**：新测试已覆盖工具行 / 今日 / 8 个 emit / 每行本数 4–8 / 无本地搜索框与 ImportButton / 每日推荐 / 更新筛选与更新条去重 / 计数与三空态 / 批量 / 帮助与忽略名单 / hero（`hero` / `hero-cover` / `hero-go` / `continueBook` / `bookLastReadAt` / `继续阅读` / `开始阅读` / `emit('open', continueBook)`）/ `up-card` + `看新章` + 更新行容器。阶段 2 复核 `showUpdateNotice && !updatedCount` 去重表达式与 `emit('open', continueBook)` 形态未变。
7. **BookCard / 三弹窗**：新测试已覆盖 BookCard 全部保留钩子 + 3:4 + ≥24 hex；Stats/Source 的 `embedded` prop、`:class`、`:aria-modal` 条件绑定、`.mask.embedded { position: static }`；Source 的 `清空书源` / `我已阅读并同意，启用书源` / `safety-note` / `全部测速` 恰好 1 次。阶段 2 在 W2/W3 最终版复核。
8. **旧测试迁移后的语义完整性**：迁移 `homeRedesign:31-34,36` 与 `shelfSearch:39-42` 时不得把「搜索过滤 + Enter 跨书搜索 + 导入 + 清空搜索」覆盖改没；App 侧新断言 + Bookshelf 反向断言 + 既有 `filterBooksByQuery` 纯函数测试应共同保住行为覆盖。

## 4. 阶段 2 执行步骤（等 lead 继续消息）

1. 核对 `git diff --name-only` 只含 W1/W2/W3 白名单 + `test/**` + 合入的 `docs/`；确认 `src/` 最终版后开始。
2. 迁移 `test/homeRedesign.test.ts:28-38` 与 `test/shelfSearch.test.ts:36-45`（按 §1 表格），必要时补 `readerTypography` 哨兵加固（§1.3）。
3. 跑 `npx vitest run test/fuyuRedesign.test.ts test/homeRedesign.test.ts test/shelfSearch.test.ts` 定位残余；再跑 `npx vitest run` 全量（目标 64 文件全绿、用例 ≥ 930 + 新增 33）。
4. 与 `npx tsc --noEmit`、build/smoke 等 lead 门禁配合；把迁移前后 diff 摘要、失败→通过证据、残余风险回报 lead。
5. 不 `git commit`、不改 `package.json` / `plugin.json`、不改 `src/**`。

## 5. 阶段 2 执行结果（已完成）

> 时间：2026-12-31；W1/W2/W3 已完成后的最终版本上执行。

### 5.1 实际改动（仅 2 个旧测试文件）

| 文件:行 | 改动 | 原因 |
|---|---|---|
| `test/homeRedesign.test.ts:28-45` | 用例描述改为 topbar 搜索/导入；原对 Bookshelf 的 `class="search"`、Bookshelf 上的 placeholder、`@input="onQueryInput"`、`@keydown.enter.prevent="onSearchEnter"`、`导入书籍` 断言迁到 `app`（`aria-label="搜索书架"`、placeholder、`v-model="shelfQuery"`、`@keydown.enter.prevent="openGlobalSearch(shelfQuery)"`、`ImportButton`、`导入书籍`、`@imported="reload"`），并补 Bookshelf 反向断言不含本地搜索框/ImportButton；保留 `tool-panel`、`toolbar-line`、`action-row`、`在线搜书` | 搜索框与导入按钮按契约上移 App topbar；Bookshelf 删本地搜索与 ImportButton（8.3-19）。原断言仍保留对工具行与在线搜书的覆盖 |
| `test/shelfSearch.test.ts:36-52` | 用例描述改为「App topbar search …；Bookshelf keeps clear emit and no local input」；Bookshelf 的 `@input="onQueryInput"`、`/onQueryInput…emit('update:query'/`、`@keydown.enter.prevent="onSearchEnter"`、placeholder 断言迁到 `app`（`aria-label="搜索书架"`、placeholder、`v-model="shelfQuery"`、`@keydown.enter.prevent="openGlobalSearch(shelfQuery)"`）；改为断言 Bookshelf `function clearQuery()` 仍 `emit('update:query', '')` + Bookshelf 反向不含本地搜索框；保留 `(e: 'update:query', value: string): void`、Header 不含 placeholder、App `shelfQuery` / `v-model:query="shelfQuery"`、Bookshelf props 签名 / `filterBooksByQuery(…props.query` / 计数原文 / `没有找到匹配的书` | 搜索输入上移 App topbar；Bookshelf 仅保留 `update:query` 类型与空态「清空搜索」emit，行为覆盖（过滤纯函数、props query、计数、空态、清空）全部保留 |

> `test/readerTypography.test.ts:56` 的 `.tagrow {` 哨兵最终版仍通过，未改动（保持最小 diff）。其他旧测试文件无改动。

### 5.2 验证证据

- 定向：`npx vitest run test/homeRedesign.test.ts test/shelfSearch.test.ts test/fuyuRedesign.test.ts` → **3 files / 54 tests passed**。
- 全量：`npx vitest run` → **64 files passed / 963 tests passed**（25.20s；基线 930 + 新增 `fuyuRedesign` 33）。
- 类型检查：`npx tsc --noEmit` → **exit 0**。
- 工作区：`src/**` 的修改均来自 W1/W2/W3，W4 仅改 `test/homeRedesign.test.ts`、`test/shelfSearch.test.ts`、新增 `test/fuyuRedesign.test.ts` 与本文档；未 commit、未改 `package.json` / `plugin.json`。

### 5.3 Weakening 风险评估

- 无功能语义断言被删除：搜索过滤纯函数测试（`filterBooksByQuery` 两条）未动；Bookshelf 的 props 签名、`filterBooksByQuery(…props.query`、计数原文、空态文案、`update:query` 类型、清空搜索 `emit('update:query', '')` 均保留；新增 App 侧 `shelfQuery` 输入绑定、Enter 跨书搜索、导入 `@imported="reload"` 断言，并加 Bookshelf 反向断言防止本地搜索框/ImportButton 回流。
- 唯一减少的是对旧 DOM 结构的「Bookshelf 内有 `.search` / `onQueryInput` / `onSearchEnter`」断言——这些实现已按契约移除，其行为（实时过滤 + Enter 跨书搜索 + 清空 + 导入）由 App 断言 + Bookshelf 过滤/清空断言 + 新测试 `fuyuRedesign.test.ts` 的 topbar 契约共同覆盖。
- 已知命名偏差 `updates-area`（计划举例 `updates-row`）在新测试中以 `/updates-(row|area)/` 兼容，不影响行为验收。
