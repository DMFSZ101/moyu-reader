// 后台每日更新检查：用户同意后创建单个 Cron 任务；触发时强制检查关注中的在线书，
// 无变化不写同步库；有更新发一条通知并让下次进入落到「有更新」筛选。
import { checkOnlineBookUpdate } from './autoUpdate'

export const UPDATE_SCHEDULE_KEY = 'ui/update-schedule'
export const UPDATE_SCHEDULE_CODE = 'moyu-daily-update-check'
export const UPDATE_SCHEDULE_LABEL = '墨玉阅读 · 每日更新检查'
export const UPDATE_SCHEDULE_MAX_BOOKS = 60
export const UPDATE_FOCUS_MAX_AGE_MS = 10 * 60 * 1000

export interface UpdateScheduleSettings {
  enabled: boolean
  hour: number
  minute: number
}

export type UpdateScheduleMinute = 0 | 30

export const UPDATE_SCHEDULE_MINUTES: UpdateScheduleMinute[] = [0, 30]
export const DEFAULT_UPDATE_SCHEDULE: UpdateScheduleSettings = { enabled: false, hour: 9, minute: 0 }

function utoolsAny(u?: any): any {
  if (u) return u
  try {
    return (globalThis as any).window?.utools ?? (globalThis as any).utools ?? null
  } catch {
    return null
  }
}

export function normalizeUpdateSchedule(raw: unknown): UpdateScheduleSettings {
  let v: any = raw
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v)
    } catch {
      v = null
    }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { ...DEFAULT_UPDATE_SCHEDULE }
  const hour = Number(v.hour)
  const minute = Number(v.minute)
  return {
    enabled: v.enabled === true,
    hour: Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : DEFAULT_UPDATE_SCHEDULE.hour,
    minute: UPDATE_SCHEDULE_MINUTES.includes(minute as UpdateScheduleMinute) ? minute : DEFAULT_UPDATE_SCHEDULE.minute,
  }
}

export function readUpdateScheduleSettings(u?: any): UpdateScheduleSettings {
  try {
    return normalizeUpdateSchedule(utoolsAny(u)?.dbStorage?.getItem?.(UPDATE_SCHEDULE_KEY))
  } catch {
    return { ...DEFAULT_UPDATE_SCHEDULE }
  }
}

export function saveUpdateScheduleSettings(settings: UpdateScheduleSettings, u?: any): UpdateScheduleSettings {
  const next = normalizeUpdateSchedule(settings)
  try {
    utoolsAny(u)?.dbStorage?.setItem?.(UPDATE_SCHEDULE_KEY, next)
  } catch {
    /* ignore */
  }
  return next
}

/** 5 位 Cron：分 时 日 月 周（每日一次）。 */
export function scheduleCron(settings: Pick<UpdateScheduleSettings, 'hour' | 'minute'>): string {
  const n = normalizeUpdateSchedule(settings)
  return `${n.minute} ${n.hour} * * *`
}

export function scheduleLabel(settings: Pick<UpdateScheduleSettings, 'hour' | 'minute'>): string {
  const n = normalizeUpdateSchedule(settings)
  return `每日 ${String(n.hour).padStart(2, '0')}:${String(n.minute).padStart(2, '0')}`
}

export interface ScheduleCapabilities {
  supported: boolean
  schedules: any[] | null
  error?: string
}

function scheduleCapabilities(u?: any): ScheduleCapabilities {
  const ut = utoolsAny(u)
  if (!ut) return { supported: false, schedules: null, error: '未检测到 uTools' }
  const hasAll =
    typeof ut.requestSchedule === 'function' &&
    typeof ut.getSchedules === 'function' &&
    typeof ut.removeSchedule === 'function'
  if (!hasAll) {
    return { supported: false, schedules: null, error: '当前 uTools 不支持后台定时任务，将继续使用打开时的自动检查' }
  }
  try {
    const list = ut.getSchedules()
    if (!Array.isArray(list)) return { supported: false, schedules: null, error: '当前 uTools 定时任务列表不可用' }
    return { supported: true, schedules: list }
  } catch (e: any) {
    return { supported: false, schedules: null, error: '读取定时任务失败：' + String(e?.message || e || '未知错误') }
  }
}

export interface UpdateScheduleStatus {
  supported: boolean
  exists: boolean
  info?: any
  error?: string
}

export function getUpdateScheduleStatus(u?: any): UpdateScheduleStatus {
  const cap = scheduleCapabilities(u)
  if (!cap.supported || !cap.schedules) return { supported: false, exists: false, error: cap.error }
  const info = cap.schedules.find((s: any) => String(s?.code ?? '') === UPDATE_SCHEDULE_CODE)
  return { supported: true, exists: !!info, ...(info ? { info } : {}) }
}

export interface ApplyScheduleResult {
  ok: boolean
  error?: string
  settings: UpdateScheduleSettings
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message || e.name : String(e ?? '未知错误')
}

/**
 * 把表单草稿应用到 uTools：
 * - 开启：若已有同时间任务则直接确认；否则 requestSchedule 并必须用 getSchedules 确认存在。
 * - 关闭：removeSchedule（不存在视为关闭成功）并确认已移除。
 * - 拒绝/失败不改 enabled（保持原设置），返回可读错误。
 */
export async function applyUpdateScheduleDraft(rawDraft: UpdateScheduleSettings, u?: any): Promise<ApplyScheduleResult> {
  const draft = normalizeUpdateSchedule(rawDraft)
  const current = readUpdateScheduleSettings(u)
  const cap = scheduleCapabilities(u)
  const ut = utoolsAny(u)
  if (!cap.supported || !cap.schedules || !ut) {
    return { ok: false, error: cap.error || '当前 uTools 不支持后台定时任务', settings: current }
  }
  const existing = cap.schedules.find((s: any) => String(s?.code ?? '') === UPDATE_SCHEDULE_CODE)
  const cron = scheduleCron(draft)

  if (draft.enabled) {
    if (existing) {
      const curCron = existing?.trigger && typeof existing.trigger === 'object' ? String(existing.trigger.cron || '') : ''
      if (curCron && curCron !== cron) {
        return { ok: false, error: '每日检查已在运行，修改时间请先关闭保存，再重新开启', settings: current }
      }
      const saved = saveUpdateScheduleSettings({ enabled: true, hour: draft.hour, minute: draft.minute }, u)
      return { ok: true, settings: saved }
    }
    try {
      await ut.requestSchedule({
        code: UPDATE_SCHEDULE_CODE,
        label: UPDATE_SCHEDULE_LABEL,
        trigger: { cron },
      })
    } catch (e) {
      return { ok: false, error: '请求创建定时任务失败：' + errorText(e), settings: current }
    }
    const after = scheduleCapabilities(u)
    const created = !!after.schedules?.some((s: any) => String(s?.code ?? '') === UPDATE_SCHEDULE_CODE)
    if (!created) {
      return { ok: false, error: '定时任务未创建：你取消了授权，或当前 uTools 不支持该任务', settings: current }
    }
    const saved = saveUpdateScheduleSettings({ enabled: true, hour: draft.hour, minute: draft.minute }, u)
    return { ok: true, settings: saved }
  }

  if (existing) {
    try {
      ut.removeSchedule(UPDATE_SCHEDULE_CODE)
    } catch (e) {
      // 任务不存在按已关闭处理；再查一次确认
      const check = scheduleCapabilities(u)
      if (check.schedules?.some((s: any) => String(s?.code ?? '') === UPDATE_SCHEDULE_CODE)) {
        return { ok: false, error: '移除定时任务失败：' + errorText(e), settings: current }
      }
    }
    const after = scheduleCapabilities(u)
    if (after.schedules?.some((s: any) => String(s?.code ?? '') === UPDATE_SCHEDULE_CODE)) {
      return { ok: false, error: '移除定时任务失败：任务仍在列表中', settings: current }
    }
  }
  const saved = saveUpdateScheduleSettings({ enabled: false, hour: draft.hour, minute: draft.minute }, u)
  return { ok: true, settings: saved }
}

/* ----------------------------- 触发与执行 ----------------------------- */

let pendingFocusAt = 0
const inFlight = new Set<string>()

export interface ScheduledCheckResult {
  handled: boolean
  checked: number
  updated: number
  error?: string
}

/** 设置「下次进入插件时打开有更新筛选」的一次性焦点（不写同步库）。 */
export function markPendingUpdateFocus(now: number = Date.now()): void {
  pendingFocusAt = now
}

/** 进入插件时消费焦点：10 分钟内有效，消费一次即清。 */
export function consumePendingUpdateFocus(now: number = Date.now()): boolean {
  if (!pendingFocusAt) return false
  const fresh = now >= pendingFocusAt && now - pendingFocusAt <= UPDATE_FOCUS_MAX_AGE_MS
  pendingFocusAt = 0
  return fresh
}

export function resetUpdateScheduleStateForTests(): void {
  pendingFocusAt = 0
  inFlight.clear()
}

/**
 * 定时任务回调核心：force 扫描关注中的在线书（最多 60 本），无变化零同步写；
 * 有更新仅发一条通知（clickFeatureCode='secret-reader'）并设置焦点。错误只记录，不 reject。
 */
export async function runScheduledUpdateCheck(code: string, now: number = Date.now(), u?: any): Promise<ScheduledCheckResult> {
  if (String(code ?? '') !== UPDATE_SCHEDULE_CODE) return { handled: false, checked: 0, updated: 0 }
  if (!readUpdateScheduleSettings(u).enabled) return { handled: false, checked: 0, updated: 0 }
  try {
    const outcomes = await checkOnlineBookUpdate(undefined, now, false, {
      force: true,
      limit: UPDATE_SCHEDULE_MAX_BOOKS,
      persistCheck: false,
    })
    const checked = outcomes.filter((o) => o.checked).length
    const updated = outcomes.filter((o) => o.updated).length
    if (updated > 0) {
      markPendingUpdateFocus(now)
      try {
        const ut = utoolsAny(u)
        if (typeof ut?.showNotification === 'function') {
          ut.showNotification(`墨玉阅读：${updated} 本书有更新，点击查看`, 'secret-reader')
        }
      } catch {
        /* 通知失败不影响结果 */
      }
    }
    return { handled: true, checked, updated }
  } catch (e) {
    console.error('runScheduledUpdateCheck error', e)
    return { handled: true, checked: 0, updated: 0, error: errorText(e) }
  }
}

export function handleScheduleTrigger(
  code: string,
  now: number = Date.now(),
  deps: { runner?: (code: string, now: number) => Promise<ScheduledCheckResult> } = {},
): Promise<ScheduledCheckResult> {
  const c = String(code ?? '')
  if (c !== UPDATE_SCHEDULE_CODE) return Promise.resolve({ handled: false, checked: 0, updated: 0 })
  if (inFlight.has(c)) return Promise.resolve({ handled: true, checked: 0, updated: 0 })
  inFlight.add(c)
  const runner = deps.runner || ((cd: string, tm: number) => runScheduledUpdateCheck(cd, tm))
  let started: Promise<ScheduledCheckResult>
  try {
    started = Promise.resolve(runner(c, now))
  } catch (e) {
    started = Promise.reject(e)
  }
  return started
    .catch((e) => {
      console.error('handleScheduleTrigger error', e)
      return { handled: true, checked: 0, updated: 0, error: errorText(e) }
    })
    .finally(() => {
      inFlight.delete(c)
    })
}

export interface ScheduleRuntimeOptions {
  runner?: (code: string, now: number) => Promise<ScheduledCheckResult>
  now?: () => number
}

/**
 * 主窗口启动时安装：监听 preload 转发的 moyu:schedule-trigger 并 drain 队列（防监听器安装前已触发）。
 * 返回清理函数。
 */
export function installUpdateScheduleRuntime(win: any = (globalThis as any).window, opts: ScheduleRuntimeOptions = {}): () => void {
  const nowFn = opts.now || (() => Date.now())
  const handler = (ev: any): void => {
    const code = String(ev?.detail?.code ?? '')
    if (!code) return
    void handleScheduleTrigger(code, nowFn(), { runner: opts.runner })
  }
  const drain = (): void => {
    try {
      const q = Array.isArray(win?.__moyuPendingSchedules) ? win.__moyuPendingSchedules.slice() : []
      if (Array.isArray(win?.__moyuPendingSchedules)) win.__moyuPendingSchedules = []
      const seen = new Set<string>()
      for (const item of q) {
        const code = String(item?.code ?? '')
        if (!code || seen.has(code)) continue
        seen.add(code)
        void handleScheduleTrigger(code, nowFn(), { runner: opts.runner })
      }
    } catch {
      /* ignore */
    }
  }
  try {
    win?.addEventListener?.('moyu:schedule-trigger', handler)
  } catch {
    /* ignore */
  }
  drain()
  return () => {
    try {
      win?.removeEventListener?.('moyu:schedule-trigger', handler)
    } catch {
      /* ignore */
    }
  }
}
