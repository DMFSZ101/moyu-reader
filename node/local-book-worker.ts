// 本地书解析 / 导出文本拼接放到 worker_threads 里执行（审核建议 4：大文件不阻塞渲染线程）。
//
// 设计：worker 文件 dist/local-book-worker.js（esbuild 打成独立 CJS），由 preload 用
//   new Worker(path.join(__dirname, 'local-book-worker.js'), { workerData: { kind, payload } })
// 启动。worker 内部 require('./local-book-api.js') 解析本地书 / 拼接导出文本，完成后通过
// parentPort.postMessage 回传。
import { parentPort, workerData } from 'node:worker_threads'
import { parseLocalBook } from './local-book'
import { buildExportText, type ExportChapterPart } from '../src/shared/exportText'

type WorkerRequest =
  | { kind: 'parse'; path: string }
  | { kind: 'exportText'; parts: ExportChapterPart[] }

function post(msg: any): void {
  try {
    parentPort?.postMessage(msg)
  } catch {
    /* ignore */
  }
}

async function main(): Promise<void> {
  const req = workerData as WorkerRequest
  try {
    if (req.kind === 'parse') {
      const result = await parseLocalBook(req.path)
      post({ ok: true, result })
      return
    }
    if (req.kind === 'exportText') {
      const text = buildExportText(Array.isArray(req.parts) ? req.parts : [])
      post({ ok: true, text })
      return
    }
    post({ ok: false, error: '未知的本地书 worker 任务' })
  } catch (e: any) {
    post({ ok: false, error: String(e?.message || e || '本地书 worker 失败') })
  }
}

void main()
