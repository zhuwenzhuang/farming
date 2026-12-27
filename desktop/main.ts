import path from 'node:path'
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  Notification,
  safeStorage,
  screen,
  session,
  shell,
  type IpcMainInvokeEvent,
} from 'electron'
import type {
  DesktopBackendInput,
  DesktopNativeBrowserCommand,
  DesktopNativeBrowserMount,
  DesktopNotificationInput,
  DesktopState,
} from '../shared/desktop-contract.js'
import { resolveDesktopServerVersion } from './app-version.js'
import {
  applyDesktopBackendChange,
  DesktopBackendActivationState,
} from './backend-activation-state.js'
import { DesktopConnectionManager } from './connection-manager.js'
import { DesktopGateway } from './gateway.js'
import {
  connectInitialDesktopBackend,
  resolveDesktopRendererDir,
} from './initial-connection.js'
import { DesktopLifecycle, type DesktopNavigationToken } from './lifecycle.js'
import { DesktopLocalBackend, LOCAL_BACKEND_ID } from './local-backend.js'
import { buildDesktopApplicationMenuTemplate } from './menu.js'
import { decideDesktopNotificationClick } from './notification-routing.js'
import { allowsDesktopAudioPermission } from './permissions.js'
import { DesktopProfileStore } from './profile-store.js'
import { saveAndActivateDesktopBackend } from './save-and-activate.js'
import {
  DESKTOP_STARTUP_CANCEL_URL,
  DESKTOP_STARTUP_REVEAL_DELAY_MS,
  DesktopStartupVisibility,
  desktopStartupDataUrl,
} from './startup-view.js'
import { DesktopStartupResourceOwner } from './startup-resource-owner.js'
import { DesktopNativeBrowserController } from './native-browser.js'
import { resolveDesktopNativeBrowserAdapterId } from './native-browser-adapter-id.js'
import { desktopExternalUrl, isDesktopGatewayUrl } from './external-navigation.js'
import { focusDesktopWindow } from './window-focus.js'
import {
  DEFAULT_DESKTOP_WINDOW_BOUNDS,
  desktopWindowBackgroundColor,
  loadDesktopWindowBounds,
  saveDesktopWindowBounds,
  type DesktopWindowBounds,
} from './window-state.js'

let mainWindow: BrowserWindow | null = null
let profiles: DesktopProfileStore | null = null
let connections: DesktopConnectionManager | null = null
let gateway: DesktopGateway | null = null
let localBackend: DesktopLocalBackend | null = null
let nativeBrowser: DesktopNativeBrowserController | null = null
let pendingRendererUrl: string | null | undefined
let focusRendererWhenReady = false
let rendererDrainScheduled = false
let startupRevealTimer: ReturnType<typeof setTimeout> | null = null
let stopPromise: Promise<void> | null = null
let startupFailureShown = false
const lifecycle = new DesktopLifecycle()
const backendActivations = new DesktopBackendActivationState()
const desktopResources = new DesktopStartupResourceOwner()
const startupVisibility = new DesktopStartupVisibility()
const rendererWindowGenerations = new WeakMap<BrowserWindow, number>()
const desktopIconPath = path.join(__dirname, 'assets', 'farming-desktop.png')
const headlessTestMode = process.env.FARMING_DESKTOP_TEST_HEADLESS === '1'
let nativeBrowserAdapterId = ''
let windowBoundsFile = ''
let lastNormalBounds: DesktopWindowBounds | null = null
let windowBoundsSaveTimer: ReturnType<typeof setTimeout> | null = null

const userDataOverride = process.env.FARMING_DESKTOP_USER_DATA_DIR
if (userDataOverride) app.setPath('userData', path.resolve(userDataOverride))

function state(): DesktopState {
  if (!profiles || !connections) throw new Error('Desktop runtime is not ready.')
  return {
    activeBackendId: profiles.getActiveBackendId(),
    profiles: profiles.list(),
    connections: connections.list(),
  }
}

function broadcastState() {
  if (!lifecycle.isRunning()) return
  const snapshot = state()
  BrowserWindow.getAllWindows().forEach(window => window.webContents.send('desktop:state-changed', snapshot))
}

function validateSender(event: IpcMainInvokeEvent) {
  if (!gateway || !lifecycle.isRunning()) throw new Error('Desktop runtime is not accepting requests.')
  if (!event.senderFrame) throw new Error('Desktop IPC sender has no frame.')
  if (!mainWindow || mainWindow.isDestroyed() || event.senderFrame !== mainWindow.webContents.mainFrame) {
    throw new Error('Untrusted desktop IPC subframe sender.')
  }
  const senderUrl = new URL(event.senderFrame.url)
  if (
    senderUrl.origin !== gateway.origin()
    || senderUrl.pathname.startsWith('/__desktop_visualization/')
  ) throw new Error('Untrusted desktop IPC sender.')
}

function registerIpc() {
  if (!profiles || !connections || !gateway) throw new Error('Desktop runtime is not ready.')
  const profileStore = profiles
  const connectionManager = connections
  const desktopGateway = gateway
  ipcMain.handle('desktop:read-clipboard-image', event => {
    validateSender(event)
    const image = clipboard.readImage()
    if (image.isEmpty()) return null
    const size = image.getSize()
    if (size.width * size.height > 40_000_000) throw new Error('Clipboard image is too large. Resize it before attaching.')
    const png = image.toPNG()
    if (png.length > 12 * 1024 * 1024) throw new Error('Clipboard image exceeds 12 MB. Save and resize it before attaching.')
    return new Uint8Array(png)
  })
  ipcMain.handle('desktop:get-state', event => {
    validateSender(event)
    return state()
  })
  ipcMain.handle('desktop:save-and-activate-backend', async (event, input: DesktopBackendInput) => {
    validateSender(event)
    await saveAndActivateDesktopBackend({
      activations: backendActivations,
      activeBackendId: profileStore.getActiveBackendId(),
      editingBackendId: input.id,
      save: () => profileStore.save(input),
      disconnect: backendId => connectionManager.disconnect(backendId),
      closeActiveClientConnections: () => desktopGateway.closeClientConnections(),
      broadcastState,
      connect: backendId => connectionManager.connect(backendId),
      assertRunning: () => {
        if (!lifecycle.isRunning()) throw new Error('Desktop is stopping.')
      },
      setActiveBackendId: backendId => profileStore.setActiveBackendId(backendId),
      requestRendererNavigation: () => requestRendererNavigation(null),
    })
    return state()
  })
  ipcMain.handle('desktop:remove-backend', (event, backendId: string) => {
    validateSender(event)
    applyDesktopBackendChange(
      backendActivations,
      backendId,
      profileStore.getActiveBackendId(),
      {
        disconnect: () => connectionManager.disconnect(backendId),
        invalidateActiveRoute: () => requestRendererNavigation(null),
      },
    )
    profileStore.remove(backendId)
    broadcastState()
    return state()
  })
  ipcMain.handle('desktop:connect-backend', async (event, backendId: string) => {
    validateSender(event)
    await connectionManager.connect(backendId)
    if (!lifecycle.isRunning()) throw new Error('Desktop is stopping.')
    return state()
  })
  ipcMain.handle('desktop:disconnect-backend', (event, backendId: string) => {
    validateSender(event)
    applyDesktopBackendChange(backendActivations, backendId, profileStore.getActiveBackendId(), {
      disconnect: () => connectionManager.disconnect(backendId),
      invalidateActiveRoute: () => requestRendererNavigation(null),
    })
    return state()
  })
  ipcMain.handle('desktop:activate-backend', async (event, backendId: string) => {
    validateSender(event)
    const activation = backendActivations.begin(backendId)
    try {
      await connectionManager.connect(backendId)
    } catch (error) {
      backendActivations.cancel(activation)
      throw error
    }
    if (!lifecycle.isRunning()) throw new Error('Desktop is stopping.')
    if (!backendActivations.claim(activation)) return state()
    profileStore.setActiveBackendId(backendId)
    broadcastState()
    requestRendererNavigation(null)
    return state()
  })
  ipcMain.handle('desktop:show-notification', (event, input: DesktopNotificationInput) => {
    validateSender(event)
    if (!Notification.isSupported()) return
    const backendId = profileStore.getActiveBackendId()
    const notification = new Notification({
      title: String(input.title || 'Farming').slice(0, 120),
      body: String(input.body || '').slice(0, 240),
    })
    notification.on('click', () => {
      void (async () => {
        if (!lifecycle.isRunning()) return
        const windowReady = Boolean(
          mainWindow
          && !mainWindow.isDestroyed()
          && lifecycle.snapshot().windowPhase === 'ready',
        )
        const decision = decideDesktopNotificationClick({
          agentId: input.agentId,
          targetBackendId: backendId,
          activeBackendId: profileStore.getActiveBackendId(),
          hasReadyWindow: windowReady,
          currentWindowUrl: windowReady && mainWindow ? mainWindow.webContents.getURL() : '',
          gatewayOrigin: desktopGateway.origin(),
        })
        if (decision.kind === 'in-place' && mainWindow && !mainWindow.isDestroyed()) {
          focusDesktopWindow(mainWindow)
          if (decision.agentId) mainWindow.webContents.send('desktop:open-agent', decision.agentId)
          return
        }
        if (decision.kind === 'navigate' && decision.switchBackendId) {
          const activation = backendActivations.begin(decision.switchBackendId)
          try {
            await connectionManager.connect(decision.switchBackendId)
          } catch (error) {
            backendActivations.cancel(activation)
            throw error
          }
          if (!lifecycle.isRunning()) return
          if (!backendActivations.claim(activation)) return
          profileStore.setActiveBackendId(decision.switchBackendId)
          broadcastState()
        }
        if (!lifecycle.isRunning()) return
        if (!mainWindow) createWindow()
        focusRendererWhenReady = true
        requestRendererNavigation(decision.kind === 'navigate' ? decision.url : `${desktopGateway.origin()}/code/`)
      })().catch(() => {
        if (!lifecycle.isRunning()) return
        if (!mainWindow) createWindow()
        focusRendererWhenReady = true
      })
    })
    notification.show()
  })
  ipcMain.handle('desktop:native-browser-command', async (event, input: DesktopNativeBrowserCommand) => {
    validateSender(event)
    if (!nativeBrowser) throw new Error('Desktop native Browser is unavailable.')
    return nativeBrowser.command(input)
  })
  ipcMain.handle('desktop:native-browser-mount', async (event, input: DesktopNativeBrowserMount) => {
    validateSender(event)
    if (!nativeBrowser) throw new Error('Desktop native Browser is unavailable.')
    await nativeBrowser.mount(input.resourceId, input.generation, input.bounds)
  })
  ipcMain.handle('desktop:native-browser-unmount', async (
    event,
    input: { generation: number; resourceId: string },
  ) => {
    validateSender(event)
    if (!nativeBrowser) return
    await nativeBrowser.unmount(input.resourceId, input.generation)
  })
  ipcMain.handle('desktop:native-browser-focus', async (
    event,
    input: { generation: number; resourceId: string },
  ) => {
    validateSender(event)
    if (!nativeBrowser) throw new Error('Desktop native Browser is unavailable.')
    await nativeBrowser.focus(input.resourceId, input.generation)
  })
  ipcMain.handle('desktop:native-browser-invalidate-lease', async event => {
    validateSender(event)
    if (!nativeBrowser) return
    await nativeBrowser.invalidateLease()
  })
  ipcMain.handle('desktop:native-browser-reconcile-backend-epoch', async (
    event,
    serverEpoch: string,
  ) => {
    validateSender(event)
    if (!nativeBrowser) throw new Error('Desktop native Browser is unavailable.')
    await nativeBrowser.reconcileBackendEpoch(serverEpoch)
  })
}

function currentRendererUrl(window: BrowserWindow) {
  if (!gateway) throw new Error('Desktop gateway is not ready.')
  try {
    const current = new URL(window.webContents.getURL())
    if (current.origin === gateway.origin() && current.pathname !== '/__desktop_bootstrap') return current.toString()
  } catch {
    // The initial about:blank and a destroyed navigation have no reusable renderer URL.
  }
  return `${gateway.origin()}/code/`
}

function takePendingRendererUrl(window: BrowserWindow) {
  const requested = pendingRendererUrl
  pendingRendererUrl = undefined
  return requested || currentRendererUrl(window)
}

function showStartupFailure(error: unknown) {
  const phase = lifecycle.snapshot().appPhase
  if (phase === 'stopping' || phase === 'stopped') return
  if (!startupFailureShown) {
    startupFailureShown = true
    const message = error instanceof Error ? error.message : String(error)
    if (headlessTestMode) {
      console.error('Farming Desktop failed to start (headless):', message)
    } else {
      dialog.showErrorBox('Farming Desktop failed to start', message)
    }
  }
  void stopDesktop(1)
}

function isGatewayUrl(url: string) {
  return Boolean(gateway && isDesktopGatewayUrl(url, gateway.origin()))
}

function openDesktopExternalUrl(url: string) {
  const externalUrl = desktopExternalUrl(url)
  if (!externalUrl) return false
  void shell.openExternal(externalUrl).catch(error => {
    console.error('Farming Desktop could not open an external link:', error)
    if (lifecycle.isRunning() && !headlessTestMode) {
      dialog.showErrorBox(
        'Farming Desktop could not open the link',
        'The default browser could not open this HTTP(S) link.',
      )
    }
  })
  return true
}

function focusPrimaryWindow() {
  if (focusDesktopWindow(mainWindow)) return
  if (lifecycle.snapshot().appPhase === 'stopping' || lifecycle.snapshot().appPhase === 'stopped') return
  focusRendererWhenReady = true
  if (lifecycle.isRunning()) createWindow()
}

function guardWindowNavigation(event: Electron.Event<{ url: string }>) {
  const { url } = event
  if (url === DESKTOP_STARTUP_CANCEL_URL) {
    event.preventDefault()
    void stopDesktop(0)
    return
  }
  if (lifecycle.snapshot().appPhase === 'starting' && url.startsWith('data:text/html')) return
  if (isGatewayUrl(url)) return
  event.preventDefault()
  openDesktopExternalUrl(url)
}

async function navigateWindow(window: BrowserWindow, token: DesktopNavigationToken, url: string): Promise<void> {
  try {
    await window.loadURL(url)
    const rendered = await window.webContents.executeJavaScript(`new Promise(resolve => {
      const selector = '[data-testid="app-shell"], [data-testid="app-error-fallback"]'
      if (document.querySelector(selector)) return resolve(true)
      const observer = new MutationObserver(() => {
        if (!document.querySelector(selector)) return
        observer.disconnect()
        resolve(true)
      })
      observer.observe(document.documentElement, { childList: true, subtree: true })
      setTimeout(() => {
        observer.disconnect()
        resolve(false)
      }, 15000)
    })`) as boolean
    if (!rendered) throw new Error('Desktop renderer did not produce visible application content within 15 seconds.')
    const decision = lifecycle.navigationReady(token)
    if (decision.kind === 'reload' && !window.isDestroyed()) {
      await navigateWindow(window, decision.token, takePendingRendererUrl(window))
      return
    }
    if (decision.kind !== 'ready' || window.isDestroyed()) return
    if (headlessTestMode) {
      window.showInactive()
      focusRendererWhenReady = false
      return
    }
    window.show()
    if (focusRendererWhenReady) {
      focusRendererWhenReady = false
      window.focus()
    }
  } catch (error) {
    const decision = lifecycle.navigationFailed(token)
    if (decision.kind === 'reload' && !window.isDestroyed()) {
      await navigateWindow(window, decision.token, takePendingRendererUrl(window))
      return
    }
    if (decision.kind === 'fail') showStartupFailure(error)
  }
}

function requestRendererNavigation(url: string | null) {
  if (!lifecycle.isRunning() || !gateway) return
  if (!lifecycle.invalidateRendererRoute()) return
  nativeBrowser?.hideAll()
  pendingRendererUrl = url
  gateway.closeClientConnections()
  if (rendererDrainScheduled) return
  rendererDrainScheduled = true
  setImmediate(() => {
    rendererDrainScheduled = false
    if (!lifecycle.isRunning()) return
    const token = lifecycle.beginPendingNavigation()
    const window = mainWindow
    if (!token || !window || window.isDestroyed()) return
    void navigateWindow(window, token, takePendingRendererUrl(window))
  })
}

function persistCurrentWindowBounds(window: BrowserWindow) {
  if (!windowBoundsFile || window.isDestroyed()) return
  const maximized = window.isMaximized()
  const bounds = maximized
    ? (lastNormalBounds ?? window.getNormalBounds())
    : window.getBounds()
  const snapshot: DesktopWindowBounds = {
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    maximized,
  }
  if (!maximized) lastNormalBounds = snapshot
  saveDesktopWindowBounds(windowBoundsFile, snapshot)
}

function scheduleWindowBoundsPersist(window: BrowserWindow) {
  if (!windowBoundsFile || window.isDestroyed()) return
  if (!window.isMaximized()) {
    const bounds = window.getBounds()
    lastNormalBounds = { width: bounds.width, height: bounds.height, x: bounds.x, y: bounds.y, maximized: false }
  }
  if (windowBoundsSaveTimer) clearTimeout(windowBoundsSaveTimer)
  windowBoundsSaveTimer = setTimeout(() => {
    windowBoundsSaveTimer = null
    persistCurrentWindowBounds(window)
  }, 250)
}

function createBrowserWindow() {
  const preload = path.join(__dirname, 'preload.js')
  const workAreas = screen.getAllDisplays().map(display => display.workArea)
  const initialBounds = windowBoundsFile
    ? loadDesktopWindowBounds(windowBoundsFile, workAreas)
    : {
      width: DEFAULT_DESKTOP_WINDOW_BOUNDS.width,
      height: DEFAULT_DESKTOP_WINDOW_BOUNDS.height,
      maximized: false,
    }
  lastNormalBounds = initialBounds
  const window = new BrowserWindow({
    width: initialBounds.width,
    height: initialBounds.height,
    ...(initialBounds.x !== undefined && initialBounds.y !== undefined
      ? { x: initialBounds.x, y: initialBounds.y }
      : {}),
    minWidth: DEFAULT_DESKTOP_WINDOW_BOUNDS.minWidth,
    minHeight: DEFAULT_DESKTOP_WINDOW_BOUNDS.minHeight,
    show: false,
    backgroundColor: desktopWindowBackgroundColor(nativeTheme.shouldUseDarkColors),
    title: 'Farming',
    icon: desktopIconPath,
    webPreferences: {
      additionalArguments: [`--farming-native-browser-adapter=${nativeBrowserAdapterId}`],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload,
    },
  })
  if (initialBounds.maximized && !headlessTestMode) window.maximize()
  mainWindow = window
  window.on('resize', () => scheduleWindowBoundsPersist(window))
  window.on('move', () => scheduleWindowBoundsPersist(window))
  window.on('maximize', () => scheduleWindowBoundsPersist(window))
  window.on('unmaximize', () => scheduleWindowBoundsPersist(window))
  window.on('close', () => persistCurrentWindowBounds(window))
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isGatewayUrl(url)) requestRendererNavigation(url)
    else openDesktopExternalUrl(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', guardWindowNavigation)
  window.webContents.on('will-redirect', guardWindowNavigation)
  window.on('closed', () => {
    if (windowBoundsSaveTimer) {
      clearTimeout(windowBoundsSaveTimer)
      windowBoundsSaveTimer = null
    }
    void nativeBrowser?.invalidateLease().catch(() => {})
    const rendererGeneration = rendererWindowGenerations.get(window)
    if (rendererGeneration !== undefined) lifecycle.closeWindow(rendererGeneration)
    if (mainWindow === window) {
      mainWindow = null
      pendingRendererUrl = undefined
      focusRendererWhenReady = false
    }
    if (lifecycle.snapshot().appPhase === 'starting') void stopDesktop(0)
  })
  return window
}

async function createStartupWindow() {
  const window = createBrowserWindow()
  await window.loadURL(desktopStartupDataUrl('Preparing local Farming environment…'))
  if (window.isDestroyed()) throw new Error('Farming Desktop startup was cancelled.')
  startupRevealTimer = setTimeout(() => {
    startupRevealTimer = null
    if (!window.isDestroyed() && startupVisibility.reveal()) {
      if (headlessTestMode) window.showInactive()
      else window.show()
    }
  }, DESKTOP_STARTUP_REVEAL_DELAY_MS)
}

function updateStartupProgress(message: string) {
  const window = mainWindow
  if (!window || window.isDestroyed() || lifecycle.snapshot().appPhase !== 'starting') return
  void window.webContents.executeJavaScript(
    `globalThis.farmingDesktopStartupProgress?.(${JSON.stringify(message)})`,
  ).catch(() => {})
}

function createWindow() {
  if (!gateway || !lifecycle.isRunning()) return
  if (startupRevealTimer) {
    clearTimeout(startupRevealTimer)
    startupRevealTimer = null
  }
  startupVisibility.complete()
  const desktopGateway = gateway
  const window = mainWindow && !mainWindow.isDestroyed() ? mainWindow : createBrowserWindow()
  const token = lifecycle.openWindow()
  rendererWindowGenerations.set(window, token.windowGeneration)
  void navigateWindow(window, token, desktopGateway.bootstrapUrl())
}

function stopDesktop(exitCode: number) {
  if (stopPromise) return stopPromise
  if (!lifecycle.beginStop()) return Promise.resolve()
  pendingRendererUrl = undefined
  focusRendererWhenReady = false
  rendererDrainScheduled = false
  if (startupRevealTimer) {
    clearTimeout(startupRevealTimer)
    startupRevealTimer = null
  }
  if (windowBoundsSaveTimer) {
    clearTimeout(windowBoundsSaveTimer)
    windowBoundsSaveTimer = null
  }
  if (mainWindow && !mainWindow.isDestroyed()) persistCurrentWindowBounds(mainWindow)
  startupVisibility.complete()
  backendActivations.cancelAll()
  stopPromise = (async () => {
    try {
      await desktopResources.stop()
    } catch (error) {
      console.error('Farming Desktop cleanup failed:', error)
    } finally {
      lifecycle.finishStop()
      app.exit(exitCode)
    }
  })()
  return stopPromise
}

app.setName('Farming')

if (!app.requestSingleInstanceLock()) {
  app.exit(0)
} else {
  app.on('second-instance', focusPrimaryWindow)

  void app.whenReady().then(async () => {
    if (process.platform === 'darwin') app.dock?.setIcon(desktopIconPath)
    Menu.setApplicationMenu(Menu.buildFromTemplate(buildDesktopApplicationMenuTemplate({
      appName: app.getName(),
      platform: process.platform,
    })))
    windowBoundsFile = path.join(app.getPath('userData'), 'window-state.json')
    nativeBrowserAdapterId = resolveDesktopNativeBrowserAdapterId(app.getPath('userData'))
    const desktopLocalBackend = new DesktopLocalBackend({
      configDir: path.join(app.getPath('userData'), 'local-backend'),
      electronExecutable: process.execPath,
      resourcesPath: process.resourcesPath,
      repositoryRoot: path.resolve(__dirname, '..'),
      injectedUrl: process.env.FARMING_DESKTOP_LOCAL_BACKEND_URL,
      injectedToken: process.env.FARMING_DESKTOP_LOCAL_BACKEND_TOKEN,
      cliPath: process.env.FARMING_DESKTOP_LOCAL_CLI,
      onProgress: updateStartupProgress,
      signal: desktopResources.signal,
    })
    localBackend = desktopLocalBackend
    desktopResources.own('local-backend', () => desktopLocalBackend.stop())
    await createStartupWindow()
    desktopResources.guard()
    const localTarget = await desktopLocalBackend.start()
    desktopResources.guard()
    const profileStore = new DesktopProfileStore(
      path.join(app.getPath('userData'), 'backends.json'),
      [localTarget],
      safeStorage,
    )
    const connectionManager = new DesktopConnectionManager(profileStore, {
      appVersion: resolveDesktopServerVersion({
        electronVersion: app.getVersion(),
        packageJsonPath: path.resolve(__dirname, '..', 'package.json'),
        isPackaged: app.isPackaged,
        overrideVersion: process.env.FARMING_DESKTOP_SERVER_VERSION,
      }),
      cacheDir: path.join(app.getPath('userData'), 'server-cache'),
    })
    const desktopGateway = new DesktopGateway(
      resolveDesktopRendererDir(__dirname),
      profileStore,
      connectionManager,
    )
    desktopResources.own('gateway', () => desktopGateway.close())
    desktopResources.own('connection-manager', () => connectionManager.close())
    profiles = profileStore
    connections = connectionManager
    gateway = desktopGateway
    nativeBrowser = new DesktopNativeBrowserController({
      adapterId: nativeBrowserAdapterId,
      getWindow: () => mainWindow,
      onEvent: nativeEvent => {
        const window = mainWindow
        if (!window || window.isDestroyed()) return
        window.webContents.send('desktop:native-browser-event', nativeEvent)
      },
    })
    desktopResources.own('native-browser', () => nativeBrowser?.dispose() || Promise.resolve())
    await desktopGateway.listen()
    desktopResources.guard()
    await connectInitialDesktopBackend({
      localBackendId: LOCAL_BACKEND_ID,
      getActiveBackendId: () => profileStore.getActiveBackendId(),
      getProfile: backendId => profileStore.getStored(backendId),
      setActiveBackendId: backendId => profileStore.setActiveBackendId(backendId),
      connect: backendId => connectionManager.connect(backendId),
      guard: () => desktopResources.guard(),
      onProgress: updateStartupProgress,
    })
    desktopResources.guard()
    lifecycle.start()
    connectionManager.on('change', broadcastState)
    registerIpc()
    session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => (
      webContents === mainWindow?.webContents
      && allowsDesktopAudioPermission({
        gatewayOrigin: desktopGateway.origin(),
        isMainFrame: details.isMainFrame,
        mediaType: details.mediaType,
        permission,
        requestingOrigin: details.securityOrigin || requestingOrigin,
      })
    ))
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const mediaDetails = details as Electron.MediaAccessPermissionRequest
      callback(
        webContents === mainWindow?.webContents
        && allowsDesktopAudioPermission({
          gatewayOrigin: desktopGateway.origin(),
          isMainFrame: mediaDetails.isMainFrame,
          mediaTypes: mediaDetails.mediaTypes,
          permission,
          requestingOrigin: mediaDetails.securityOrigin || mediaDetails.requestingUrl,
        }),
      )
    })
    createWindow()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  }).catch(error => {
    const phase = lifecycle.snapshot().appPhase
    if (phase === 'stopping' || phase === 'stopped') return
    console.error('Farming Desktop failed to start:', error)
    showStartupFailure(error)
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', event => {
    event.preventDefault()
    void stopDesktop(0)
  })
}
