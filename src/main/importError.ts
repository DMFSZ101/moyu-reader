// 本地导入的可见错误文案（ImportButton.vue 用；单独导出便于单测）。

export const IMPORT_EMPTY_MESSAGE = '没有导入成功（0 本）'

/** 0 本成功时的逐文件诊断日志文件名（写在 os.tmpdir() 下） */
export const IMPORT_ERROR_LOG_FILE = 'moyu-reader-v2-import-error.log'

/** 把任意异常转成「导入失败：<message>」文案 */
export function formatImportError(e: unknown): string {
  let message = ''
  if (e instanceof Error) message = e.message || e.name
  else if (e !== null && e !== undefined) message = String(e)
  return '导入失败：' + (message || '未知错误')
}
