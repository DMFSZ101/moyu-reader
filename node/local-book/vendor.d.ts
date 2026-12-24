// 没有 @types 的第三方模块的 ambient 声明（node/local-book 用）
declare module 'adm-zip' {
  interface IZipEntry {
    entryName: string
    isDirectory: boolean
    getData(): Buffer
  }
  class AdmZip {
    constructor(input?: string | Buffer)
    getEntries(): IZipEntry[]
    getEntry(name: string): IZipEntry | null
    addFile(entryName: string, content: Buffer, comment?: string, attr?: number): IZipEntry
    writeZip(targetFileName?: string): boolean
  }
  export default AdmZip
}

declare module 'js-mobi/dist/Mobi' {
  interface MobiBook {
    getTextContent(): string
    getCharacterEncoding(): number | undefined
    mobiContent?: { type: number; content: Uint8Array }[]
  }
  const Mobi: { read(uint8: Uint8Array): MobiBook }
  export default Mobi
}
