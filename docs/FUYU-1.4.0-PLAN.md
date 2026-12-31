# 墨玉阅读 1.4.0「浮玉」UI 改版计划

> 基准：`<本机设计稿目录>/墨玉阅读-浮玉-UI重构模拟_Liquid-Glass.html`（已评审+修过的模拟稿）
> 当前代码：1.0.12（commit 0c92c4b，另有未提交的 SourceManagerDialog 滚动修复/清空书源改动）
> 目标：把「浮玉」Liquid Glass 主界面搬进真实插件，所有现有功能不回归。

## 0. 范围

**做（主窗口 `src/main/**`）**
1. 设计 tokens：玻璃材质 / 弹簧 / 卡片阴影 / 暗色主题变量。
2. App 外壳：左侧玻璃 rail（品牌 / 书架 / 统计 / 书源 / 深浅外观 / 设置）+ 顶部玻璃 topbar（标题 + 副标题 + 搜索 + 导入）+ 内容滚动区。
3. 书架视图（Bookshelf）：玻璃工具行保留全部分类/更新/排序/视图/更多菜单；新增 hero「继续阅读」卡；新增「有更新」横向卡片行；书架头部与网格样式。
4. 书卡（BookCard）视觉刷新（尽量仅 CSS + 最少模板改动，保留全部类名/交互/测试钩子）。
5. 统计视图、书源视图：把现有 StatsDialog / SourceManagerDialog 以 `embedded` 方式嵌入主窗口视口（不新写一套业务逻辑）。
6. 阅读设置（ReaderSettingsDialog）改为右侧玻璃 inspector 面板（仅 CSS 改造）。
7. 测试适配 + 新增浮玉回归断言；全量门禁；版本 1.4.0；构建；提交推送。

**不做/保持**
- 阅读器独立窗口（`src/reader/**`、ReaderApp.vue）本次不改（另一个窗口，后续版本再改）。
- preload / node / 书源引擎业务逻辑不动（避免影响 928+ 审核整改逻辑）。
- 其他弹窗（在线搜书、每日推荐、备份、全局搜索、章节、换源、Legado、摸鱼、新章速览、帮助）仅随 tokens 自动受益，不重构。
- 不引入新 npm 依赖（不加框架、不加动画库）。

## 1. 设计规则（来自已评审模拟稿）

- 玻璃只用于导航层：rail、topbar、工具行（玻璃小浮面）、嵌入视图外框、设置面板。
- 内容卡片 / 列表项 / 表单为实体面（`--bg-surface`）。
- 一屏一个主色：松玉绿只给主操作、hero、激活态；其余靠明暗与留白。
- 圆角档位：`--r-lg 22 / --r-md 14 / --r-sm 9 / --r-full`，同心（内 = 外 − padding）。
- 动效：弹簧 `--spring: cubic-bezier(.22,1.28,.36,1)`；同时尊重 `prefers-reduced-motion` / `html.reduce`。
- 暗色：`html[data-theme="dark"]` 下覆盖语义 tokens（沿用模拟稿的 dark 值）。

## 2. 文件与职责（写作用域互斥）

| 工作流 | 负责人 | 文件（只允许改这些） |
|---|---|---|
| W1 外壳 | 子代理 shell-agent | `src/main/tokens.css`, `src/main/theme.css`, `src/main/App.vue`, `src/main/components/Header.vue` |
| W2 书架 | 子代理 shelf-agent | `src/main/components/Bookshelf.vue`, `src/main/components/BookCard.vue` |
| W3 嵌入视图/设置 | 子代理 views-agent | `src/main/components/dialogs/StatsDialog.vue`, `SourceManagerDialog.vue`, `ReaderSettingsDialog.vue` |
| W4 测试 | 子代理 test-agent（实施 B 完成后） | `test/**`（仅更新布局源码断言 + 新增 `test/fuyuRedesign.test.ts`） |
| W5 复审 | 子代理 reviewer-agent（实施完成后） | 只读 + 写 `docs/FUYU-1.4.0-REVIEW.md` |
| W0 集成/发布 | lead | `package.json`, `plugin.json`, `docs/**`, git 操作、截图核对 |

## 3. 接口契约（子代理必须按此对接）

### 3.1 App.vue 状态
```ts
type MainView = 'shelf' | 'stats' | 'sources'
const view = ref<MainView>('shelf')
const theme = ref<'light' | 'dark'>(...读 ui/theme，默认 light)
```
- 切主题：`document.documentElement.dataset.theme = theme.value`；`ui/theme` 写入 `window.utools.dbStorage`（读写都 try/catch；非 uTools 环境不崩）。
- `view==='shelf'`：`<Bookshelf v-if="books.length" ...>`；无书时 `<EmptyState>`（保持现有行为）。
- `view==='stats'`：`<StatsDialog embedded @close="view = 'shelf'" />`。
- `view==='sources'`：`<SourceManagerDialog embedded @close="view = 'shelf'" />`。
- Bookshelf 的 `@stats` → `view = 'stats'`；`@sources` → `view = 'sources'`；`openSourcesFromSearch()` 的 `sourceManagerOpen` 改 `view='sources'`；删除 App 里旧的 `statsOpen` / `sourceManagerOpen` 弹窗用法（`SourceManagerDialog` 仅作为 embedded 视图挂载）。
- `@settings` → 仍打开 `ReaderSettingsDialog`（模态，改为右侧面板）。
- 保留：`shelfQuery`、`v-model:query="shelfQuery"`、`@close-reader="onCloseReader"`、`closeReader()`、preload/runtime 诊断条、所有其它弹窗与处理函数、`defineExpose({ reload })`。
- **搜索与导入上移到 topbar**：App 的搜索输入 `v-model="shelfQuery"`，`@keydown.enter.prevent="openGlobalSearch(shelfQuery)"`（或等价）；`Ctrl/Cmd+K` 聚焦搜索（全局 keydown，保留 Bookshelf 里旧的 Ctrl+K 监听不冲突或移除）。`ImportButton @imported="reload"` 放在 topbar 右侧。
- Rail 导航按钮：`data-view="shelf|stats|sources"`，含可访问名称（书架 / 统计 / 书源）；激活态胶囊 `.rail-pill` 可简化为 active 类样式。
- Rail 底部：主题切换按钮（aria-label 深浅外观）+ 设置按钮（打开 ReaderSettingsDialog）。
- 品牌区：继续使用 `Header.vue`（保留 `app-header` / `brand` / `brand-name` / `brand-tag` 与 mask 逻辑），CSS 改成 rail 顶部品牌块（图标 + 墨玉 + 小字），不出现搜索框/i-more。

### 3.2 Bookshelf.vue
- **props/emits 不变**：`defineProps<{ books: Book[]; query?: string }>()`，现有 18 个 emit 全部保留（`emit('sources')`、`emit('stats')`、`emit('settings')`、`emit('backup')`、`emit('global-search', q)`、`emit('close-reader')` 等）。`emit('update:query', …)` 仍可保留（不再有本地搜索框也可以留着）。
- 保留全部：分类菜单（`cat-menu`，`grid-template-columns: repeat(3, 1fr)`）、`有更新` 筛选、排序菜单（`i-sort`）、视图切换（`view-switch`、`列表视图`/`网格视图`、`viewMode`、`'is-list'`）、更多菜单（`emit('sources')`/`emit('legado')`/`emit('stats')`/`emit('settings')`/`emit('backup')`/`emit('global-search'`/`emit('mask')`/`emit('close-reader')`、`关闭阅读器`、`导出书单`、`清理缓存`、`帮助与反馈`、`数据备份与恢复`、`每行本数` 4–8 滑块、`menu-setting`、`ms-scale`、`type="range"` min/max/step、`@input="onColumnsInput"`）、`清空搜索`/`没有找到匹配的书`/`去在线搜书找找` 空态、无更新筛选状态、`显示 <b>{{ sortedBooks.length }}</b> / <b>{{ books.length }}</b> 本`（shelfSearch 测试断言，保留）。
- 删除：Bookshelf 内的搜索输入框、查找按钮、ImportButton（已上移 topbar）——相关 `searchInput` ref/Ctrl+K 可删或保留无害。
- 新增：
  - **hero 继续阅读**：选 `continueBook`（`lastReadAt` 最大的书；没有则第一本）。显示小封面、`继续阅读` eyrow、书名（衬线大字）、`author · kind · 已读 N%`、进度环（SVG `--p`）、`继续阅读` 按钮（`emit('open', continueBook)`）。只有当有书时显示。
  - **更新行**：`updatedCount > 0` 时渲染 `有更新 {{ updatedCount }} 本` + `查看全部`（设 `updateOnly=true`）+ 横向滚动小卡（`updatedBooks` 前若干，`+N 章`、`看新章` → `emit('open', b)`）。更新卡片要有 `up-card` 之类的类名（测试用）。
  - 书架头部保留 `我的书架` 与显示计数；右侧放 `最近阅读`（点击切 sortMode）或排序入口均可。
- 工具行保留 `class="tool-panel"`、`class="toolbar-line"`（homeRedesign 断言；改样式为玻璃小浮面）。搜索相关断言由测试代理更新。
- 样式：移除旧白卡样式，改玻璃 `backdrop-filter`；hero 深松玉渐变（`#0f7261→#0b5449→#093f3a` + 光晕）；内容区左右 padding 18px、间距 4/8 倍数。

### 3.3 BookCard.vue
- 基本只改 `<style>` + 必要模板细节（可加 hover 覆盖层，但保留全部现有类/行为）。
- 必须保留：`list-progress`、`list-last`、`row-actions`、`row-action`、`row-more`、`最近阅读`、`继续阅读`、`bookChapterLabel`、`relativeReadLabel`、`is-list`（父级传的 view）等。
- 视觉：封面圆角 12px、悬停上浮 3px + 阴影、hover 出现「继续阅读 / ⋯」覆盖条（如果已有 hover 操作行则复用）、书名/进度/章节元信息排版对齐模拟稿。

### 3.4 StatsDialog.vue / SourceManagerDialog.vue
- 新增 `defineProps<{ embedded?: boolean }>()`（保留 `emit('close')`）。**不得改动任何业务逻辑/数据计算**。
- 模板根：`<div class="mask" :class="{ embedded }">`；section `:aria-modal="embedded ? undefined : 'true'"`。
- CSS：`.mask.embedded { position: static; inset: auto; padding: 0; background: transparent; display: block; }`；`.mask.embedded .dialog { width: 100%; max-height: none; background: var(--glass-2); backdrop-filter: ...; border: 1px solid var(--glass-border); border-radius: var(--r-lg); box-shadow: var(--shadow-glass); }`。
- 保留现有全部功能与文案（统计：今日/连续/本周/7 天柱状/目标环/排行榜；书源：添加、Legado、测速、搜索、清空书源二次确认、脚本确认滚动等）。
- 不改统计/书源逻辑，仅外壳与样式。

### 3.5 ReaderSettingsDialog.vue
- 只改 `<style>`：`.mask` 改右侧对齐（`justify-content: flex-end; align-items: stretch; padding: 12px;`），`.dialog` 改为右侧玻璃面板（宽 `min(400px, 100%)`、满高、`--glass-2` + backdrop blur + `--glass-border`），内部保持滚动。模板/逻辑不动。

### 3.6 tokens.css
- 新增（不改名现有）：
```css
--glass: rgba(252,251,248,.60);
--glass-2: rgba(252,251,248,.78);
--glass-border: rgba(255,255,255,.72);
--shadow-glass: 0 18px 44px -22px rgba(28,26,21,.42), 0 2px 6px rgba(28,26,21,.05);
--shadow-card: 0 1px 2px rgba(28,26,21,.05), 0 12px 26px -18px rgba(28,26,21,.3);
--spring: cubic-bezier(.22,1.28,.36,1);
--spring-soft: cubic-bezier(.22,1,.36,1);
```
- 新增 `html[data-theme="dark"]` 覆盖：`--bg-app:#131210; --bg-surface:#1e1c18; --bg-inset:#23211c; ... --text-1..4`、`--paper-*`、`--border-*`、glass 系列、`--brand-ink:#9fe6d2; --jade-50:#12261f; --jade-100:#173a30; --accent:#4cb39b;` 等（按模拟稿）。`--brand` 保持 `#0F7B68` 或按 dark 调整。
- 不能破坏既有 900+ 测试（tokens.css 无单测依赖具体值，但保持变量名）。

### 3.7 theme.css
- body 背景光晕（`radial-gradient` 松玉/暖宣）适配浅/深色；`.glass` 工具类可选。

## 4. 测试策略

1. **行为/逻辑测试全部保持通过**（storage、importer、reader、search、stats 计算等）。不得改逻辑来迁就测试。
2. 源码断言测试中与旧版式耦合的，由 test-agent 更新为新结构（例如搜索框在 App topbar、工具行保留其余控件）。必须逐条检查，只改位置/类名断言，不删功能覆盖。
3. 新增 `test/fuyuRedesign.test.ts`：断言 rail 三视图切换、embedded props、玻璃 tokens、topbar 搜索/导入、hero/更新行存在。
4. 门禁：`npx tsc --noEmit`、`npx vitest run`（全部）、`node scripts/build.mjs`、`node scripts/smoke-file-protocol.mjs`。
5. 视觉核对：headless Edge 截图 `dist/index.html`（必要时注入 utools mock）对比模拟稿，至少截主页、统计视图、书源视图、设置面板；发现明显错位/对比度问题回修。

## 5. 协作与监工

- 计划审查：plan-reviewer 先审计划（找遗漏/冲突/风险），lead 按意见修订计划再实施。
- 实施并行：shell-agent（W1）先落 tokens/App 契约，shelf-agent（W2）与 views-agent（W3）并行；三者文件互斥。
- 交叉监工：每个实施子代理结束前必须自查 `tsc` + 相关测试；test-agent 复核所有变更并修布局测试；reviewer-agent 独立读 diff + 截图挑问题（UI 保真、无障碍、性能、禁止项：不得引入 `eval/new Function/远程脚本`、不得让 preload 暴露新能力、不得改书源/审核逻辑），问题单由 lead 派回对应 agent 修。
- 完成后：lead 汇总，bump 1.4.0，构建，commit，REST 推 GitHub main（沿用 `%TEMP%\apipush.cjs`，本地 commit 区间映射）。

## 6. 风险与应对

| 风险 | 应对 |
|---|---|
| 源码断言测试大面积失败 | test-agent 统一处理；只改版式断言，保留行为断言 |
| App/Bookshelf 接口不一致 | 契约在本文件第 3 节写死；shell 与 shelf agent 都以本节为准 |
| 嵌入视图样式异常/滚动问题 | `embedded` 只改壳 CSS；截图验证 stats/sources；滚动交给外层 `.content` |
| 暗色主题对比度 | dark tokens 按模拟稿；截图各视图检查；不足则补 `--text-*`/surface 对比 |
| 大文件改动破坏功能 | 每步跑全量 vitest；不碰逻辑；reviewer diff 审查 |
| uTools 实机未验证 | 1.4.0 交付时注明已在 headless/模拟环境验证，需用户在 uTools 实机复核（或由用户允许后实测） |

## 7. 交付物

- 代码：上述文件改动 + 版本 1.4.0；dist 重建。
- 文档：本计划、计划审查记录、复审报告、截图（docs/fuyu-1.4.0-*.png）。
- git：commit（含本次全部改动），推送 GitHub main（REST API），汇报远程 sha。

---

# 8. 计划审查后修订（v2，强制增补）

> 依据：`docs/FUYU-1.4.0-PLAN-REVIEW.md`（M1–M9 / S1–S11）。本节优先于上文冲突处。
> 权威参考稿（唯一）：`<本机设计稿目录>/墨玉阅读-浮玉-UI重构模拟_Liquid-Glass.html`（91,900 B，标题「墨玉阅读 3.0「浮玉」· UI 重构模拟」）。仓库里 `docs/ui-redesign-mockup-liquid-glass.html` 不是评审稿，Step 0 删除。

## 8.1 M1 App.vue 引用点（全部必改）
- 删除 `sourceManagerOpen`、`statsOpen` 两个 ref（App.vue:39/45 附近）。
- `openSourcesFromSearch()`：`onlineSearchOpen.value = false; view.value = 'sources'`。
- 模板 `@sources` → `view = 'sources'`；`@stats` → `view = 'stats'`。
- 每日推荐弹窗的 `@open-sources`（App.vue:248 一行的内联表达式）→ `dailyRecommendOpen = false; view = 'sources'`（**否则 tsc 报未定义**）。
- 模板里 `<SourceManagerDialog v-if="sourceManagerOpen">`、`<StatsDialog v-if="statsOpen">` 删除；改为 `view` 视图挂载：
  ```html
  <div class="content" ref="contentEl">
    <div class="view-shelf" v-show="view === 'shelf'">
      <Bookshelf v-if="books.length" ... />
      <EmptyState v-else ... />
    </div>
    <div class="view-embed" v-show="view === 'stats'"><StatsDialog embedded @close="view = 'shelf'" /></div>
    <div class="view-embed" v-show="view === 'sources'"><SourceManagerDialog embedded @close="view = 'shelf'" /></div>
  </div>
  ```
- 三处进入书源（在线搜书里「书源管理」、每日推荐里「书源管理」、更多菜单/rail）最终都要落到 `view='sources'`（W4 断言 + 截图脚本走通）。
- App 的 `onBackupImported()` 恢复后要重读 `ui/theme` 并应用 `document.documentElement.dataset.theme`（S8）。
- Bookshelf 的 `@close-reader="onCloseReader"`、`closeReader()`、`offBooksUpdated = onBooksUpdated(reload)`、诊断条、`defineExpose({ reload })` 原样保留。

## 8.2 M2 书架状态保留（硬性）
- 书架视图**必须用 `v-show` 外层包裹**（Bookshelf 不因切视图而卸载）；严禁 `<Bookshelf v-if="view === 'shelf'">`。
- `StatsDialog` / `SourceManagerDialog` 也用 `v-show` 包裹（挂载一次），embedded 模式下 Esc 不关闭（S7：embedded 时不绑定 Esc 关闭或仅当事件目标为 body 且无输入焦点时）。

## 8.3 M3 不可删除清单（W2 逐项保留 + W1 保留 App 绑定）
1. 搜索过滤 + 清空：搜索框在 App topbar（`aria-label="搜索书架"`、placeholder="搜索书名、作者或分类"、`@keydown.enter.prevent` → `openGlobalSearch(shelfQuery)`、Esc/× 清空；Ctrl+K 聚焦），App 保持 `v-model:query="shelfQuery"` + `shelfQuery` 状态；Bookshelf 继续用 `props.query` → `filterBooksByQuery`。
2. 导入：`ImportButton` 放在 topbar（`@imported="reload"`，class 含 `import-btn`）。
3. 在线搜书（地球按钮 `emit('online-search')`、`class="action-row"`）留在 Bookshelf 工具行。
4. 分类筛选 `cat-menu`（`grid-template-columns: repeat(3, 1fr)`）。
5. 有更新筛选 `upd-filter`（`有更新 ({{ updatedCount }})`）。
6. 排序菜单（`i-sort`）。
7. 多选模式 + `.selbar`（全选/清空/批量分类/批量删除/批量导出 TXT）+ 批量分类小弹窗。
8. 视图切换 `view-switch`（`列表视图`/`网格视图`、`viewMode`、`:view="viewMode"`、`'is-list'`）。
9. 「今日 N′」`.today`（`todayMinutes` / `getStats()`）。
10. 关闭阅读器按钮。
11. 更多菜单 12 项全部保留（sources/legado/stats/settings/backup/global-search/mask/close-reader/导出书单/清理缓存/帮助与反馈/数据备份与恢复 + 每行本数 4–8 滑块 `menu-setting`/`ms-scale`/`@input="onColumnsInput"`/`type="range"` min4 max8 step1）。
12. 每日推荐按钮 `.head-daily`（`每日推荐`、`i-sparkle`、`@click="emit('daily-recommend')"`）**保留在书架头部「我的书架」附近，不能放 hero**。
13. 启动更新条 `update-notice`（`本书有更新`）与 `topUpdatedBook` / `showUpdateNotice` 源码保留；**视觉去重**：新「有更新」行可见时不同时显示 `update-notice`（条件写成 `v-if="showUpdateNotice && !updatedCount"` 或等价），`topUpdatedBook` 计算保留。
14. 书架标题与计数原文 `显示 <b>{{ sortedBooks.length }}</b> / <b>{{ books.length }}</b> 本`。
15. 三种空态（无匹配/无更新/分类空）及 `es-ico`/`empty-actions` 文案全保留。
16. 帮助与反馈小弹窗、忽略文件名单设置小弹窗原样保留。
17. `<BookCard>` 主网格保留 `@toggle-select="toggleSelect($event.id)"` 绑定与所有既有字段/类；hero / 更新小卡**不要复用 `<BookCard>`**（用独立轻量结构 `hero`、`up-card` 类名）。
18. `.shelf { ... overflow: hidden; }` 与 `.list-scroll`（`overflow-y: auto`）保留（readerTypography 测试依赖）。
19. Bookshelf 删掉本地搜索输入、ImportButton、旧 Ctrl+K 监听与 `searchInput` 死代码（避免双监听）；`emit('update:query', …)` 类型保留（测试断言），`onQueryInput/onSearchEnter` 可删。

## 8.4 hero / 更新行细节（S1–S6）
- `continueBook`：`bookLastReadAt(book)` 取最大；全为 0 时取第一本；进度用 `getBookProgress(book).percent`；标题为 `继续阅读`，若无阅读记录（lastReadAt 全 0）按钮文案改「开始阅读」，副标题可省略 `已读 0%`。
- hero 结构：`.hero`（深松玉渐变 + 光晕）、`.hero-cover`（小封面，独立简单块）、eyebrow `继续阅读 · 第 N 章`（有 `chapterProgress`/进度才显示）、书名、`author · kind · 已读 N%`、进度环 SVG、`.hero-go` 按钮（`emit('open', continueBook)`）。
- 更新行：`updatedCount > 0` 显示 `<section class="updates-row">`，头 `有更新 {{ updatedCount }} 本` + `查看全部`（点击 `updateOnly = true`）；横向滚动 `.up-row` 小卡 `.up-card`（封面小块 + 书名 + `+N 章` + `看新章` 按钮 `emit('open', b)`）；最多取 `updatedBooks` 前 12 本。
- 更新行与 `update-notice` 去重见 8.3-13。
- 每日推荐保持在 `.head-daily`。

## 8.5 M4 ReaderSettingsDialog（只改 `<style>`，但需覆盖内部规则）
- `.mask { justify-content: flex-end; align-items: stretch; padding: 10px; background: transparent; pointer-events: none; }`，`.dialog { pointer-events: auto; width: min(420px, 100%); height: 100%; max-height: none; background: var(--glass-2); backdrop-filter: blur(26px) saturate(180%); -webkit-backdrop-filter: ...; border: 1px solid var(--glass-border); border-radius: var(--r-fuyu-xl, 28px); box-shadow: var(--shadow-glass); }`。
- 内部必须覆盖：`.appearance { grid-template-columns: minmax(0,1fr); gap: 14px; }`、`.preview-col { position: static; }`、`.form-grid, .shortcut-grid { grid-template-columns: minmax(0,1fr); }`、`.field { grid-template-columns: 84px minmax(0,1fr); }`、`.tabs { flex-wrap: nowrap; overflow-x: auto; }`、`.foot { flex-wrap: wrap; }`。
- **保留** `.body { padding: 18px 24px 68px; ... scroll-padding-bottom }` 文本（designReviewRound2 逐字断言）；不改模板/逻辑/AI tab 文案。
- 保留窗格玻璃在窄窗 800×600 无横向溢出（截图脚本断言 panel.scrollWidth <= clientWidth）。

## 8.6 M5/M6 tokens 与暗色（W1）
- **不新增第二个 dark 块**：改写 tokens.css 既有 `[data-theme="dark"]`（统一选择器为 `html[data-theme="dark"]` 或保留原写法只用一个），补齐缺少变量：
  - 功能色：`--success-50/600`、`--warn-50/600`、`--danger-50/600`、`--accent-50/500/600`、`--accent-soft`、`--accent-line`、`--info-50/600`
  - 玉色直用：`--jade-400/800/900`、`--jade-50/100`
  - 纸色：`--paper-0/25/50/100/200/300/400`
  - `--hairline`、`--glass`、`--glass-2`、`--glass-border`、`--shadow-glass`、`--shadow-card`、`--ring`、`--glow`、`--brand-*`、`--text-1..4`、`--bg-*`
  - 对比度：暗色下 `--success-600/--warn-600/--danger-600/--accent-500/--accent-600/--text-4` 要提亮（如 danger #ff8a80、warn #f0c36d、success #7fd6a4、accent-600 #ffab8f、text-4 #8f8a7c 级别），并相应把 `-50` 改为深色半透明底；`--on-brand` 类白字配暗色 brand 需保证对比（brand 用较深绿或文字用深色）。
- **既有 token 值不改**：`--r-sm:8/--r-md:12/--r-lg:16/--r-xl:20` 等保持不变（9 个未重构弹窗与 reader 共用）；浮玉新圆角用新名 `--r-fuyu-sm:9px; --r-fuyu-md:14px; --r-fuyu-lg:22px; --r-fuyu-xl:28px;`（W2/W3 用这些或 `--r-*` 原值）。
- 新增玻璃/弹簧 tokens（见 3.6）+ `@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))` 的不透明兜底（`.glass`、`.tool-panel`、`.topbar`、`.rail`、embedded `.dialog`、settings `.dialog` 给近似实色背景）。
- 硬编码色归属：W1 `ImportButton.vue`（`.import-error` 色改 token/暗色可用；样式上移后需在 App 样式里写 `.import-btn` 视觉，不依赖 Bookshelf `:deep`）；W2 `Bookshelf.vue` 滑块拇指 `#fff`、`BookCard.vue` hover-more/选中勾；W3 `StatsDialog.vue` `.rank-no.top` 白字配暗色 brand、`SourceManagerDialog.vue` `.btn.danger:hover`。
- 图标：App.vue 内联 `<svg>` 画太阳/月亮（不动 sprite、不增 49 个 symbol 的测试）。
- 归属补充：W1 可改 `ImportButton.vue`（仅样式与错误色）、`EmptyState.vue`（仅外层留白）、`main.ts`（仅主题首帧 dataset.theme 初始化）；W2 不再写 `:deep(.import-btn)`。
- W1 **先落 tokens.css + theme.css**（先交付这两个文件）再继续 App/Header；并尽快向 lead 汇报以便通知 W2/W3。

## 8.7 M7 发布（lead）
1. Step 0：`SourceManagerDialog.vue` 现有未提交改动单独 commit（`fix: 书源管理弹窗整体可滚动 + 脚本确认按钮固定 + 新增清空书源`）；删除 `docs/_*.png` 草稿与旧稿 `docs/ui-redesign-mockup-liquid-glass.html`（或移出仓库）；`docs/ui-redesign-mockup-liquid-glass.html` 不属于参考稿。
2. 发布时新写 push 脚本 `%TEMP%\apipush-1.4.0.cjs`（不原地改旧脚本）：基线 `0c92c4b`（Step 0 后为新的 base commit）、终点为 1.4.0 commit；**用 `git show <commit>:<path>` 从 git 对象读内容**（不读工作区）；`git diff --no-renames --name-status base head`；message 用 1.4.0 真实文案；`parents:[remote main sha]`，`base_tree` 用远端当前 tree；推送前用 API 读远端 main sha 与 tree 校验与本地 base tree 一致（不符就停下报告）；推送后校验远端 tree == `git rev-parse HEAD^{tree}`（或逐 blob 对比）并回报。
3. 需 `GH_TOKEN_X`（`gh auth token`）与 `GH_IPX`（`Resolve-DnsName api.github.com -Server 8.8.8.8 -Type A`）；token 只放环境变量。
4. dist 不入库（.gitignore 已忽略），不要推 dist。
5. `git add` 显式清单（src/main/**、test/fuyuRedesign.test.ts、docs/FUYU-1.4.0-*、docs/fuyu-1.4.0-*.png、package.json、plugin.json 等），不要 `git add -A` 误带草稿。

## 8.8 M8 验收门禁与截图（lead）
- **保留 `<div class="sr-only">墨玉</div>` 为 App 模板第一个节点**（smoke 正则依赖）；build 后必跑 smoke。
- 截图脚本：新写 `scripts/capture-fuyu.mjs`（不改旧 `capture-ui-screens.mjs`，留作回归对照）。沿用其 CDP 基建（headless Edge + mock 注入 + fixture 75 本书/4 本更新/3 本有 lastReadAt）。
- 选择器约定（实现方保留）：topbar 搜索 `aria-label="搜索书架"` + placeholder；`更多设置` 既有 aria-label；分类 `title="按分类筛选"`；排序 `aria-label="排序方式"`；多选 `aria-label="多选模式"`；`aria-label="列表视图"`/`网格视图`；嵌入统计 `role="dialog"` + `aria-label="阅读统计"`；嵌入书源 `aria-label="书源管理"`。
- 场景（≥12 张，命名 `docs/fuyu-1.4.0-<scene>-<light|dark>.png` 或 `docs/fuyu-1.4.0-shots/`）：书架浅/深、统计浅/深、书源浅/深、设置面板 5 个 tab（1280×900 + 800×600 各一遍）、搜索过滤态、搜索空态、有更新筛选态、多选态、更多菜单、书源添加面板+清空确认、空书架（seed empty）。
- 断言：无 `#preload-diag`、无 console.error / Runtime.exceptionThrown、`document.documentElement.scrollWidth <= innerWidth`、`.content.scrollWidth <= .content.clientWidth`。
- 行为 CDP 断言：列表视图 → 统计 → 回书架仍 `.grid.is-list`；分类/排序/多选保留；三处书源入口（在线搜书内书源管理、每日推荐内书源管理、更多菜单/rail）最终进入书源视图。
- 截图验证 glass：`--disable-gpu` 与 `--enable-gpu --use-angle=swiftshader` 各截一次对比；`@supports` 兜底保证无 backdrop-filter 时也不透明可见。
- 最终门禁：tsc 0、vitest 全绿、build ok、smoke ok、截图脚本 exit 0 且 >8KB、无 preload-diag、`git diff --name-only base..HEAD` 不含 `src/reader/**`、`node/**`、`preload*`、无新增 `eval(`/`new Function`/远程脚本。

## 8.9 M9 协作时序（修订）
1. Step 0（lead）：单独 commit 既有 SourceManagerDialog 改动；清理草稿；确认 GH env；建立问题单表。
2. Step 1：W1 先落 tokens.css + theme.css 并汇报；W2/W3 可立即读契约开工；W4 并行起草 `test/fuyuRedesign.test.ts` 与迁移对照表（**先不改旧断言**）。
3. Step 2：W1 完成 App/Header/ImportButton/EmptyState/main.ts；W2 完成 Bookshelf/BookCard；W3 完成三弹窗。**实施者不得修改 `test/**`**；自查 = `npx tsc --noEmit` + `npx vitest run`（只报非版式用例结果 + 列出自己造成的预期红项 文件:行）。
4. Step 3（lead）：核对 `git diff --stat` 只落在各自白名单文件；`node scripts/build.mjs` + `smoke` 冒烟。
5. Step 4（W4）：迁移旧断言 + 完成新测试，全量 vitest 绿。
6. Step 5（lead）：重建 dist、跑 `capture-fuyu.mjs` 截图、核对；问题派回责任人修，W4/lead 复跑。
7. Step 6（W5 复审）：入口条件 = tsc 0 + vitest 全绿 + build + smoke ok + 截图 exit 0。W5 只读 + 写 `docs/FUYU-1.4.0-REVIEW.md`（问题单：编号/严重级/文件:行/责任人/状态），不改代码；lead 派回修复并让 W5 复核关闭。
8. Step 7（lead）：bump 1.4.0、重建、全门禁、commit、新 push 脚本推 main、校验远端 tree、汇报。

## 8.10 已知偏差清单（验收按此对，不按像素）
- topbar 搜索是「书架过滤输入 + 回车跨书全文搜索」，不是模拟稿的命令面板；无 ⌘K 命令面板。
- 视图切换（网格/列表）与「更多」留在工具行而不是 topbar（保留既有 aria 与测试钩子）；topbar 仅标题/副标题 + 搜索 + 导入。
- 不做 hero 摘录（`hero-ex`）与章节 eyebrow 细节（有进度环）。
- 统计：沿用现有 StatsDialog 内容（今日/连续/本周/7天柱状/目标环/排行榜），不新增模拟稿的环比/最长纪录/目标编辑。
- 书源：沿用 SourceManagerDialog（表格 + 启用开关样式沿用），不做模拟稿的延迟条/换源规则卡；添加面板/清空确认/脚本确认保留。
- 不做模拟稿的悬浮阅读器窗口（真实阅读器是独立窗口，未改）与入场编排动画。
- 设置面板是「右侧玻璃抽屉」，`.mask` 透明可点穿（rail 仍可点）；保留原遮罩若影响实现可接受带压暗（截图按实际）。
- 深色按 tokens 改写后的效果验收；窄窗（800×600）rail 可缩为图标模式（W1 决定）。

## 8.11 S 项采纳摘要
- S1 hero 用 `bookLastReadAt`、全 0 显示「开始阅读」；S2 不复用 BookCard；S3 新卡按钮叫「看新章」→ `emit('open', b)`；S4 标题/副标题按视图给确定文案（书架 `books.length`/`updatedCount`，书源 `getSources().length`，统计静态）；S5 非书架视图隐藏搜索框（`v-show="view==='shelf'"`；Ctrl+K 先切回 shelf 再聚焦）；S6 更新条去重同 8.3-13；S7 embedded 禁 Esc；S8 主题持久化 + 备份恢复重放 + aria-pressed；S9 只尊重 `prefers-reduced-motion`（不加 html.reduce）；S10 见 8.10；S11 新测试断言清单见审查报告 4.2/S11。

---

# 9. 实施与复审记录（收尾）

## 9.1 复审问题关闭情况（详见 docs/FUYU-1.4.0-REVIEW.md）
- **R1**（暗色书卡更新徽标对比度不足）：已修。BookCard `.update-badge` 改主题无关浅底深字 `#FBEFE4`/`#8A4A1E`（6.03:1），浅/深一致。
- **R2**（每日推荐成功态无书源入口）：已修。DailyRecommendDialog footer 新增「书源管理」按钮 → `emit('open-sources')`；成功/正常空态显示、错误态沿用 `.err` 里的「去书源管理」。App `@open-sources` → `view='sources'`，三处书源入口全部走通。
- **R3**（update-notice 条件永假）：在 `showUpdateNotice` 定义处注释说明：1.4.0 起由「有更新」横向行承接，`showUpdateNotice`/`topUpdatedBook`/`update-notice` 源码标记保留以兼容旧断言。属有意弃用，不改行为。
- **R4**（截图报告过期）：capture-agent 已更新报告为最终版；本轮再重跑一次刷新全部截图与断言。
- **R5**（浅色小字对比度）：已修 Bookshelf `.head-upd`（#9A4424 → 5.87:1）与 `.up-tx em`（#96411F → 6.83:1）；暗色仍走 token（9.29:1）。搜索 placeholder 未改（原生占位符可接受，登记为已知小项）。
- **R6**（ReaderSettingsDialog 尾部重复声明）：低优先，保留（无功能影响，样式覆盖顺序正确），登记为已知小项。
- **R7**（设置抽屉 aria-modal 与可点穿不符）：已修，去掉 `aria-modal`，保留 `role="dialog"` + `aria-label="阅读设置"`。
- **R8**（新测试补强）：已补 4 个新用例（embedded Esc/遮罩守卫、既有圆角 token 值未变、main.ts 主题首帧、dark 单块已在既有用例），fuyuRedesign 33→37 用例。
- **R9/R10**（800×600 hero 英文样例名断行、hover-more blur）：仅 fixture 英文名 / 仅 hover，可接受，不改。

## 9.2 截图发现项 F1–F6 关闭情况
- F1（每日推荐成功态无书源入口）：已按 R2 补「书源管理」按钮并跑通。
- F2（搜索态仍显示 hero/更新行）：已修（Bookshelf 条件加 `&& !hasQuery`；16-search-empty 800×600 空态首屏可见）。
- F3（设置·外观分页 seg 换行）：已修（`.seg` nowrap + 子项 nowrap/尺寸收紧，单行）。
- F4（设置·翻页快捷键标签折行）：已修（`.shortcut-grid .field` 100px + label nowrap）。
- F5（搜索框有值时 × 与 Ctrl K 同时显示）：已修（`Ctrl K` 仅空值时显示）。
- F6（导入按钮白字对比度）：已修（渐变 #0d6e5e→#0a5a4d，对比 6.16:1 / 8.13:1）。

## 9.3 已知偏差增补
- 每日推荐成功态已补「书源管理」footer 按钮（原仅在错误态）；Loading 时不显示该按钮。
- `update-notice` 启动更新条在 1.4.0 视觉上不再显示（由更新行承接），源码标记保留（见 R3）。
- 800×600 窄窗 rail 为 58px 图标模式；设置抽屉宽 420px。
- 截图验证为 headless Edge + fixture mock（非真实 uTools/Electron 窗口）；真机观感待用户在 uTools 复核（版本说明/汇报中如实写明，不写"已实机验证"）。
