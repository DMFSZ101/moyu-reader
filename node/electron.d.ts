// electron 由 uTools/Electron 运行时提供（项目未安装 electron 包），这里只声明 preload 用到的部分。
declare module 'electron' {
  export interface IpcRenderer {
    on(channel: string, listener: (event: unknown, ...args: any[]) => void): void
  }
  export const ipcRenderer: IpcRenderer
}
