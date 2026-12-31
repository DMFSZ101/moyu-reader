import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checkOnlineBook, checkOnlineBookUpdate, resetAutoUpdateForTests } from '../src/main/autoUpdate'
import {
  UPDATE_SCHEDULE_CODE,
  applyUpdateScheduleDraft,
  consumePendingUpdateFocus,
  getUpdateScheduleStatus,
  handleScheduleTrigger,
  installUpdateScheduleRuntime,
  markPendingUpdateFocus,
  normalizeUpdateSchedule,
  readUpdateScheduleSettings,
  resetUpdateScheduleStateForTests,
  runScheduledUpdateCheck,
  scheduleCron,
  scheduleLabel,
} from '../src/main/updateSchedule'
import type { Book } from '../src/shared/types'

const store = new Map<string, any>()
let schedules: any[] = []
let utools: any
let setItemSpy: ReturnType<typeof vi.fn>
let fetchOnlineMenus: ReturnType<typeof vi.fn>

function book(patch: Partial<Book> = {}): Book {
  return {
    id: 'b1',
    type: '在线',
    name: '在线书',
    path: 'https://example.test/b',
    progress: 0,
    chapterCount: 2,
    onlineSync: { followed: true, lastCheckAt: 0 },
    ...patch,
  }
}
function menus(n: number): any[] {
  return Array.from({ length: n }, (_, i) => ({ name: `第${i + 1}章`, url: `https://x/${i}`, index: i }))
}

beforeEach(() => {
  store.clear()
  schedules = []
  setItemSpy = vi.fn((k: string, v: any) => void store.set(k, v))
  fetchOnlineMenus = vi.fn(async () => menus(2))
  utools = {
    dbStorage: {
      getItem: (k: string) => store.get(k),
      setItem: setItemSpy,
      removeItem: (k: string) => void store.delete(k),
    },
    db: {
      allDocs: (prefix: string) =>
        [...store.entries()]
          .filter(([k]) => k.startsWith(prefix))
          .map(([k, v]) => ({ _id: k, value: v })),
    },
    showNotification: vi.fn(),
    requestSchedule: vi.fn(async (s: any) => {
      schedules = schedules.filter((x) => x.code !== s.code)
      schedules.push({ ...s, successCount: 0, failureCount: 0 })
    }),
    getSchedules: vi.fn(() => schedules.slice()),
    removeSchedule: vi.fn((code: string) => {
      if (!schedules.some((s) => s.code === code)) throw new Error('not found')
      schedules = schedules.filter((s) => s.code !== code)
    }),
  }
  ;(globalThis as any).window = {
    utools,
    api: { fetchOnlineMenus, clearMenuCache: vi.fn() },
  }
  resetAutoUpdateForTests()
  resetUpdateScheduleStateForTests()
})

describe('updateSchedule: normalization & labels', () => {
  it('normalizes settings and builds 5-field cron / Chinese label', () => {
    expect(normalizeUpdateSchedule(undefined)).toEqual({ enabled: false, hour: 9, minute: 0 })
    expect(normalizeUpdateSchedule({ enabled: true, hour: 23, minute: 30 })).toEqual({ enabled: true, hour: 23, minute: 30 })
    expect(normalizeUpdateSchedule({ hour: 24, minute: 17 })).toEqual({ enabled: false, hour: 9, minute: 0 })
    expect(scheduleCron({ hour: 8, minute: 30 })).toBe('30 8 * * *')
    expect(scheduleLabel({ hour: 8, minute: 30 })).toBe('每日 08:30')
  })
})

describe('updateSchedule: request / confirm / remove', () => {
  it('enable requests schedule, verifies via getSchedules, then persists enabled=true', async () => {
    const draft = { enabled: true, hour: 8, minute: 30 }
    expect(getUpdateScheduleStatus().supported).toBe(true)
    const res = await applyUpdateScheduleDraft(draft)
    expect(res.ok).toBe(true)
    expect(utools.requestSchedule).toHaveBeenCalledTimes(1)
    expect(utools.requestSchedule.mock.calls[0][0]).toMatchObject({
      code: UPDATE_SCHEDULE_CODE,
      trigger: { cron: '30 8 * * *' },
    })
    expect(schedules).toHaveLength(1)
    expect(readUpdateScheduleSettings()).toEqual(draft)
    expect(getUpdateScheduleStatus()).toMatchObject({ supported: true, exists: true })
  })

  it('user denies (promise resolves but no schedule created) → fails and does NOT persist enabled', async () => {
    utools.requestSchedule = vi.fn(async () => {})
    const res = await applyUpdateScheduleDraft({ enabled: true, hour: 9, minute: 0 })
    expect(res.ok).toBe(false)
    expect(res.error).toContain('未创建')
    expect(readUpdateScheduleSettings().enabled).toBe(false)
    expect(store.get('ui/update-schedule')).toBeUndefined()
  })

  it('disabling removes existing schedule and verifies removal; missing task removal is treated as closed', async () => {
    schedules = [{ code: UPDATE_SCHEDULE_CODE, label: 'x', trigger: { cron: '0 8 * * *' }, successCount: 0, failureCount: 0 }]
    const res = await applyUpdateScheduleDraft({ enabled: false, hour: 8, minute: 0 })
    expect(res.ok).toBe(true)
    expect(utools.removeSchedule).toHaveBeenCalledWith(UPDATE_SCHEDULE_CODE)
    expect(schedules).toHaveLength(0)
    expect(readUpdateScheduleSettings()).toEqual({ enabled: false, hour: 8, minute: 0 })
    // 任务不存在后再关闭也不报错
    const again = await applyUpdateScheduleDraft({ enabled: false, hour: 8, minute: 0 })
    expect(again.ok).toBe(true)
  })

  it('changing time while schedule exists is rejected with clear instruction (must close first)', async () => {
    schedules = [{ code: UPDATE_SCHEDULE_CODE, label: 'x', trigger: { cron: '30 8 * * *' }, successCount: 0, failureCount: 0 }]
    const res = await applyUpdateScheduleDraft({ enabled: true, hour: 10, minute: 0 })
    expect(res.ok).toBe(false)
    expect(res.error).toContain('先关闭')
    expect(schedules[0].trigger.cron).toBe('30 8 * * *')
  })

  it('same existing schedule/time confirms without re-requesting', async () => {
    schedules = [{ code: UPDATE_SCHEDULE_CODE, label: 'x', trigger: { cron: '0 9 * * *' }, successCount: 0, failureCount: 0 }]
    const res = await applyUpdateScheduleDraft({ enabled: true, hour: 9, minute: 0 })
    expect(res.ok).toBe(true)
    expect(utools.requestSchedule).not.toHaveBeenCalled()
    expect(readUpdateScheduleSettings()).toEqual({ enabled: true, hour: 9, minute: 0 })
  })

  it('unsupported uTools reports readable error and leaves settings disabled', async () => {
    delete utools.getSchedules
    const res = await applyUpdateScheduleDraft({ enabled: true, hour: 9, minute: 0 })
    expect(res.ok).toBe(false)
    expect(res.error).toContain('不支持')
    expect(readUpdateScheduleSettings().enabled).toBe(false)
  })
})

describe('updateSchedule: trigger execution and zero periodic sync writes', () => {
  it('no-change scan writes nothing to sync DB and sends no notification', async () => {
    store.set('reader/book/b1', book())
    store.set('ui/update-schedule', { enabled: true, hour: 9, minute: 0 })
    setItemSpy.mockClear()
    const res = await runScheduledUpdateCheck(UPDATE_SCHEDULE_CODE, 5000)
    expect(res).toMatchObject({ handled: true, checked: 1, updated: 0 })
    expect(fetchOnlineMenus).toHaveBeenCalledTimes(1)
    expect(setItemSpy).not.toHaveBeenCalled()
    expect(utools.showNotification).not.toHaveBeenCalled()
  })

  it('real update writes book + local menu cache once, sends exactly one notification with clickFeatureCode', async () => {
    store.set('reader/book/b1', book({ chapterCount: 2 }))
    store.set('ui/update-schedule', { enabled: true, hour: 9, minute: 0 })
    fetchOnlineMenus.mockResolvedValue(menus(4))
    setItemSpy.mockClear()
    const res = await runScheduledUpdateCheck(UPDATE_SCHEDULE_CODE, 5000)
    expect(res).toMatchObject({ handled: true, checked: 1, updated: 1 })
    const saved = store.get('reader/book/b1')
    expect(saved.chapterCount).toBe(4)
    expect(saved.onlineSync.newChapters).toBe(2)
    // 一次 saveBook（书）+ 一次 menu 缓存（无本地 API 时回退到旧键）
    expect(setItemSpy.mock.calls.filter(([k]) => k === 'reader/book/b1')).toHaveLength(1)
    expect(utools.showNotification).toHaveBeenCalledTimes(1)
    expect(utools.showNotification).toHaveBeenCalledWith('墨玉阅读：1 本书有更新，点击查看', 'secret-reader')
    expect(consumePendingUpdateFocus(6000)).toBe(true)
    expect(consumePendingUpdateFocus(6000)).toBe(false)
  })

  it('disabled settings / other code do nothing', async () => {
    store.set('reader/book/b1', book())
    expect(await runScheduledUpdateCheck(UPDATE_SCHEDULE_CODE, 5000)).toMatchObject({ handled: false })
    expect(await runScheduledUpdateCheck('other', 5000)).toMatchObject({ handled: false })
    expect(fetchOnlineMenus).not.toHaveBeenCalled()
  })

  it('force scan ignores lastCheckAt interval and checks all followed online books, limit respected', async () => {
    const now = 100_000
    store.set('reader/book/b1', book({ id: 'b1', onlineSync: { followed: true, lastCheckAt: now - 1 } }))
    store.set('reader/book/b2', book({ id: 'b2', type: '阅读', onlineSync: { followed: true, lastCheckAt: 0 } }))
    store.set('reader/book/b3', book({ id: 'b3', onlineSync: { followed: false, lastCheckAt: 0 } }))
    const res = await checkOnlineBookUpdate(undefined, now, false, { force: true, limit: 60, persistCheck: false })
    expect(res.map((r) => r.bookId)).toEqual(['b1'])
    expect(fetchOnlineMenus).toHaveBeenCalledTimes(1)
  })

  it('no-change scheduled check leaves lastCheckAt untouched and persistCheck:false does not call saveBook', async () => {
    const b = book({ onlineSync: { followed: true, lastCheckAt: 111 } })
    store.set('reader/book/b1', b)
    setItemSpy.mockClear()
    const out = await checkOnlineBook(b, 9999, { persistCheck: false })
    expect(out.updated).toBe(false)
    expect(setItemSpy).not.toHaveBeenCalled()
    expect(store.get('reader/book/b1').onlineSync.lastCheckAt).toBe(111)
    // 默认 persistCheck:true 保留旧自动更新行为（写 lastCheckAt）
    await checkOnlineBook(b, 9999)
    expect(store.get('reader/book/b1').onlineSync.lastCheckAt).toBe(9999)
  })

  it('concurrent force waits for in-flight auto scan and then runs one forced round (M1)', async () => {
    const now = Date.now()
    store.set('reader/book/b1', book({ onlineSync: { followed: true, lastCheckAt: 0 } }))
    let release!: () => void
    const gate = new Promise<void>((r) => {
      release = r
    })
    fetchOnlineMenus
      .mockImplementationOnce(async () => {
        await gate
        return menus(2)
      })
      .mockImplementationOnce(async () => menus(2))
    const first = checkOnlineBookUpdate(undefined, now, false) // auto-style (due book)
    const forced = checkOnlineBookUpdate(undefined, now, false, { force: true, persistCheck: false })
    release()
    const [a, b] = await Promise.all([first, forced])
    expect(a).toHaveLength(1)
    expect(b).toHaveLength(1)
    expect(fetchOnlineMenus).toHaveBeenCalledTimes(2)
  })

  it('handleScheduleTrigger dedupes in-flight same-code triggers and installUpdateScheduleRuntime drains queued events', async () => {
    let resolveRunner!: (v: any) => void
    const runner = vi.fn(() => new Promise<any>((r) => (resolveRunner = r)))
    const p1 = handleScheduleTrigger(UPDATE_SCHEDULE_CODE, 100, { runner })
    const p2 = handleScheduleTrigger(UPDATE_SCHEDULE_CODE, 100, { runner })
    expect(runner).toHaveBeenCalledTimes(1)
    expect(await p2).toEqual({ handled: true, checked: 0, updated: 0 })
    resolveRunner({ handled: true, checked: 1, updated: 0 })
    await p1

    const listeners: Record<string, (e: any) => void> = {}
    const win: any = {
      __moyuPendingSchedules: [{ code: UPDATE_SCHEDULE_CODE }],
      addEventListener: (name: string, cb: any) => (listeners[name] = cb),
      removeEventListener: vi.fn(),
    }
    const run2 = vi.fn(async () => ({ handled: true, checked: 0, updated: 0 }))
    const stop = installUpdateScheduleRuntime(win, { runner: run2 as any, now: () => 123 })
    await Promise.resolve()
    await Promise.resolve()
    expect(run2).toHaveBeenCalledTimes(1)
    listeners['moyu:schedule-trigger']({ detail: { code: UPDATE_SCHEDULE_CODE } })
    await Promise.resolve()
    expect(run2).toHaveBeenCalledTimes(2)
    stop()
    expect(win.removeEventListener).toHaveBeenCalled()
  })

  it('pending focus expires after 10 minutes', () => {
    markPendingUpdateFocus(1000)
    expect(consumePendingUpdateFocus(1000 + 10 * 60 * 1000 + 1)).toBe(false)
  })
})
