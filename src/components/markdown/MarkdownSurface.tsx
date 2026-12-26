import ReactMarkdown, { type Components, type UrlTransform } from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { remarkChineseStrong } from '@/lib/remark-chinese-strong'
import { remarkLiteralShellDollars } from '@/lib/remark-literal-shell-dollars'
import { remarkLatexDelimiters } from '@/lib/remark-latex-delimiters'
import { rehypeGuardInvalidKatex, remarkMarkdownPreviewCompatibility } from '@/lib/markdown-preview-compatibility'
import 'katex/dist/katex.min.css'

const remarkPlugins = [remarkGfm, remarkChineseStrong, remarkMath, remarkLatexDelimiters, remarkLiteralShellDollars, remarkMarkdownPreviewCompatibility]
const rehypePlugins = [rehypeGuardInvalidKatex, rehypeKatex]
const highlighted = [...rehypePlugins, rehypeHighlight]

export function MarkdownSurface({ children, components, urlTransform, highlight = true }: {
  children: string
  components?: Components
  urlTransform?: UrlTransform
  highlight?: boolean
}) {
  return <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={highlight ? highlighted : rehypePlugins}
    components={components} urlTransform={urlTransform} skipHtml>{children}</ReactMarkdown>
}
