import { getCurrentAccessToken } from './auth-url'

declare global {
  interface Window {
    __FARMING_BASE_PATH__?: string
  }
}

const runtimeBasePath = typeof window !== 'undefined' ? window.__FARMING_BASE_PATH__ : undefined
const buildBaseUrl = import.meta.env?.BASE_URL || '/'

export function normalizeAppBasePath(baseUrl: string) {
  if (!baseUrl || baseUrl === '/') return ''
  return baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl
}

export function resolveAppBasePath(runtimeBaseUrl: string | undefined, fallbackBaseUrl: string) {
  return normalizeAppBasePath(runtimeBaseUrl !== undefined ? runtimeBaseUrl : fallbackBaseUrl || '/')
}

export function resolveAppPath(baseUrl: string, path = '/') {
  const basePath = normalizeAppBasePath(baseUrl)
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  return basePath ? `${basePath}${normalizedPath}` : normalizedPath
}

const basePath = resolveAppBasePath(runtimeBasePath, buildBaseUrl)

export function appPath(path = '/') {
  return resolveAppPath(basePath, path)
}

// DesktopGateway owns these routes at the origin root, independently of
// the proxied Farming instance's mount point.
export function desktopVisualizationPath(id?: string) {
  const route = '/__desktop_visualization'
  return id ? `${route}/${encodeURIComponent(id)}` : route
}

export function appWsUrl() {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${protocol}//${location.host}${appPath('/ws')}`
}

export function appNavigationPath(path = '/') {
  const url = new URL(appPath(path), window.location.origin)
  const token = getCurrentAccessToken()
  if (token) url.searchParams.set('token', token)
  return `${url.pathname}${url.search}${url.hash}`
}
