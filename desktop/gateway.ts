import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import https from 'node:https'
import path from 'node:path'
import { WebSocket, WebSocketServer, type RawData } from 'ws'
import { DesktopConnectionManager } from './connection-manager.js'
import { DesktopProfileStore } from './profile-store.js'
import { bearerCredential, joinUpstreamUrl } from './upstream.js'

const SESSION_COOKIE = 'farming_desktop_session'
const MAX_QUEUED_WEBSOCKET_BYTES = 1024 * 1024
const MAX_DESKTOP_VISUALIZATION_BYTES = 4 * 1024 * 1024
const MAX_DESKTOP_VISUALIZATION_ENTRIES = 32
const DESKTOP_VISUALIZATION_TTL_MS = 15 * 60 * 1000
const VISUALIZATION_CDN_SOURCES = 'https://cdnjs.cloudflare.com https://esm.sh https://cdn.jsdelivr.net https://unpkg.com https://fonts.googleapis.com https://fonts.gstatic.com https://fonts.bunny.net'
const VISUALIZATION_RESOURCE_PATH = /^\/visualization-resources\/[A-Za-z0-9._-]{8,128}\/.+/
const DESKTOP_VISUALIZATION_ID_PATH = /^\/__desktop_visualization\/([A-Za-z0-9_-]{16,128})$/

interface DesktopVisualizationEntry {
  html: string
  csp: string
  expiresAt: number
}
const CONTENT_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

function sendJson(response: ServerResponse, status: number, body: object) {
  response.writeHead(status, {
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
  })
  response.end(JSON.stringify(body))
}

function rawDataByteLength(data: RawData) {
  if (Array.isArray(data)) return data.reduce((total, chunk) => total + chunk.length, 0)
  return data.byteLength
}

function staticFilePath(distDir: string, requestPath: string) {
  let pathname = ''
  try {
    pathname = decodeURIComponent(requestPath)
  } catch {
    return null
  }
  if (pathname === '/' || /^\/(code|review|kanban|error-preview)(\/|$)/.test(pathname)) {
    return path.join(distDir, 'index.html')
  }
  const relative = pathname.replace(/^\/+/, '')
  const candidate = path.resolve(distDir, relative)
  if (!candidate.startsWith(`${path.resolve(distDir)}${path.sep}`)) return null
  try {
    return fs.statSync(candidate).isFile() ? candidate : null
  } catch {
    return null
  }
}

function localRendererReferences(indexHtml: string) {
  const references: string[] = []
  for (const match of indexHtml.matchAll(/<(script|link)\b[^>]*>/gi)) {
    const tag = match[0]
    const kind = (match[1] || '').toLowerCase()
    if (kind === 'link') {
      const rel = tag.match(/\brel=["']([^"']+)["']/i)?.[1] || ''
      if (!/(?:^|\s)(?:modulepreload|stylesheet)(?:\s|$)/i.test(rel)) continue
    }
    const reference = tag.match(kind === 'script' ? /\bsrc=["']([^"']+)["']/i : /\bhref=["']([^"']+)["']/i)?.[1]
    if (reference) references.push(reference)
  }
  return references
}

export function desktopInlineScriptCspHashes(indexHtml: string) {
  const hashes = new Set<string>()
  for (const match of indexHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attributes = match[1] ?? ''
    if (/\bsrc\s*=/i.test(attributes)) continue
    const source = match[2] ?? ''
    if (!source.trim()) continue
    hashes.add(`'sha256-${createHash('sha256').update(source).digest('base64')}'`)
  }
  return [...hashes]
}

export function desktopContentSecurityPolicy(indexHtml: string) {
  const inlineHashes = desktopInlineScriptCspHashes(indexHtml)
  const scriptSources = [
    "'self'",
    "'wasm-unsafe-eval'",
    ...inlineHashes,
  ].join(' ')
  return [
    "default-src 'self'",
    "base-uri 'none'",
    "connect-src 'self' ws://127.0.0.1:*",
    "font-src 'self' data:",
    "form-action 'self'",
    "frame-src 'self'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "object-src 'none'",
    `script-src ${scriptSources}`,
    "style-src 'self' 'unsafe-inline'",
    "worker-src 'self' blob:",
  ].join('; ')
}

export function desktopVisualizationContentSecurityPolicy(baseUrl: string, rootUrl: string) {
  const sources = [baseUrl, rootUrl].filter(Boolean).join(' ')
  const withPrefix = (suffix: string) => (sources ? `${sources} ${suffix}` : suffix)
  return [
    'sandbox allow-scripts',
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: data: ${withPrefix(VISUALIZATION_CDN_SOURCES)}`,
    `style-src ${withPrefix(`'unsafe-inline' blob: data: ${VISUALIZATION_CDN_SOURCES}`)}`,
    `img-src ${withPrefix(`blob: data: ${VISUALIZATION_CDN_SOURCES}`)}`,
    `font-src ${withPrefix(`blob: data: ${VISUALIZATION_CDN_SOURCES}`)}`,
    `media-src ${withPrefix('blob: data:')}`,
    'worker-src blob:',
    `connect-src ${sources ? `blob: data: ${sources}` : 'blob: data:'}`,
    "frame-src 'none'",
    "object-src 'none'",
    `base-uri ${baseUrl || "'none'"}`,
    "form-action 'none'",
  ].join('; ')
}

function hasSafeDecodedPathSegments(pathname: string): boolean {
  const segments = pathname.split('/').filter(Boolean)
  if (segments.length === 0) return false
  for (const raw of segments) {
    let decoded: string
    try {
      decoded = decodeURIComponent(raw)
    } catch {
      return false
    }
    if (!decoded || decoded === '.' || decoded === '..' || /[/\\\0]/.test(decoded)) {
      return false
    }
  }
  return true
}

export function isOpaqueOriginCapabilityPath(pathname: string, method: string | undefined) {
  const normalizedMethod = String(method || 'GET').toUpperCase()
  if (normalizedMethod !== 'GET' && normalizedMethod !== 'HEAD' && normalizedMethod !== 'OPTIONS') {
    return false
  }
  return VISUALIZATION_RESOURCE_PATH.test(pathname) && hasSafeDecodedPathSegments(pathname)
}

export function rewriteUpstreamLocationHeader(
  location: string,
  targetBaseUrl: string,
  gatewayOrigin: string,
) {
  const trimmed = location.trim()
  if (!trimmed) return location
  let target: URL
  try {
    target = new URL(targetBaseUrl)
  } catch {
    return location
  }
  const basePath = target.pathname === '/' ? '' : target.pathname.replace(/\/+$/, '')
  if (!basePath) return location

  const stripBasePath = (pathname: string) => {
    if (pathname === basePath) return '/'
    if (pathname.startsWith(`${basePath}/`)) return pathname.slice(basePath.length)
    return null
  }

  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    const parsed = new URL(trimmed, gatewayOrigin)
    const stripped = stripBasePath(parsed.pathname)
    return stripped === null ? location : `${stripped}${parsed.search}${parsed.hash}`
  }

  try {
    const parsed = new URL(trimmed)
    if (parsed.origin !== target.origin) return location
    const stripped = stripBasePath(parsed.pathname)
    if (stripped === null) return location
    return `${gatewayOrigin}${stripped}${parsed.search}${parsed.hash}`
  } catch {
    return location
  }
}

export function validateDesktopRendererAssets(distDir: string) {
  const indexPath = path.join(distDir, 'index.html')
  let indexHtml = ''
  try {
    indexHtml = fs.readFileSync(indexPath, 'utf8')
  } catch {
    throw new Error(`Desktop renderer is missing ${indexPath}. Run npm run desktop:build.`)
  }
  const references = localRendererReferences(indexHtml)
  if (!/<script\b[^>]*\bsrc=["'][^"']+["']/i.test(indexHtml)) {
    throw new Error('Desktop renderer index does not reference an entry script.')
  }
  for (const reference of references) {
    const resourceUrl = new URL(reference, 'http://farming.desktop')
    if (resourceUrl.origin !== 'http://farming.desktop') continue
    if (!staticFilePath(distDir, resourceUrl.pathname)) {
      throw new Error(`Desktop renderer asset is missing or uses the wrong base path: ${resourceUrl.pathname}`)
    }
  }
  return indexHtml
}

export class DesktopGateway {
  private readonly bootstrapKey = randomBytes(24).toString('base64url')
  private readonly sessionKey = randomBytes(24).toString('base64url')
  private readonly webSockets = new WebSocketServer({ noServer: true })
  private readonly visualizations = new Map<string, DesktopVisualizationEntry>()
  private readonly server = http.createServer((request, response) => this.handleRequest(request, response))
  private contentSecurityPolicy = desktopContentSecurityPolicy('')
  private port = 0

  constructor(
    private readonly distDir: string,
    private readonly profiles: DesktopProfileStore,
    private readonly connections: DesktopConnectionManager,
  ) {
    this.server.on('upgrade', (request, socket, head) => {
      if (!this.authorized(request)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
        socket.destroy()
        return
      }
      const target = this.connections.target(this.profiles.getActiveBackendId())
      if (!target) {
        socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n')
        socket.destroy()
        return
      }
      this.webSockets.handleUpgrade(request, socket, head, client => this.bridgeWebSocket(client, request, target))
    })
  }

  async listen() {
    this.contentSecurityPolicy = desktopContentSecurityPolicy(
      validateDesktopRendererAssets(this.distDir),
    )
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(0, '127.0.0.1', () => {
        const address = this.server.address()
        if (!address || typeof address === 'string') {
          reject(new Error('Desktop gateway did not receive a loopback port.'))
          return
        }
        this.port = address.port
        resolve()
      })
    })
  }

  origin() {
    return `http://127.0.0.1:${this.port}`
  }

  bootstrapUrl() {
    return `${this.origin()}/__desktop_bootstrap?key=${this.bootstrapKey}`
  }

  closeClientConnections() {
    this.visualizations.clear()
    this.webSockets.clients.forEach(client => client.close(1012, 'Backend changed'))
  }

  async close() {
    this.closeClientConnections()
    const closed = new Promise<void>(resolve => this.server.close(() => resolve()))
    this.server.closeAllConnections()
    await closed
  }

  private authorized(request: IncomingMessage) {
    const cookies = String(request.headers.cookie || '').split(';')
    return cookies.some(cookie => cookie.trim() === `${SESSION_COOKIE}=${this.sessionKey}`)
  }

  private handleRequest(request: IncomingMessage, response: ServerResponse) {
    const requestUrl = new URL(request.url || '/', this.origin())
    if (requestUrl.pathname === '/__desktop_bootstrap' && requestUrl.searchParams.get('key') === this.bootstrapKey) {
      response.writeHead(302, {
        'Cache-Control': 'no-store',
        Location: '/code/',
        'Set-Cookie': `${SESSION_COOKIE}=${this.sessionKey}; HttpOnly; SameSite=Strict; Path=/`,
      })
      response.end()
      return
    }
    const visualizationMatch = requestUrl.pathname.match(DESKTOP_VISUALIZATION_ID_PATH)
    if (visualizationMatch && (request.method === 'GET' || request.method === 'HEAD')) {
      this.serveDesktopVisualization(visualizationMatch[1] || '', request.method === 'HEAD', response)
      return
    }
    if (isOpaqueOriginCapabilityPath(requestUrl.pathname, request.method)) {
      this.proxyHttp(request, response, { omitUpstreamAuth: true })
      return
    }
    if (!this.authorized(request)) {
      sendJson(response, 401, { error: 'Desktop session required.' })
      return
    }
    if (requestUrl.pathname === '/__desktop_visualization' && request.method === 'POST') {
      void this.registerDesktopVisualization(request, response)
      return
    }
    if (visualizationMatch && request.method === 'DELETE') {
      this.visualizations.delete(visualizationMatch[1] || '')
      sendJson(response, 200, { deleted: true })
      return
    }

    if (request.method === 'GET' || request.method === 'HEAD') {
      const filePath = staticFilePath(this.distDir, requestUrl.pathname)
      if (filePath) {
        this.serveFile(filePath, request.method === 'HEAD', response)
        return
      }
    }
    this.proxyHttp(request, response)
  }

  private pruneVisualizations(now = Date.now()) {
    for (const [id, entry] of this.visualizations) {
      if (entry.expiresAt <= now) this.visualizations.delete(id)
    }
    while (this.visualizations.size >= MAX_DESKTOP_VISUALIZATION_ENTRIES) {
      const oldest = this.visualizations.keys().next().value
      if (!oldest) break
      this.visualizations.delete(oldest)
    }
  }

  private normalizeVisualizationResourceUrl(value: unknown) {
    const text = String(value || '').trim()
    if (!text) return ''
    let parsed: URL
    try {
      parsed = new URL(text)
    } catch {
      throw new Error('Desktop visualization resource URL is invalid.')
    }
    if (
      parsed.origin !== this.origin()
      || parsed.username
      || parsed.password
      || parsed.search
      || parsed.hash
      || !parsed.pathname.startsWith('/visualization-resources/')
      || !hasSafeDecodedPathSegments(parsed.pathname)
      || /[;,\s'"\\]/.test(parsed.href)
    ) {
      throw new Error('Desktop visualization resource URL must target this gateway visualization root.')
    }
    return parsed.href
  }

  private async registerDesktopVisualization(request: IncomingMessage, response: ServerResponse) {
    try {
      const chunks: Buffer[] = []
      let totalBytes = 0
      for await (const chunk of request) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        totalBytes += buffer.length
        if (totalBytes > MAX_DESKTOP_VISUALIZATION_BYTES + 16_384) {
          if (!response.headersSent && !response.writableEnded) {
            sendJson(response, 413, { error: 'Desktop visualization payload exceeds the supported size.' })
          }
          return
        }
        chunks.push(buffer)
      }
      const payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        html?: unknown
        baseUrl?: unknown
        rootUrl?: unknown
      }
      const html = typeof payload.html === 'string' ? payload.html : ''
      if (!html || Buffer.byteLength(html, 'utf8') > MAX_DESKTOP_VISUALIZATION_BYTES) {
        sendJson(response, 400, { error: 'Desktop visualization HTML is empty or exceeds the supported size.' })
        return
      }
      const baseUrl = this.normalizeVisualizationResourceUrl(payload.baseUrl)
      const rootUrl = this.normalizeVisualizationResourceUrl(payload.rootUrl)
      const now = Date.now()
      this.pruneVisualizations(now)
      const id = randomBytes(24).toString('base64url')
      this.visualizations.set(id, {
        html,
        csp: desktopVisualizationContentSecurityPolicy(baseUrl, rootUrl),
        expiresAt: now + DESKTOP_VISUALIZATION_TTL_MS,
      })
      sendJson(response, 200, { id, url: `/__desktop_visualization/${id}` })
    } catch (error) {
      if (!response.headersSent && !response.writableEnded) {
        sendJson(response, 400, {
          error: error instanceof Error ? error.message : 'Invalid desktop visualization request.',
        })
      }
    }
  }

  private serveDesktopVisualization(id: string, headOnly: boolean, response: ServerResponse) {
    const entry = this.visualizations.get(id)
    if (!entry || entry.expiresAt <= Date.now()) {
      this.visualizations.delete(id)
      sendJson(response, 404, { error: 'Desktop visualization is unavailable.' })
      return
    }
    const body = Buffer.from(entry.html, 'utf8')
    response.writeHead(200, {
      'Cache-Control': 'no-store',
      'Content-Length': body.length,
      'Content-Security-Policy': entry.csp,
      'Content-Type': 'text/html; charset=utf-8',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    })
    if (headOnly) {
      response.end()
      return
    }
    response.end(body)
  }

  private serveFile(filePath: string, headOnly: boolean, response: ServerResponse) {
    let stat
    try {
      stat = fs.statSync(filePath)
    } catch {
      sendJson(response, 500, { error: `Desktop asset is missing: ${path.basename(filePath)}` })
      return
    }
    response.writeHead(200, {
      'Cache-Control': path.basename(filePath) === 'index.html' ? 'no-store' : 'public, max-age=31536000, immutable',
      'Content-Security-Policy': this.contentSecurityPolicy,
      'Content-Length': stat.size,
      'Content-Type': CONTENT_TYPES[path.extname(filePath)] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
    })
    if (headOnly) {
      response.end()
      return
    }
    fs.createReadStream(filePath).pipe(response)
  }

  private proxyHttp(
    request: IncomingMessage,
    response: ServerResponse,
    options: { omitUpstreamAuth?: boolean } = {},
  ) {
    let target
    try {
      target = this.connections.target(this.profiles.getActiveBackendId())
    } catch (error) {
      sendJson(response, 503, { error: error instanceof Error ? error.message : String(error) })
      return
    }
    if (!target) {
      sendJson(response, 503, { error: 'No active Farming backend is connected.' })
      return
    }
    const upstreamUrl = joinUpstreamUrl(target.baseUrl, request.url || '/')
    const headers = { ...request.headers }
    delete headers.cookie
    delete headers.host
    delete headers.origin
    if (options.omitUpstreamAuth) delete headers.authorization
    else if (target.token) headers.authorization = `Bearer ${bearerCredential(target.token)}`
    const client = upstreamUrl.protocol === 'https:' ? https : http
    const upstream = client.request(upstreamUrl, {
      method: request.method,
      headers,
    }, upstreamResponse => {
      const responseHeaders = { ...upstreamResponse.headers }
      delete responseHeaders['set-cookie']
      const statusCode = upstreamResponse.statusCode ?? 502
      if (
        statusCode >= 300
        && statusCode < 400
        && typeof responseHeaders.location === 'string'
      ) {
        responseHeaders.location = rewriteUpstreamLocationHeader(
          responseHeaders.location,
          target.baseUrl,
          this.origin(),
        )
      }
      response.writeHead(statusCode, responseHeaders)
      upstreamResponse.pipe(response)
    })
    upstream.on('error', error => {
      if (!response.headersSent) sendJson(response, 502, { error: error.message })
      else response.destroy(error)
    })
    request.pipe(upstream)
  }

  private bridgeWebSocket(
    client: WebSocket,
    request: IncomingMessage,
    target: { baseUrl: string; token: string },
  ) {
    const upstreamUrl = joinUpstreamUrl(target.baseUrl, request.url || '/')
    upstreamUrl.protocol = upstreamUrl.protocol === 'https:' ? 'wss:' : 'ws:'
    const upstream = new WebSocket(upstreamUrl, {
      headers: target.token ? { authorization: `Bearer ${bearerCredential(target.token)}` } : undefined,
    })
    const queued: Array<{ data: RawData; binary: boolean }> = []
    let queuedBytes = 0

    client.on('message', (data, binary) => {
      if (upstream.readyState === WebSocket.OPEN) {
        upstream.send(data, { binary })
        return
      }
      queuedBytes += rawDataByteLength(data)
      if (queuedBytes > MAX_QUEUED_WEBSOCKET_BYTES) {
        client.close(1009, 'Desktop gateway queue exceeded')
        return
      }
      queued.push({ data, binary })
    })
    upstream.on('open', () => {
      queued.splice(0).forEach(message => upstream.send(message.data, { binary: message.binary }))
    })
    upstream.on('message', (data, binary) => {
      if (client.readyState === WebSocket.OPEN) client.send(data, { binary })
    })
    upstream.on('error', error => {
      if (client.readyState === WebSocket.OPEN) client.close(1011, error.message.slice(0, 120))
    })
    upstream.on('close', (code, reason) => {
      const closeCode = code === 1000 || (code >= 3000 && code <= 4999) ? code : 1011
      if (client.readyState === WebSocket.OPEN) client.close(closeCode, reason.toString().slice(0, 120))
    })
    client.on('close', () => upstream.close())
    client.on('error', () => upstream.close())
  }
}
