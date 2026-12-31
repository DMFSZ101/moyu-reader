# 墨玉阅读 1.4.0「浮玉」UI 改版独立复审报告（W5）

> 复审对象：工作区未提交的 1.4.0 改版（基线 `67dd91e`，Step 0 后）
> 复审人：reviewer-agent（W5，独立于实施者；仅新增本文件，未改任何源码 / 测试 / 脚本 / 截图，未 commit）
> 复审日期：2026-12-31 13:14–13:25（初版）；**复审修订 2（收尾复核）：2026-12-31 13:39–13:45**
> 权威依据：`docs/FUYU-1.4.0-PLAN.md`（含 §8 修订 v2）、`docs/FUYU-1.4.0-PLAN-REVIEW.md`（M1–M9 / S1–S11 / 4.1–4.2）、`docs/FUYU-1.4.0-SHOTS-REPORT.md`、`docs/FUYU-1.4.0-TEST-MIGRATION.md`、参考模拟稿 `<本机设计稿目录>/墨玉阅读-浮玉-UI重构模拟_Liquid-Glass.html`

---

## 一、结论：**通过**（复审修订 2 · 收尾复核后）

初版列出的 3 个发布前条件（R1/R2/R4）及建议项 R5/R7/R8 已全部修复并经收尾复核关闭；R3/R6/R9/R10 已按「低优先 / 有意弃用 / 可接受」在计划 §9.1/§9.3 与源码注释中登记接受。**无剩余阻塞项。**

收尾复核确认（详见 §六）：

- **R1 已关闭**：`BookCard.vue` `.update-badge` 改主题无关浅底深字 `#FBEFE4` / `#8A4A1E`（实算 **6.03:1**，边框 `#E6C3A4`），刷新后的 `02-shelf-dark.png` 中 4 张卡（浅色/深绿封面）徽标均清晰可读；`01-shelf-light.png` 同步正常。
- **R2 已关闭**：`DailyRecommendDialog.vue:279-294` 成功/正常空态 footer 新增「书源管理」→ `emit('open-sources')`（`v-if="!loading && (items.length || !error)"`）；错误态仍只走 `.err` 的「去书源管理」。`23-daily-recommend.png` footer 为 `["书源管理","换一批","关闭"]` 单行不溢出；capture-fuyu 最终轮 **entry-3 成功态书源管理入口 PASS**（真实点击 → 弹窗关闭 → 书源视图 78 行，且已收紧为硬断言，缺失即 FAIL）。
- **R4 已关闭**：`docs/FUYU-1.4.0-SHOTS-REPORT.md`（13:38 更新，最终版）已用复审修复后最终一轮真实运行重写：**315/315 PASS、0 失败、0 跳过**（场景 140/140、文件 48/48、行为 38/38、几何 89/89），24 张 PNG 已刷新（13:35:18–13:36:15），F1–F6 全部关闭，旧结论明确标注过期。
- **R5 已关闭（残留已登记）**：`.head-upd` 浅色改 `#9A4424`（on `#F5F3ED` 实算 **5.87:1**，on 玻璃约 6.13:1），`.up-tx span em` 浅色改 `#96411F`（白底 **6.83:1**，暗色仍走 token 9.29:1）；`.update-badge` 浅色随 R1 变 6.03:1。搜索 placeholder（`--text-4`）未改，已由 lead 在计划 §9.1 登记为可接受小项（有 `aria-label`，占位符非必要标签）。
- **R7 已关闭**：`ReaderSettingsDialog.vue:239` 现为 `<section class="dialog" role="dialog" aria-label="阅读设置">`，已无 `aria-modal`；5 tab 几何/视觉无变化。
- **R8 已关闭**：`test/fuyuRedesign.test.ts` 33 → **37 用例**（新增 4：`main.ts` 首帧主题 `:137`、既有 `--r-sm/md/lg/xl` 值未变 `:207-214`、Stats/Source embedded Esc/遮罩守卫 `:381-387` ×2）；全量 **64 文件 / 967 用例全绿**。
- **R3/R6/R9/R10 已登记接受**：见 §二状态列与 §六.2，均不阻断发布。
- **门禁（收尾复核重跑）**：`npx tsc --noEmit` → 0；`npx vitest run` → **64 files / 967 tests passed**；`node scripts/smoke-file-protocol.mjs` → `smoke ok`；`dist` 13:31:52 晚于全部 `src`（最新 13:30:31）；24 张 PNG 13:35:18–13:36:15（7,628,088 B，最小 166,514 B > 8 KB）。

剩余仅 1 条非阻塞边缘观察（R11，§六.3，可选收紧不影响本次发布），以及计划内发布动作：复审期间 lead 已于 13:39:29 将 `package.json`/`plugin.json` 版本 bump 为 **1.4.0** 并重建 `dist`（13:39:29–13:39:36；`dist/plugin.json` 已为 1.4.0），复审在 bump 后重跑全量 vitest（967 通过）、`pluginManifest`（2 通过）与 smoke（ok）。剩余仅 lead 的显式清单 commit/push 与远端 tree 校验；真实 uTools/Electron 与 `@supports` 无 blur 环境仍需实机复核（交付说明已按要求如实声明）。

---

## 二、问题单

| 编号 | 严重级 | 文件:行 | 问题与证据 | 建议 | 责任人 | 状态 |
|---|---|---|---|---|---|---|
| **R1** | **中（发布前修）→ 已关闭** | `src/main/components/BookCard.vue:395-410`（关联 `src/main/tokens.css:175-177`） | **暗色下「更新 +N 章」徽标对比度严重不足**。`.update-badge` 用 `background: var(--accent-soft)` + `color: var(--accent-600)`；暗色块把 `--accent-soft` 改为 `rgba(255,171,143,.10)`（近透明）、`--accent-600` 改为 `#ffab8f`，而徽标叠在**固定浅色/绿色封面**上。WCAG 计算：`#ffab8f` on 封面 `#F2EFE8` ≈ **1.59:1**、on `#D5F0E7` ≈ **1.52:1**、on `#0F7261` ≈ **3.19:1**。`docs/fuyu-1.4.0-shots/02-shelf-dark.png` 放大后「更新 +3 章 / +2 章」近乎不可辨（同图 01 浅色为 3.8–4.0:1，也偏边界）。根因是封面叠加层消费了随主题反转的 token。 | 让 `.update-badge` 与主题解耦（如 `background: rgba(255,250,246,.94); color:#A94228; border-color: rgba(200,85,47,.35)`），或加 `html[data-theme="dark"] .update-badge` 覆盖；顺手把浅色也提到 ≥4.5:1。修后重拍 `02-shelf-dark.png` 并复核。 | W2（shelf-agent） | **已关闭**（复核通过：`#FBEFE4`/`#8A4A1E` 6.03:1，02 刷新清晰） |
| **R2** | **中（发布前定夺）→ 已关闭** | `src/main/components/dialogs/DailyRecommendDialog.vue:211-216`；`src/main/App.vue:458` | **每日推荐成功态无「书源管理」入口，契约入口③默认路径不可达**。`@open-sources` 只在 `v-if="error"` 的 `.err` 内有「去书源管理」按钮；默认 fixture 成功态 footer 仅 `换一批 / 关闭`（截图 23，SHOTS-REPORT §4③ 记录「成功态未触发、错误态 PASS」）。App.vue:458 的 `@open-sources="dailyRecommendOpen = false; view = 'sources'"` 绑定本身正确，错误态可进书源视图；但计划 §8.1/§3.1 把「每日推荐里的书源管理」列为三处入口之一，并要求截图脚本走通。 | 二选一：(a) 成功态 footer 增加「书源管理」按钮 → `emit('open-sources')`，同步 `scripts/capture-fuyu.mjs` ③ 走成功态断言并重拍 23；(b) lead 在计划/验收清单中正式修订契约与环境说明，登记为已知偏差（明确「书源入口仅在每日推荐错误态可达」），并同步 SHOTS-REPORT。 | lead 决策；选 (a) 时由 W3/lead 改 DailyRecommendDialog.vue（当前不在 W1–W4 清单内） | **已关闭**（选 (a)：`DailyRecommendDialog.vue:279-294` footer 按钮，23 刷新 3 按钮单行，entry-3 成功态 PASS/硬断言） |
| **R3** | 低 | `src/main/components/Bookshelf.vue:124-126`、`:630`；`test/fuyuRedesign.test.ts:251-260` | **`update-notice` 条件永假（死分支）**。`showUpdateNotice` 已含 `updatedCount > 0`，模板又写 `v-if="showUpdateNotice && !updatedCount && !hasQuery"` ⇒ 恒 false。启动更新条、`topUpdatedBook` 的「新章速览」按钮在 UI 上永不出现；旧测试与新测试只做字符串/v-if 文本断言，无法发现不可达。用户能力未丢：有更新行提供「查看全部 / 看新章」，书卡徽标仍可开「新章速览」。这是照 §8.3-13 字面写法产生的副作用。 | 明确取舍并注释：若确认被「有更新」行取代，把 `showUpdateNotice`/模板条件整理为显式弃用（保留旧测试所需标记即可），并在 §8.10 登记「启动更新条被有更新行替代」；避免留下看似生效的死代码。 | W2 + lead | **已登记接受**（`Bookshelf.vue:124-128` 已注释说明有意弃用，计划 §9.1/§9.3 登记；不阻断） |
| **R4** | **中（提交前更新）→ 已关闭** | `docs/FUYU-1.4.0-SHOTS-REPORT.md`（§2/§7/§10，mtime 13:02:31） | **截图报告过期，与最终代码/最终截图不一致**。报告仍把 F2（搜索态 hero/更新行）、F3（分页方式换行）、F4（快捷键标签折行）、F5（Ctrl K 与 × 同显）、F6（导入按钮对比度）列为待修/未触发；实际代码在 13:05–13:07 已修（`Bookshelf.vue:206,660,687,630`；`ReaderSettingsDialog.vue:776-778,920-950,1038-1046`；`App.vue:399-400`；`ImportButton.vue:121-129`），截图在 13:11:57–13:12:59 重拍（07/08/15/16 可见已修）。报告中的文件大小、问题清单与「给 lead 的结论摘要」均已过期。 | 以最终一次 `capture-fuyu.mjs` 的真实 stdout/RESULT_JSON 与最终 PNG 重写 §2/§3/§7/§8/§10：标注 F2–F6 已修复并保留证据，F1 仍待定夺，更新文件大小/时间/断言计数。 | lead（W0） | **已关闭**（报告 13:38 重写为最终版：315/315、0 fail/skip、F1–F6 关闭、24 图 13:35–13:36 刷新、旧结论标注过期） |
| **R5** | 低（可访问性） | `Bookshelf.vue:1382-1389`、`:1323`；`BookCard.vue:404`；`App.vue:739` | **浅色下若干新增小字对比度低于 4.5:1**：`.head-upd`（11.5px/600，`--accent-600 #C8552F` 在玻璃 `#FAF8F2` 上 **4.12:1**、在 `#F5F3ED` 上 **3.95:1**）；`.up-tx span em`「+N 章」（11px/600，白底 **4.38:1**）；`.update-badge` 浅色约 **3.8–4.0:1**；topbar 搜索 placeholder `--text-4 #9B9586` 在浅底约 **2.7–3.0:1**。深色对应值已达标（accent-600 9.29:1、text-4 4.94:1）。 | 浅色小字改用更深的橙（约 `#A9432A`）或 `--brand-ink`/`--text-2`；placeholder 可用 `--text-3`。非阻断。 | W2 / W1 | **已关闭**（`.head-upd` `#9A4424` 5.87:1 / 玻璃 6.13:1、`.up-tx em` `#96411F` 6.83:1；placeholder 残留由计划 §9.1 登记接受） |
| **R6** | 低（代码质量） | `src/main/components/dialogs/ReaderSettingsDialog.vue:1038-1046` | **CSS 规则重复**：尾部「窄面板内部规则覆盖」块再次声明 `.appearance / .preview-col / .form-grid,.shortcut-grid / .field / .tabs / .foot`，与上文 `:733`、`:750`、`:764-778`、`:993`、`:1024-1035` 已改过的规则重复（同值或覆盖），无视觉故障但增加维护歧义。 | 合并为单处（保留生效值即可）。 | W3 | **已登记接受**（计划 §9.1：低优先保留，无功能影响） |
| **R7** | 低（可访问性/已知偏差） | `src/main/components/dialogs/ReaderSettingsDialog.vue:238-239`、`:617-628` | **设置抽屉语义不一致**：`role="dialog" aria-modal="true"`，但 `.mask` 透明且 `pointer-events:none`（可点穿到 rail/书架/书卡），无焦点圈定。计划 §8.10 明确允许「透明可点穿（rail 仍可点）」，视觉上接受；问题是 `aria-modal="true"` 向读屏宣称模态而键盘/指针仍可操作背景。 | 若保留点穿：去掉 `aria-modal`（或改 `aria-modal="false"`）并考虑点击外部关闭；若要严格模态：恢复遮罩拦截 + 焦点圈定。至少登记为已知偏差。 | W3 / lead | **已关闭**（`ReaderSettingsDialog.vue:239` 现 `role="dialog" aria-label="阅读设置"`，无 `aria-modal`；5 tab 几何/视觉无变化） |
| **R8** | 低（测试覆盖） | `test/fuyuRedesign.test.ts:336-359`（及 tokens 段 `:160-195`） | **新测试漏了 3 类计划要求的断言**：① S7「embedded 禁 Esc + 点遮罩不关闭」的守卫（已实现于 `StatsDialog.vue:24,32`、`SourceManagerDialog.vue:269,277`，但测试只断言 prop/class/aria-modal/`.mask.embedded`）；② M6「既有 token 值只增不改」（`--r-sm:8px/--r-md:12px/--r-lg:16px/--r-xl:20px` 与 `:root` 的 `--brand`/`--jade-600` 未被锁）；③ M6.3 `main.ts` 首帧主题初始化未断言。均为「实现已有、测试未锁」，非行为缺陷。 | 在 `fuyuRedesign.test.ts` 补 3–4 条静态断言：embedded 守卫、既有 `--r-*`/`--brand` 值、`main.ts` 的 `ui/theme` 早初始化。 | W4 | **已关闭**（新增 4 用例：`main.ts` 首帧 `:137`、既有 `--r-*` 值 `:207-214`、Stats/Source embedded 守卫 `:381-387` ×2；33→37，全量 967 通过） |
| **R9** | 低（视觉·可选） | `src/main/components/Bookshelf.vue:1184-1200` | **窄窗 hero 小封面英文样例书名断行**：800×600 截图中显示 `accep / t- / sample`（`overflow-wrap:anywhere` + 92px 封面；仅 fixture 英文名，中文正常）。另 `12/14` 中第三张更新卡在 800 宽被右缘裁切，属横向滚动区（SHOTS-REPORT F7 已确认为非缺陷）。 | 可选：`.hero-cover-name` 加 `word-break: keep-all` 或按长度缩字号；不改亦可。 | W2 | **已登记接受**（计划 §9.1：仅 fixture 英文名，可接受不改） |
| **R10** | 低（性能·可选） | `src/main/components/BookCard.vue:471-480` | `.hover-more` 新增 `backdrop-filter: blur(6px)`，不在导航层；仅 hover 时单个 27px 按钮出现，实测无问题，但与计划「backdrop-filter 仅导航层」的字面表述略有出入（其余 rail/topbar/tool-panel/嵌入外框/设置抽屉均在导航/浮层，列表与卡片未用）。 | 可去掉该小范围 blur（用半透明底已足够），或登记为可接受的例外。 | W2 | **已登记接受**（计划 §9.1：仅 hover，可接受不改） |

> 另有 1 处文案打磨（可选，不单列）：统计视图 topbar 副标题固定为「阅读统计」（`App.vue:105`），与嵌入卡片标题「阅读统计」重复；计划 S4 只要求静态，可按需改为「今日阅读 · 连续天数 · 书籍排行」之类。

---

## 三、已验证通过项清单（按复审任务 A–E）

### A. 契约落实

| 项 | 结论 | 证据 |
|---|---|---|
| **M1 三处书源入口** | ✅（入口③成功态已补并复核，见 §六） | `App.vue:229-232` `openSourcesFromSearch()` 设 `view='sources'`；`:418` `@sources="view = 'sources'"`；`:458` 每日推荐 `@open-sources="dailyRecommendOpen = false; view = 'sources'"`；旧 `sourceManagerOpen` / `statsOpen` 已完全移除（`fuyuRedesign.test.ts:84-87`；App 全文无残留）。实际走通：rail→书源、在线搜书 footer「书源管理」→书源视图、更多菜单→书源管理、每日推荐错误态「去书源管理」→书源视图；**R2 修复后成功态 footer「书源管理」也走通**（`DailyRecommendDialog.vue:279-294`，SHOTS-REPORT 最终版 §4③ PASS/硬断言）。 |
| **M2 v-show 状态保留** | ✅ | `App.vue:409/434/437` 三视图均 `v-show`，书架不卸载；`fuyuRedesign.test.ts:73-82` 锁 `v-show` 且禁止 `<Bookshelf v-if="view==='shelf'">`。CDP 行为断言（SHOTS-REPORT §3.7）：列表视图→统计→回书架 `.grid.is-list` 仍在且按钮仍列表态；`.list-scroll.scrollTop 240 → 240`；排序「阅读历史」+ 分类「武侠」+ 多选 2 本 + 计数/首卡 before/after 快照一致。 |
| **M3 保留清单** | ✅（`update-notice` 为死分支见 R3） | 逐项核对：① topbar 搜索 `aria-label/placeholder/v-model shelfQuery/Enter→openGlobalSearch/Esc 清空/×/Ctrl+K`：`App.vue:382-401, 129-144, 277`；Bookshelf 以 `props.query` 过滤 `:138-143`、`clearQuery()` `:242-244`。② `ImportButton` 在 topbar `@imported="reload"`：`App.vue:402-405`，attrs 透传到内部 button（`ImportButton.vue:7,90`）。③ 在线搜书按钮 `action-row`：`Bookshelf.vue:486`。④ `cat-menu`（3 列）`:500` 附近（测试 `homeRedesign` 通过）。⑤ `upd-filter`：测试 `bookUpdates` 通过、截图 17。⑥ 排序 `aria-label="排序方式"` `:742`。⑦ 多选 `.selbar` 全选/清空/批量分类/批量删除/批量导出 TXT：`Bookshelf.vue:646-655`、批量分类弹窗 `:814-826`。⑧ `view-switch` 网格/列表、`aria-pressed`：`:761-768`。⑨ 今日 `todayMinutes`：`:769`。⑩ 关闭阅读器：`homeRedesign` 通过、App `onCloseReader`。⑪ 更多菜单 11 项 + 每行本数滑块 4–8（`min=4 max=8 step=1`、`onColumnsInput`、`menu-setting`/`ms-scale`）：测试 `:227-234` 通过、截图 19。⑫ 每日推荐 `.head-daily`（`i-sparkle`、`daily-recommend`）在书架头：`:714-722`，不在 hero。⑬ `update-notice`/`本书有更新`/`topUpdatedBook`/`showUpdateNotice` 源码保留且条件 `!updatedCount` 去重：`:124-133, 630-644`（副作用见 R3）。⑭ 计数原文 `显示 <b>{{ sortedBooks.length }}</b> / <b>{{ books.length }}</b> 本`：`:713`。⑮ 三空态 + `es-ico`/`empty-actions`：`:796-811`。⑯ 帮助与反馈 / 忽略名单小弹窗：`:61-63, 828+`（`uiPolishReview` 通过）。⑰ 主网格 `<BookCard @toggle-select="toggleSelect($event.id)">`：`:779-794`；hero/更新卡未复用 BookCard（独立 `hero`/`up-card` 结构 `:660-709`）。⑱ `.shelf` 与 `.list-scroll`：`readerTypography` 通过。⑲ Bookshelf 无本地搜索框/ImportButton/旧 Ctrl+K/`onQueryInput`/`onSearchEnter` 死代码（`fuyuRedesign.test.ts:236-240`、迁移后测试通过）。 |
| **M4 设置面板** | ✅ | `ReaderSettingsDialog.vue:617-637` `.mask` 右对齐/透明/`pointer-events:none`，`.dialog` 宽 `min(420px,100%)` 满高、`--glass-2` + `blur(26px) saturate(180%)`、`--glass-border`、`--r-fuyu-xl` 回退 28px、`--shadow-glass`；内部 `.appearance` 单列（`:733`）、`.preview-col static`（`:993`）、`.form-grid/.shortcut-grid` 单列（`:764-778`）、`.field 84px`（`:750`）、`.tabs nowrap/overflow-x auto`（`:696-700`）、`.foot wrap`（`:1024-1026`）；`padding: 18px 24px 68px` 与 `scroll-padding-bottom` 原样保留（`:721`），`designReviewRound2` 通过。截图 07–13 与几何断言：5 tab × 1280×900 / 800×600 全部 `panel/dialog/body/tabs/foot scrollWidth == clientWidth`（SHOTS-REPORT §5.1）；仅 CSS 改动、模板/AI 文案未动（`readerAiUi` 通过）。 |
| **M5 tokens / dark** | ✅（暗色徽标已改主题无关浅底深字，见 §六） | 唯一 dark 块 `html[data-theme="dark"]`（`tokens.css:127-204`；`fuyuRedesign.test.ts:167-172` 剥注释后计 1 个）；补齐 success/warn/danger/info/accent `-50/-600`、`--accent-soft/-line`、`--jade-50..900`、`--paper-0..400`、`--text-1..4`、`--border-*`、`--hairline`、`--glass*`、`--shadow-glass/card`、`--ring/--glow`、`--brand-*`；暗色对比度实算：danger 7.45、warn 10.31、success 9.77、accent-600 9.29、text-4 4.94、text-3 5.62、brand-ink 11.93、rail 激活 6.80、`--text-on-brand` 在 brand 上 6.36（白字问题已由 `--text-on-brand` 深色值解决）；`@supports not(backdrop-filter)` 实色兜底存在于 `theme.css:58-80` 及各浮层 scoped 样式（含设置抽屉 `aria-label="阅读设置"` 选择器，已核对存在）。未新增第二套 dark 值。 |
| **M6 归属与既有值** | ✅ | `tokens.css:83` 既有 `--r-xs/r-sm/r-md/r-lg/r-xl/r-2xl/full` 值原样，新增 `--r-fuyu-sm/md/lg/xl`；`:root` `--brand: var(--jade-600)` 与 `--jade-600:#0F7B68` 未改（`reader` 共用不受影响）。归属文件：`ImportButton.vue` 仅样式/错误色（逻辑字符串未动，`importError` 通过）、`EmptyState.vue` 仅 `width:100%` 与 `padding: clamp(32px,8vh,80px) 16px`、`main.ts` 仅首帧主题初始化（`git diff` 已核对）、`Header.vue` 仅样式与注释。sprite 未动（`git status` 无 `src/shared/**`；`iconSystem` 49 个 symbol 通过；太阳/月亮为 App 内联 SVG `App.vue:358-364`）。 |
| **S7 embedded 禁 Esc** | ✅（R8 已补测试锁定） | `StatsDialog.vue:24` / `SourceManagerDialog.vue:269`：`if (props.embedded) return`；`onMaskMousedown` 在 embedded 下不关闭（`StatsDialog.vue:32-34` / `SourceManagerDialog.vue:277-279`）；`:aria-modal="props.embedded ? undefined : 'true'"`（`StatsDialog.vue:81` / `SourceManagerDialog.vue:287`）；`fuyuRedesign.test.ts:381-387` 已断言两者。 |
| **S8 主题** | ✅ | `App.vue:40-67` 读写 `ui/theme` 全 try/catch；`:74` 应用 `dataset.theme`；`:122-127` 切换并持久化；`:350-356` `aria-pressed` + 动态 `aria-label`；`:182-188` `onBackupImported` 重读并重放主题；`main.ts:16-23` 挂载前首帧初始化。截图脚本真实点击 rail 主题按钮验证 light/dark 的 `dataset.theme`、`aria-pressed`、label、`body`/`.rail` 计算背景色，再切回 light（SHOTS-REPORT §2.2）。 |
| **M8 smoke 锚点** | ✅ | `App.vue:296` `<div class="sr-only">墨玉</div>` 为 `<template>` 第一个节点（`fuyuRedesign.test.ts:141-149`）；复审实测 `node scripts/smoke-file-protocol.mjs` → `smoke ok`（exit 0）。 |

### B. 代码质量与风险

| 项 | 结论 | 证据 |
|---|---|---|
| 改动范围白名单 | ✅ | `git diff --name-only 67dd91e` = 12 个 `src/main/**` 文件 + `test/homeRedesign.test.ts` + `test/shelfSearch.test.ts`；未跟踪 = `docs/FUYU-1.4.0-{PLAN,PLAN-REVIEW,SHOTS-REPORT,TEST-MIGRATION}.md`、`docs/fuyu-1.4.0-shots/`（24 PNG）、`scripts/capture-fuyu.mjs`、`test/fuyuRedesign.test.ts`。**未改** `node/**`、`src/reader/**`、`src/preload*`、`preload*`、`src/shared/**`、`node_modules`、`package.json`、`plugin.json`、旧截图脚本/fixture；业务/数据写入逻辑（storage、importer、sourceStore、stats、bookUpdates）无改动。`git diff --check 67dd91e` 无输出。 |
| 危险调用 / 远程脚本 / 敏感信息 | ✅ | 对 `git diff 67dd91e -- src/main` 搜 `eval(` / `new Function` / `remote` / `http(s)://` / `<script` / `fetch(` / `require(`：仅命中 `<script setup lang="ts">`。`dist/index.html` 仅 `<script src="./app.js">` 本地脚本。`scripts/capture-fuyu.mjs` 仅本地 `http://127.0.0.1:<port>/json/list`（CDP）与 fixture 示例 URL，仅开发脚本、不进 dist；无 token/secret/password。 |
| CSS 冲突 / 重复 / 无效 | ⚠️ 仅 R6 | 未发现无效规则或明显层叠冲突；`@supports` 兜底选择器与各组件实际 class/aria-label 对得上（`.glass`/`.rail`/`.topbar`/`.tool-panel`/`.view-embed .dialog`/`.mask.embedded .dialog`/`.mask .dialog[aria-label="阅读设置"]`）；仅设置面板尾部有重复声明（R6）。 |
| 暗色低对比 | ⚠️ R1 + R5 | 语义 token 组合全部达标（见 M5 实算）；仅封面叠加徽标因消费主题 token 在暗色失效（R1），以及浅色若干小字略低于 4.5:1（R5）。 |
| 性能（backdrop-filter 范围） | ✅（R10 可选） | `backdrop-filter` 出现在 `theme.css .glass`（rail/topbar）、`Bookshelf .tool-panel`、`StatsDialog/SourceManagerDialog` embedded `.dialog`、`ReaderSettingsDialog .dialog`；卡片/列表/hero/统计卡均未用；额外仅 BookCard `.hover-more` 27px hover 态 6px blur（R10），影响可忽略。未用 `will-change` 常驻。 |
| 无障碍（aria/role/键盘） | ✅（R5/R7 备注） | rail：`nav aria-label="视图"`、三按钮 `aria-label` + `data-view` + `aria-current="page"`（`App.vue:307-347`）；主题按钮 `aria-pressed` + 当前状态文案；设置按钮 `aria-label="阅读设置"`；搜索 `aria-label="搜索书架"`、清空 `aria-label="清空搜索"`、Esc 清空、Ctrl/Cmd+K 全局聚焦（非书架先切回）；嵌入统计/书源 `role="dialog"` + `aria-label="阅读统计"/"书源管理"`、非模态不设 `aria-modal`；弹窗关闭按钮有 aria-label；跳过装饰 `aria-hidden`；`prefers-reduced-motion` 规则覆盖 transition/animation/scroll-behavior（`theme.css:156-162`）；无 `html.reduce`。设置抽屉 `aria-modal` 与可点穿不一致见 R7。 |
| v-show 隐藏视图焦点/滚动污染 | ✅ | `v-show` 为 `display:none`：隐藏的 stats/sources 子树不在 tab 序、不可聚焦；`.view-shelf` 隐藏时 Bookshelf 仅保留内部状态，`.content--shelf`（`overflow:hidden; padding:0`）与 `.content--stats/.content--sources`（`overflow-y:auto`）互斥切换（`App.vue:772-808`）。CDP 实测切到统计时 `.view-shelf` rect 0 但 `.grid.is-list` 仍在 DOM；返回后列表视图、排序、分类、多选、`scrollTop` 全部一致（SHOTS-REPORT §3.7）。 |

### C. 测试完整性

| 项 | 结论 | 证据 |
|---|---|---|
| `test/fuyuRedesign.test.ts`（33 用例） | ✅（漏项见 R8） | 逐条核对 380 行：rail 三视图/可访问名/active、三视图 `v-show` 且禁止 Bookshelf `v-if`、旧 `sourceManagerOpen/statsOpen` 不存在、embedded 挂载与关闭回 shelf、三处书源入口（`@sources`/`@open-sources`/`openSourcesFromSearch`）与统计入口、topbar 搜索（aria-label/placeholder/`v-model shelfQuery`/Enter `openGlobalSearch`/Ctrl+Cmd+K）、ImportButton `@imported="reload"`、主题持久化/`dataset.theme`/`aria-pressed`/备份恢复重放、诊断条、`sr-only 墨玉` 首节点、Header 仅品牌、tokens 新变量/唯一 dark 块/dark 覆盖清单、Bookshelf 工具行+8 emit+滑块+每日推荐+更新去重+计数+三空态+多选+帮助/忽略、hero（`hero/hero-cover/hero-go/continueBook/bookLastReadAt/继续阅读/开始阅读/emit('open', continueBook)`）、`up-card`+`看新章`+`updates-(row|area)`、BookCard 全部保留钩子+3:4+≥24 hex、Stats/Source embedded 外壳与清空/脚本确认/安全说明/`全部测速`=1、ReaderSettings 右侧玻璃+单列+`.body padding`。断言均为源码级且不锁像素/具体色值，符合仓库无 jsdom 的测试风格。 |
| `homeRedesign.test.ts` 迁移（:28-45） | ✅ 未削弱语义 | 原 Bookshelf `.search`/placeholder/`@input="onQueryInput"`/`@keydown.enter.prevent="onSearchEnter"`/`导入书籍` 迁为对 App 的断言（`aria-label="搜索书架"`、placeholder、`v-model="shelfQuery"`、`@keydown.enter.prevent="openGlobalSearch(shelfQuery)"`、`ImportButton`、`导入书籍`、`@imported="reload"`），并新增 Bookshelf 反向断言（不含搜索框/ImportButton）。`tool-panel`/`toolbar-line`/`action-row`/`在线搜书` 保留。 |
| `shelfSearch.test.ts` 迁移（:36-52） | ✅ 未削弱语义 | `update:query` 类型、Header 反向、App `shelfQuery`/`v-model:query="shelfQuery"`、Bookshelf props 签名/`filterBooksByQuery(…props.query`/计数原文/`没有找到匹配的书`/`filterBooksByQuery` 纯函数用例全部保留；把 `onQueryInput→update:query` 改为 `function clearQuery()` 内 `emit('update:query', '')` + App 端 `v-model` 覆盖，并加 Bookshelf 反向断言不含本地搜索。 |
| 其余读源码测试 | ✅ | 仅改上述 2 个旧测试文件（`git diff --name-only` 无其他 `test/**`）；`readerTypography.test.ts:56` 的 `.tagrow {` 脆弱哨兵未改但通过；`bookUpdates`/`dailyRecommend`/`newChapterBrief`/`designReviewRound2`/`uiPolishReview`/`bookshelfSelection`/`iconSystem`/`preloadDiag`/`ipcMessageClone`/`importError`/`readerAiUi`/`pluginManifest` 全部在 64 文件全量中通过。 |
| 计划要求但未覆盖的断言 | ⚠️ R8/R3/R2 | ① S7 embedded 守卫未断言；② M6 既有 token 值未锁；③ `main.ts` 首帧主题未断言；④ 每日推荐成功态书源入口无断言（功能缺失 R2）；⑤ `update-notice` 只做文本断言，未验证可达性（死分支 R3）。 |

### D. 视觉复审（对照模拟稿 + §8.10 已知偏差）

已逐张查看 `docs/fuyu-1.4.0-shots/01`–`23` 及 `99`（1280×900 / 800×600，浅/深）。

| 区域 / 截图 | 结论与观察 |
|---|---|
| rail 品牌区 + 导航 + 底部（01/02/14） | ✅ 品牌块（松玉渐变 logo 方块 + 衬线「墨玉」）、三导航胶囊、激活态白卡 + 玉色图标/文字、底部太阳/月亮与滑杆图标；800×600（14）收为 58px 图标模式，品牌/导航/底部均未挤压或截断。`.brand-tag`「工位上的隐秘书房」被 `display:none`（`Header.vue:85`）——模拟稿 rail 仅有「墨」logo 块，视觉无违和，但与计划 3.1「图标+墨玉+小字」字面略异，可登记为偏差（低，不单列问题单）。 |
| topbar 搜索区（01/02/15/16/17） | ✅ 左标题（衬线）+ 副标题，右搜索框（放大镜 + placeholder + Ctrl K）与绿色「+ 导入」；搜索有值时 × 替代 Ctrl K（F5 已修，15 可见）；16 空态无 hero/更新行，空态居中首屏可见（F2 已修）；导入按钮渐变加深后白字 6+（F6 已修）。统计页副标题「阅读统计」与卡片标题重复（可选打磨）。 |
| tool row（01/02/14/17/18） | ✅ 玻璃小浮面：地球（在线搜书）、分类/有更新筛选（3 列 popover 在测试中）、多选、关闭阅读器、更多；多选时 `.selbar` 嵌入并排 5 个批量动作不溢出（18；`scrollWidth==clientWidth 1116/1116`）；800×600 允许 wrap 且实测未换行、无溢出。 |
| hero（01/02/14/17） | ✅ 深松玉渐变 + 光晕 + 斜置小封面 + 继续阅读 eyebrow + 衬线大书名 + `已读 67%` + 进度环 + 白色胶囊按钮；与模拟稿一致，无摘录/章节 eyebrow（§8.10 已登记）。800×600 小封面英文 fixture 名断行 `accep/t-/sample`（R9，低，中文正常）。 |
| updates row（01/02/17/18） | ✅ 「有更新 4 本 + 查看全部 →」+ 4 张白色横卡（小封面、书名、`+N 章`、看新章胶囊）；`update-notice` 不与新行同现（去重生效，但导致旧条永不出现，R3）；800×600 第三卡右缘裁切为横向滚动区（已知 F7，非缺陷）。 |
| 书架头 + 卡片网格（01/02/17/18/19） | ✅ 「我的书架」+ 计数胶囊 + 每日推荐 + `4 本有更新` + 右对齐排序/视图/今日；卡片圆角 12px、封面 3:4、八套暖宣/松玉调色板、渐层书脊、底部进度条、悬停；多选态勾选环/勾清晰（18）；更多菜单 11 项 + 每行本数滑块完整落在视口（19）；无错位/溢出。浅色小字对比边界见 R5（已修）；深色封面更新徽标见 R1（已改主题无关浅底深字，复核见 §六）。 |
| 统计（03/04） | ✅ 嵌入玻璃卡：4 统计卡（今日/近 7 天/连续/已读字数）、7 天柱状图（今天柱用亮玉色，暗色不再墨绿不可见）、书籍排行（#1 徽标暗色深墨字 + 亮玉底 6.36:1）、关闭按钮；浅/深一致；无溢出（`sw/cw 1118/1118`）。 |
| 书源（05/06/21） | ✅ 嵌入玻璃卡：工具栏 4 按钮 + 计数、搜索、安全说明折叠、未测提示、78 行表格（名称/API/脚本待确认标签/域名/状态/操作两行按钮）、添加面板（21）与清空确认正常；浅/深一致、无横向溢出（`table 1070/1070`）；`确认脚本` 按钮放大核对为灰字可读；表格随 `.content` 纵向滚动、表头不吸顶（§8.10/S7 可接受）。 |
| 设置 5 tab（07–13） | ✅ 右侧 420px 玻璃抽屉、透明遮罩不压暗（§8.10 已登记）、5 tab 等宽胶囊（外观/翻页/窗口与隐藏/其他/AI 功能）、底部「恢复默认/取消/保存设置」等宽一行 + 状态独占一行；F3「分页方式」已单行（自适应 / 固定字数 / 200 / 字每页，07），F4 快捷键标签已不折行（08）；800×600 抽屉 420×580 右对齐、`.body` 纵向可滚、无横向溢出；`AI 功能` 文案与开关正常（11/13）；外观预览底部在滚动边界被裁属正常滚动容器表现。 |
| 搜索 / 更新筛选 / 多选 / 空态（15–20） | ✅ 15 过滤 1 本卡片 + 计数 1/74 + ×；16 空态文案/两个动作完整首屏可见；17 有更新筛选 4 张卡 + 更新行保留；18 多选 3 本勾选 + selbar；19 更多菜单；20 空书架居中空态 + 导入/在线搜书。均无溢出、无错位。 |
| 窄窗 800×600（12/13/14） | ✅ rail 58px 图标模式；topbar 714×54、toolbar 682×48、hero/更新行/书架头/网格 5 列排布正常，顶层容器与 `.content` 无横向溢出；`今日 47′` 按 CSS 断点隐藏（设计如此）；设置抽屉 420×580 不溢出。仅 R9 小封面英文断行。 |
| 已知偏差确认（§8.10） | ✅ 均按 §8.10 验收：① topbar 搜索是书架过滤 + 回车跨书全文搜索，无命令面板（`App.vue:382-401`）；② 视图切换/更多留在书架头/工具行，topbar 仅标题/副标题 + 搜索 + 导入；③ hero 无摘录与章节 eyebrow（有进度环，`Bookshelf.vue:660-684`）；④ 统计沿用原内容（今日/连续/本周/7 天/排行，无环比/最长纪录/目标编辑）；⑤ 书源沿用原表格与启用样式（无延迟条/换源规则卡，添加面板/清空确认/脚本确认保留）；⑥ 无悬浮阅读器与入场编排；阅读器独立窗口未改；⑦ 设置抽屉透明可点穿（R7 已去 `aria-modal` 对齐语义）；⑧ 深色按改写后 tokens 验收（语义 token 达标；R1 徽标已改主题无关色）；⑨ 窄窗 rail ≤860px 收 58px 图标模式。计划 §9.1/§9.3 已补登记：`update-notice` 由更新行承接属有意弃用（R3）、每日推荐成功态已补「书源管理」（R2 关闭）、`brand-tag` 隐藏（低，可接受）。 |
| GPU / 玻璃 | ✅（按报告数据 + 抽看 99） | 99 与 01 肉眼一致；SHOTS-REPORT §6 记录 `--disable-gpu` vs SwiftShader 两轮 `backdrop-filter`/背景计算值相同，全图 meanAbsDiff 0.564、>16 差异 0.41%，无玻璃缺失。`@supports` 兜底本机 supports=true 未触发，真机/老显卡仍需实机复核（已知局限）。 |

### E. 审核红线（uTools 上架）—— ✅ 通过

| 检查 | 结论 |
|---|---|
| 远程脚本 / 动态代码 | 未新增：diff 无 `eval(`/`new Function`/`<script src=http…>`/动态 `import()`；`dist/index.html` 仅本地 `./app.js`；`main.ts` 仍只注入本地 `ICON_SPRITE`。 |
| preload / 主进程能力 | 未改 `src/preload*`、`preload*`、`node/**`；`ImportButton.vue` 只改样式/错误色，调用链仍为既有 `window.api.pickLocalBooks()`；`App.vue` 仅用 `window.utools.dbStorage` 读写本地 `ui/theme`（try/catch）。 |
| 数据外传 | 未新增任何网络请求/上报/第三方脚本；`capture-fuyu.mjs` 仅在仓库开发期本地运行（CDP 127.0.0.1 + fixture mock），不进 `dist`；新增 `ui/theme` 为本地存储键，备份恢复只重放本地值。 |
| 敏感信息 | diff 与新增脚本无 token/password/API key；示例书源 URL 来自既有 fixture。 |
| 清单文件 | UI 改版未改清单；lead 于 13:39:29 在 Step 7 将 `package.json` / `plugin.json` 版本 `1.0.12 → 1.4.0`（各 1 行，`git diff --stat` 已核对）。`features`/`cmds` 未变，`pluginManifest` 2/2 通过（bump 后复跑）。 |
| 用户数据写入 | storage/importer/bookUpdates/stats/sourceStore 未改；新增只读展示（continueBook/updatedBooks/hero/更新行）与既有 emit 转发。 |

---

## 四、门禁与实测证据（初审时点 2026-12-31 13:15–13:25；收尾复核最新数据见 §六）

| 门禁 | 结果 | 证据 |
|---|---|---|
| `npx tsc --noEmit` | ✅ exit 0 | 复审重跑（13:15） |
| `npx vitest run` | ✅ **64 files / 963 tests passed**（23.88s） | 复审重跑（13:16）；基线 930 + `fuyuRedesign` 33；无 skip/failed |
| `node scripts/smoke-file-protocol.mjs` | ✅ `smoke ok`（exit 0） | 复审在 13:11 构建的 dist 上重跑 |
| `node scripts/build.mjs` | ✅（lead 执行；复审只读不重建） | `dist/` 最新 mtime 13:11:23–13:11:25，晚于全部 `src` 最新修改 13:07:17；`dist/index.html` 206 B 仅引用 `./app.js`；dist 顶层无 capture 脚本 |
| `node scripts/capture-fuyu.mjs` | ✅ exit 0（lead 执行；复审不重跑以免改动截图） | `docs/fuyu-1.4.0-shots/` 共 **24** PNG，mtime 13:11:57–13:12:59（晚于 dist 构建与 src 修改），大小 166,514–443,541 B（全部 > 8 KB），总计 7,624,615 B；像素尺寸 1280×900 / 800×600 与视口一致（SHOTS-REPORT §5/§8 与复审抽查 `read_image` 一致）。报告断言计数：场景 140/140、文件 48/48、行为 40/40、几何 89/89、未触发 1（R2）、致命 0；注：这些数字取自 13:02 的报告，R4 要求以最终轮 stdout 复核更新。 |
| 范围门禁 | ✅ | 初轮时点 `git diff --name-only 67dd91e` 不含 `src/reader/**`、`node/**`、`preload*`、`src/shared/**`、`package.json`、`plugin.json`；复审期间 lead Step 7 新增 `package.json`/`plugin.json` 仅版本号 1 行（→1.4.0），`git diff --check` 干净；未跟踪文件均属本次交付物 |
| 版本 bump | ✅（初轮后完成，见 §六.2） | 初轮时点 `package.json`/`plugin.json` 仍 `"version": "1.0.12"`（未计为缺陷）；lead 已于 13:39:29 改为 **1.4.0** 并重建 dist（`dist/plugin.json` 1.4.0），bump 后全量 967 用例、`pluginManifest`、smoke 均通过 |

**复审方式说明**：只读检查（`git diff`/`git status`/源码阅读/只读计算对比度/`read_image` 看 01–23 与 99，并用 `%TEMP%` 临时裁剪放大核对暗色徽标与书源按钮；临时裁剪图不在仓库内）。未修改任何源码、测试、脚本、截图；未执行 `git add`/`commit`/`push`；未重建 `dist`。

---

## 五、给 lead 的处置建议（收尾复核后）

1. **复审已放行（通过）**：R1/R2/R4/R5/R7/R8 已关闭，R3/R6/R9/R10 已登记接受，无阻塞项；可进入 Step 7。
2. **Step 7 发布提醒**：版本已 bump 为 `1.4.0`（`package.json`/`plugin.json` 13:39:29）且 `dist` 已重建（13:39:29–13:39:36），复审在 bump 后已复核全量 967 用例、`pluginManifest` 与 `smoke` 通过；后续请 `git add` 显式清单（含新增 `DailyRecommendDialog.vue`、`package.json`、`plugin.json`、`docs/FUYU-1.4.0-PLAN.md`、`docs/FUYU-1.4.0-REVIEW.md`、`docs/FUYU-1.4.0-SHOTS-REPORT.md`、`docs/fuyu-1.4.0-shots/`、`scripts/capture-fuyu.mjs`、`test/fuyuRedesign.test.ts`，不要 `git add -A` 误带草稿）→ 用新 push 脚本推 main（`git diff --no-renames --name-status 67dd91e <1.4.0 commit>`、从 git 对象读内容、推送前后校验远端 tree 与远端 sha 返回）。
3. **非阻塞观察 R11（可选，不要求本次改）**：见 §六.3，`DailyRecommendDialog` 在「已有推荐 items 时『换一批』抛错」这一边缘路径下 `error` 非空且 `items.length>0`，`.err` 的「去书源管理」与 footer 的「书源管理」可能同屏出现（主路径成功/空/首次错误态均不重复）。若日后顺手清理，把 footer 条件收紧为 `v-if="!loading && !error"` 即可；不影响本次验收与入口可达性。
4. **发布说明口径**：沿用计划第 6 节 / §9.3：已在 headless Edge + fixture mock（含 GPU/SwiftShader 对照）验证，**未在真实 uTools/Electron 实机验证**；`@supports` 实色兜底未在真实不支持环境触发，需用户在 uTools 实机复核后确认；不写「已在 uTools 实测」。

---

## 六、收尾复核记录（复审修订 2，2026-12-31 13:39–13:45）

### 6.1 复审修复复核（逐项）

| 编号 | 复核动作与证据 | 结论 |
|---|---|---|
| **R1** | 读 `BookCard.vue:395-410`：`.update-badge` 改为 `background:#FBEFE4; border:1px solid #E6C3A4; color:#8A4A1E`（主题无关，不再消费 `--accent-soft/--accent-600`）；只读实算 `#8A4A1E` on `#FBEFE4` = **6.03:1**（达到 4.5:1，9.5px 小字可读）；看刷新后的 `02-shelf-dark.png`（13:35:19，414,302 B）：4 张卡（浅色封面 `雪中悍刀行` / 深绿 `重生青葱时代` / 浅粉 `灾变卡皇` / 深绿 `仙人消失之后`）的「更新 +3/+2/+12/+1 章」徽标均清晰、无发白；`01-shelf-light.png` 同步正常。 | ✅ 关闭 |
| **R2** | 读 `DailyRecommendDialog.vue:279-294`：footer 在 `v-if="!loading && (items.length || !error)"` 时渲染「书源管理」按钮（`i-db` 图标 + `@click="emit('open-sources')"`），位于「换一批 / 关闭」左侧；`error` 态该按钮不渲染，仍由 `.err` 内「去书源管理」承担（常规首次错误/无书源/无结果态均不重复）；`App.vue:458` 绑定保持不变。看刷新后的 `23-daily-recommend.png`（13:35:51，301,919 B）：成功态 footer 为 `书源管理 / 换一批 / 关闭` 三按钮单行、左侧 hint 未挤压、无溢出。读最终版 SHOTS-REPORT §4③：脚本先校验 footer 含「书源管理」并真实点击 → 每日推荐关闭 → `content--sources` + 书源管理 dialog 可见、`title="书源"`、表格 78 行 → **PASS**，且已收紧为硬断言（缺失记 FAIL 不再 skip）；未触发/跳过 0。 | ✅ 关闭 |
| **R4** | 读 `SHOTS-REPORT.md`（13:38:31，46,319 B）：标题/状态为「最终版（复审修复后）」，记录 dist 13:31:52 重建、entry-3 成功态硬断言 PASS、24 张 PNG 13:35:18–13:36:15 刷新（7.27 MB，最小 162.6 KB / 最大 433.4 KB）、**场景 140/140、文件 48/48、行为 38/38、几何 89/89、合计 315/315 PASS、0 失败/0 跳过/0 致命**；§7 最终状态表 F1–F6 全部「已修复/关闭（复测通过）」、R1/R2/R5/R7 复核通过、F7–F9 观察项；§9 新增「免过期说明」逐条标注旧版「F1 不修」「40/40」「未触发 1」「seg 换行」结论已过期。复审抽查 02/23 与报告描述一致。 | ✅ 关闭 |
| **R5** | 读 `Bookshelf.vue:1386-1398`：`.books-head .head-upd { --upd-ink:#9A4424; color: var(--upd-ink) }`，`html[data-theme="dark"]` 下切回 `var(--accent-600)`；实算 `#9A4424` on `#F5F3ED` = **5.87:1**、on 玻璃 `#FAF8F2` ≈ **6.13:1**（原 3.95/4.12）。`:1325-1327`：`.up-tx span em { --upd-ink:#96411F }`，实算 on `#FFFFFF` = **6.83:1**（原 4.38:1）；暗色 `#ffab8f` on `#1e1c18` = 9.29:1。`.update-badge` 浅色随 R1 变 6.03:1。搜索 placeholder 残留已在计划 §9.1 登记为可接受小项（有 aria-label）。刷新后的 02 中「4 本有更新」显色更沉、可读。 | ✅ 关闭（残留已登记） |
| **R7** | `Select-String` 全文件核对 `ReaderSettingsDialog.vue`：仅 `:239 <section class="dialog" role="dialog" aria-label="阅读设置">`，无 `aria-modal`；`.mask` 透明可点穿不变（计划 §8.10 允许）。SHOTS-REPORT §5.1 记录 5 tab × 1280×900 / 800×600 几何断言仍全过、视觉无变化；脚本以 `role=dialog` + `aria-label` 定位不受影响。 | ✅ 关闭 |
| **R8** | 读 `test/fuyuRedesign.test.ts`：新增 ① `:137` `main.ts` 挂载前同步应用 `ui/theme` 到 `dataset.theme`；② `:207-214` M6 既有 `--r-sm:8px / --r-md:12px / --r-lg:16px / --r-xl:20px` 值不变 + `--r-fuyu-*` 另起；③ `:381-387` 对 Stats/Source 各一条 embedded Esc/遮罩点击守卫（循环 2 条用例）。合计 4 条新用例（33 → 37）；复审重跑全量 **64 文件 / 967 用例全绿**（见 6.2），与 lead 报告一致；`homeRedesign`/`shelfSearch` 迁移未再变。 | ✅ 关闭 |

### 6.2 复审重跑门禁（13:39–13:42）

| 门禁 | 结果 | 证据 |
|---|---|---|
| `npx tsc --noEmit` | ✅ exit 0 | 复审重跑（13:39） |
| `npx vitest run` | ✅ **64 files / 967 tests passed**（33.80s） | 复审重跑（13:40）；基线 930 + fuyu 37；无 skip/failed |
| `node scripts/smoke-file-protocol.mjs` | ✅ `smoke ok`（exit 0） | 复审在 13:31:52 重建的 dist 上重跑 |
| 构建新鲜度 | ✅ | 首轮修复后 `dist` 13:31:52–13:31:55 重建；lead 13:39:29 bump 版本后再次重建 `dist` 13:39:29–13:39:36（`dist/plugin.json` 已为 1.4.0），晚于全部 `src` 最新修改 13:30:31（`DailyRecommendDialog.vue`）与版本修改 13:39:29；`dist/index.html` 仍仅引用本地 `./app.js`；dist 无 capture 脚本 |
| 截图 | ✅（lead 执行；复审只读复核，不重跑以免改动截图） | `docs/fuyu-1.4.0-shots/` 共 **24** PNG，mtime 13:35:18–13:36:15（晚于 dist 重建），大小 166,514–443,820 B（全部 > 8 KB），总计 7,628,088 B；抽查 02/23（新哈希）与报告一致；`99-glass-gpu-check.png` 13:36:15 已刷新 |
| 范围 | ✅ | `git diff --name-only 67dd91e` = `src/main/**` 15 个文件 + 2 个旧测试文件 + `package.json`/`plugin.json`（仅 lead Step 7 版本号 1 行 → 1.4.0）；`DailyRecommendDialog.vue` 相对基线仅 +13/−1（footer「书源管理」按钮 + `.foot` wrap/按钮收缩样式 + 注释，`git diff` 无 `eval/new Function/http/fetch`/远程脚本，无业务逻辑/网络变更）；未改 `src/reader/**`、`node/**`、`preload*`、`src/shared/**` |
| 版本 bump | ✅ 已 bump 1.4.0 并重建（Step 7 进行中） | `package.json`、`plugin.json` 13:39:29 改为 `"version": "1.4.0"`（`git diff --stat 67dd91e -- package.json plugin.json` 各 1 行）；`dist/plugin.json` 13:39:29 为 1.4.0、`dist/package.json` 13:39:36；复审在 bump 后（13:40 起）重跑：`npx vitest run` 64/967 通过（含 `pluginManifest`）、单独 `pluginManifest` 2/2 通过（13:43:50）、`smoke ok`；未改动 features/cmds |

### 6.3 R3/R6/R9/R10 登记接受确认与最终取舍

- **R3（接受）**：`Bookshelf.vue:124-128` 已在 `showUpdateNotice` 定义前加注释说明「1.4.0 起由『有更新』横向行承接，`showUpdateNotice`/`topUpdatedBook`/`update-notice` 源码标记保留以兼容 `bookUpdates`/`newChapterBrief` 旧断言」；计划 §9.1/§9.3 已登记为有意弃用。用户能力（查看更新、看新章、书卡「新章速览」）均由更新行与书卡徽标承接，无功能缺失。复审接受。
- **R6（接受）**：`ReaderSettingsDialog.vue:1038-1046` 重复声明仍在，计划 §9.1 登记为低优先保留（同值覆盖、无视觉/功能影响）。复审接受。
- **R9（接受）**：`hero-cover-name` 英文 fixture 名断行仅 `accept-sample` 样例（中文书名正常），计划 §9.1 登记可接受；`12/14` 中第三张更新卡裁切为横向滚动区（F7 观察项）。复审接受。
- **R10（接受）**：`.hover-more` 6px blur 仅 hover 单按钮，计划 §9.1 登记可接受；其余 `backdrop-filter` 仅导航/浮层。复审接受。
- **R11（新增·低·非阻塞观察，不要求本次修）**：`DailyRecommendDialog.vue:284` footer 条件为 `!loading && (items.length || !error)`。主路径（成功 items>0、无结果空态 error=''、首次错误 items=0）均不重复；但在**已有 items 时点「换一批」抛异常**的边缘路径下 `error` 非空而 `items` 仍是旧批次（`load()` 的 `catch` 未清空 `items`），此时 `.err` 的「去书源管理」与 footer 的「书源管理」会同屏出现。可选收紧为 `v-if="!loading && !error"`（成功/空态不变，错误态只留 `.err` 入口）；不影响本次发布与入口③验收。

### 6.4 最终结论

**通过。** 无阻塞项；R1/R2/R4/R5/R7/R8 已关闭并经本轮只读复核确认，R3/R6/R9/R10 已登记接受，R11 为非阻塞边缘观察。版本已 bump `1.4.0`、`dist` 已重建（13:39:29–13:39:36），复审在 bump 后复核全量 vitest 64/967、`pluginManifest` 2/2、`smoke ok`。剩余仅 lead 的显式清单 commit、push 与远端 tree 校验（清单含新增 `DailyRecommendDialog.vue`、`package.json`、`plugin.json` 与 `docs/FUYU-1.4.0-REVIEW.md` 等），并在交付说明中如实声明「headless + fixture mock 验证、待 uTools 实机复核」。
