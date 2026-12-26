import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import { execFile } from 'child_process';
import { EventEmitter } from 'events';
import { clipboardExpression } from './browser-clipboard.cjs';
import { CdpBrowserInputTransport, type BrowserInputTransport } from './browser-input-transport.cjs';
const WebSocket = require('ws') as { OPEN: number; new(url: string): WebSocketLike };
import {
  matchingProcessIdentity,
  readServerProcessIdentity,
} from '../../../backend/server-process-identity.cjs';
import { canonicalConfigDir } from '../../../backend/config-instance.cjs';
import {
  hardStopConfigProcesses,
  registerConfigProcessGroup,
  unregisterConfigProcessGroup,
} from '../../../backend/config-process-ownership.cjs';
import {
  runtimeExecutableInvocation,
} from '../../../backend/runtime-executable-invocation.cjs';

type UnknownRecord = Record<string, unknown>;

interface Viewport {
  width: number;
  height: number;
  deviceScaleFactor: number;
}

interface BrowserTab {
  tabId: string;
  label: string;
  title: string;
  type: string;
  url: string;
  active: boolean;
}

type ExternalTabCandidate = {
  tabId: string;
  title?: string;
  url?: string;
};

interface ProcessIdentity {
  pid: number;
  processGroupId: number;
  startedAt: string;
  format: string;
}

interface WebSocketLike extends EventEmitter {
  readyState: number;
  send(message: string): void;
  close(): void;
}

interface CommandOptions {
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  maxBuffer?: number;
}

interface CommandResult {
  success?: boolean;
  data?: unknown;
  error?: unknown;
  message?: unknown;
  code?: string | number;
}

type RunCommand = (
  executablePath: string,
  args: string[],
  options?: CommandOptions,
) => Promise<CommandResult>;

interface RuntimeOptions {
  id: string;
  generation: number;
  configDir: string;
  agentBrowserPath: string;
  profileDir: string;
  requiredVersion?: string;
  executablePath?: string;
  externalCdpUrl?: string;
  createExtensionTab?: () => Promise<{ cdpUrl: string; close: () => Promise<void> }>;
  selectInitialExternalTab?: (
    tabs: ExternalTabCandidate[]
  ) => ExternalTabCandidate | Promise<ExternalTabCandidate>;
  namespace?: string;
  session?: string;
  tabLabel?: string;
  runCommand?: RunCommand;
  createInputTransport?: (command: (args: string[]) => Promise<unknown>, failed: (message: string) => void) => BrowserInputTransport;
  createWebSocket?: (url: string) => WebSocketLike;
  readProcessIdentity?: (pid: number) => ProcessIdentity | null | Promise<ProcessIdentity | null>;
  wait?: (durationMs: number) => Promise<void>;
  processIdentity?: ProcessIdentity | null;
}

interface WaitForIdentityExitOptions {
  readProcessIdentity?: (pid: number) => ProcessIdentity | null | Promise<ProcessIdentity | null>;
  wait?: (durationMs: number) => Promise<void>;
  timeoutMs?: number;
}

interface BrowserFrame {
  type: 'browser-frame';
  generation: number;
  viewportRevision: number;
  viewport: { width: number; height: number };
  deviceScaleFactor: number;
  format: 'jpeg';
  data: string;
  metadata: UnknownRecord;
}

interface SnapshotElement {
  ref: string;
  role: string;
  name: string;
  value: string;
  disabled: boolean;
}

const AGENT_BROWSER_VERSION = (require('../../../backend/data/agent-browser-source.json') as { version: string }).version;
const DEFAULT_VIEWPORT = Object.freeze({ width: 1280, height: 720, deviceScaleFactor: 1 });
const MAX_VIEWPORT_DIMENSION = 4096;
const MAX_VIEWPORT_PIXELS = 8_000_000;
const VIEWER_STREAM_QUALITY = 90;
const COMMAND_TIMEOUT_MS = 30_000;
const CLOSE_TIMEOUT_MS = 10_000;
const PROCESS_EXIT_TIMEOUT_MS = 5_000;
const PROCESS_EXIT_POLL_MS = 100;
const STREAM_CONNECT_TIMEOUT_MS = 1_000;
const STREAM_RECONNECT_DELAYS_MS = [250, 500, 1_000, 2_000] as const;
const MAX_ACTION_TIMEOUT_MS = 120_000;
const MAX_SCRIPT_LENGTH = 100_000;
const MAX_PUBLIC_OUTPUT_CHARS = 100_000;
const MAX_SNAPSHOT_CHARS = 50_000;
const MAX_SCREENSHOT_BYTES = 32 * 1024 * 1024;

function namespaceForResource(configDir: string, id: unknown, generation: unknown): string {
  const digest = crypto
    .createHash('sha256')
    .update(`${canonicalConfigDir(configDir)}:${String(id)}:${Number(generation)}`)
    .digest('hex')
    .slice(0, 16);
  return `farming-${digest}`;
}

function sessionForResource(id: unknown, generation: unknown): string {
  const digest = crypto
    .createHash('sha256')
    .update(`${String(id)}:${Number(generation)}`)
    .digest('hex')
    .slice(0, 16);
  return `fb-${digest}`;
}

function configureBrowserSocketDir(env: NodeJS.ProcessEnv, namespace: string, session: string): void {
  if (!process.getuid || env.AGENT_BROWSER_SOCKET_DIR) return;
  // agent-browser appends the full namespace even when the session is short.
  // Keep both identities intact, including for multibyte login names.
  const base = env.XDG_RUNTIME_DIR
    ? path.join(env.XDG_RUNTIME_DIR, 'agent-browser')
    : path.join(env.HOME || os.homedir(), '.agent-browser');
  const socket = path.join(base, 'namespaces', namespace, 'run', `${session}.sock`);
  if (Buffer.byteLength(socket) <= (process.platform === 'linux' ? 107 : 103)) return;

  const uid = process.getuid();
  const directory = `/tmp/farming-browser-${uid}`;
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.uid !== uid || (stat.mode & 0o077) !== 0) {
    throw new Error('Browser socket directory must be private and owned by the current user');
  }
  env.AGENT_BROWSER_SOCKET_DIR = directory;
}

function externalTabLabel(id: unknown, generation: unknown): string {
  return `farming-${String(id)}-g${Number(generation)}`;
}

function clampViewport(value: Partial<Viewport> = {}): Viewport {
  let width = Math.max(320, Math.min(MAX_VIEWPORT_DIMENSION, Math.round(Number(value.width) || DEFAULT_VIEWPORT.width)));
  let height = Math.max(240, Math.min(MAX_VIEWPORT_DIMENSION, Math.round(Number(value.height) || DEFAULT_VIEWPORT.height)));
  const requestedScale = Number(value.deviceScaleFactor);
  let deviceScaleFactor = Number.isFinite(requestedScale)
    ? Math.max(1, Math.min(2, requestedScale))
    : DEFAULT_VIEWPORT.deviceScaleFactor;
  const pixels = width * height * deviceScaleFactor * deviceScaleFactor;
  if (pixels > MAX_VIEWPORT_PIXELS) {
    deviceScaleFactor = Math.max(1, Math.sqrt(MAX_VIEWPORT_PIXELS / (width * height)));
  }
  if (width * height * deviceScaleFactor * deviceScaleFactor > MAX_VIEWPORT_PIXELS) {
    const ratio = Math.sqrt(MAX_VIEWPORT_PIXELS / (width * height));
    width = Math.max(320, Math.floor(width * ratio));
    height = Math.max(240, Math.floor(height * ratio));
    deviceScaleFactor = 1;
  }
  return { width, height, deviceScaleFactor };
}

function parseJsonOutput(stdout: unknown): CommandResult {
  const text = String(stdout || '').trim();
  if (!text) throw new Error('agent-browser returned no JSON output');
  const candidates = [text, ...text.split(/\r?\n/).reverse()];
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (isRecord(parsed)) return parsed;
    } catch {
      // Some agent-browser builds may write a diagnostic line before the JSON result.
    }
  }
  throw new Error(`agent-browser returned invalid JSON: ${text.slice(0, 240)}`);
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function recordValue(value: unknown): UnknownRecord {
  return isRecord(value) ? value : {};
}

function defaultRunCommand(
  executablePath: string,
  args: string[],
  options: CommandOptions = {},
): Promise<CommandResult> {
  const env = options.env || process.env;
  const invocation = env.FARMING_AGENT_BROWSER_STATIC === '1'
    ? { command: executablePath, args }
    : runtimeExecutableInvocation(executablePath, args, env);
  return new Promise((resolve, reject) => {
    execFile(invocation.command, invocation.args, {
      encoding: 'utf8',
      timeout: options.timeoutMs || COMMAND_TIMEOUT_MS,
      maxBuffer: options.maxBuffer || 4 * 1024 * 1024,
      env,
    }, (error, stdout, stderr) => {
      let result: CommandResult | undefined;
      try {
        result = parseJsonOutput(stdout);
      } catch (parseError) {
        if (!error) {
          reject(parseError);
          return;
        }
      }
      if (error || result?.success === false) {
        const detail = error?.killed
          ? `Browser command timed out after ${options.timeoutMs || COMMAND_TIMEOUT_MS} ms`
          : (result?.error
            || result?.message
            || String(stderr || '').trim()
            || error?.message
            || 'agent-browser command failed');
        const commandError = Object.assign(new Error(String(detail), { cause: error }), {
          code: result?.code || error?.code || 'AGENT_BROWSER_COMMAND_FAILED',
        });
        reject(commandError);
        return;
      }
        resolve(result || {});
    });
  });
}

function commandData(result: CommandResult): UnknownRecord {
  return recordValue(result.data);
}

function publicCommandData(result: CommandResult): UnknownRecord {
  if (!result || !Object.prototype.hasOwnProperty.call(result, 'data')) return {};
  const data = result.data;
  const value = isRecord(data) ? data : { value: data };
  const serialized = JSON.stringify(value);
  if (serialized.length <= MAX_PUBLIC_OUTPUT_CHARS) return value;
  return {
    truncated: true,
    outputChars: serialized.length,
    preview: serialized.slice(0, MAX_PUBLIC_OUTPUT_CHARS),
  };
}

function normalizeRef(input: UnknownRecord = {}): string {
  const ref = String(input.ref || '').trim();
  if (ref) return ref.startsWith('@') ? ref : `@${ref}`;
  const selector = String(input.selector || '').trim();
  if (selector) return selector;
  throw new Error('ref or selector is required');
}

function normalizeTimeoutMs(value: unknown, fallback = COMMAND_TIMEOUT_MS): number {
  const timeoutMs = Number(value);
  if (!Number.isFinite(timeoutMs)) return fallback;
  return Math.max(100, Math.min(MAX_ACTION_TIMEOUT_MS, Math.round(timeoutMs)));
}

function requiredText(value: unknown, name: string, maxLength = 10_000): string {
  const text = String(value ?? '');
  if (!text.trim()) throw new Error(`${name} is required`);
  if (text.length > maxLength) throw new Error(`${name} is too long`);
  return text;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error || '');
}

function oneOf<const Value extends string>(
  value: unknown,
  values: readonly Value[],
  name: string,
): Value {
  const normalized = String(value || '').trim();
  if (!values.includes(normalized as Value)) {
    throw new Error(`${name} must be one of: ${values.join(', ')}`);
  }
  return normalized as Value;
}

function normalizedTabs(data: unknown): BrowserTab[] {
  const record = recordValue(data);
  const tabs = Array.isArray(record.tabs) ? record.tabs : (Array.isArray(data) ? data : []);
  return tabs
    .map(recordValue)
    .filter(tab => String(tab.tabId || tab.id || '').trim())
    .map(tab => ({
      tabId: String(tab.tabId || tab.id).trim(),
      label: String(tab.label || ''),
      title: String(tab.title || ''),
      type: String(tab.type || 'page'),
      url: String(tab.url || 'about:blank'),
      active: tab.active === true,
    }));
}

function snapshotElements(refs: unknown): SnapshotElement[] {
  if (!isRecord(refs)) return [];
  return Object.entries(refs).slice(0, 500).map(([ref, rawValue]) => {
    const value = recordValue(rawValue);
    return {
      ref: String(ref).replace(/^@/, ''),
      role: String(value.role || ''),
      name: String(value.name || '').slice(0, 240),
      value: String(value.value || '').slice(0, 240),
      disabled: value.disabled === true,
    };
  });
}

function processIdFromSessionInfo(data: unknown): number | null {
  const info = recordValue(data);
  const runtime = recordValue(info.runtime);
  const daemon = recordValue(info.daemon);
  const session = recordValue(info.session);
  const candidates = [
    info.pid,
    runtime.backgroundPid,
    info.daemonPid,
    daemon.pid,
    session.pid,
  ];
  for (const candidate of candidates) {
    const pid = Number(candidate);
    if (Number.isSafeInteger(pid) && pid > 0) return pid;
  }
  return null;
}

function versionFromSessionInfo(data: unknown): string {
  const info = recordValue(data);
  const daemon = recordValue(info.daemon);
  return String(
    info.version
    || info.agentBrowserVersion
    || daemon.version
    || '',
  ).replace(/^agent-browser\s+/i, '').trim();
}

function webSocketPort(data: unknown): number | null {
  const info = recordValue(data);
  const server = recordValue(info.server);
  const port = Number(info.port || info.streamPort || server.port);
  return Number.isSafeInteger(port) && port > 0 && port <= 65_535 ? port : null;
}

function keyCodeFor(key: string, code = ''): number {
  if (/^Numpad[0-9]$/.test(code)) return 96 + Number(code.at(-1));
  const keypad: Record<string, number> = { NumpadMultiply: 106, NumpadAdd: 107, NumpadSubtract: 109, NumpadDecimal: 110, NumpadDivide: 111 };
  if (keypad[code]) return keypad[code];
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(key)) return 111 + Number(key.slice(1));
  const named: Record<string, number> = {
    Backspace: 8,
    Tab: 9,
    Enter: 13,
    Shift: 16,
    Control: 17,
    Alt: 18,
    Escape: 27,
    ' ': 32,
    ArrowLeft: 37,
    ArrowUp: 38,
    ArrowRight: 39,
    ArrowDown: 40,
    Delete: 46,
    Meta: 91,
    CapsLock: 20, PageUp: 33, PageDown: 34, End: 35, Home: 36,
    Insert: 45, ContextMenu: 93, NumLock: 144, ScrollLock: 145,
    ';': 186, ':': 186,
    '=': 187, '+': 187,
    ',': 188, '<': 188,
    '-': 189, '_': 189,
    '.': 190, '>': 190,
    '/': 191, '?': 191,
    '`': 192, '~': 192,
    '[': 219, '{': 219,
    '\\': 220, '|': 220,
    ']': 221, '}': 221,
    "'": 222, '"': 222,
    '!': 49, '@': 50, '#': 51, '$': 52, '%': 53,
    '^': 54, '&': 55, '*': 56, '(': 57, ')': 48,
  };
  if (named[key]) return named[key];
  // Character codes match virtual keys only for ASCII letters and digits.
  // In particular, '.' is U+002E (46), but virtual key 46 means Delete.
  return /^[a-z0-9]$/i.test(key) ? key.toUpperCase().charCodeAt(0) : 0;
}

async function waitForIdentityExit(
  expected: ProcessIdentity | null,
  options: WaitForIdentityExitOptions = {},
): Promise<boolean> {
  if (!expected) return true;
  const readProcessIdentity = options.readProcessIdentity || readServerProcessIdentity;
  const wait = options.wait || ((durationMs: number) => new Promise<void>(resolve => {
    setTimeout(resolve, durationMs);
  }));
  const timeoutMs = options.timeoutMs || PROCESS_EXIT_TIMEOUT_MS;
  const startedAt = Date.now();
  while (matchingProcessIdentity(
    expected,
    await readProcessIdentity(expected.pid) as ReturnType<typeof readServerProcessIdentity>,
  )) {
    if (Date.now() - startedAt >= timeoutMs) return false;
    await wait(PROCESS_EXIT_POLL_MS);
  }
  return true;
}

class AgentBrowserRuntime extends EventEmitter {
  id: string;
  generation: number;
  configDir: string;
  agentBrowserPath: string;
  requiredVersion: string;
  executablePath: string;
  externalCdpUrl: string;
  readonly createExtensionTab: RuntimeOptions['createExtensionTab'];
  private closeExtensionTab?: () => Promise<void>;
  selectInitialExternalTab: ((
    tabs: ExternalTabCandidate[]
  ) => ExternalTabCandidate | Promise<ExternalTabCandidate>) | null;
  profileDir: string;
  namespace: string;
  session: string;
  tabLabel: string;
  runCommand: RunCommand;
  createWebSocket: (url: string) => WebSocketLike;
  readProcessIdentity: (
    pid: number,
  ) => ProcessIdentity | null | Promise<ProcessIdentity | null>;
  wait: (durationMs: number) => Promise<void>;
  viewport: Viewport;
  viewportRevision: number;
  latestFrame: BrowserFrame | null;
  processIdentity: ProcessIdentity | null;
  connectedCdp: boolean;
  stream: WebSocketLike | null;
  streamConnectionEpoch: number;
  streamRecoveryEpoch: number;
  streamRecoveryPromise: Promise<void> | null;
  streamReady: boolean;
  activeTabId: string;
  streamTabId: string;
  knownTabIds: Set<string>;
  ownedTabIds: Set<string>;
  popupAdmissionUntil: number;
  started: boolean;
  closedByOwner: boolean;
  closeComplete: boolean;
  closePromise: Promise<void> | null;
  commandChain: Promise<CommandResult | void>;
  screenshotChain: Promise<unknown>;
  private clipboardSelections = new Map<string, { tabId: string; expires: number; fingerprint: string }>();
  private inputTransport: BrowserInputTransport;
  private viewerActive = false;
  private streamUrl = '';
  private viewerStreamChain: Promise<void> = Promise.resolve();
  private targetRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  private targetRefreshDirty = false;
  private browserProcessIdentity: ProcessIdentity | null = null;

  constructor(options: RuntimeOptions) {
    super();
    this.inputTransport = (options.createInputTransport || ((command, failed) => new CdpBrowserInputTransport(command, failed)))(
      args => this.command(args), message => { if (!this.closedByOwner) this.emit('exit', message); },
    );
    this.id = options.id;
    this.generation = options.generation;
    this.configDir = canonicalConfigDir(options.configDir);
    this.agentBrowserPath = options.agentBrowserPath;
    this.requiredVersion = options.requiredVersion || AGENT_BROWSER_VERSION;
    this.executablePath = options.executablePath || '';
    this.externalCdpUrl = options.externalCdpUrl || '';
    this.createExtensionTab = options.createExtensionTab;
    this.selectInitialExternalTab = options.selectInitialExternalTab || null;
    this.profileDir = options.profileDir;
    this.namespace = options.namespace || namespaceForResource(
      this.configDir,
      this.id,
      this.generation,
    );
    this.session = options.session || sessionForResource(this.id, this.generation);
    this.tabLabel = options.tabLabel || externalTabLabel(this.id, this.generation);
    this.runCommand = options.runCommand || defaultRunCommand;
    this.createWebSocket = options.createWebSocket || ((url: string) => new WebSocket(url));
    this.readProcessIdentity = options.readProcessIdentity || readServerProcessIdentity;
    this.wait = options.wait || ((durationMs: number) => new Promise<void>(resolve => {
      setTimeout(resolve, durationMs);
    }));
    /** @type {{width: number, height: number, deviceScaleFactor: number}} */
    this.viewport = { ...DEFAULT_VIEWPORT };
    this.viewportRevision = 0;
    this.latestFrame = null;
    this.processIdentity = null;
    this.connectedCdp = false;
    this.stream = null;
    this.streamConnectionEpoch = 0;
    this.streamRecoveryEpoch = 0;
    this.streamRecoveryPromise = null;
    this.streamReady = false;
    this.activeTabId = '';
    this.streamTabId = '';
    this.knownTabIds = new Set();
    this.ownedTabIds = new Set();
    this.popupAdmissionUntil = 0;
    this.started = false;
    this.closedByOwner = false;
    this.closeComplete = false;
    this.closePromise = null;
    this.commandChain = Promise.resolve();
    this.screenshotChain = Promise.resolve();
  }

  baseArgs(): string[] {
    return ['--namespace', this.namespace, '--session', this.session];
  }

  async command(args: string[], options: CommandOptions = {}): Promise<CommandResult> {
    if (!this.agentBrowserPath) throw new Error('agent-browser runtime is unavailable');
    const env = {
      ...process.env,
      ...options.env,
      AGENT_BROWSER_NO_AUTO_DIALOG: 'true',
      AGENT_BROWSER_STREAM_QUALITY: String(VIEWER_STREAM_QUALITY),
      ...(!this.externalCdpUrl ? {
        AGENT_BROWSER_EXECUTABLE_PATH: this.executablePath,
        AGENT_BROWSER_PROFILE: this.profileDir,
      } : {}),
    };
    configureBrowserSocketDir(env, this.namespace, this.session);
    const execute = () => this.runCommand(
      this.agentBrowserPath,
      [...this.baseArgs(), ...args, '--json'],
      { ...options, env },
    );
    const result = this.commandChain.catch(() => {}).then(execute);
    this.commandChain = result;
    return result;
  }

  async sessionInfo(): Promise<UnknownRecord> {
    return commandData(await this.command(['session', 'info']));
  }

  async start(initialUrl?: string): Promise<{ url: string; title: string }> {
    const url = initialUrl || 'about:blank';
    try {
      fs.mkdirSync(path.dirname(this.profileDir), { recursive: true, mode: 0o700 });
      // Preallocate a single scoped page. Connecting to an empty scope makes
      // agent-browser open an extra page, and it refuses to close its last tab.
      if (this.createExtensionTab) {
        const tab = await this.createExtensionTab();
        this.externalCdpUrl = tab.cdpUrl;
        this.closeExtensionTab = tab.close;
      }
      if (this.externalCdpUrl) {
        await this.command(['connect', this.externalCdpUrl]);
        this.connectedCdp = true;
        if (this.selectInitialExternalTab || this.closeExtensionTab) {
          const connectedTabs = await this.listTabs();
          const selected = this.selectInitialExternalTab
            ? await this.selectInitialExternalTab(connectedTabs)
            : connectedTabs.length === 1 ? connectedTabs[0] : null;
          if (!selected?.tabId) throw new Error('The selected Chrome page is unavailable');
          await this.command(['tab', selected.tabId]);
          if (this.closeExtensionTab && url !== 'about:blank') await this.command(['open', url]);
        } else {
          const created = commandData(await this.command([
            'tab', 'new', '--label', this.tabLabel, 'about:blank',
          ]));
          const tabId = String(created.tabId || created.id || created.targetId || this.tabLabel);
          await this.command(['tab', tabId]);
          this.ownedTabIds.add(tabId);
          if (url !== 'about:blank') await this.command(['open', url]);
        }
      } else {
        if (!this.executablePath) throw new Error('A compatible system browser is required');
        await this.command(['open', url]);
      }

      const tabs = await this.listTabs();
      const activeTab = tabs.find(tab => tab.active) || tabs[0];
      if (!activeTab) throw new Error('agent-browser did not create an initial tab');
      this.activeTabId = activeTab.tabId;
      this.streamTabId = activeTab.tabId;
      this.knownTabIds = new Set(tabs.map(tab => tab.tabId));
      if (!this.externalCdpUrl) {
        for (const tab of tabs) this.ownedTabIds.add(tab.tabId);
      }

      const info = await this.sessionInfo();
      const version = versionFromSessionInfo(info);
      if (version && version !== this.requiredVersion) {
        throw new Error(`agent-browser ${this.requiredVersion} is required, but session uses ${version}`);
      }
      const pid = processIdFromSessionInfo(info);
      if (!pid) throw new Error('agent-browser did not report its daemon process identity');
      const processIdentity = await this.readProcessIdentity(pid);
      if (!processIdentity || processIdentity.processGroupId !== pid) {
        throw new Error('agent-browser daemon process identity could not be verified');
      }
      this.processIdentity = processIdentity;
      this.emit('process-identity', processIdentity);

      let status = commandData(await this.command(['stream', 'status']));
      if (!webSocketPort(status)) {
        try {
          status = commandData(await this.command(['stream', 'enable']));
        } catch (error) {
          if (!/already enabled/i.test(errorMessage(error))) throw error;
          status = commandData(await this.command(['stream', 'status']));
        }
      }
      const port = webSocketPort(status);
      if (!port) throw new Error('agent-browser stream did not report a loopback port');
      this.streamUrl = `ws://127.0.0.1:${port}`;
      await this.inputTransport.observeTargets(() => this.scheduleTabRefresh());
      if (!this.externalCdpUrl) {
        const browserPid = await this.inputTransport.browserProcessId();
        const browserIdentity = await this.readProcessIdentity(browserPid);
        if (!browserIdentity || browserIdentity.processGroupId !== browserPid) {
          throw new Error('Browser process-group identity could not be verified');
        }
        // Chrome creates a process group separate from the agent-browser daemon.
        // Persist both ownership boundaries before accepting work, including on macOS.
        this.browserProcessIdentity = browserIdentity;
        registerConfigProcessGroup(this.configDir, this.browserProcessRole(), browserIdentity);
      }
      this.started = true;
      this.scheduleTabRefresh();
      if (this.viewerActive) await this.setViewerActive(true);
      const metadata = await this.metadata();
      this.emit('metadata', metadata);
      return metadata;
    } catch (error) {
      try {
        await this.close();
      } catch (cleanupError) {
        throw new Error(
          `${errorMessage(error)}; agent-browser cleanup failed: ${errorMessage(cleanupError)}`,
          { cause: cleanupError },
        );
      }
      throw error;
    }
  }

  private scheduleTabRefresh(): void {
    if (!this.started || this.closedByOwner) return;
    this.targetRefreshDirty = true;
    if (this.targetRefreshTimer) return;
    this.targetRefreshTimer = setTimeout(() => {
      this.targetRefreshDirty = false;
      // Keep the refresh coalesced while its authoritative read is outstanding.
      void this.listTabs().then(tabs => {
        if (!this.closedByOwner) this.handleStreamMessage(JSON.stringify({ type: 'tabs', tabs }));
      }).catch(error => {
        if (!this.closedByOwner) this.emit('exit', `Browser tab observation failed: ${errorMessage(error)}`);
      }).finally(() => {
        this.targetRefreshTimer = null;
        if (this.targetRefreshDirty) this.scheduleTabRefresh();
      });
    }, 25);
  }

  private browserProcessRole(): string {
    return `browser-${this.namespace}`;
  }

  setViewerActive(active: boolean): Promise<void> {
    this.viewerActive = active;
    const update = this.viewerStreamChain.catch(() => {}).then(async () => {
      if (this.closedByOwner || !this.started || this.viewerActive !== active) return;
      if (this.streamRecoveryPromise) await this.streamRecoveryPromise;
      if (this.closedByOwner || this.viewerActive !== active) return;
      if (active) {
        if (!this.stream) await this.connectStream(this.streamUrl);
      } else {
        const socket = this.stream;
        this.stream = null;
        this.streamReady = false;
        socket?.close();
      }
    });
    this.viewerStreamChain = update;
    return update;
  }

  connectStream(url: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const socket = this.createWebSocket(url);
      const connectionEpoch = ++this.streamConnectionEpoch;
      this.stream = socket;
      let settled = false;
      let opened = false;
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        if (this.stream === socket) this.stream = null;
        socket.removeAllListeners();
        socket.close();
        reject(new Error('agent-browser stream connection timed out'));
      }, STREAM_CONNECT_TIMEOUT_MS);
      const failStart = (error: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (this.stream === socket) {
          this.stream = null;
          this.streamReady = false;
        }
        socket.removeAllListeners();
        socket.close();
        reject(error instanceof Error ? error : new Error(String(error || 'agent-browser stream failed')));
      };
      socket.once('open', () => {
        if (settled) return;
        if (this.closedByOwner || this.stream !== socket || this.streamConnectionEpoch !== connectionEpoch) {
          failStart(new Error('agent-browser stream ownership changed'));
          return;
        }
        settled = true;
        opened = true;
        clearTimeout(timeout);
        this.streamReady = true;
        resolve();
      });
      socket.on('message', (raw: Buffer) => {
        if (this.stream === socket && this.streamConnectionEpoch === connectionEpoch) {
          this.handleStreamMessage(raw);
        }
      });
      socket.once('error', (error: Error) => {
        if (!opened) {
          failStart(error);
          return;
        }
        if (
          !this.closedByOwner
          && this.stream === socket
          && this.streamConnectionEpoch === connectionEpoch
        ) this.emit('error', error);
      });
      socket.once('close', () => {
        clearTimeout(timeout);
        if (this.stream !== socket || this.streamConnectionEpoch !== connectionEpoch) return;
        this.stream = null;
        this.streamReady = false;
        if (!opened) {
          failStart(new Error('agent-browser stream closed before it was ready'));
          return;
        }
        if (!this.closedByOwner) this.recoverStream(url, 'agent-browser stream closed');
      });
    });
  }

  recoverStream(url: string, message: string): void {
    if (this.closedByOwner || !this.viewerActive || this.streamRecoveryPromise) return;
    const recoveryEpoch = ++this.streamRecoveryEpoch;
    this.emit('disconnected', message);
    const recovery = (async () => {
      let lastError = message;
      for (const delayMs of STREAM_RECONNECT_DELAYS_MS) {
        await this.wait(delayMs);
        if (this.closedByOwner || this.streamRecoveryEpoch !== recoveryEpoch) return;
        try {
          await this.connectStream(url);
          if (this.closedByOwner || this.streamRecoveryEpoch !== recoveryEpoch) return;
          this.streamRecoveryPromise = null;
          this.emit('connected');
          return;
        } catch (error) {
          lastError = errorMessage(error) || lastError;
        }
      }
      if (!this.closedByOwner && this.streamRecoveryEpoch === recoveryEpoch) {
        this.emit('exit', `agent-browser stream did not recover: ${lastError}`);
      }
    })();
    const trackedRecovery = recovery.finally(() => {
      if (this.streamRecoveryPromise === trackedRecovery) this.streamRecoveryPromise = null;
    });
    this.streamRecoveryPromise = trackedRecovery;
  }

  handleStreamMessage(raw: Buffer | string): void {
    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (message.type === 'frame' && message.data) {
      const metadata = message.metadata || {};
      const width = Number(metadata.deviceWidth) || this.viewport.width;
      const height = Number(metadata.deviceHeight) || this.viewport.height;
      const frame: BrowserFrame = {
        type: 'browser-frame',
        generation: this.generation,
        viewportRevision: this.viewportRevision,
        viewport: { width, height },
        deviceScaleFactor: Number(metadata.pageScaleFactor) || this.viewport.deviceScaleFactor,
        format: 'jpeg',
        data: String(message.data),
        metadata,
      };
      this.latestFrame = frame;
      this.emit('frame', frame);
      return;
    }
    if (message.type === 'tabs') {
      const tabs = normalizedTabs(message.data || message);
      const active = tabs.find(tab => tab.active) || tabs[0];
      if (active) this.activeTabId = active.tabId;
      const newTabIds = tabs
        .map(tab => tab.tabId)
        .filter(tabId => !this.knownTabIds.has(tabId));
      this.knownTabIds = new Set(tabs.map(tab => tab.tabId));
      this.emit('tabs', {
        tabs,
        newTabIds,
        popupAdmitted: Date.now() <= this.popupAdmissionUntil,
      });
    }
  }

  async metadata(): Promise<{ url: string; title: string }> {
    const expression = Buffer.from('({url:location.href,title:document.title})').toString('base64');
    const data = commandData(await this.command(['eval', '--base64', expression]));
    const metadata = recordValue(data.result);
    return {
      url: String(metadata.url || 'about:blank'),
      title: String(metadata.title || ''),
    };
  }

  async listTabs(): Promise<BrowserTab[]> {
    return normalizedTabs(commandData(await this.command(['tab', 'list'])));
  }

  async createTab(url = 'about:blank', label = ''): Promise<BrowserTab> {
    const args = ['tab', 'new'];
    if (label) args.push('--label', label);
    args.push(url);
    const created = commandData(await this.command(args));
    const tabs = await this.listTabs();
    const tabId = String(created.tabId || created.id || created.targetId || '').trim();
    const tab = tabs.find(candidate => candidate.tabId === tabId)
      || tabs.find(candidate => candidate.active)
      || tabs.at(-1);
    if (!tab) throw new Error('agent-browser did not report the new tab');
    this.knownTabIds = new Set(tabs.map(candidate => candidate.tabId));
    // A managed extension session releases all its pages through the relay.
    if (!this.closeExtensionTab) this.ownedTabIds.add(tab.tabId);
    await this.switchTab(tab.tabId);
    return tab;
  }

  async switchTab(tabId: unknown): Promise<BrowserTab> {
    const target = String(tabId || '').trim();
    if (!target) throw new Error('tab id is required');
    await this.command(['tab', target]);
    this.activeTabId = target;
    this.streamTabId = target;
    const tabs = await this.listTabs();
    const tab = tabs.find(candidate => candidate.tabId === target);
    if (!tab) throw new Error(`Browser tab ${target} is unavailable`);
    this.knownTabIds = new Set(tabs.map(candidate => candidate.tabId));
    return tab;
  }

  async closeTab(tabId: unknown): Promise<BrowserTab[]> {
    const target = String(tabId || '').trim();
    if (!target) throw new Error('tab id is required');
    await this.command(['tab', 'close', target], { timeoutMs: CLOSE_TIMEOUT_MS });
    this.knownTabIds.delete(target);
    this.ownedTabIds.delete(target);
    const tabs = await this.listTabs();
    const active = tabs.find(tab => tab.active) || tabs[0];
    this.activeTabId = active?.tabId || '';
    if (this.streamTabId === target) this.streamTabId = '';
    return tabs;
  }

  admitPopup(): void {
    this.popupAdmissionUntil = Date.now() + 2_000;
  }

  async navigate(url: string): Promise<{ url: string; title: string }> {
    const metadata = commandData(await this.command(['open', url]));
    const result = {
      url: String(metadata.url || url),
      title: String(metadata.title || ''),
    };
    this.emit('metadata', result);
    return result;
  }

  async navigationCommand(command: string): Promise<{ url: string; title: string }> {
    const navigation = commandData(await this.command([command]));
    const metadata = await this.metadata();
    const result = {
      url: String(metadata.url || navigation.url || 'about:blank'),
      title: String(metadata.title || ''),
    };
    this.emit('metadata', result);
    return result;
  }

  goBack() {
    return this.navigationCommand('back');
  }

  goForward() {
    return this.navigationCommand('forward');
  }

  reload() {
    return this.navigationCommand('reload');
  }

  async snapshot() {
    const data = commandData(await this.command(['snapshot']));
    const metadata = await this.metadata();
    const accessibilityTree = String(data.snapshot || '');
    return {
      ...metadata,
      elements: snapshotElements(data.refs),
      accessibilityTree: accessibilityTree.slice(0, MAX_SNAPSHOT_CHARS),
      accessibilityTreeChars: accessibilityTree.length,
      truncated: accessibilityTree.length > MAX_SNAPSHOT_CHARS,
      origin: String(data.origin || ''),
    };
  }

  async screenshot() {
    const operation = async () => {
      const output = path.join(
        path.dirname(this.profileDir),
        `screenshot-${this.generation}-${crypto.randomUUID()}.png`,
      );
      const data = commandData(await this.command(['screenshot', output]));
      const resolved = path.resolve(String(data.path || output));
      const resourceDir = path.resolve(path.dirname(this.profileDir));
      if (resolved !== path.resolve(output) && !resolved.startsWith(`${resourceDir}${path.sep}`)) {
        throw new Error('agent-browser returned an unsafe screenshot path');
      }
      try {
        const stat = await fs.promises.stat(resolved);
        if (!stat.isFile()) throw new Error('agent-browser screenshot did not produce a regular file');
        if (stat.size > MAX_SCREENSHOT_BYTES) {
          throw new Error(`agent-browser screenshot exceeds ${MAX_SCREENSHOT_BYTES} bytes`);
        }
        return {
          mimeType: 'image/png',
          data: (await fs.promises.readFile(resolved)).toString('base64'),
        };
      } finally {
        await fs.promises.rm(resolved, { force: true });
      }
    };
    const next = this.screenshotChain.catch(() => {}).then(operation);
    this.screenshotChain = next;
    return next;
  }

  async click(input: UnknownRecord): Promise<{ ok: true }> {
    this.admitPopup();
    await this.command(['click', normalizeRef(input)]);
    return { ok: true };
  }

  async elementAction(kind: unknown, input: UnknownRecord): Promise<UnknownRecord> {
    const command = oneOf(
      kind,
      ['dblclick', 'hover', 'focus', 'check', 'uncheck', 'scrollintoview', 'highlight'],
      'element action',
    );
    const result = await this.command([command, normalizeRef(input)]);
    return publicCommandData(result);
  }

  async type(input: UnknownRecord, clear: boolean): Promise<{ ok: true }> {
    const action = clear ? 'fill' : 'type';
    await this.command([action, normalizeRef(input), String(input.text ?? '')]);
    return { ok: true };
  }

  async keyboard(input: UnknownRecord): Promise<UnknownRecord> {
    const mode = oneOf(input?.mode, ['type', 'inserttext'], 'keyboard mode');
    const text = String(input?.text ?? '');
    const result = await this.command(['keyboard', mode, text]);
    return publicCommandData(result);
  }

  async select(input: UnknownRecord): Promise<UnknownRecord> {
    const values = Array.isArray(input?.values)
      ? input.values.map((value: unknown) => String(value))
      : [String(input?.value ?? '')];
    if (values.length === 0 || values.some((value: string) => !value)) {
      throw new Error('at least one select value is required');
    }
    const result = await this.command(['select', normalizeRef(input), ...values]);
    return publicCommandData(result);
  }

  async drag(input: UnknownRecord): Promise<UnknownRecord> {
    const source = normalizeRef({
      ref: input?.sourceRef,
      selector: input?.sourceSelector,
    });
    const target = normalizeRef({
      ref: input?.targetRef,
      selector: input?.targetSelector,
    });
    const result = await this.command(['drag', source, target]);
    return publicCommandData(result);
  }

  async upload(input: UnknownRecord): Promise<UnknownRecord> {
    const files = Array.isArray(input?.files)
      ? input.files.map((file: unknown) => String(file))
      : [];
    if (files.length === 0) throw new Error('at least one upload file is required');
    const result = await this.command(['upload', normalizeRef(input), ...files], {
      timeoutMs: normalizeTimeoutMs(input?.timeoutMs),
    });
    return publicCommandData(result);
  }

  async download(input: UnknownRecord): Promise<UnknownRecord> {
    const outputPath = requiredText(input?.outputPath, 'download output path');
    const timeoutMs = normalizeTimeoutMs(input?.timeoutMs);
    const result = await this.command([
      'download',
      normalizeRef(input),
      outputPath,
      '--timeout',
      String(timeoutMs),
    ], {
      timeoutMs: timeoutMs + 5_000,
    });
    return publicCommandData(result);
  }

  async waitFor(input: UnknownRecord): Promise<UnknownRecord> {
    const mode = oneOf(
      input?.mode || 'selector',
      ['selector', 'time', 'url', 'load', 'function', 'text'],
      'wait mode',
    );
    const args = ['wait'];
    if (mode === 'selector') {
      args.push(normalizeRef(input));
      if (input?.state) {
        args.push('--state', oneOf(
          input.state,
          ['visible', 'hidden', 'attached', 'detached'],
          'wait state',
        ));
      }
    } else if (mode === 'time') {
      const durationMs = normalizeTimeoutMs(input?.durationMs, 1_000);
      args.push(String(durationMs));
    } else {
      const option = mode === 'function' ? 'fn' : mode;
      const value = mode === 'load'
        ? oneOf(input?.value, ['load', 'domcontentloaded', 'networkidle'], 'load state')
        : requiredText(input?.value, `${mode} wait value`, mode === 'function' ? MAX_SCRIPT_LENGTH : 10_000);
      args.push(`--${option}`, value);
    }
    const timeoutMs = normalizeTimeoutMs(input?.timeoutMs);
    args.push('--timeout', String(timeoutMs));
    const result = await this.command(args, {
      timeoutMs: timeoutMs + 5_000,
    });
    return publicCommandData(result);
  }

  async get(input: UnknownRecord): Promise<UnknownRecord> {
    const what = oneOf(
      input?.what,
      ['text', 'html', 'value', 'attr', 'title', 'url', 'count', 'box', 'styles'],
      'get type',
    );
    const args = ['get', what];
    if (!['title', 'url'].includes(what)) args.push(normalizeRef(input));
    if (what === 'attr') args.push(requiredText(input?.attribute, 'attribute name', 256));
    return publicCommandData(await this.command(args));
  }

  async is(input: UnknownRecord): Promise<UnknownRecord> {
    const state = oneOf(input?.state, ['visible', 'enabled', 'checked'], 'element state');
    return publicCommandData(await this.command(['is', state, normalizeRef(input)]));
  }

  async find(input: UnknownRecord): Promise<UnknownRecord> {
    const locator = oneOf(
      input?.locator,
      ['role', 'text', 'label', 'placeholder', 'alt', 'title', 'testid', 'first', 'last', 'nth'],
      'find locator',
    );
    const action = oneOf(
      input?.action || 'click',
      ['click', 'fill', 'type', 'hover', 'focus', 'check', 'uncheck'],
      'find action',
    );
    const args = ['find', locator];
    if (locator === 'nth') {
      const index = Number(input?.index);
      if (!Number.isSafeInteger(index) || index < 0) throw new Error('find index must be a non-negative integer');
      args.push(String(index), requiredText(input?.value, 'find selector'));
    } else {
      args.push(requiredText(input?.value, 'find value'));
    }
    args.push(action);
    if (['fill', 'type'].includes(action)) args.push(String(input?.text ?? ''));
    if (input?.name) args.push('--name', String(input.name));
    if (input?.exact === true) args.push('--exact');
    const result = await this.command(args);
    return publicCommandData(result);
  }

  async evaluate(input: UnknownRecord): Promise<UnknownRecord> {
    const expression = requiredText(input?.expression, 'JavaScript expression', MAX_SCRIPT_LENGTH);
    const encoded = Buffer.from(expression).toString('base64');
    return publicCommandData(await this.command(['eval', '--base64', encoded]));
  }

  async debugLog(kind: unknown, input: UnknownRecord): Promise<UnknownRecord> {
    const command = oneOf(kind, ['console', 'errors'], 'debug log');
    const args: string[] = [command];
    if (input?.clear === true) args.push('--clear');
    return publicCommandData(await this.command(args));
  }

  async network(input: UnknownRecord): Promise<UnknownRecord> {
    const operation = oneOf(input?.operation || 'requests', ['requests', 'request'], 'network operation');
    if (operation === 'request') {
      return publicCommandData(await this.command([
        'network',
        'request',
        requiredText(input?.requestId, 'request id', 256),
      ]));
    }
    const args = ['network', 'requests'];
    if (input?.clear === true) args.push('--clear');
    for (const [key, flag] of [
      ['filter', '--filter'],
      ['resourceType', '--type'],
      ['method', '--method'],
      ['status', '--status'],
    ]) {
      if (input?.[key] !== undefined && input[key] !== '') {
        args.push(flag, String(input[key]));
      }
    }
    return publicCommandData(await this.command(args));
  }

  async cookies(input: UnknownRecord): Promise<UnknownRecord> {
    const operation = oneOf(input?.operation || 'get', ['get', 'set', 'clear'], 'cookie operation');
    const args = ['cookies', operation];
    if (operation === 'set') {
      args.push(
        requiredText(input?.name, 'cookie name', 1_024),
        String(input?.value ?? ''),
      );
      for (const [key, flag] of [
        ['url', '--url'],
        ['domain', '--domain'],
        ['path', '--path'],
        ['sameSite', '--sameSite'],
        ['expires', '--expires'],
      ]) {
        if (input?.[key] !== undefined && input[key] !== '') {
          args.push(flag, String(input[key]));
        }
      }
      if (input?.httpOnly === true) args.push('--httpOnly');
      if (input?.secure === true) args.push('--secure');
    }
    const result = await this.command(args);
    return publicCommandData(result);
  }

  async storage(input: UnknownRecord): Promise<UnknownRecord> {
    const storageType = oneOf(input?.storageType, ['local', 'session'], 'storage type');
    const operation = oneOf(input?.operation || 'get', ['get', 'set', 'clear'], 'storage operation');
    const args = ['storage', storageType, operation];
    if (operation === 'get' && input?.key) args.push(String(input.key));
    if (operation === 'set') {
      args.push(requiredText(input?.key, 'storage key', 10_000), String(input?.value ?? ''));
    }
    const result = await this.command(args);
    return publicCommandData(result);
  }

  async frame(input: UnknownRecord): Promise<UnknownRecord> {
    const target = input?.main === true ? 'main' : normalizeRef(input);
    return publicCommandData(await this.command(['frame', target]));
  }

  async dialog(input: UnknownRecord): Promise<UnknownRecord> {
    const operation = oneOf(input?.operation || 'status', ['status', 'accept', 'dismiss'], 'dialog operation');
    const args = ['dialog', operation];
    if (operation === 'accept' && input?.text !== undefined) args.push(String(input.text));
    const result = await this.command(args);
    return publicCommandData(result);
  }

  async press(input: UnknownRecord): Promise<{ ok: true }> {
    if (input?.type === 'key') {
      const key = String(input.key || '');
      if (!key) throw new Error('key is required');
      const code = String(input.code || '');
      const windowsVirtualKeyCode = keyCodeFor(key, code);
      const modifiers = Number(input.modifiers) || 0;
      const editing: Record<string, string> = { a: 'selectAll', z: modifiers & 8 ? 'redo' : 'undo', y: 'redo' };
      const commands = (modifiers & (2 | 4)) && !(modifiers & 1) && editing[key.toLowerCase()]
        ? [editing[key.toLowerCase()]] : [];
      const common = {
        key,
        code,
        modifiers,
        windowsVirtualKeyCode,
        autoRepeat: input.repeat === true,
        location: Number(input.location) || 0,
        isKeypad: code.startsWith('Numpad'),
      };
      if (input.action !== 'up') {
        await this.inputTransport.send(this.activeTabId, 'Input.dispatchKeyEvent', { type: 'keyDown', ...common, commands, text: String(input.text || (key === 'Enter' && !(modifiers & 7) ? '\r' : '')) });
      }
      if (input.action !== 'down') await this.inputTransport.send(this.activeTabId, 'Input.dispatchKeyEvent', { type: 'keyUp', ...common });
      return { ok: true };
    }
    const key = String(input?.key || '').trim();
    if (!key) throw new Error('key is required');
    await this.command(['press', key]);
    return { ok: true };
  }

  async resize(value: Partial<Viewport>): Promise<Viewport> {
    const next = clampViewport(value);
    if (
      next.width === this.viewport.width
      && next.height === this.viewport.height
      && next.deviceScaleFactor === this.viewport.deviceScaleFactor
    ) return this.viewport;
    await this.command([
      'set',
      'viewport',
      String(next.width),
      String(next.height),
      String(next.deviceScaleFactor),
    ]);
    this.viewport = next;
    this.viewportRevision += 1;
    return this.viewport;
  }

  async pointer(input: UnknownRecord): Promise<void> {
    const x = Number(input.x);
    const y = Number(input.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const eventTypes: Record<string, string> = {
      move: 'mouseMoved',
      down: 'mousePressed',
      up: 'mouseReleased',
    };
    const action = String(input.action || '');
    const eventType = eventTypes[action];
    if (!eventType) return;
    if (action === 'down') this.admitPopup();
    await this.inputTransport.send(this.activeTabId, 'Input.dispatchMouseEvent', {
      type: eventType,
      x,
      y,
      button: input.button || (action === 'move' ? 'none' : 'left'),
      buttons: Number(input.buttons) || 0,
      clickCount: action === 'move' ? 0 : Number(input.clickCount) || 1,
      modifiers: Number(input.modifiers) || 0,
    });
  }

  async wheel(input: UnknownRecord): Promise<void> {
    const x = Number(input.x);
    const y = Number(input.y);
    await this.inputTransport.send(this.activeTabId, 'Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x: Number.isFinite(x) ? x : this.viewport.width / 2,
      y: Number.isFinite(y) ? y : this.viewport.height / 2,
      deltaX: Number(input.deltaX) || 0,
      deltaY: Number(input.deltaY) || 0,
      modifiers: Number(input.modifiers) || 0,
    });
  }

  async insertText(text: unknown): Promise<void> {
    const value = String(text || '');
    if (value) await this.inputTransport.send(this.activeTabId, 'Input.insertText', { text: value });
  }

  async clipboard(input: UnknownRecord): Promise<UnknownRecord> {
    for (const [token, selection] of this.clipboardSelections) {
      if (selection.expires < Date.now()) this.clipboardSelections.delete(token);
    }
    let fingerprint: string | undefined;
    if (input.operation === 'cut') {
      const token = String(input.token || '');
      const selection = this.clipboardSelections.get(token);
      this.clipboardSelections.delete(token);
      if (!selection || selection.tabId !== this.activeTabId) throw new Error('Clipboard selection expired; copy again before cutting.');
      fingerprint = selection.fingerprint;
    }
    const expression = Buffer.from(clipboardExpression(fingerprint)).toString('base64');
    const data = commandData(await this.command(['eval', '--base64', expression]));
    const result = recordValue(data.result);
    if (input.operation === 'cut') return { ok: true };
    if (typeof result.text !== 'string' || typeof result.fingerprint !== 'string') throw new Error('Browser clipboard selection is unavailable.');
    if (this.clipboardSelections.size >= 32) this.clipboardSelections.delete(this.clipboardSelections.keys().next().value!);
    const token = crypto.randomUUID();
    this.clipboardSelections.set(token, { tabId: this.activeTabId, expires: Date.now() + 10_000, fingerprint: result.fingerprint });
    return { text: result.text, token };
  }

  async closeOwnedExternalTabs() {
    for (const tabId of [...this.ownedTabIds]) {
      try {
        await this.command(['tab', 'close', tabId], { timeoutMs: CLOSE_TIMEOUT_MS });
        this.ownedTabIds.delete(tabId);
      } catch (error) {
        const tabs = await this.listTabs();
        if (tabs.some(tab => tab.tabId === tabId)) throw error;
        this.ownedTabIds.delete(tabId);
      }
    }
  }

  async closeSession() {
    const info = await this.sessionInfo();
    if (info.active === false) return;
    if (!this.processIdentity) {
      const pid = processIdFromSessionInfo(info);
      if (pid) this.processIdentity = await this.readProcessIdentity(pid);
    }
    if (this.connectedCdp) {
      // Keep the daemon/session identity alive when target cleanup is not
      // proven, so an operator can restore the endpoint and retry safely.
      await this.closeOwnedExternalTabs();
    }
    let closeError = null;
    try {
      await this.command(['close'], { timeoutMs: CLOSE_TIMEOUT_MS });
    } catch (error) {
      if (!this.processIdentity || matchingProcessIdentity(
        this.processIdentity,
        await this.readProcessIdentity(this.processIdentity.pid) as ReturnType<
          typeof readServerProcessIdentity
        >,
      )) {
        closeError ||= error;
      }
    }
    if (closeError) throw closeError;
  }

  async close() {
    if (this.closeComplete) return;
    if (this.closePromise) return this.closePromise;
    this.closedByOwner = true;
    this.viewerActive = false;
    if (this.targetRefreshTimer) clearTimeout(this.targetRefreshTimer);
    this.targetRefreshTimer = null;
    this.inputTransport.close();
    this.streamRecoveryEpoch += 1;
    this.closePromise = (async () => {
      if (this.stream) {
        this.stream.removeAllListeners();
        this.stream.close();
        this.stream = null;
        this.streamReady = false;
      }
      const cleanupErrors = [];
      try {
        await this.closeSession();
        if (this.closeExtensionTab) {
          await this.closeExtensionTab();
          this.closeExtensionTab = undefined;
        }
        const processIdentity = this.processIdentity;
        if (!await waitForIdentityExit(processIdentity, {
          readProcessIdentity: this.readProcessIdentity,
          wait: this.wait,
        })) {
          throw new Error(`agent-browser daemon ${processIdentity?.pid || 'unknown'} did not exit`);
        }
      } catch (error) {
        cleanupErrors.push(error);
      }
      if (cleanupErrors.length) {
        throw new Error(cleanupErrors.map(errorMessage).join('; '), {
          cause: cleanupErrors[0],
        });
      }
      if (this.browserProcessIdentity) {
        if (!await waitForIdentityExit(this.browserProcessIdentity, {
          readProcessIdentity: this.readProcessIdentity,
          wait: this.wait,
        })) throw new Error('Browser process group remained alive after Runtime close');
        unregisterConfigProcessGroup(this.configDir, this.browserProcessRole(), this.browserProcessIdentity);
      }
      this.closeComplete = true;
    })().finally(() => {
      this.closePromise = null;
    });
    return this.closePromise;
  }

  static async recover(options: RuntimeOptions): Promise<void> {
    const runtime = new AgentBrowserRuntime({
      ...options,
      id: options.id,
      generation: options.generation,
      externalCdpUrl: 'recovery',
    });
    runtime.processIdentity = options.processIdentity || null;
    const cleanup = await hardStopConfigProcesses(runtime.configDir, {
      roles: [runtime.browserProcessRole()],
    });
    if (cleanup.refused) throw new Error('Previous Browser process ownership could not be verified');
    runtime.connectedCdp = true;
    runtime.closedByOwner = true;
    await runtime.close();
  }
}

export {
  AGENT_BROWSER_VERSION,
  AgentBrowserRuntime,
  DEFAULT_VIEWPORT,
  clampViewport,
  defaultRunCommand,
  externalTabLabel,
  namespaceForResource,
  sessionForResource,
  waitForIdentityExit,
};
export type {
  BrowserTab,
  ProcessIdentity,
  RuntimeOptions,
  Viewport,
};
