// utools.allAiModels() 探测与归一化：模型列表失败/缺失不影响默认 AI 调用。
export interface AiModelInfo {
  id: string
  label: string
  icon: string
  cost?: number
  vision?: boolean
}

export interface AiModelsResult {
  supported: boolean
  models: AiModelInfo[]
  error?: string
}

export const AI_MODELS_MAX = 80

export function normalizeAiModels(raw: unknown): AiModelInfo[] {
  if (!Array.isArray(raw)) return []
  const out: AiModelInfo[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    const id = typeof o.id === 'string' ? o.id.trim() : ''
    if (!id || id.length > 160 || seen.has(id)) continue
    seen.add(id)
    const label = (typeof o.label === 'string' && o.label.trim() ? o.label.trim() : id).slice(0, 120)
    const m: AiModelInfo = {
      id,
      label,
      icon: typeof o.icon === 'string' ? o.icon.slice(0, 4096) : '',
    }
    const cost = Number(o.cost)
    if (Number.isFinite(cost) && cost >= 0) m.cost = cost
    if (typeof o.vision === 'boolean') m.vision = o.vision
    out.push(m)
    if (out.length >= AI_MODELS_MAX) break
  }
  return out
}

export function modelOptionLabel(m: AiModelInfo): string {
  const tags: string[] = []
  if (typeof m.cost === 'number') tags.push(`消耗 ${m.cost}`)
  if (m.vision) tags.push('视觉')
  return tags.length ? `${m.label}（${tags.join(' · ')}）` : m.label
}

/** 探测并获取可用模型；缺失/抛错/非数组 -> supported:false（不抛）。 */
export async function loadAiModels(): Promise<AiModelsResult> {
  try {
    const u = (globalThis as any).window?.utools
    if (!u || typeof u.allAiModels !== 'function') {
      return { supported: false, models: [], error: '当前 uTools 不支持模型列表' }
    }
    const list = await u.allAiModels()
    if (!Array.isArray(list)) return { supported: false, models: [], error: '模型列表格式异常' }
    return { supported: true, models: normalizeAiModels(list) }
  } catch (e: any) {
    return { supported: false, models: [], error: String(e?.message || e || '获取模型列表失败') }
  }
}

export function hasAiToolsRegistration(): boolean {
  try {
    const u = (globalThis as any).window?.utools
    return !!(u && typeof u.registerTool === 'function')
  } catch {
    return false
  }
}
