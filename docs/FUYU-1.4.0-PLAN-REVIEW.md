# 墨玉阅读 1.4.0「浮玉」UI 改版计划审查报告

> 审查对象：`docs/FUYU-1.4.0-PLAN.md`（137 行）+ 设计基准 `<本机设计稿目录>/墨玉阅读-浮玉-UI重构模拟_Liquid-Glass.html`（91,900 字节 / 1,504 行）
> 代码基线：`main` @ `0c92c4b`（1.0.12），工作区另有未提交的 `src/main/components/dialogs/SourceManagerDialog.vue`（+103/−8：滚动修复 + 清空书源二次确认）
> 审查人：plan-reviewer（本轮仅新增本文件；未改 `src/`、`test/` 与计划文档）
> 审查日期：2026-12-31

## 审查方式与基线证据

- 完整读了计划文档与参考模拟稿（含模拟稿的暗色变量块、rail/topbar/hero/更新行/inspector 结构与交互脚本）。
- 对照读了 `App.vue`、`Bookshelf.vue`、`BookCard.vue`、`Header.vue`、`EmptyState.vue`、`ImportButton.vue`、`StatsDialog.vue`、`SourceManagerDialog.vue`、`ReaderSettingsDialog.vue`、`tokens.css`、`theme.css`、`Icon.vue`/`icon-sprite.ts`、`shelf.ts`、`bookUpdates.ts`、`stats.ts`、`backup.ts`、`scripts/build.mjs`、`scripts/smoke-file-protocol.mjs`、`scripts/capture-ui-screens.mjs`、`scripts/vue-sfc.mjs`。
- 逐条核对 17 个会读取源码的测试文件（见 4.2），并做了 CSS 变量使用/暗色覆盖差集统计、对比度计算、git 远端状态与 `%TEMP%\apipush.cjs` 实际内容核对。
- 基线命令结果（本次实测）：
  - `npx tsc --noEmit` → exit 0
  - `npx vitest run` → **63 files / 930 tests passed**（22.65s）
  - `node scripts/smoke-file-protocol.mjs` → `smoke ok`（注意：当前 `dist/` 是 2026-12-16 的旧构建，只证明 Edge 可用与旧 dist 通过；改完必须重建后再跑）
  - 本机 Edge 存在：`C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`（截图方案可行）

---

## 一、结论：**需修订后通过（有条件通过）**

方向正确、范围克制、文件级互斥基本成立：把模拟稿落到「tokens + App 外壳 + 书架/书卡视觉 + 两个弹窗 embedded + 一个设置面板 CSS」是可在一次迭代内完成的；「不改业务逻辑、不加依赖、阅读器不动」的边界也合理。

但计划目前**不能原样开工**：有 9 处必须先修订/补充（M1–M9），其中 M1 会直接编译失败、M2 会造成明显的状态丢失回归、M4 的「只改两处 CSS」在 400px 面板下会破版、M5 的暗色方案与现有 dark 块冲突且清单不全、M7 的「沿用 apipush.cjs」与脚本实际内容不符（会推错 commit message / 漏文件）。

**放行条件**：把 M1–M9 并入计划（或在派工消息里作为硬性增补），由 lead 复评确认即可开工，无需再走一轮全量计划评审。M1（App 契约）、M3/M6（保留清单与作用域）、M7（发布脚本）建议在派工**之前**改完；M2/M4/M5/M8 最迟在对应子代理开工前写进其任务说明。

做得好的部分（建议保留）：范围明确排除 `src/reader/**` 与 preload/node；「不改统计/书源业务逻辑，只换壳」；契约写到类名/emit 级别；意识到源码断言测试需要单独角色处理；注意到 uTools 实机未验证要如实声明。

---

## 二、必须修改项（M1–M9）

### M1【阻断】App.vue 的 `sourceManagerOpen` 还有一处未纳入契约，删掉会直接编译/运行失败

- 问题：契约 3.1 只说「`openSourcesFromSearch()` 的 `sourceManagerOpen` 改 `view='sources'`」。但 `App.vue` 里还有第二处引用：
  - `src/main/App.vue:248`：`@open-sources="dailyRecommendOpen = false; sourceManagerOpen = true"`（每日推荐弹窗里的「书源管理」入口，内联表达式）。
  - 若按计划「删除 App 里旧的 `statsOpen` / `sourceManagerOpen`」并把 L236 的 `<SourceManagerDialog v-if="sourceManagerOpen">` 改为 embedded 视图，这里会引用一个已删除的 ref → `tsc` 报 `Cannot find name 'sourceManagerOpen'`，或在非严格模板编译下运行时静默失效（点每日推荐里的书源管理无反应）。
- 要求：
  1. 契约里明确列出 App.vue 内全部引用点：L39 `sourceManagerOpen`、L45 `statsOpen`、L56 说明、L138-141 `openSourcesFromSearch()`、L216 `@sources`、L218 `@stats`、L236 `<SourceManagerDialog v-if…>`、L248 `@open-sources`、L257 `<StatsDialog v-if…>`。
  2. L248 改为 `dailyRecommendOpen = false; view = 'sources'`；`openSourcesFromSearch()` 保留 `onlineSearchOpen.value = false` 并设 `view.value = 'sources'`。
  3. 三处进入书源视图的入口都要在 W4 断言或截图脚本里各走一遍：在线搜书内「书源管理」、每日推荐内「书源管理」、更多菜单/rail。

### M2【高频回归】`view` 切换若用 `v-if`，每次去统计/书源再回来都会把书架状态清空

- 证据：`Bookshelf.vue:48-73` 的 `activeTag`、`updateOnly`、`sortMode`、`selectMode`、`viewMode`、`columns` 全是组件内 `ref`（只有 `columns` 落盘 `ui/shelf-columns`）；`.list-scroll` 滚动位置也在 DOM 里。现状下统计/书源是覆盖在书架上的 modal，Bookshelf 始终挂载，状态保留；计划 3.1 写成 `view==='shelf'` 渲染 Bookshelf、`view==='stats'` 渲染 StatsDialog，实施时几乎必然写成 `v-if / v-else-if`。
- 后果：用户把书架切到「列表视图」、选了分类、按阅读历史排序、进了多选、点了「只看有更新」，去统计页看一眼回来 → 全部复位、滚动回顶。这是可感知的回归，且是这次改版新引入的。
- 要求：
  1. 计划写明实现方式：**`v-show` 三个视图并存**（Bookshelf 仍用 `v-if="books.length"` 控制无书空态），或 `<KeepAlive>` 包动态组件，或把上述状态提升到 App/模块级。
  2. 新增验证：在截图脚本里用 CDP 断言一次真实行为——切列表视图 → 点 rail「统计」→ 点 rail「书架」→ `document.querySelector('.grid.is-list')` 仍存在且 `document.querySelector('.view-switch [aria-pressed="true"]')` 仍是列表；再对排序/分类/多选各来一遍（CDP 脚本无需新依赖）。
  3. `test/fuyuRedesign.test.ts` 加静态断言：App 对书架使用 `v-show`（或 `KeepAlive`），不得出现 `<Bookshelf v-if="view === 'shelf'"` 形态。
- 备注：项目没有 jsdom / `@vue/test-utils`（`package.json` devDependencies 里没有，测试全部是 Node 环境 + 源码静态断言 + 纯函数），计划 4.3 的「断言 rail 三视图切换」只能是**源码断言**；真正的交互回归要靠截图脚本的 CDP 断言补，不要写成「vitest 行为测试」。

### M3【必须】「保留清单」不完整，至少 8 个既有入口在计划里没被点名，其中 4 个还有测试锁着

- 逐条核对见 4.1 的入口可达性矩阵。计划 3.2 的保留列表漏了：
  1. **每日推荐**（`Bookshelf.vue:676-684` 的 `.head-daily`）：`test/dailyRecommend.test.ts:539-543` 明确断言 Bookshelf 含 `head-daily`、`每日推荐`、`i-sparkle`、`daily-recommend`，且用例名写着「near 我的书架 (**not the hero**)」。若 W2 按模拟稿重写 `.books-head` 顺手丢掉它，入口与测试同时失守。
  2. **在线搜书**（`Bookshelf.vue:463-465` 地球按钮 + 空态 `:730`）：`test/homeRedesign.test.ts:37` 断言 Bookshelf 含 `在线搜书`；计划只说要删搜索框和 ImportButton，没把地球按钮写进保留清单，W2 很可能把整个 `.action-row` 端走（测试 L35 还断言 `class="action-row"`）。
  3. **多选模式及批量操作**（`:544-554` 工具行按钮、`:662-671` `.selbar` 全选/清空/批量分类/批量删除/批量导出 TXT、`:739-751` 批量分类小弹窗）：计划 3.2 完全未提；这是数据写操作入口，丢了用户没法批量删书/改分类/导出 TXT。
  4. **「今日 N′」展示**（`:565` `.today`）：计划未提去留（`homeRedesign.test.ts:168-173` 只断言源码含 `getStats()` 与 `todayMinutes`，删掉模板仍过测，属"测试看不出来"的静默丢失）。
  5. **启动更新提示条 `update-notice`**（`:646-660`）：`test/bookUpdates.test.ts:101-102` 断言 Bookshelf 含 `update-notice`、`本书有更新`。计划新增的「有更新」横排与它功能重叠，但没说怎么处理 → 很可能两套提示同时出现，或 W2 删旧条导致测试红。
  6. **帮助与反馈小弹窗**（`:753-807`）与 **忽略文件名单小弹窗**（`:809-821`）：计划 3.2 只在更多菜单文案里保留了入口名，没写"这两个 mini dialog 原样保留"；`test/uiPolishReview.test.ts:219-239`、`:113-119` 有断言。
  7. **三种空态文案**（`:721-736`：无匹配/无更新/分类为空）：计划只列了前两种的按钮文案，没提「这个分类下还没有书」。
  8. **今日/分类标题区之外的 `showUpdateNotice`/`topUpdatedBook` 逻辑**（`:125-137`）：`test/newChapterBrief.test.ts:394` 断言 `topUpdatedBook` 仍在 Bookshelf。
- 要求：在 3.2 增加一节「**不可删除清单**」（直接按 4.1 矩阵的行写成验收项），并写明两处冲突决策：
  - `update-notice` 与新增「有更新」行：建议保留 `update-notice` 作为启动提示（可移入 `.list-scroll` 顶部、与更新行相邻），或把新「有更新」行作为它的升级形态但**源码里仍保留 `update-notice`/`本书有更新` 的可测试标记**——无论哪种，计划里要白纸黑字，不能让 W2 自己猜。
  - `每日推荐`：保持在书架头部 `我的书架` 附近（测试要求），rail/topbar 不占用它。

### M4【必须】`ReaderSettingsDialog` 的「仅改 `.mask`/`.dialog` 两处 CSS」在 400px 面板下必然破版

- 证据（`ReaderSettingsDialog.vue` 样式段）：
  - `:713-718` `.appearance { grid-template-columns: minmax(0,1fr) 270px; gap: 22px; }` —— 面板宽 400px 时 `.body` 内容宽仅 `400 − 24×2 = 352px`，右列固定 270 + gap 22 后 **左列只剩 60px**，整个外观页（字号/行距/背景色/字体/预览）会被挤成一团。
  - `:745-755` `.form-grid`、`.shortcut-grid` 均为两列；`:730-736` `.field { grid-template-columns: 96px minmax(0,1fr) }`（96px 标签 + 12 gap 在 352px 里只剩 ~244px 控件，配 `input.num` 92px、色块、键帽组会溢出）；`:954` `.preview-col { position: sticky; top: 0 }` 在单列堆叠后会粘在奇怪位置；`:687-694` `.tabs` 五个 tab（外观/翻页/窗口与隐藏/其他/AI 功能）在 352px 内必然换行，占掉两行高度；`:985-993` `.foot` 为单行 `display:flex` 无 `flex-wrap`，「有未保存的更改 + 按钮」在 352px 下会挤压/溢出。
  - `:711` `.body { padding: 18px 24px 68px; scroll-padding-bottom: 24px }` 被 `test/designReviewRound2.test.ts:178-182` 逐字断言。
- 另外两个计划没说的决策点：
  - **遮罩是否保留**：现 `.mask { background: var(--bg-overlay); z-index:100; inset:0 }` 是铺满窗口的模态遮罩。即使改成右对齐，左边会整体压暗、rail/topbar 被盖住，观感与模拟稿的悬浮 inspector（rail/topbar 仍明亮）不同。是接受「带压暗的右侧抽屉」，还是把 `.mask` 做成 `background: transparent; pointer-events: none` + `.dialog { pointer-events: auto }`（left 区域仍可点 rail）？计划要选一个并写进验收。
  - **宽度档位**：`min(400px, 100%)` 在 `padding:12px` 的 mask 里实际是 `100% − 24px`；窗口 800×600 时面板 400px 含内边距，内容 352px。建议写 `width: min(420px, 100%)` 或减内边距到 18px，并明确「窄窗最小宽度 520px 时不横向溢出」。
- 要求：
  1. 3.5 从「只改 `.mask` / `.dialog`」扩为「只改 `<style>`」并列出必须覆盖的内部规则：`.appearance`（单列）、`.form-grid` / `.shortcut-grid`（单列）、`.field`（标签列收窄或上下排）、`.preview-col`（`position: static`）、`.tabs`（紧凑换行或横向滚动）、`.foot`（`flex-wrap: wrap` 或纵向）、`.head/.body` 内边距（若改 `.body` 的 `padding: 18px 24px 68px`，必须同步改 `designReviewRound2.test.ts:178-182`，否则逐字断言失败）。
  2. 模板/逻辑仍不动（`readerAiUi.test.ts:58-67` 的 AI tab 断言、`designReviewRound2.test.ts:160-198` 的 10 条断言都必须继续通过）。
  3. 截图必须覆盖：外观 / 翻页 / 窗口与隐藏 / 其他 / AI 功能 5 个 tab，在 1280×900 与 800×600 两个窗口尺寸下各截一次，并检查无横向滚动条（脚本里可断言 `panel.scrollWidth <= panel.clientWidth`）。

### M5【必须】暗色主题：方案与现有 dark 块叠加会「串色」，且缺项清单按现有审计远不止计划列的几项

- 现状：`tokens.css:110-143` **已经存在** `[data-theme="dark"]` 块，覆盖 28 个变量（`--bg-app:#111110`、`--bg-surface:#1A1917`、`--brand:#2FB39A`…）。计划 3.6 说「**新增** `html[data-theme="dark"]` 覆盖：`--bg-app:#131210; --bg-surface:#1e1c18; …`」——这会变成两套 dark 值叠加：新块（选择器更具体）只盖它列出的变量，`--bg-raised/--bg-sunken/--bg-inset/--brand*/--shadow-*/--ring/--glow` 仍沿用旧块 → 新旧两套深色混在同一主题里（例如 `--bg-surface:#1e1c18` 配旧 `--bg-raised:#23221F`、新 `--brand-ink:#9fe6d2` 配旧 `--brand:#2FB39A`）。
- 要求 1：**不要新增第二个 dark 块**，直接改写 `tokens.css:110-143` 既有 `[data-theme="dark"]`（选择器保持 `[data-theme="dark"]` 或统一改成 `html[data-theme="dark"]`，全文只留一种写法）。
- 要求 2：补全暗色覆盖清单。按本次对 `src/main/**/*.vue|css` 的 `var(--x)` 使用统计，**被使用但现有 dark 块未覆盖**的非排版类变量如下（全部要在 dark 里给出值）：
  - 功能色：`--success-50`、`--success-600`、`--warn-50`、`--warn-600`、`--danger-50`、`--danger-600`、`--accent-50`、`--accent-500`、`--accent-600`、`--accent-soft`、`--accent-line`
  - 玉色直用：`--jade-400`、`--jade-800`、`--jade-900`（`StatsDialog.vue:427,431` 柱状图直接用；`--jade-800/900` 是墨绿，在深色底上「今天」的柱子几乎不可见）；`--jade-50/100` 计划已列，`--jade-600/700` 只经 `--brand*` 间接使用（`--brand*` 现有 dark 已覆盖，改写即可）
  - 纸色直用：`--paper-0`、`--paper-25`、`--paper-50`、`--paper-100`、`--paper-200`、`--paper-400`（`Bookshelf.vue:892,906,1024`、`BookCard.vue:514`、`ReaderSettingsDialog.vue:964`、`theme.css:97,53` 等；计划只写了「`--paper-*`」没给映射，模拟稿 dark 只给了 0/25/50/100/200/300，缺 400）
  - 其他：`--hairline`（`BookCard.vue:282`）、新增的 `--glass / --glass-2 / --glass-border / --shadow-glass / --shadow-card` 的 dark 值（模拟稿 37-48 行有）
- 要求 3：对比度不能只照抄模拟稿。实测（WCAG 相对亮度）：
  - 现有 `--danger-600:#C03A36` 在 `--bg-surface:#1A1917` 上 **3.26:1**；`--warn-600:#A86C0C` **4.03:1**；`--accent-600:#C8552F` **4.01:1** —— 这些是 11–12px 的 `.err`/`.sr-warn`/`.type-tag`/`upd-filter` 小字，低于 4.5:1。暗色下 `--danger-600 / --warn-600 / --success-600 / --accent-500|600` 必须提亮（或 `-50` 底改深色半透明底配亮字）。
  - 现有 `--text-4:#615E53` 在 `#1A1917` 上仅 **2.71:1**（模拟稿 `#726d5f` 也只有 3.30:1），而 `--text-4` 被大量 10–11px 标签/占位符使用；暗色 `--text-4` 建议 ≥ `#8d8779` 或限定只用于装饰。
  - 硬编码色不受 token 影响，必须落到各文件责任人（见 M6 的作用域调整）：`Bookshelf.vue:1000` 滑块拇指 `border: 2px solid #fff`（在深色底上出现白圈）；`StatsDialog.vue:458` `.rank-no.top { color:#fff }` 配暗色 `--brand:#2FB39A` 只有 **2.61:1**；`ImportButton.vue:106` `.import-error { color:#c62828 }` 在深色 glass 上 **3.03:1**；`BookCard.vue:467` `.hover-more:hover rgba(28,26,21,.82)`、`:486` 选中勾 `#fff`；`SourceManagerDialog.vue:535` `.btn.danger:hover rgba(179,38,30,.06)`。计划里「其余靠 tokens 自动受益」不成立，这几处必须点名。
- 要求 4：`--brand` 在 :root 保持 `#0F7B68` 不动（`src/reader/main.ts:3` 引入了同一份 `tokens.css`，`reader.css` 用到了 `--brand / --font-sans / --font-serif`；「阅读器本次不改」的前提是别动这些既有值）。

### M6【必须】既有 token 值不能顺手改；另有 5 个文件/目录没有归属

- **圆角值冲突**：计划 1 节写「圆角档位：`--r-lg 22 / --r-md 14 / --r-sm 9`」，而 `tokens.css:82` 当前是 `--r-sm:8; --r-md:12; --r-lg:16; --r-xl:20`（另有 `--r-xs:6`、`--r-2xl:26`）。把 `--r-lg` 16→22、`--r-md` 12→14 是**全局改动**：`ChapterListDialog(4 处)`、`DailyRecommendDialog(3)`、`OnlineSearchDialog(2)`、`BackupDialog(2)`、`GlobalSearchDialog`、`NewChapterBriefDialog`、`LegadoDialog`、`MaskDialog`、`SourceSwitchDialog`、`EmptyState`、`theme.css .btn` 全部会跟着变，而这些弹窗**不在本次重构与截图范围内**。同时 `reader/main.ts` 复用同一份 `tokens.css`。
- 要求：二选一并在计划里写明——
  - A（推荐）：**只增不改**既有变量值，浮玉圆角用新名（如 `--r-fuyu-lg:22px` / `--r-fuyu-md:14px` / `--r-fuyu-sm:9px`，或 W1/W2/W3 在各自文件里直接用像素值），既有 `--r-*` 保持原值；
  - B：确实要改档位 → 把 9 个未重构弹窗 + 空态 + `theme.css .btn` 纳入截图回归清单（明/暗），并在计划里承认这是全局视觉变更、不属于「其余弹窗自动受益」。
- **没有 owner 的文件**：
  1. `src/main/components/ImportButton.vue`：导入按钮上移 topbar 后，原来写在 `Bookshelf.vue:930-936` 的 `:deep(.import-btn)` 样式（36×36、透明底、hover 玉色）不再生效，按钮会退化成浏览器默认按钮；`.import-wrap` 是 `inline-flex`，`.import-error` `max-width:520px` 会直接在 topbar 里撑开/挤走搜索框（`ImportButton.vue:89-96, 104-112`）。必须指定 owner（建议 W1，仅允许改样式与错误色，不改逻辑；`importError.test.ts:26-50` 的字符串照留），或在 App.vue 里写 `:deep(.import-btn)` + 给错误提示加 `position:absolute` 浮层。两个文件都能碰的方案要写清"只谁改"。
  2. `src/shared/icon-sprite.ts` + 图标：图标表只有 48 个 `i-*` + `logo-fish`（共 49，`test/iconSystem.test.ts:20-28` 断言**恰好 49 个唯一 symbol**，且扫描 `src/main/components/**/*.vue` 不得出现 `lucide-vue-next`）。rail 的「深浅外观」按钮需要太阳/月亮图标，但表里**没有** `i-sun` / `i-moon`（可用语义相近的只有 `i-sparkle / i-eye / i-eyeoff / i-gear / i-sliders / i-chart / i-db / i-book`）。计划没写怎么办。要求：在计划里定死方案——推荐 **App.vue 内联 `<svg>` 画太阳/月亮**（App.vue 在 `src/main/` 不在 `components/` 扫描范围，也不动 sprite 与 iconSystem 测试）；若坚持加到 sprite，必须同时把 `src/shared/icon-sprite.ts` 授权给 W1 并让 W4 把 `iconSystem.test.ts` 的 49 改为新数量（不推荐，平白扩大测试改动面）。
  3. `src/main/main.ts`：如果要求「深色用户首屏不闪白」，需要在 `createApp(App).mount('#root')` 之前同步读 `ui/theme` 设 `document.documentElement.dataset.theme`（`App.vue` setup 里设置会有首帧浅色闪烁）。计划用 `theme` ref 在 App 内切换也能用，但要明确是否接受首帧闪烁，以及谁改 `main.ts`（建议归 W1，仅允许加主题初始化，不碰其他逻辑）。
  4. `src/main/components/EmptyState.vue`：新外壳（rail + topbar + content）下空书架页需要与外层留白协调，当前没人负责；建议归 W1 只做外层留白/高度适配（或明确不改，由 App 的 `.content` 承担）。
  5. `scripts/**`：截图脚本更新/新建没人负责（见 M8）。

### M7【必须】发布步骤：「沿用 `%TEMP%\apipush.cjs`，本地 commit 区间映射」与脚本实际不符，照做会推错内容

- 实读 `<临时目录>\apipush.cjs`：它是**一次性硬编码脚本**，不是通用工具：
  - 写死 `const diff = git diff --name-status 0ddd3a1 0c92c4b`（上一版 1.0.12 的区间）；
  - 写死 commit message：`fix(review): 1.0.1 审核整改 — 移除内置 78 个在线书源…`；
  - `parents:[old]`（`old` = 远端 `refs/heads/main` 当前 sha），`base_tree` 用远端当前 tree，再把 diff 里的文件从**工作区** `fs.readFileSync` 成 blob 挂上去。
- 远端现状：`git log -1 origin/main` = `fdfb226 chore: 墨玉阅读 v1.0.0 — 开源发布`；本地 `main` 领先 **13 个 commit**（`fdfb226..0c92c4b` 共 55 个文件不同）。远端内容靠历次 apipush 的 squash 提交保持与本地一致，但远端历史只有 v1.0.0 那一条 + 历次 squash，**本地区间与远端 sha 永远对不上**——「本地 commit 区间映射」这个说法本身就是坑。
- 具体要求：
  1. 把未提交的 `SourceManagerDialog.vue`（滚动修复 + 清空书源）**先单独 commit**（建议 `fix: 书源管理滚动与清空书源二次确认`），再做 UI 工作。否则：① 它以「工作区修改」身份混进 1.4.0 的 diff，reviewer 的 diff 不干净；② 任何 `git checkout/restore` 都会弄丢；③ apipush 读的是**工作区文件**而非 commit 内容，工作区与 HEAD 不一致时推上去的可能不是任何本地 commit。
  2. 新写一个 push 脚本（不要原地改旧脚本留档）：基线用 `0c92c4b`（或 push 前通过 API 读远端 tree 并与本地 `git rev-parse <base>^{tree}` / 逐路径比对确认一致后再决定基线），diff 区间 = `0c92c4b..<1.4.0 commit>`；message 用 1.4.0 的真实文案。
  3. `git diff --name-status` 默认开启重命名检测，遇到 `R100 old new` 只会按 `parts[parts.length-1]` 建新 blob 而**不会删除旧路径**（脚本只处理 `D`）。必须用 `git diff --no-renames --name-status`。本次虽大概率无重命名，但一旦有（例如整理 docs 截图目录）就会在 GitHub 留下幽灵文件。
  4. 推送前后各校验一次：推送前用 API 取远端 `git/trees/main?recursive=1`（或至少 compare）与本地基线树比对，发现漂移（有人网页改过 GitHub）就停下；推送后用 API 确认新 commit 的 tree 与本地 `git rev-parse HEAD^{tree}` 一致（或对 diff 文件逐个比 blob sha）；回报远端新 sha。
  5. 环境：脚本依赖 `GH_TOKEN_X`、`GH_IPX`（Node `https` 直连 GitHub API，绕开沙箱 git 的 TLS 问题）；确认当前 shell 有这两个变量；若没有，向用户/lead 要，不要硬编码 token。`dist/` 被 `.gitignore` 忽略且不在 diff 里——**远端仓库不含 dist 是既有约定**，不要试图把 dist 推上去。
  6. 工作区清理：当前有 19 个未跟踪的 `docs/_*.png`（约 **4.9 MB** 草稿）+ `docs/ui-redesign-mockup-liquid-glass.html` + 计划/本报告。`git add -A` 会把它们全带进 commit。要求：只 `git add` 明确清单；或先把草稿移出仓库/加进 `.gitignore`（如 `docs/_*.png`）；交付截图统一命名 `docs/fuyu-1.4.0-*.png`（或 `docs/ui-screenshots-1.4.0/`）后再入库。
  7. `docs/ui-redesign-mockup-liquid-glass.html`（26 KB，标题「墨玉阅读 · Liquid Glass 改版模拟」）**不是**本次评审过的参考稿（91.9 KB，标题「墨玉阅读 3.0「浮玉」· UI 重构模拟」）。两者内容/结构/暗色变量都不同。请在计划里注明参考稿权威路径，或删掉仓库里这份旧稿，避免子代理读错文件。

### M8【必须】验收门禁要写死：smoke 的隐藏锚点、截图脚本归属与场景、headless 下的 glass 验证

- **smoke 隐藏耦合**：`scripts/smoke-file-protocol.mjs:28` 的正则是 `<div id="root"[^>]*>\s*<div[^>]*>墨玉`，靠的正是 `App.vue:202` 的 `<div class="sr-only">墨玉</div>` 是 `#root` 下的**第一个**子节点。W1 重构 App 模板时若把 `<aside class="rail">` 放在它前面、或删掉它，`file://` smoke 直接报「没有渲染出内容」。要求写进 W1 任务：**保留 `<div class="sr-only">墨玉</div>` 为模板第一个节点**；并把「build 后跑 smoke」列为门禁（当前 dist 是 12-16 的旧构建，smoke ok 不能代表新代码）。
- **截图脚本**：`scripts/capture-ui-screens.mjs`（1069 行，headless Edge + CDP + `Page.addScriptToEvaluateOnNewDocument` 注入 utools/api mock + `scripts/ui-shot-fixture.json`）就是现成基建，本机 Edge 在 `C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`；fixture 有 75 本书、**4 本有更新**、**3 本有 lastReadAt**，足够驱动 hero 与「有更新」行，另有 `seed=empty` 空书架场景。但它是按旧结构写的（点「更多设置」→ 书源管理/阅读统计/阅读设置、`input[aria-label="搜索书架"]`、`[role=dialog][aria-label="书源管理"]` 等），重构后会断。要求：
  1. 计划里指定 owner（建议 lead 写新脚本 `scripts/capture-fuyu.mjs` 或直接改旧脚本并新增场景；旧脚本不要删，留作回归对照；`scripts/**` 归 lead）。
  2. 明确选择器兼容约定（W1/W2/W3 照此保留，能少改很多脚本与测试）：topbar 搜索框保留 `aria-label="搜索书架"` 与 `placeholder="搜索书名、作者或分类"`；嵌入的统计/书源保留 `role="dialog"` + `aria-label="阅读统计"` / `"书源管理"`（或脚本同步改选择器，二选一并写死）；工具行保留 `aria-label="更多设置"`、`title="按分类筛选"`、`aria-label="排序方式"`、`aria-label="多选模式"`、`aria-label="列表视图"` 等既有可访问名。
  3. 截图场景清单（最少）：1280×900 下 书架（浅/深）、统计（浅/深）、书源（浅/深）、阅读设置面板 5 个 tab、空书架、搜索过滤态 + 搜索空态、有更新筛选态（点「查看全部」）、多选态、更多菜单、书源添加面板 + 清空确认、全局搜索弹窗；再补 **800×600 与 1024×768** 两个窄窗的书架与设置面板（rail 占掉约 82–90px 视口，现有 `@media` 断点全部按视口宽度写，`Bookshelf.vue:1322-1355` 的 1180/1000/760/460 断点在加了 rail 后会整体「晚触发」，工具栏 `flex-wrap:nowrap` 区段最容易溢出——必须窄窗截图或把断点整体上调约 90px）。
  4. 脚本里加硬断言，不只靠肉眼：每张截图前 `document.documentElement.scrollWidth <= innerWidth`、`.content.scrollWidth <= .content.clientWidth`、无 `#preload-diag`、无 `console.error`/`Runtime.exceptionThrown`；截图后校验文件 > 8 KB（旧脚本 `screenshot()` 已有此检查）。
  5. **headless 与 glass**：旧脚本用 `--headless=new --disable-gpu`。`backdrop-filter: blur()` 在无 GPU 的 headless 里可能不渲染合成或与有 GPU 的 Electron 观感不同。要求：截图里对比有/无 `--disable-gpu`（或 `--enable-gpu --use-angle=swiftshader`）各一次；并给 `@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))` 一个不透明兜底背景（`--glass-2` 实色近似），不要假设 uTools/老显卡一定支持。这条要写进 W1 的 tokens/theme 任务。
  6. 截图结果目录与命名：`docs/fuyu-1.4.0-*.png`（或 `docs/fuyu-1.4.0-shots/`），明/暗成对命名；这是交付物，必须进 commit（数量控制在 12–20 张以内，避免仓库膨胀）。

### M9【必须】协作时序有一处自相矛盾：实施者「自查相关测试」vs 版式断言只有 W4 能改

- 计划 5 节写「每个实施子代理结束前必须自查 `tsc` + 相关测试；test-agent 复核所有变更并修布局测试」，4 节写「test-agent（实施 B 完成后）」。W1 把搜索框搬到 App 的那一刻，`homeRedesign.test.ts:28-38`、`shelfSearch.test.ts:36-45` 必然红——W1 要么卡住等 W4，要么自己改测试（越界），要么无视失败（门禁失真）。
- 要求（并同步到 5 节）：
  1. 明确「实施者不得修改 `test/**`；自查 = `npx tsc --noEmit` + `npx vitest run` 里**与版式无关**的用例 + 在交付说明里列出自己造成的预期失败用例（文件名+行号）」。预期失败白名单由 W4 复核时逐条对账。
  2. W4 与实施**并行启动**：先按本计划契约写 `test/fuyuRedesign.test.ts` 草稿与「断言迁移对照表」（4.2），等 W1/W2/W3 全部提交后统一跑全量、迁移旧断言；不得为了变绿删功能断言（只允许改位置/类名/选择器，保留语义）。
  3. W5 入口条件：`tsc` 0、`vitest` 全量绿（63+1 文件、930+新增用例）、`node scripts/build.mjs` 成功、`node scripts/smoke-file-protocol.mjs` ok、新截图脚本 exit 0 且截图文件存在。不满足不进 W5。

---

## 三、建议修改项（S1–S11）

- **S1 hero 选书用 `bookLastReadAt(book)` 而不是裸 `lastReadAt`**：`Book.lastReadAt` 是可选的（`types.ts:32`），旧数据没这个字段；`shelf.ts:20-26` 已有回退逻辑（`progress>0` 时退回 `updateTime`）。「没有则第一本」时若最高值也是 0（从没读过），按钮文案建议是「开始阅读」而非「继续阅读」，副标题「已读 0%」可省略；`已读 N%` 取 `getBookProgress(book).percent`。计划 3.2 把这几条写进契约，W2 就不会各写一套。
- **S2 hero / 更新小卡不要复用 `<BookCard>`**：BookCard 依赖 `--book-cols/--book-scale`、`is-list`、hover 覆盖层与 8 套封面；复用会与 `bookshelfSelection.test.ts:18` 的 `<BookCard…@toggle-select="toggleSelect($event.id)">` 正则、以及卡片内 3:4 封面尺寸打架。用独立的轻量结构（小封面块 + 书名 + `+N 章` + `看新章` 按钮），类名用 `up-card`、`hero`、`hero-cover`、`hero-go` 等（新测试好断言）。
- **S3 更新卡片「看新章」的行为**：`emit('open', b)` 是打开书（`App.handleOpen → openBook`），语义是"打开书继续读"；如果想让「看新章」直达新章速览，应 `emit('new-chapter-brief', b)`。建议前者叫「继续阅读/打开」，后者叫「新章速览（AI）」并与 BookCard 的既有入口区分开，避免用户点「看新章」期待 AI 摘要却直接开了阅读器。
- **S4 topbar 标题/副标题按视图给确定文案**：模拟稿 `TITLES = { shelf: ['书架','12 本在架 · 6 本有更新'], stats: ['统计','阅读 32 分钟 · 连续 5 天'], sources: ['书源','4 个书源 · 全部保存在本机'] }`。真实实现建议：书架用 `books.length` / `updatedBooks.length`；书源用 `getSources().length`（进入视图或 reload 时读一次，别建响应式轮询）；统计的副标题用静态文案（App 不要为此调 `getStats()` 复制一份统计逻辑）。写进契约避免 W1 只做静态标题、或自己在 App 里算一遍统计。
- **S5 非书架视图下 topbar 搜索框的行为**：在统计/书源视图里，搜索框仍在 topbar 但书架不可见，输入会「看不到任何变化」。三选一并写进契约：隐藏（`v-show="view==='shelf'"`，但 Ctrl+K 要处理）、禁用 + 提示、或输入时自动 `view='shelf'` 再过滤。推荐隐藏搜索与导入之外的装饰，仅保留标题 + 导入；`Ctrl+K` 时若不在书架视图先切回书架再聚焦。
- **S6 更新提示条与新「有更新」行整合**：见 M3。若两条都保留，启动时会出现「一条文字提示 + 一排 4 张卡片」双份更新信息；建议把 `update-notice` 收成新「有更新」区域的头部一行（仍保留 `.update-notice`、`本书有更新` 字符串以过测），或在更新行出现时默认不显示 `update-notice`（`showUpdateNotice` 加 `&& !updatedRowShown`），但源码标记保留。
- **S7 嵌入视图的滚动与 Esc**：`SourceManagerDialog.vue:683-684` 的 `.dialog-scroll { overflow-y:auto }` 在 embedded（`max-height:none`）下不再产生自身滚动，整块交给 App 的 `.content` 滚动；`:694-698` 的 sticky 表头跟着失效（它的滚动容器是 `.dialog-scroll` 而不是外层）。要么接受表头不吸顶，要么给 `.mask.embedded` 设固定高度让内部滚动（如 `height: calc(100vh - topbar 高度 - 24px)`，同时 `:deep` 处理）。另外 `SourceManagerDialog.vue:266-271`、`StatsDialog.vue:21-26` 的全局 Esc 监听在 embedded 下会把整个视图切回书架（用户在「添加书源」textarea 里按 Esc 就丢输入）。建议 embedded 时忽略输入控件上的 Esc，或干脆不启用 Esc 关闭，靠头部关闭/返回按钮。
- **S8 主题持久化补两处**：① `ui/theme` 走 `window.utools.dbStorage` 读写并 try/catch（非 uTools 环境默认 light）——计划已写；② `App.onBackupImported()`（`App.vue:93-97`）目前只重读书架与 mask，备份恢复若带回 `ui/theme`（`backup.ts:16` 的 `BACKUP_PREFIXES` 含 `ui/`，自动会带上），要顺手重读 theme 并应用 `documentElement.dataset.theme`，否则恢复后要重启才生效。另：切换主题按钮加 `aria-pressed`（或 `aria-label` 含当前状态），并给 `theme` 切换加个不依赖动画的即时态（避免 `--spring` 用于整页背景过渡）。
- **S9 `html.reduce` 去掉或说明**：全仓库搜不到任何设置 `html.reduce` 的代码（它是模拟稿底部演示条「✦ 减少动效」用的）；真实应用已有 `theme.css:106-113` 的 `@media (prefers-reduced-motion: reduce)` 全局降级。计划 1 节的「同时尊重 `prefers-reduced-motion` / `html.reduce`」建议改为只写前者，并要求新加动画一律走 `animation/transition`（`!important` 规则才能覆盖到），新加 `scroll-behavior: smooth` 不得绕过它。
- **S10 模拟稿与 1.4.0 的偏差要列成「已知偏差清单」**：评审时容易按模拟稿挑刺。至少包括：topbar 搜索是「过滤输入 + 回车跨书全文搜索」而非模拟稿的命令面板（模拟稿 `searchBtn → openPalette`、`⌘K` 搜书或命令）；视图切换 seg 与「更多」留在工具行而非 topbar；不做 hero 摘录（`hero-ex`）与章节 eyebrow；统计不新增目标环/环比/最长纪录（`StatsSummary` 只有 `todayMinutes / weekHours / streakDays / totalChars / series / topBooks / totalMs / days / hasData`，见 `stats.ts`）；书源不做模拟稿的启用开关/延迟条/「换源规则」卡片；不做模拟稿的悬浮阅读器窗口与动画编排；inspector 若保留遮罩则是「带压暗的右侧抽屉」。把这些写进计划，截图评审按清单验收而不是按像素对等。
- **S11 计划 4.3 的 `test/fuyuRedesign.test.ts` 断言清单建议**：rail 三个 `data-view` 按钮 + 可访问名 + active 指示；`Header.vue` 仍只含品牌（不含搜索/i-more/top-actions）；App 顶栏含搜索输入（`aria-label="搜索书架"`、placeholder、Enter → `openGlobalSearch`、Ctrl+K 聚焦）与 `ImportButton`（`@imported="reload"`）；App 对书架用 `v-show` 或 `KeepAlive`；App 中不再存在 `statsOpen` / `sourceManagerOpen` 且 `@open-sources` 指向 `view = 'sources'`；`StatsDialog` / `SourceManagerDialog` 含 `embedded` prop、`:aria-modal` 条件绑定、`.mask.embedded` 规则；`ReaderSettingsDialog` 含新面板宽度/右对齐/内部单列规则；tokens 含 `--glass/--glass-2/--glass-border/--shadow-glass/--shadow-card/--spring` 且 `[data-theme="dark"]` 覆盖了 4.2 风险的 dark 清单变量（可断言 `--success-50`、`--accent-600`、`--jade-800` 等出现在 dark 块里）；Bookshelf 含 `hero`、`up-card`、`upd-filter`、`head-daily`、`update-notice`、`tool-panel`、`toolbar-line`、`view-switch`、`list-scroll`、`emit('daily-recommend')`、`emit('online-search')` 等保留标记；BookCard 保留 `list-progress/list-last/row-actions/row-action/row-more/update-badge/update-chip` 与调色板 ≥24 个 hex。**注意这些都要写成源码包含断言**（无 DOM 测试环境）；「三视图切换保留状态」的行为断言放到截图脚本 CDP 里做。

---

## 四、遗漏风险清单

### 4.1 功能入口可达性矩阵（用户既有入口逐个核对）

| # | 入口 | 现状位置（代码） | 计划文字里的去向 | 核对结论 / 要求 |
|---|---|---|---|---|
| 1 | 书架实时搜索过滤 | `Bookshelf.vue:439-455` | 上移 App topbar | 契约明确；保留 `aria-label="搜索书架"`、placeholder、`v-model:query`，减少测试与截图脚本改动 |
| 2 | 清空搜索（输入框 × / 空态按钮） | `Bookshelf.vue:451-453, 729` | App topbar 自建清除 | `clearQuery()` 目前会 `searchInput.value?.focus()`（`:192`），输入框搬走后聚焦落空；App 端加清除按钮，空态按钮仍 emit `update:query ''` 即可（可接受不聚焦） |
| 3 | 导入书籍 | `Bookshelf.vue:460-462`；`EmptyState.vue:19-21` | App topbar `ImportButton` + 空态自带 | **有风险**：样式/错误提示布局/暗色色值无归属（M5/M6）；`homeRedesign.test.ts:36` 断言 `bookshelf` 含 `导入书籍` 会失效需迁到 app |
| 4 | 在线搜书 | `Bookshelf.vue:463-465`；空态 `:730`；`EmptyState.vue:22-24` | 计划未提 | **须写入保留清单**（`homeRedesign.test.ts:37` 仍断言 bookshelf 含「在线搜书」） |
| 5 | 分类筛选（3 列网格） | `Bookshelf.vue:471-500` | 保留 | OK（`homeRedesign.test.ts:40-47`） |
| 6 | 有更新筛选 `upd-filter` | `Bookshelf.vue:503-514` | 保留 + 新更新行「查看全部」 | OK；`bookUpdates.test.ts:99-100` 锁 `upd-filter`、`有更新 ({{ updatedCount }})` |
| 7 | 排序菜单 | `Bookshelf.vue:517-542` | 保留 | OK |
| 8 | 多选模式 / 批量分类 / 批量删除 / 批量导出 TXT | `Bookshelf.vue:544-554, 662-671, 739-751` | **未提** | **缺失**：必须写进保留清单；注意 `bookshelfSelection.test.ts:18` 依赖 `@toggle-select="toggleSelect($event.id)"` |
| 9 | 视图切换（网格/列表） | `Bookshelf.vue:556-563` | 保留（工具行） | OK；与模拟稿把 seg 放 topbar 的偏差需登记（S10） |
| 10 | 今日阅读 N′ | `Bookshelf.vue:565` | **未提** | 建议保留；若移走需明示（`homeRedesign.test.ts:168-173` 只查代码字符串，删模板不会报红） |
| 11 | 关闭阅读器（工具行） | `Bookshelf.vue:569-571` | 保留 | OK；`homeRedesign.test.ts:67-70` 锁 App `@close-reader="onCloseReader"`/`closeReader()` |
| 12 | 更多菜单 12 项（每行本数 4–8、忽略文件名单、书源管理、Legado 同步、阅读统计、阅读设置、跨书全文搜索、摸鱼增强、数据备份与恢复、导出书单、清理缓存、帮助与反馈） | `Bookshelf.vue:584-639` | 保留全部 | OK；逐项有测试（`homeRedesign.test.ts:50-83`、`uiPolishReview.test.ts:219-239`）；`@input="onColumnsInput"`、`min=4/max=8/step=1`、`menu-setting`、`ms-scale` 逐字断言 |
| 13 | 每日推荐 | `Bookshelf.vue:676-684` | **未提** | **缺失且被测试锁定**：`dailyRecommend.test.ts:539-543`（`head-daily`/`每日推荐`/`i-sparkle`，位置要求在「我的书架」旁、不在 hero） |
| 14 | 启动更新提示条 | `Bookshelf.vue:646-660` | **未提**，与新更新行重复 | **须决策**（M3/S6）；`bookUpdates.test.ts:101-102` 锁 `update-notice`/`本书有更新`；`newChapterBrief.test.ts:394` 锁 `topUpdatedBook` |
| 15 | 书架标题与计数 | `Bookshelf.vue:673-675` | 保留 | OK；`homeRedesign.test.ts:175-178`、`shelfSearch.test.ts:55` 逐字锁 `显示 <b>…</b> / <b>…</b> 本` |
| 16 | 空态三态（无匹配/无更新/分类空） | `Bookshelf.vue:721-736` | 部分提及 | 保留全部三态与 `es-ico`/`empty-actions`（`uiPolishReview.test.ts:122-129`） |
| 17 | 帮助与反馈（含快捷键表、复制反馈模板） | `Bookshelf.vue:753-807` | 未提（仅保留入口名） | **写入保留清单**（`uiPolishReview.test.ts:219-239`） |
| 18 | 忽略文件名单设置 | `Bookshelf.vue:809-821` | 未提（仅保留入口名） | **写入保留清单**（`uiPolishReview.test.ts:113-119`） |
| 19 | 统计 / 书源 视图 | `App.vue:236,257` + Bookshelf 更多菜单 + 在线搜书 + 每日推荐 | embedded `view` | 三处进入书源的入口全部要改到 `view`（M1）；`v-if` 卸载问题见 M2 |
| 20 | 阅读设置（rail 设置按钮 + 更多菜单） | `App.vue:235`、`Bookshelf.vue:617-619` | 右侧玻璃面板 | 两处都开同一 `settingsOpen`；面板 400px 破版见 M4 |
| 21 | 深浅外观切换 | 新增（无现状） | rail 底部按钮 + `ui/theme` | 图标来源见 M6；备份恢复重应用见 S8 |
| 22 | 其余弹窗（在线搜书 / 每日推荐 / 备份 / 全局搜索 / 章节列表 / 换源 / Legado / 摸鱼 / 新章速览） | App 模板 `:237-280` | 不动，自动受益 tokens | 若按 M6-B 改圆角/纸色/功能色变量，这些弹窗会跟着变色变圆角，必须纳入回归或采用 M6-A |

### 4.2 测试影响核对表（17 个读源码的测试逐条对账）

| 测试文件 | 关键断言（行号） | 受何影响 | 处理方 / 结论 |
|---|---|---|---|
| `test/homeRedesign.test.ts` | `:20-26` Header 无 placeholder / `i-more` / `top-actions`；`:28-38` **bookshelf** 含 `class="search"`、placeholder、`@input="onQueryInput"`、`@keydown.enter.prevent="onSearchEnter"`、`class="action-row"`、`导入书籍`、`在线搜书`；`:40-47` `cat-menu`/`view-switch`/`i-sort`；`:50-65` 更多菜单 emit 与文案；`:73-83` `type="range"`/`min=4…max=8`/`menu-setting`/`ms-scale`；`:104-120` BookCard 字段与 `:view="viewMode"`/`'is-list'`；`:141-165` BookCard 封面（`aspect-ratio: 3 / 4`、`height: auto`、`-webkit-line-clamp: 3`、不含 `is-vertical`/`未知作者`、≥24 个 `'#hex'`、`cover-title-box`）；`:167-178` `getStats()`/`todayMinutes`/`我的书架`/计数原文 | 搜索/导入上移 → `:29-37`（`:31-36` 中除 `在线搜书` 外均要迁到 `app`）；`导入书籍` 断言改 `app`（或 `app` 含 ImportButton）；`class="action-row"` 若保留在线搜书按钮外壳可不动；`:20-26`、`:40-65`、`:73-83`、`:141-165` 只要 W2/W1 守约即继续通过 | W4：改 `:28-38` 一组；W2：保留其余全部 |
| `test/shelfSearch.test.ts` | `:37-45` bookshelf 含 `update:query` emit 类型、`@input="onQueryInput"`、`onQueryInput…emit('update:query'`、`@keydown.enter.prevent="onSearchEnter"`、placeholder；`:47-50` App 含 `shelfQuery`、`v-model:query="shelfQuery"`；`:52-57` bookshelf 含 `defineProps<{ books: Book[]; query?: string }>()`、`filterBooksByQuery(…props.query`、计数原文、`没有找到匹配的书`；`:44` header 不含 placeholder | 搜索框迁 App → `:37-43` 改为对 `app` 断言（或拆成 app 断言 + bookshelf 不再含搜索框的反向断言）；`:47-50` 若改为 `:query="shelfQuery"` 则 `v-model:query` 断言失效 → **保持 `v-model:query`** 最省事；`:52-57` 不动即可通过 | W4：改 `:36-45`；W1/W2：保留 `v-model:query` 与 props 签名 |
| `test/readerTypography.test.ts` | `:51-58` 用 `bookshelf.slice(bookshelf.indexOf('.shelf {'), bookshelf.indexOf('.tagrow {'))` 再 `toContain('overflow: hidden;')`，并断言 `class="list-scroll"`、`.list-scroll {`、`overflow-y: auto;` | **脆弱点**：仓库里根本没有 `.tagrow {`，`indexOf` 返回 −1，`slice(start, -1)` 一直切到文件末尾。只要 `.shelf {` 块存在且其后仍有 `overflow: hidden;` 就过；若 W2 重命名 `.shelf`、把 `.tagrow {` 加到 `.shelf {` 前面、或删掉 `overflow:hidden` 就红 | W2：保留 `.shelf { … overflow: hidden; }` 与 `.list-scroll`；W4 可选加固：把哨兵 `indexOf('.tagrow {')` 改为 `indexOf('</style>')`（只改稳定性不改语义） |
| `test/bookUpdates.test.ts` | `:90-95` BookCard 含 `update-badge`/`update-chip`/`updateText`/`toggle-follow`/`关注更新`；`:98-105` Bookshelf 含 `upd-filter`、`有更新 ({{ updatedCount }})`、`update-notice`、`本书有更新`、`filterUpdatedBooks`、`updateOnly`、`@toggle-follow="onToggleFollow"`；`:108-110` App 含 `onBooksUpdated`、`offBooksUpdated = onBooksUpdated(reload)` | W2 重写书架头/更新区时容易删 `update-notice`；W1 重排 App `onMounted` 时不能改 `offBooksUpdated = onBooksUpdated(reload)` 这一行原文 | W2/W1 守约即通过；W4 无需改 |
| `test/dailyRecommend.test.ts` | `:539-543` bookshelf 含 `daily-recommend`/`head-daily`/`每日推荐`/`i-sparkle`；`:546-550` app 含 `DailyRecommendDialog`/`dailyRecommendOpen`/`@daily-recommend="dailyRecommendOpen = true"`/`v-if="dailyRecommendOpen"` | `.head-daily` 按钮若被 hero 重设计挤掉即红；App 绑定文案必须原样保留 | W2 保留按钮（放在书架头右侧，别放 hero）；W1 保留绑定原文 |
| `test/newChapterBrief.test.ts` | `:385-389` BookCard 含 `new-chapter-brief`、`新章速览`、`pick('new-chapter-brief')`、**`@click.stop="emit('new-chapter-brief', book)"` 精确串**；`:392-399` bookshelf 含 `new-chapter-brief`/`topUpdatedBook`/`@new-chapter-brief="emit('new-chapter-brief', $event)"`；app 含 `NewChapterBriefDialog`/`newChapterBriefBook`/`@new-chapter-brief="openNewChapterBrief"`/`v-if="newChapterBriefBook"`；`:403-404` 两文件均不得含 `generateNewChapterBrief` | 任何模板重排不得改动这些绑定字符串；新增「更新小卡」也不要起同名事件或写 `generateNewChapterBrief` | W2 保留 BookCard 模板与 bookshelf 转发；W1 保留 App 绑定 |
| `test/designReviewRound2.test.ts` | Stats：`:62-66` `getStats(range.value)`/`percentText(b.percent)`；`:69-76` `summary.hasData`/`去读一本书，这里就有数据了`/`class="empty-state"`/`class="chart-empty"`/`chartHasData()`；`:79-82` 反向文案；Source：`:114-134` `hostOfUrl`/`urlLabel(s)`/`:title="urlTitle(s)"`/`<details class="safety-note">`/`安全说明`/无 `⚠`/`allUntested`/`书源还没测过`/`title="API 书源…"`/`<Icon name="i-zap" :size="12" aria-hidden="true" />测速`/`.st-ok`/`var(--success-50)`；ReaderSettings：`:160-198` `colorDisplayName`/`bgColorName`/`<details class="adv-box">`（恰好 2 处）/`快捷键写法如 Control+[` 不得出现/`点一下键帽`/**`padding: 18px 24px 68px`**/`scroll-padding-bottom`/`鼠标与滚轮`/`icon-thumb`/`smallIconSrc`/`type="file"`/`更换`/`useDefaultSmallIcon`/`check-group`/`窗口行为`/`reopen-tag` | W3 只改外壳/样式不碰文案与模板即全部通过；**唯一地雷**：若为窄面板改 `.body` 的 `padding: 18px 24px 68px` 或删 `scroll-padding-bottom`，`:178-182` 红；`.st-ok` 若改成别的变量名或去掉 `var(--success-50)`，`:133` 红 → 要么保留（暗色通过改写 `--success-50` 的值实现），要么同步改测试 | W3：保留上述字符串；若确要改 padding → W4 同步更新 `:178-182` |
| `test/uiPolishReview.test.ts` | `:113-119` app 含 `runJunkCleanupOnce`/`junk cleanup`；bookshelf 含 `忽略文件名单`/`getCustomIgnorePatterns`/`saveCustomIgnorePatterns`；`:122-129` bookshelf 空态；`:204-216` sourceDialog `搜索书源名称 / 域名`、`filteredSources`、`v-for="s in filteredSources"`、`测速后才能判断可用性`、`全部测速` 恰好出现 1 次；`:219-239` bookshelf 帮助弹窗（`搜索与筛选`/`显示与布局`/`数据同步`/`help-sec`/`hs-ico`/`key-table`/`操作`/`按键`/`Ctrl+K`/`feedback-link`/`copyFeedbackTemplate`） | W1 不能把 `runJunkCleanupOnce` 的 try/catch 与 `console.error('junk cleanup failed', e)` 改掉；W2 必须保留帮助小弹窗与忽略名单小弹窗源码；W3 不得在 SourceManagerDialog 里再加一处「全部测速」文案 | 全部守约即通过；W4 无需改 |
| `test/bookshelfSelection.test.ts` | `:8-20` 解析 Bookshelf SFC 模板，正则 `<BookCard[\s\S]*?@toggle-select="toggleSelect\(\$event\.id\)"`，且不得匹配 `@toggle-select="toggleSelect"`；BookCard 含 `(e: 'toggle-select', book: Book)` 与 `emit('toggle-select', props.book)` | 只要主网格的 BookCard 保留该绑定即可（hero/更新小卡若也用 `<BookCard>` 虽不致命，但徒增正则与样式耦合，见 S2） | W2 守约；W4 无需改 |
| `test/iconSystem.test.ts` | `:20-28` sprite 恰好 49 个唯一 symbol；`:38-47` 扫描 `src/main/components/**/*.vue` 不得含 `lucide-vue-next` | 若按 M6 往 sprite 加太阳/月亮图标而不改测试 → 红；在 App.vue 内联 SVG 不触发 | 推荐 App.vue 内联；若加 sprite → W4 同步改 49 |
| `test/preloadDiag.test.ts` | `:63-70` App 含 `id="preload-diag"`、`preload 未生效：window.api 未定义`、`window.api.parseLocalBook`、`addEventListener('unhandledrejection'`、`addEventListener('error'`、`__moyuPreloadError` | W1 重写 App 模板时诊断条与启动逻辑必须原样保留 | W1 守约；W4 无需改 |
| `test/ipcMessageClone.test.ts` | `:21-27` 用 `fnBody(appVue, 'onUnhandledRejection')` 与 `fnBody(appVue, 'stackBrief')` 抽函数体，要求含 `stackBrief(reason)`、`.stack`、`slice(0, 3)` | 函数名与函数体不能改名/重构掉 | W1 守约 |
| `test/importError.test.ts` | `:26-50` ImportButton 含 `const importError = ref`、`class="import-error" role="alert"`、`imported.length === 0`、`pickLocalBooks`、`writeImportErrorLog` 等 | 若为适配 topbar 修改 ImportButton 模板，这些字符串不能动 | W1（如获授权）/ 不改 ImportButton 则自动通过 |
| `test/pluginManifest.test.ts` | 每个 feature `cmds ≤ 5`，主 feature 恰好 5 个 | 本次不需要改 plugin.json 的 features，只改 `version`；不要顺手增删 cmds | lead |
| 新增 `test/fuyuRedesign.test.ts` | 见 S11 清单 | 新写 | W4 |

> 另：`readerChrome / readerAiUi / readerAppTtsControls / readerController.online / readerTypography(前半)` 读的是 `src/reader/**`，本次不动reader，只要不碰 `src/reader/**` 就全部不受影响；`readerAiUi.test.ts:58-67` 也间接锁 ReaderSettingsDialog 的 AI tab 文案（W3 只改样式不受影响）。

### 4.3 其他风险与盲区

| 风险 | 证据 | 等级 | 应对 |
|---|---|---|---|
| smoke 的 `sr-only 墨玉` 首节点锚点被重构掉 | `smoke-file-protocol.mjs:28` 正则；`App.vue:202` | 高 | M8：写进 W1 任务；build 后必跑 smoke |
| App 里 `sourceManagerOpen` 残留引用 | `App.vue:248` | 高 | M1 |
| `v-if` 切视图导致书架状态复位 | `Bookshelf.vue:48-73` + 计划 3.1 | 高 | M2 |
| 阅读设置 400px 破版 | `ReaderSettingsDialog.vue:713-718` 等 | 高 | M4 |
| 暗色两套块叠加 + 缺 14 个变量 + 硬编码色 | `tokens.css:110-143`、4.1 审计、对比度实测 | 高 | M5 |
| 既有圆角/纸色 token 值一改，9 个未重构弹窗跟着变 | 统计见 M6 | 中 | M6-A 只增不改 |
| `apipush.cjs` 硬编码区间/文案，且按工作区读文件 | 脚本实读；`origin/main=fdfb226`、本地领先 13 commit | 高 | M7：新脚本 + 先 commit 既有改动 + 推送前后验树 |
| 未跟踪草稿 4.9 MB 被 `git add -A` 带入 | `git status` 19 个 `docs/_*` | 中 | M7.6：显式 add 或 .gitignore |
| 仓库里旧模拟稿 `docs/ui-redesign-mockup-liquid-glass.html` 不是评审参考稿 | 标题/大小/行数均不同（26 KB vs 91.9 KB） | 高（易修） | M7.7：子代理只认计划首行给出的绝对路径；删/改名旧稿 |
| headless `--disable-gpu` 下 backdrop-filter 观感与真实 Electron 不同 | 旧脚本 flags `:989-990` | 中 | M8.5：对比两种 flag + `@supports` 实色兜底 |
| 窄窗（800×600 等）下 rail 挤占宽度、工具行 nowrap 溢出 | `Bookshelf.vue:1322-1341` 断点按视口；rail ~74px + 外边距 | 中-高 | M8.3/S：窄窗截图 + 上调断点或 rail 仅图标 |
| 新增 `ui/theme` 与备份恢复的联动 | `backup.ts:16` 含 `ui/` 前缀；`App.vue:93-97` 只重放 mask | 中 | S8 |
| 嵌入视图里 Esc 直接退出丢输入 | `SourceManagerDialog.vue:266-271`、`StatsDialog.vue:21-26` | 低-中 | S7 |
| hero/更新卡复用 BookCard 造成样式/正则串扰 | `bookshelfSelection.test.ts:18` | 低 | S2 |
| `Ctrl+K` 双监听：App 新监听 + Bookshelf 旧监听同时触发 | `Bookshelf.vue:226-234` | 低 | S：Bookshelf 删旧 Ctrl+K/`searchInput` 死代码；App 唯一监听；输入框内按 Ctrl+K 仍允许聚焦搜索 |
| 深色用户首帧闪浅色 | 主题在 App setup 才设 `dataset.theme` | 低 | M6.3：可选 `main.ts` 早设 |
| 新增动画绕过 reduced-motion | `theme.css:106-113` 只覆盖 `animation/transition` | 低 | S9：一律用 CSS transition/animation |
| 性能：大面积 `backdrop-filter` | 模拟稿 `.glass` 为 blur(28px) saturate(180%) | 中 | 仅 nav 层（rail/topbar/tool-panel/嵌入外框/设置面板）使用；列表/卡片绝不用；`will-change` 只给胶囊指示器；截图/实机留意滚动掉帧 |
| uTools 实机未验证 | 计划 6 节已列 | 中 | 已认可：交付说明如实写「headless 模拟验证 + 待实机复核」；不得在 commit/README 写「已在 uTools 实测」 |
| 官方审核红线 | 计划 5 节已列 | 中 | 保留 reviewer 的 grep 门禁：`git diff 0c92c4b..HEAD -- node/ src/preload* preload*` 应为空（除 package.json 版本外不碰 preload/node）；不得新增 `eval/new Function/远程脚本` |

---

## 五、对分工的确认或调整

### 5.1 文件写作用域（调整后）

| 工作流 | 负责人 | 文件（只允许改这些） | 相对原计划的调整 |
|---|---|---|---|
| W1 外壳 | shell-agent | `src/main/tokens.css`、`theme.css`、`App.vue`、`components/Header.vue`、**`components/ImportButton.vue`（仅样式与错误色，不改逻辑）**、**`main.ts`（仅主题首帧初始化，可选）**、**`EmptyState.vue`（仅外层留白适配）** | 补 ImportButton/EmptyState/main.ts 归属；**不得改 `src/shared/icon-sprite.ts`**（主题按钮图标用 App.vue 内联 SVG）；不得改圆角/纸色等既有 token 值（M6-A），dark 只改既有 `[data-theme="dark"]` 块（M5） |
| W2 书架 | shelf-agent | `src/main/components/Bookshelf.vue`、`BookCard.vue` | 不变；另须守 4.1 保留清单、`.shelf {`/`.list-scroll`、`<BookCard>` 主网格绑定、BookCard 调色板与 3:4 封面 |
| W3 嵌入视图/设置 | views-agent | `StatsDialog.vue`、`SourceManagerDialog.vue`、`ReaderSettingsDialog.vue` | 不变；ReaderSettingsDialog 扩为「只改 `<style>` 但需改内部 `.appearance/.form-grid/.shortcut-grid/.field/.preview-col/.tabs/.foot`」；保留 `padding: 18px 24px 68px`、`scroll-padding-bottom`、`.st-ok`/`var(--success-50)` 字符串（或同步告知 W4 改测试）；保留未提交的滚动修复 + 清空书源改动 |
| W4 测试 | test-agent | `test/**`（旧版式断言迁移 + 新 `test/fuyuRedesign.test.ts`） | 改为与实施**并行启动**：先写新测试草稿 + 断言迁移对照表，实施完成后统一跑并迁移；不得删功能语义断言；`iconSystem` 若未改 sprite 则不动 |
| W5 复审 | reviewer-agent | 只读 + `docs/FUYU-1.4.0-REVIEW.md`（+ 可写 `docs/fuyu-1.4.0-shots/` 截图） | 入口条件写死（M9.3）；问题单编号、由 lead 派回、复审复核闭环 |
| W0 集成/发布 | lead | `package.json`、`plugin.json`、`docs/**`、**`scripts/**`（截图脚本）**、git、构建、截图 | 补 `scripts/**` 归属；**先单独 commit 既有 SourceManagerDialog 改动**；清理未跟踪草稿；新写 push 脚本；删/替换旧模拟稿 |

互补性确认：W1/W2/W3 的 `src/main/**` 文件互不重叠（调整后仍互斥）；W4 独占 `test/**`；W5 只写自己的 review 文档；W0 独占版本/脚本/git。**新的边界**：W1 改 `ImportButton.vue`/`EmptyState.vue`/`main.ts` 后，W2 不得再对 ImportButton 的样式做 `:deep(.import-btn)` 依赖（原 `Bookshelf.vue:930-936` 可删）；W3 与 W1 通过 3.6 的 token 名（`--glass / --glass-2 / --glass-border / --shadow-glass / --shadow-card / --r-*（不变值）/ --spring`）对接，W1 必须先把 tokens.css/theme.css 落盘并通知。

### 5.2 时序与门禁（建议写进计划第 5 节）

1. **Step 0（lead）**：commit 既有 `SourceManagerDialog.vue` 改动；把 `docs/_*.png` 等草稿移出/忽略；确认 `GH_TOKEN_X`/`GH_IPX` 可用；向 W4 下发本报告 4.2 表。
2. **Step 1（W1 先行检查点）**：只先落 `tokens.css` + `theme.css`（新增变量、修 dark 块），通知 W2/W3；再继续 App/Header。
3. **Step 2（并行）**：W2、W3 开工；W4 并行写 `fuyuRedesign.test.ts` 草稿与迁移表（不改现有断言）；W1 完成 App/Header/ImportButton。
4. **Step 3（自检）**：W1/W2/W3 各自 `npx tsc --noEmit` + 跑非版式测试 + 交付说明列出预期红项（文件:行）；**禁止改 `test/**`**。lead 做一次 `node scripts/build.mjs` + `smoke` 冒烟，并核对 `git diff --stat` 只落在白名单文件。
5. **Step 4（W4）**：迁移旧断言 + 完成新测试 → `npx vitest run` 全绿（63+1 文件、930+新增）。
6. **Step 5（lead 构建/截图）**：重建 dist → smoke → 新截图脚本跑全部场景（含窄窗、明/暗、CDP 行为断言）→ 输出到 `docs/fuyu-1.4.0-*.png`。
7. **Step 6（W5）**：按入口条件复审（diff、UI 保真对照模拟稿+已知偏差清单、无障碍对比度、性能、禁令 grep、测试是否被削弱）；问题单由 lead 派回责任人修，W5 复核关闭。
8. **Step 7（lead 发布）**：`package.json` + `plugin.json` 版本 `1.4.0`（已确认全仓库只有这两处写 1.0.12；`package-lock.json` 无需手改）→ 重建 dist → 重跑 tsc/vitest/smoke → commit（显式文件清单）→ 新 push 脚本推 main → 校验远端 tree 与返回 sha → 汇报。

**最终门禁**（缺一不发布）：`npx tsc --noEmit` exit 0；`npx vitest run` 全绿；`node scripts/build.mjs` 成功；`node scripts/smoke-file-protocol.mjs` 输出 `smoke ok`；截图脚本 exit 0、全部 PNG 存在且 > 8 KB、无 `#preload-diag`、无 console error；`git diff --name-only 0c92c4b..HEAD` 不含 `src/reader/**`、`node/**`、`preload*`；diff 无 `eval(`/`new Function`/新远程脚本；远端 tree 校验一致。

### 5.3 对「多子代理互监工」机制本身的评价

- 合理：文件级互斥 + 独立测试代理 + 只读复审，比「每个代理自己改测试」可靠；W4 独占 `test/**`、W5 只写 review 文档是对的。
- 需要补的三点：① W4 与实施并行而非串行（M9）；② 实施者的「自查」定义要精确（tsc + 非版式测试 + 预期红项清单），否则会逼出越界改测试；③ W5 的输入必须是「已构建 + 已截图 + 全绿」的态，且复审结论要能定位到文件:行并让责任人回修——建议 lead 建一张简单的问题单表（编号 / 严重级 / 文件:行 / 责任人 / 状态），W5 只填与复核，避免 reviewer 直接改代码把「独立复审」变成「自审」。

---

## 附：审查依据（关键实测记录）

- `npx tsc --noEmit` → 0；`npx vitest run` → 63 files / 930 tests passed。
- `node scripts/smoke-file-protocol.mjs` → `smoke ok`（dist 时间戳 2026-12-16，早于 HEAD 2026-12-30，仅作工具链可用性佐证）。
- CSS 变量审计（`src/main/**/*.vue|css`）：`:root` 定义 107 个，`[data-theme="dark"]` 覆盖 28 个，主窗口实际使用 84 个；被使用但现有 dark 块未覆盖、且不属于排版/字体类的变量共 26 个（含只在 `tokens.css` 内部间接引用的 `--jade-600/700` 等，直接出现在组件样式里的子集见 M5 清单）。
- 对比度实测（WCAG）：`#C03A36 on #1A1917` = 3.26:1；`#A86C0C on #1A1917` = 4.03:1；`#C8552F on #1A1917` = 4.01:1；`#C62828 on #1E1C18` = 3.03:1；`#FFFFFF on #2FB39A` = 2.61:1；`#615E53 on #1A1917` = 2.71:1。
- git：`origin/main` = `fdfb226`（v1.0.0）；`main` = `0c92c4b`（领先 13 commits、55 文件不同）；工作区 1 个已修改文件 `SourceManagerDialog.vue` + 19 个未跟踪 docs 文件（其中 `docs/_*.png` 约 4.9 MB）。
- `%TEMP%\apipush.cjs` 实读：硬编码 `git diff --name-status 0ddd3a1 0c92c4b`、固定 message「fix(review): 1.0.1 审核整改…」、`parents:[old]`、从工作区读文件生成 blob。
- 参考模拟稿与仓库旧稿：`墨玉阅读-浮玉-UI重构模拟_Liquid-Glass.html` 91,900 B / 1,504 行（含 `rail-pill`、`hero`、`up-card`、`inspector`、暗色块 37-48 行、`TITLES` 映射 1049-1053 行、`openPalette` 1359 行）；`docs/ui-redesign-mockup-liquid-glass.html` 26,015 B、标题「墨玉阅读 · Liquid Glass 改版模拟」，两者不同。
- 截图基建：`scripts/capture-ui-screens.mjs`（1,069 行；CDP + `Emulation.setDeviceMetricsOverride` + `Page.addScriptToEvaluateOnNewDocument` 注入 mock；`--headless=new --disable-gpu`）；`scripts/ui-shot-fixture.json`（75 本书、4 本有更新、3 本有 `lastReadAt`、含 `seed=empty` 场景）；本机 Edge 路径存在。
