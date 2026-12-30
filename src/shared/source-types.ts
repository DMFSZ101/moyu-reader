// 墨玉 · 书源（原版 JSON 书源）模型
// 字段语义见 moyu-reader-re/analysis/report-online.md §1.3「Format of book_source.txt」。
// 原版书源用 snake_case 字段名，这里原样沿用，迁移 reader/source 数据零转换。

/** `search_result`：HTML 选择器规则，或 API 源的 key$$ / index$$ 规则 */
export interface SearchResultRule {
  /** 最多取多少条（默认 10；负数表示倒序） */
  limit?: number | string
  list?: string
  name?: string
  author?: string
  newest?: string
  remark?: string
  cover?: string
  cover_attr?: string
  cover_domain?: string
  url?: string
  url_attr?: string
  url_type?: number | string
  url_replace_rules?: string
  url_suffix?: string
  url_redirect?: string
  book_id?: string
  book_id_parse?: string
  json_filter?: string
  /** 是否启用 search_filter 的条目级净化（原版按真值判断） */
  filter_search?: boolean | string
  /** base64(`regex%&&%replacement`) 的数组（原版 filterContent） */
  search_filter?: string[] | string
  [key: string]: unknown
}

/**
 * 原版 v5.4.3 的在线书源（reader/source 数组元素）与 Legado JS 书源共用此模型。
 * 校验所需字段（normalizeSources 会丢弃缺字段的对象，等价原版 lS）：
 * source_name、source_url、book_name、book_menu、chapter_content、search_url、
 * search_result.list、search_result.name、search_result.url；
 * API 源（source_type === '2'）还需要 search_result.book_id、item_id、item_url。
 *
 * Legado JS 书源（type === 'legado-js'）是另一套形态：一个 .js 脚本（legado_js 字段），
 * 上面那些原版 JSON 规则字段都可以没有；只用 source_name + legado_js 就能通过校验。
 * 见 node/source/legadojs.ts 与 src/shared/legado-meta.ts。
 */
export interface BookSource {
  /** 唯一名 —— 合并 / 去重的匹配键 */
  source_name: string
  /** 'legado-js' = Legado JS 书源（脚本在 legado_js）；缺省 = 原版 JSON 规则书源 */
  type?: string
  /** Legado JS 书源脚本全文（.js 文件内容） */
  legado_js?: string
  /** Legado JS 书源脚本路径（loadLegadoSources 从本地目录读入时记录） */
  legado_js_path?: string
  /** Legado JS 书源脚本内容 SHA-256（loadLegadoSources 读入时记录，便于核对导入的可执行脚本） */
  legado_js_hash?: string
  /** Legado JS 书源元数据（@name/@version/@author/...，见 LegadoScriptMeta） */
  legado_meta?: unknown
  /** 原版 JSON 书源必填；Legado JS 书源可省（@url 元数据可填 source_url） */
  source_url?: string
  source_remark?: string
  /** '2' = JSON API 源；缺省 / '1' = HTML 源 */
  source_type?: string
  time_out?: number
  mobile_ua?: string
  headers?: Record<string, string>
  /** 用户态：书源 Cookie（合并时旧值复制到新对象） */
  cookie?: string

  // ——— 书籍页（封面兜底） ———
  book_name?: string
  book_remark?: string
  book_author?: string
  book_cover?: string

  // ——— 搜索（原版 JSON 书源必填；Legado JS 书源可省） ———
  search_url?: string
  search_result?: SearchResultRule
  search_native?: boolean | string
  search_ok_tag?: string

  // ——— 目录（原版 JSON 书源必填；Legado JS 书源可省） ———
  book_menu?: string
  book_menu_attr?: string
  book_menu_order?: string
  book_menu_multi?: boolean | string | number
  book_menu_multi_node?: string
  book_menu_multi_node_text?: string
  book_menu_next_url?: string
  item_id?: string
  item_name?: string
  item_url?: string
  item_url_base?: string
  menu_native?: boolean | string
  menu_ok_tag?: string
  menu_n_click?: string | number
  menu_method?: string
  menu_pagination?: Record<string, unknown>

  // ——— 正文（原版 JSON 书源必填；Legado JS 书源可省） ———
  chapter_title?: string
  chapter_content?: string
  chapter_content_type?: string
  chapter_content_attr?: string
  content_filter?: string[]
  content_timeout?: number
  content_method?: string
  content_native?: boolean | string
  content_ok_tag?: string
  multi_page?: boolean | string | number
  next_btn?: string
  next_val?: string
  /** 垃圾内容选择器：原版数据是字符串数组（如 ["div b"]），这里兼容单个字符串 */
  selector_filter?: string[] | string
  special_content?: boolean | string | number
  special_selector?: string

  /** 兼容原版数据里的其它扩展字段（如 book_id / source_remark 等） */
  [key: string]: unknown
}

/** 跨源搜索的条目（在线搜书结果列表项） */
export interface SearchResultItem {
  source: string
  name: string
  author?: string
  newest?: string
  remark?: string
  url: string
  cover?: string
  book_id?: string
  isAdd?: boolean
  /** 搜索结果携带所属书源快照（加入书架时直接存 book.source） */
  sourceSnapshot?: BookSource
  /** 该来源本次搜索的耗时（ms，由 searchOnline 量出；缺省 = 未知） */
  latencyMs?: number
}
