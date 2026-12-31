// 墨玉阅读只读工具声明（MCP: plugin.json.tools；Function Calling: utools.ai tools 由此生成）。
// 约定：handler 与声明同名（registerTool）；不写数据、不联网、不接受路径/URL。
export interface JsonSchema {
  type?: string
  properties?: Record<string, JsonSchema>
  required?: string[]
  items?: JsonSchema
  additionalProperties?: boolean
  description?: string
  enum?: string[]
  minimum?: number
  maximum?: number
  minLength?: number
  maxLength?: number
  [key: string]: unknown
}

export interface MoyuToolDef {
  name: string
  description: string
  inputSchema: JsonSchema
  outputSchema: JsonSchema
}

const BOOK_ID = { type: 'string', description: '墨玉阅读中的书籍 id（由 moyu_get_bookshelf 获取）' } as JsonSchema

export const MOYU_TOOL_DEFS: readonly MoyuToolDef[] = [
  {
    name: 'moyu_get_bookshelf',
    description:
      '只读查询墨玉阅读书架（最多 limit 本）。返回书名、作者、分类、格式、阅读进度百分比、章节数、未看新章数和最近阅读时间；不返回本机路径，不修改任何数据。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 50, description: '最多返回多少本，默认 20' },
      },
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        total: { type: 'integer' },
        books: { type: 'array', items: { type: 'object' } },
      },
      required: ['ok', 'total', 'books'],
    },
  },
  {
    name: 'moyu_get_reading_progress',
    description:
      '只读查询阅读进度。传 bookId 返回该书的进度；不传则返回最近在读的一本（current）和最近阅读列表（recent，最多 10 本）。不返回正文或本机路径。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        bookId: BOOK_ID,
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: true,
      properties: {
        ok: { type: 'boolean' },
        book: { type: 'object' },
        current: { type: 'object' },
        recent: { type: 'array', items: { type: 'object' } },
        error: { type: 'string' },
      },
      required: ['ok'],
    },
  },
  {
    name: 'moyu_search_books',
    description:
      '只读搜索墨玉阅读书架：匹配全部书的书名/作者/分类元数据，并在本地导入的 TXT/EPUB/MOBI 正文中搜索关键词片段（单本最多读取前 200 万字符，最多检查前 20 本本地书）。在线书不联网，仅匹配元数据。不写数据。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 80, description: '关键词（1–80 字）' },
        limit: { type: 'integer', minimum: 1, maximum: 30, description: '最多返回多少条结果，默认 10' },
      },
      required: ['query'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        query: { type: 'string' },
        total: { type: 'integer' },
        truncated: { type: 'boolean' },
        results: { type: 'array', items: { type: 'object' } },
      },
      required: ['ok', 'query', 'total', 'results'],
    },
  },
  {
    name: 'moyu_get_chapter_text',
    description:
      '只读获取某一章的正文（最多返回 20000 字，超出截断）。本地书按章节规则从附件正文切章；在线/「阅读」书只读本地已批量缓存的章节，未缓存时返回 available:false，不抓取网络。chapterIndex 省略时取当前进度对应章节。不返回本机路径，不写数据。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        bookId: BOOK_ID,
        chapterIndex: { type: 'integer', minimum: 0, maximum: 100000, description: '0 起的章节序号；省略时取当前进度章节' },
      },
      required: ['bookId'],
    },
    outputSchema: {
      type: 'object',
      additionalProperties: true,
      properties: {
        ok: { type: 'boolean' },
        available: { type: 'boolean' },
        bookId: { type: 'string' },
        bookName: { type: 'string' },
        chapterIndex: { type: 'integer' },
        chapterTitle: { type: 'string' },
        chapterCount: { type: 'integer' },
        text: { type: 'string' },
        truncated: { type: 'boolean' },
        reason: { type: 'string' },
        error: { type: 'string' },
      },
      required: ['ok'],
    },
  },
] as const

export const MOYU_TOOL_NAMES: readonly string[] = MOYU_TOOL_DEFS.map((d) => d.name)

/** utools.ai 的 Tool[] 形态（type:'function' + parameters=JSON Schema）。 */
export function moyuAiTools(): Array<{
  type: 'function'
  function: { name: string; description: string; parameters: JsonSchema }
}> {
  return MOYU_TOOL_DEFS.map((d) => ({
    type: 'function' as const,
    function: { name: d.name, description: d.description, parameters: d.inputSchema },
  }))
}
