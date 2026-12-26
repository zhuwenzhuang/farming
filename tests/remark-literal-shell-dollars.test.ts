import assert from 'node:assert/strict'
import test from 'node:test'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkMath from 'remark-math'
import type { Root, RootContent } from 'mdast'
import { remarkLiteralShellDollars } from '../src/lib/remark-literal-shell-dollars'
import { remarkLatexDelimiters } from '../src/lib/remark-latex-delimiters'

const parser = unified().use(remarkParse).use(remarkMath).use(remarkLatexDelimiters).use(remarkLiteralShellDollars)
function nodes(tree: Root | RootContent): (Root | RootContent)[] {
  return [tree, ...('children' in tree ? tree.children.flatMap(nodes) : [])]
}
for (const source of [
  '"$S/venv/bin/python" "$S/host_client.py" poll job-id',
  'Run "$HOME/bin/tool" then "$PATH".',
  'Run ${HOME}/bin/tool with ${VENV}/bin/python.',
  'Run $(pwd)/tool with $(pwd)/script.',
]) {
  test(`shell dollars remain literal: ${source}`, async () => {
    const tree = await parser.run(parser.parse(source), { value: source })
    assert.equal(nodes(tree).filter(node => node.type === 'inlineMath').length, 0)
    assert.equal(nodes(tree).filter(node => node.type === 'text').map(node => node.value).join(''), source)
  })
}
test('retains real inline/display math and fenced shell source', async () => {
  const source = '$x$ and $a/b$ and $K \\in [0,1]$\n\n$$\nE=mc^2\n$$\n\n`"$S/a" "$S/b"`'
  const tree = await parser.run(parser.parse(source), { value: source })
  assert.equal(nodes(tree).filter(node => node.type === 'inlineMath').length, 3)
  assert.equal(nodes(tree).filter(node => node.type === 'math').length, 1)
  assert.equal(nodes(tree).filter(node => node.type === 'inlineCode').length, 1)
})

test('LaTeX delimiters preserve source positions, escapes and code', async () => {
  const source = [
    String.raw`公式 \(a_b + \frac{1}{2}\) 和 $x$。`,
    String.raw`\[
\text{TFLOPS}=\frac{48 \times 2.5}{1000}
\]`,
    '`\\(code\\)`', '~~~\n\\[literal\\]\n~~~',
    String.raw`\\(escaped\\) and \(unfinished`,
  ].join('\n\n')
  const tree = await parser.run(parser.parse(source), { value: source })
  const math = nodes(tree).filter(node => node.type === 'inlineMath')
  assert.deepEqual(math.map(node => node.value), [
    String.raw`a_b + \frac{1}{2}`, 'x', String.raw`\text{TFLOPS}=\frac{48 \times 2.5}{1000}`,
  ])
  assert.deepEqual(math[2]?.data?.hProperties?.className, ['language-math', 'math-display'])
  assert.equal(nodes(tree).filter(node => node.type === 'code' || node.type === 'inlineCode').length, 2)
})
