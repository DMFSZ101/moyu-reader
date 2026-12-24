// 阅读器窗口 preload：暴露 window.bookServices（主窗口 ↔ 阅读器的 ping/pong 桥）。
// 主窗口 preload sendReaderMessage(win, msg) → win.webContents.send('ping', msg)
//   → 这里 receiveMsg(cb) 收到 msg
// 这里 sendMsg(msg) → utools.sendToParent('pong', msg) → 主窗口 onReaderMessage(cb)
import { ipcRenderer } from 'electron'

const bookServices = {
  receiveMsg: (cb: (msg: any) => void) => ipcRenderer.on('ping', (_e, m) => cb(m)),
  sendMsg: (m: any) => window.utools.sendToParent('pong', m),
}

window.bookServices = bookServices
export default bookServices
