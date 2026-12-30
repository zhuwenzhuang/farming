import { terminalTargetFilePath } from '@/components/code/workspace-file-view'
import { decodeFileUrlPath } from './file-url-path'
import { normalizeGlobalWorkspaceFilePath } from './global-workspace-files'
import { collectTerminalPathLinkMatches } from './terminal-links'

export const TRANSCRIPT_FILE_EXTENSIONS = new Set([
  'c',
  'cc',
  'cpp',
  'cxx',
  'h',
  'hh',
  'hpp',
  'hxx',
  'go',
  'java',
  'js',
  'jsx',
  'ts',
  'tsx',
  'mjs',
  'cjs',
  'json',
  'jsonl',
  'csv',
  'tsv',
  'py',
  'rb',
  'rs',
  'sh',
  'bash',
  'zsh',
  'sql',
  'md',
  'mdx',
  'pdf',
  'txt',
  'xml',
  'html',
  'css',
  'scss',
  'less',
  'yaml',
  'yml',
  'toml',
  'ini',
  'conf',
  'gradle',
  'kt',
  'kts',
  'scala',
  'proto',
  'swift',
  'vue',
  'svelte',
  'svg',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'avif',
  'bmp',
  'ico',
  'mp4',
  'm4v',
  'webm',
  'mov',
  'ogv',
])

export const TRANSCRIPT_SPECIAL_FILENAMES = new Set([
  'BUILD',
  'BUCK',
  'Dockerfile',
  'Makefile',
  'WORKSPACE',
])

export function isExternalTranscriptHref(href: string) {
  const trimmed = href.trim()
  if (trimmed.startsWith('//')) return true
  if (/^[a-z]:[\\/]/i.test(trimmed) || /^file:\/\/\//i.test(trimmed)) return false
  // A URI scheme must not become a local path merely because its payload
  // ends in a source location (for example https://host/file.cpp#L2).
  if (/^[a-z][a-z\d+.-]*:(?!\d)/i.test(trimmed)) return true
  if (isTranscriptFileLineHref(trimmed)) return false
  return /^[a-z][a-z\d+.-]*:/i.test(trimmed)
    || isBareDomainTranscriptHref(trimmed)
}

export function isTranscriptFileLineHref(href: string) {
  return Boolean(exactTranscriptPathTarget(href)?.lineNumber)
}

export function isBareDomainTranscriptHref(href: string) {
  if (/^[^/?#]+\.html?#/i.test(href.trim())) return false
  return /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?[/?#].*$/i.test(href.trim())
}

export function normalizeTranscriptHref(href: string) {
  const trimmed = href.trim()
  return isBareDomainTranscriptHref(trimmed) ? `https://${trimmed}` : href
}

export function stripCandidateLocationSuffix(text: string) {
  // The display name is already a filesystem path. Preserve literal percent escapes.
  const literal = text.replace(/%/g, '%25')
  return exactTranscriptPathTarget(literal)?.path ?? text.replace(/:(\d+)(?::(\d+)(?:-(\d+))?)?$/, '')
}

function transcriptFileBasenameLooksValid(pathText: string) {
  // Inline shorthand such as header.h/.cpp names multiple files, not a path
  // whose basename is .cpp. Leave it as code instead of inventing a file link.
  if (/(?:^|[\\/])[^\\/]+\.[A-Za-z0-9+_-]+(?:[\\/]\.[A-Za-z0-9+_-]+)+$/.test(pathText)) return false
  const basename = pathText.split(/[\\/]/).filter(Boolean).pop() || pathText
  if (TRANSCRIPT_SPECIAL_FILENAMES.has(basename)) return true
  const extensionMatch = basename.match(/\.([A-Za-z0-9+_-]+)$/)
  if (!extensionMatch) return false
  return TRANSCRIPT_FILE_EXTENSIONS.has((extensionMatch[1] || '').toLowerCase())
}

const lineFragment = /#L([1-9]\d*)(?:C([1-9]\d*))?(?:-L?[1-9]\d*(?:C[1-9]\d*)?)?$/i

function exactTranscriptPathTarget(text: string, requireKnownFileType = true) {
  // Markdown hrefs encode spaces, while inline-code literals may keep them.
  // Preserve the whole structured value through lexical path parsing, then
  // decode exactly once before resolving it against the filesystem.
  // Markdown source anchors navigate to the start of the cited range. Extract
  // them before file-URL normalization, which otherwise discards the fragment.
  const encoded = text.trim().replace(/ /g, '%20').replace(
    lineFragment,
    (_match, line: string, column: string | undefined) => `:${line}${column ? `:${column}` : ''}`,
  )
  const matches = collectTerminalPathLinkMatches(encoded)
  const exact = matches.find(match => (
    match.startIndex === 0
    && match.length === encoded.length
    && match.pathTarget
  ))
  // An authored href establishes path identity; Terminal heuristics deliberately
  // reject bare directory names and must not turn those links into browser URLs.
  const pathTarget = exact?.pathTarget ?? (!requireKnownFileType && !/[\0\r\n/#?:]/.test(encoded)
    ? { path: encoded, lineNumber: undefined, column: undefined, endColumn: undefined }
    : null)
  if (!pathTarget) return null
  // Terminal parsing has already decoded file: URLs, but leaves plain paths encoded.
  const decodedPath = encoded.startsWith('file://') ? pathTarget.path : decodeFileUrlPath(pathTarget.path)
  if (/[\0\r\n]/.test(decodedPath)) return null
  if (/^[a-z][a-z\d+.-]*:/i.test(decodedPath) && !/^[a-z]:[\\/]/i.test(decodedPath)) return null
  if (requireKnownFileType && !transcriptFileBasenameLooksValid(decodedPath)) return null
  return { ...pathTarget, path: decodedPath }
}

function resolveTranscriptFileTarget(text: string, workspaceRoot: string | undefined, requireKnownFileType: boolean) {
  const trimmed = text.trim()
  if (!trimmed || trimmed.startsWith('#') || isBareDomainTranscriptHref(trimmed)) return null
  if (!requireKnownFileType && (trimmed === '.' || trimmed === './')) return { filePath: '.', target: {} }
  // Separate a URL fragment before decoding so an encoded '#' remains a filename character.
  const hash = trimmed.indexOf('#')
  const htmlLink = !requireKnownFileType && hash > 0 && /\.html?$/i.test(trimmed.slice(0, hash))
    && !lineFragment.test(trimmed.slice(hash))
  const pathTarget = exactTranscriptPathTarget(htmlLink ? trimmed.slice(0, hash) : trimmed, requireKnownFileType)
  if (!pathTarget) return null
  const relativePath = terminalTargetFilePath(pathTarget.path, workspaceRoot || '')
  const filePath = relativePath === '' && !requireKnownFileType && workspaceRoot ? '.' : relativePath
  const isAbsoluteTarget = pathTarget.path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(pathTarget.path)
  if (!filePath && !isAbsoluteTarget) return null
  const globalFilePath = !filePath && isAbsoluteTarget
    ? normalizeGlobalWorkspaceFilePath(pathTarget.path)
    : ''
  if (!filePath && !globalFilePath) return null
  return {
    filePath: filePath || globalFilePath,
    target: {
      ...(htmlLink && hash + 1 < trimmed.length ? { htmlFragment: trimmed.slice(hash + 1) } : {}),
      ...(pathTarget.lineNumber
        ? {
            lineNumber: pathTarget.lineNumber,
            column: pathTarget.column,
            endColumn: pathTarget.endColumn,
          }
        : {}),
      ...(!filePath && globalFilePath ? { globalRoot: true } : {}),
    },
  }
}

/** Resolve an explicit Markdown href whose structure already establishes file identity. */
export function transcriptFileTargetFromHref(href: string, workspaceRoot?: string) {
  if (isExternalTranscriptHref(href)) return null
  return resolveTranscriptFileTarget(href, workspaceRoot, false)
}

/** Resolve one bounded inline-code literal while avoiding speculative file links. */
export function transcriptFileTargetFromText(text: string, workspaceRoot?: string) {
  return resolveTranscriptFileTarget(text, workspaceRoot, true)
}

export function inferredTranscriptFileTarget(text: string, workspaceRoot?: string) {
  const target = transcriptFileTargetFromText(text, workspaceRoot)
  if (!target || !text.includes('%') || text.trimStart().startsWith('file://')) return target
  // Inline code may be a literal filesystem path. Keep the encoded-path
  // interpretation for older replies when only that file is readable.
  const literal = transcriptFileTargetFromText(text.replace(/%/g, '%25'), workspaceRoot)
  if (!literal || literal.filePath === target.filePath || literal.target.globalRoot !== target.target.globalRoot) return target
  return { ...target, literalFilePath: literal.filePath }
}

export function transcriptImageFilePath(filePath: string) {
  return /\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i.test(filePath)
}

export function transcriptVideoFilePath(filePath: string) {
  return /\.(?:m4v|mov|mp4|ogv|webm)$/i.test(filePath)
}

export function isRemoteVideoUrl(source: string) {
  const trimmed = source.trim()
  if (!trimmed) return false
  try {
    const parsed = new URL(trimmed)
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:')
      && transcriptVideoFilePath(parsed.pathname)
  } catch {
    return false
  }
}

export function isTranscriptVideoSource(source: string) {
  const trimmed = source.trim()
  if (!trimmed || trimmed.startsWith('#')) return false
  if (isRemoteVideoUrl(trimmed)) return true
  if (isExternalTranscriptHref(trimmed)) return false
  const target = transcriptFileTargetFromHref(trimmed)
  if (target) return !target.target.lineNumber && transcriptVideoFilePath(target.filePath)
  const [rawPath] = trimmed.split(/[?#]/, 1)
  if (!rawPath) return false
  const decoded = decodeFileUrlPath(rawPath)
  return !/[\0\r\n]/.test(decoded) && transcriptVideoFilePath(decoded)
}

export function hasQualifiedTranscriptFileReference(text: string) {
  const trimmed = text.trim()
  if (!trimmed) return false
  const pathTarget = exactTranscriptPathTarget(trimmed)
  if (!pathTarget) return false
  const withoutLocation = pathTarget.path
  return (
    withoutLocation.startsWith('/')
    || /^[A-Za-z]:[\\/]/.test(withoutLocation)
    || withoutLocation.startsWith('~/')
    || withoutLocation.startsWith('./')
    || withoutLocation.startsWith('../')
    || withoutLocation.includes('/')
    || withoutLocation.includes('\\')
    || Boolean(pathTarget.lineNumber)
  )
}

export function fileReferenceDisplayText(filePath: string, lineNumber?: number) {
  const basename = stripCandidateLocationSuffix(filePath.trim()).split(/[\\/]/).filter(Boolean).pop() || filePath.trim()
  return lineNumber && lineNumber > 1 ? `${basename}:${lineNumber}` : basename
}
