export type DesktopBackendTransport = 'ssh' | 'direct'

export type DesktopBackendStatus =
  | 'disconnected'
  | 'connecting'
  | 'ready'
  | 'error'

export interface DesktopBackendProfile {
  id: string
  kind: 'local' | 'remote'
  name: string
  transport: DesktopBackendTransport
  sshHost: string
  remoteHost: string
  remotePort: number
  basePath: string
  directUrl: string
  farmingHome: string
  hasToken: boolean
}

export interface DesktopBackendInput {
  id?: string
  name: string
  transport: DesktopBackendTransport
  sshHost?: string
  remoteHost?: string
  remotePort?: number
  basePath?: string
  directUrl?: string
  farmingHome?: string
  token?: string
  clearToken?: boolean
}

export interface DesktopBackendConnection {
  backendId: string
  generation: number
  status: DesktopBackendStatus
  error: string
  message: string
  server: DesktopServerInfo | null
}

export interface DesktopCapabilitySummary {
  id: string
  state: string
}

export interface DesktopServerInfo {
  version: string
  platform: string
  arch: string
  farmingHome: string
  runtime: string
  capabilities: DesktopCapabilitySummary[]
}

export interface DesktopState {
  activeBackendId: string | null
  profiles: DesktopBackendProfile[]
  connections: DesktopBackendConnection[]
}

export interface DesktopNotificationInput {
  agentId: string
  body: string
  title: string
}

export interface DesktopNativeBrowserBounds {
  height: number
  width: number
  x: number
  y: number
}

export interface DesktopNativeBrowserCommand {
  generation: number
  input?: Record<string, unknown>
  operation: string
  resourceId: string
  sessionId: string
}

export interface DesktopNativeBrowserResult {
  result: unknown
}

export interface DesktopNativeBrowserEvent {
  generation: number
  kind: string
  payload?: Record<string, unknown>
  resourceId: string
  sessionId: string
}

export interface DesktopNativeBrowserMount {
  bounds: DesktopNativeBrowserBounds
  generation: number
  resourceId: string
}

export interface FarmingDesktopNativeBrowserBridge {
  adapterId: string
  command(command: DesktopNativeBrowserCommand): Promise<DesktopNativeBrowserResult>
  mount(input: DesktopNativeBrowserMount): Promise<void>
  unmount(input: { generation: number; resourceId: string }): Promise<void>
  focus(input: { generation: number; resourceId: string }): Promise<void>
  invalidateLease(): Promise<void>
  reconcileBackendEpoch(serverEpoch: string): Promise<void>
  onEvent(listener: (event: DesktopNativeBrowserEvent) => void): () => void
}

export interface FarmingDesktopBridge {
  readClipboardImage?(): Promise<Uint8Array | null>
  getState(): Promise<DesktopState>
  saveAndActivateBackend(input: DesktopBackendInput): Promise<DesktopState>
  removeBackend(backendId: string): Promise<DesktopState>
  connectBackend(backendId: string): Promise<DesktopState>
  disconnectBackend(backendId: string): Promise<DesktopState>
  activateBackend(backendId: string): Promise<DesktopState>
  showNotification(input: DesktopNotificationInput): Promise<void>
  onOpenAgent?(listener: (agentId: string) => void): () => void
  nativeBrowser: FarmingDesktopNativeBrowserBridge
  onStateChanged(listener: (state: DesktopState) => void): () => void
}
