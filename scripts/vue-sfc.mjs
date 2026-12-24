import { parse, compileScript, compileStyleAsync, compileTemplate } from '@vue/compiler-sfc'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const errText = errors => errors.map(e => e.message || String(e)).join('; ')

export function vueSfc() {
  return {
    name: 'vue-sfc',
    setup(build) {
      build.onLoad({ filter: /\.vue$/ }, async (args) => {
        const src = readFileSync(args.path, 'utf8')
        const { descriptor, errors } = parse(src, { filename: args.path })
        if (errors.length) throw new Error(`[vue-sfc] ${args.path}: ${errText(errors)}`)

        const id = createHash('sha256').update(args.path).digest('hex').slice(0, 8)
        const scopeId = descriptor.styles.some(s => s.scoped) ? 'data-v-' + id : undefined

        let code
        if (descriptor.scriptSetup) {
          const script = compileScript(descriptor, {
            id,
            inlineTemplate: true,
            genDefaultAs: '_sfc_main',
            templateOptions: { compilerOptions: { scopeId } },
          })
          code = script.content
        } else if (descriptor.script) {
          // 只有普通 <script>（无 <script setup>）：模板要单独编译再挂到组件上
          const script = compileScript(descriptor, { id, genDefaultAs: '_sfc_main' })
          code = script.content
          if (descriptor.template) {
            const t = compileTemplate({ source: descriptor.template.content, filename: args.path, id, scoped: !!scopeId, compilerOptions: { scopeId } })
            if (t.errors.length) throw new Error(`[vue-sfc] ${args.path}: ${errText(t.errors)}`)
            code += '\n' + t.code + '\n_sfc_main.render = render;'
          }
        } else if (descriptor.template) {
          // 纯模板 SFC（没有 <script>）：直接编译模板生成组件
          const t = compileTemplate({ source: descriptor.template.content, filename: args.path, id, scoped: !!scopeId, compilerOptions: { scopeId } })
          if (t.errors.length) throw new Error(`[vue-sfc] ${args.path}: ${errText(t.errors)}`)
          code = t.code + '\nconst _sfc_main = { render };'
        } else {
          throw new Error(`[vue-sfc] ${args.path}: 没有 <script> 或 <template>`)
        }

        // compileScript/compileTemplate 不会给组件挂 scopeId：scoped 样式要靠运行时 __scopeId
        // 给元素补 data-v-<id> 属性，否则 <style scoped> 的 [data-v-<id>] 选择器永远匹配不到。
        if (scopeId) code += `\n_sfc_main.__scopeId = ${JSON.stringify(scopeId)};`
        code += '\nexport default _sfc_main;'

        for (const s of descriptor.styles) {
          const r = await compileStyleAsync({ source: s.content, filename: args.path, id, scoped: s.scoped })
          if (r.errors.length) throw new Error(String(r.errors[0]))
          // 已验证：CSS 不能直接拼进 JS（会语法错）——用运行时 <style> 注入
          code += '\n;document.head.appendChild(Object.assign(document.createElement("style"),{textContent:' + JSON.stringify(r.code) + '}));'
        }
        return { contents: code, loader: 'ts' }
      })
    },
  }
}
