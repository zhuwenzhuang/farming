export { movedWorkspacePath, isSameOrDescendantPath } from '@/lib/workspace-file-operations'
export { workspaceFileCacheKey } from '@/lib/workspace-working-copy'
export {
  findOpenWorkspaceFile,
  isSameOpenWorkspaceFile,
  refreshOpenWorkspaceFileFromRead,
  replaceOpenWorkspaceFile,
} from '@/lib/workspace-open-files'

export function normalizeTerminalPathText(filePath: string) {
  return filePath.trim().replace(/\\/g, '/')
}

export function normalizeWorkspaceRootText(workspaceRoot: string) {
  return normalizeTerminalPathText(workspaceRoot).replace(/\/+$/, '')
}

export function workspaceHomeRoot(workspaceRoot: string) {
  const normalizedRoot = normalizeWorkspaceRootText(workspaceRoot)
  const match = /^(?:\/Users\/[^/]+|\/home\/[^/]+|[A-Za-z]:\/Users\/[^/]+)/i.exec(normalizedRoot)
  return match?.[0] ?? ''
}

function isWindowsDrivePath(value: string) {
  return /^[A-Za-z]:(?:\/|$)/.test(value)
}

export function relativePathInsideWorkspace(absolutePath: string, workspaceRoot: string) {
  const normalizedPath = normalizeTerminalPathText(absolutePath).replace(/\/+$/, '')
  const normalizedRoot = normalizeWorkspaceRootText(workspaceRoot)
  if (!normalizedPath || !normalizedRoot) return null
  const caseInsensitive = isWindowsDrivePath(normalizedRoot)
  const rootAliases = [normalizedRoot]
  if (
    normalizedRoot === '/private/tmp' ||
    normalizedRoot.startsWith('/private/tmp/') ||
    normalizedRoot === '/private/var' ||
    normalizedRoot.startsWith('/private/var/')
  ) {
    rootAliases.push(normalizedRoot.slice('/private'.length))
  } else if (
    normalizedRoot === '/tmp' ||
    normalizedRoot.startsWith('/tmp/') ||
    normalizedRoot === '/var' ||
    normalizedRoot.startsWith('/var/')
  ) {
    rootAliases.push(`/private${normalizedRoot}`)
  }
  for (const root of rootAliases) {
    const comparePath = caseInsensitive ? normalizedPath.toLowerCase() : normalizedPath
    const compareRoot = caseInsensitive ? root.toLowerCase() : root
    if (comparePath === compareRoot) return ''
    const rootPrefix = `${compareRoot}/`
    if (comparePath.startsWith(rootPrefix)) {
      return normalizedPath.slice(root.length + 1)
    }
  }
  return null
}

export function terminalTargetFilePath(targetPath: string, workspaceRoot: string) {
  const normalizedPath = normalizeTerminalPathText(targetPath)
  if (!normalizedPath || normalizedPath.startsWith('../')) return null
  if (normalizedPath.startsWith('./')) {
    return normalizedPath.replace(/^\.\/+/, '')
  }
  if (normalizedPath.startsWith('~/')) {
    const homeRoot = workspaceHomeRoot(workspaceRoot)
    if (!homeRoot) return null
    return relativePathInsideWorkspace(`${homeRoot}/${normalizedPath.slice(2)}`, workspaceRoot)
  }
  if (normalizedPath.startsWith('/') || isWindowsDrivePath(normalizedPath)) {
    return relativePathInsideWorkspace(normalizedPath, workspaceRoot)
  }
  return normalizedPath
}

export function terminalTargetGlobalFilePath(targetPath: string) {
  const normalizedPath = normalizeTerminalPathText(targetPath)
  if (isWindowsDrivePath(normalizedPath)) return normalizedPath
  if (!normalizedPath.startsWith('/') || normalizedPath.startsWith('//')) return null
  return normalizedPath.replace(/^\/+/, '')
}
