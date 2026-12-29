// 书源表达式沙箱（审核整改）：所有书源里可执行表达式都放在 node:vm 里跑。
// - 每次新建 context（不继承 process / require / module）；
// - codeGeneration: { strings:false, wasm:false } —— 禁止 context 内 eval / new Function；
// - 同步超时 300ms，超时抛错（防死循环）。
import vm from 'node:vm'

export const EXPR_TIMEOUT_MS = 300

/** 在独立 vm 上下文里求一个 JS 表达式，返回它的值（不允许访问 Node 全局）。 */
export function runSandboxExpression(
  expression: string,
  context: Record<string, unknown> = {},
  timeoutMs: number = EXPR_TIMEOUT_MS,
): unknown {
  const ctx = vm.createContext(context, { name: 'moyu-source-expr', codeGeneration: { strings: false, wasm: false } })
  const script = new vm.Script('(' + String(expression) + '\n)', { filename: 'moyu-source-expr.js' })
  return script.runInContext(ctx, { timeout: timeoutMs })
}

/** 旧版 new Function(argNames, body) 的等价：在 vm 里定义一个函数体并立即调用。 */
export function runSandboxFunctionBody(
  body: string,
  argNames: string[],
  argValues: unknown[],
  timeoutMs: number = EXPR_TIMEOUT_MS,
): unknown {
  const context: Record<string, unknown> = {}
  argNames.forEach((n, i) => {
    context[n] = argValues[i]
  })
  const call = '(function(' + argNames.join(', ') + ') {\n' + String(body) + '\n})(' + argNames.join(', ') + ')'
  return runSandboxExpression(call, context, timeoutMs)
}
