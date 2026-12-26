import type { Root } from 'mdast'
import type {} from 'remark-parse'
import type { Construct, State } from 'micromark-util-types'
import type { Plugin } from 'unified'

declare module 'micromark-util-types' {
  interface TokenTypeMap { latexDelimited: 'latexDelimited'; latexData: 'latexData' }
}

// Consume complete pairs during inline tokenization, before Markdown can
// strip the escapes or interpret underscores. Code spans/fences and existing
// math have their own tokenizers. No rewriting of source offsets or links.
const latex: Construct = {
  name: 'latexDelimited',
  tokenize(effects, ok, nok) {
    let close: number
    let length = 0
    let content = false
    const body: State = code => {
      if (code === null || ++length > 16384) return nok(code)
      // Micromark splits paragraph chunks at every physical line ending.
      if (code < -2) {
        effects.exit('latexData')
        effects.enter('lineEnding')
        effects.consume(code)
        effects.exit('lineEnding')
        effects.enter('latexData')
        return body
      }
      effects.consume(code)
      if (code === 92) return slash
      if (code > 32) content = true
      return body
    }
    const slash: State = code => {
      if (code === null) return nok(code)
      if (code < -2) return body(code)
      if (code === close) {
        if (!content) return nok(code)
        effects.consume(code)
        effects.exit('latexData')
        effects.exit('latexDelimited')
        return ok
      }
      if (code === 40 || code === 91) return nok(code)
      effects.consume(code)
      content = true
      return body
    }
    return code => {
      effects.enter('latexDelimited')
      effects.enter('latexData')
      effects.consume(code)
      return next => {
        if (next !== 40 && next !== 91) return nok(next)
        close = next === 40 ? 41 : 93
        effects.consume(next)
        return body
      }
    }
  },
}

export const remarkLatexDelimiters: Plugin<[], Root> = function () {
  const data = this.data()
  const syntax = data.micromarkExtensions ??= []
  const handlers = data.fromMarkdownExtensions ??= []
  syntax.push({ text: { 92: latex } })
  handlers.push({
    enter: {
      latexDelimited(token) {
        const source = this.sliceSerialize(token)
        const value = source.slice(2, -2).trim()
        const mode = source[1] === '[' ? 'math-display' : 'math-inline'
        this.enter({
          type: 'inlineMath', value,
          data: { hName: 'code', hProperties: { className: ['language-math', mode] }, hChildren: [{ type: 'text', value }] },
        }, token)
        this.buffer()
      },
    },
    exit: { latexDelimited(token) { this.resume(); this.exit(token) } },
  })
}
