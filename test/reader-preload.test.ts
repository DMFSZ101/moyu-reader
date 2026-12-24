import { describe, it, expect, vi } from 'vitest'
import { ipcRenderer } from 'electron'

vi.mock('electron', () => ({ ipcRenderer: { on: vi.fn() } }))

const sendToParent = vi.fn()
;(globalThis as any).window = { utools: { sendToParent } }

describe('reader-preload window.bookServices', () => {
  it('receiveMsg listens on ping and unwraps the message argument', async () => {
    await import('../node/reader-preload')
    const bridge = (globalThis as any).window.bookServices

    expect(bridge).toBeTruthy()
    const cb = vi.fn()
    bridge.receiveMsg(cb)

    expect(ipcRenderer.on).toHaveBeenCalledWith('ping', expect.any(Function))
    const listener = (ipcRenderer.on as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1]
    listener({}, { kind: 'content', text: 'hi' })
    expect(cb).toHaveBeenCalledWith({ kind: 'content', text: 'hi' })
  })

  it('sendMsg forwards to utools.sendToParent("pong", msg)', async () => {
    await import('../node/reader-preload')
    const bridge = (globalThis as any).window.bookServices

    bridge.sendMsg({ kind: 'pageShown', count: 12, dir: 'next' })
    expect(sendToParent).toHaveBeenCalledWith('pong', { kind: 'pageShown', count: 12, dir: 'next' })
  })
})
