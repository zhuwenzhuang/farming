import { EventEmitter } from 'events';
import { readSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import type { Readable } from 'node:stream';
import type {
  CreateTerminalSessionResult,
  TerminalAttachCheckpoint,
  TerminalClearResult,
  TerminalInput,
  TerminalInputResult,
  TerminalResizeResult,
  TerminalSessionState,
  TerminalSessionStateReadOptions,
  TerminalSessionStatus,
} from './agent-manager-engine-types.js';
import * as path from 'path';
import {
  TerminalScreenWorkerPool,
  type TerminalScreenWorkerLike as ScreenWorker,
} from './terminal-screen-worker-pool.cjs';
import type { TerminalScreenWorkerState as ScreenState } from './terminal-screen-worker.cjs';
import type { TerminalReducerFlowControl } from './terminal-reducer-flow-control.cjs';
import { TerminalNotificationParser } from './terminal-notification-parser.cjs';
import {
  killOwnedProcessGroup,
  registerTerminalProcessGroup,
  unregisterConfigProcessGroup,
} from './config-process-ownership.cjs';
import type { ServerProcessIdentity } from './server-process-identity.cjs';
import {
  isWindowsBatchExecutable,
  killPtyProcess,
  normalizeExecutableBasename,
  quoteWindowsCmdToken,
  windowsSystemExecutable,
} from './windows-command.cjs';

interface PtyExit {
  exitCode: number;
  signal?: number;
}

function terminalExitCode({ exitCode, signal }: PtyExit): number {
  return signal ? 128 + signal : exitCode;
}

interface PtyProcess {
  pid?: number;
  readonly fd?: number;
  // Linux node-pty's read stream and its post-reap close guard.
  readonly _socket?: Readable;
  readonly _boundClose?: boolean;
  setEncoding?(encoding: BufferEncoding): void;
  kill(signal?: string): void;
  onData(listener: (data: string) => void): unknown;
  onExit(listener: (event: PtyExit) => void): unknown;
  pause?(): void;
  resize?(cols: number, rows: number): void;
  resume?(): void;
  write(data: string): void;
}

interface PtySpawnOptions {
  cols: number;
  cwd?: string;
  env: NodeJS.ProcessEnv;
  name: string;
  rows: number;
}

interface PtyModule {
  spawn(command: string, args: string[] | string, options: PtySpawnOptions): PtyProcess;
}

interface ShellSessionOptions {
  agentId: string;
  args?: string[];
  category?: string;
  cols?: number;
  command: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  rows?: number;
  shellBusyIntegration?: unknown;
  shellIntegrationPrepared?: boolean;
  metadata?: Record<string, unknown>;
}

interface NormalizedShellSessionOptions extends ShellSessionOptions {
  args: string[];
  env: NodeJS.ProcessEnv;
}

interface ShellBusyState {
  busyMarkerSeen: boolean;
  commandTextSeen: boolean;
  cwd: string;
  data: string;
  exitCodeSeen: boolean;
  lastExitCode: number | null;
  markerSeen: boolean;
  pending: string;
  shellCommand: string;
  shellEvent: string;
  statusMarkerSeen: boolean;
  terminalBusy: boolean | null;
}

interface TerminalCheckpoint extends ScreenState {
  title: string;
}

interface LocalSession {
  args: string[];
  command: string;
  cwd?: string;
  exitedAt?: number;
  exitFinalizationPromise?: Promise<void>;
  finalCheckpoint?: Readonly<TerminalCheckpoint> | null;
  id: string;
  killRequestedAt?: number;
  lastActivityAt: number;
  output: string;
  outputSeq: number;
  previewCols: number;
  previewRows: number;
  previewSnapshot: unknown;
  previewText: string;
  process: PtyProcess;
  processIdentity: ServerProcessIdentity | null;
  reducerCommitQueue: Promise<unknown>;
  reducerFlowControl: TerminalReducerFlowControl;
  renderOutput: string;
  runtimeEpoch: string;
  screenWorker: ScreenWorker | null;
  shellBusyIntegration: unknown;
  shellBusyMarkerPending: string;
  shellCommand: string;
  shellCommandStartedAt: number | null;
  shellCwd: string;
  shellLastCommand: string;
  shellLastCommandDurationMs: number | null;
  shellLastCommandFinishedAt: number | null;
  shellLastCommandStartedAt: number | null;
  shellLastEvent: string;
  shellLastExitCode: number | null;
  startedAt: number;
  stateProofAvailable: boolean;
  stateRevision: number;
  status: TerminalSessionStatus;
  terminalBusy: boolean | null;
  terminalNotificationParser: TerminalNotificationParser;
  title: string;
  exitFinalizing?: boolean;
}

interface LocalSessionEngineOptions {
  configDir?: string;
  terminalExitDataFlushMs?: number;
}

interface RuntimeEpochOptions {
  expectedRuntimeEpoch?: string;
}

import * as sessionEngineModule from './session-engine.cjs';
const { SessionEngine } = sessionEngineModule;
import * as shellBusyIntegrationModule from './shell-busy-integration.cjs';
const {
  applyShellBusyIntegration,
  cleanupShellBusyIntegration,
  parseShellBusyMarkers,
} = shellBusyIntegrationModule;
import * as inputPartsModule from './input-parts.cjs';
const { splitPtyInputChunks, terminalInputToPtyString } = inputPartsModule;
import * as terminalStatusModule from './terminal-status.cjs';
const { deriveTerminalStatus } = terminalStatusModule;
import * as agentEnvModule from './agent-env.cjs';
const { normalizeInteractiveTerminalEnv } = agentEnvModule;
import * as runtimeGenerationModule from './native-pty-controller-generation.cjs';
const {
  allocateNativePtyRuntimeGeneration,
  formatNativePtyRuntimeEpoch,
} = runtimeGenerationModule;
import * as storageLayout from './storage-layout.cjs';
import * as reducerFlowControlModule from './terminal-reducer-flow-control.cjs';
const {
  acknowledgeTerminalReducerData,
  createTerminalReducerFlowControl,
  ensureTerminalReducerFlowControl,
  enqueueTerminalReducerData,
  resetTerminalReducerFlowControl,
} = reducerFlowControlModule;
import * as terminalAttachCheckpointModule from './terminal-attach-checkpoint.cjs';
const { captureTerminalAttachCheckpoint } = terminalAttachCheckpointModule;
import * as terminalExitQuiescenceModule from './terminal-exit-quiescence.cjs';
const {
  acceptTerminalExitData,
  waitForTerminalExitDataQuiescence,
} = terminalExitQuiescenceModule;

const CONTROLLED_BASH_PROMPT = [
  '\\[\\e[90m\\]│\\[\\e[0m\\] ',
  '\\[\\e[34m\\]\\W',
  '\\[\\e[90m\\] \\$ ',
  '\\[\\e[0m\\]',
].join('');

const CONTROLLED_ZSH_PROMPT = [
  '%F{8}│%f ',
  '%F{4}%1~',
  '%F{8} %# ',
  '%f',
].join('');

const CONTROLLED_ANON_BASH_PROMPT = '\\[\\e[90m\\]│ \\$ \\[\\e[0m\\]';
const CONTROLLED_ANON_ZSH_PROMPT = '%F{8}│ %# %f';
const INHERITED_PROMPT_ENV_KEYS = [
  'PS1',
  'PS2',
  'PS3',
  'PS4',
  'PROMPT',
  'RPROMPT',
  'RPS1',
  'PROMPT_COMMAND',
];

function stripInheritedPromptEnv(env: NodeJS.ProcessEnv): void {
  for (const key of INHERITED_PROMPT_ENV_KEYS) {
    delete env[key];
  }
}

function extractLatestTerminalTitle(data: unknown): string | null {
  if (!data) return null;
  const text = String(data);

  const TITLE_PATTERN = /\x1b\]([012]);([^\x07\x1b]*?)(?:\x07|\x1b\\)/g;
  let match = null;
  let latestTitle = null;

  while ((match = TITLE_PATTERN.exec(text)) !== null) {
    const mode = match[1];
    const title = match[2] ? match[2].trim() : '';
    if ((mode === '0' || mode === '2') && title) {
      latestTitle = title;
    }
  }

  return latestTitle;
}

let cachedPty: PtyModule | null = null;
let cachedPtyError: unknown = null;

function loadPtyModule(): PtyModule {
  if (cachedPty) return cachedPty;
  if (cachedPtyError) throw cachedPtyError;
  try {
    const packagedNodePtyModule: { nodePty: PtyModule } = require('./packaged-node-pty.cjs');
    cachedPty = packagedNodePtyModule.nodePty;
    return packagedNodePtyModule.nodePty;
  } catch (error) {
    cachedPtyError = error;
    throw error;
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    return String(error.message || '');
  }
  return String(error || '');
}

function createPtyProcess(
  command: string,
  args: string[] | undefined,
  options: PtySpawnOptions,
): PtyProcess {
  try {
    if (isWindowsBatchExecutable(command)) {
      const normalizedCommand = /^(?:npm|npx)$/i.test(command.trim())
        ? `${command.trim()}.cmd`
        : command;
      const commandLine = [
        quoteWindowsCmdToken(normalizedCommand),
        ...(args || []).map(arg => quoteWindowsCmdToken(String(arg))),
      ].join(' ');
      return loadPtyModule().spawn(
        windowsSystemExecutable('cmd', options.env),
        `/d /s /c "${commandLine}"`,
        options,
      );
    }
    return loadPtyModule().spawn(command, args || [], options);
  } catch (error) {
    const wrapped = new Error(`Farming requires node-pty to start interactive agents. Native PTY is unavailable: ${errorMessage(error)}`);
    wrapped.cause = error;
    throw wrapped;
  }
}

// Read only from the original nonblocking master, synchronously before close.
// After close the descriptor may be reused by another Agent.
function readLinuxPtyTail(fd: number): Buffer {
  const buffer = Buffer.allocUnsafe(64 * 1024);
  let size = 0;
  for (let reads = 0; reads < 64 && size < buffer.length; reads++) {
    try {
      const count = readSync(fd, buffer, size, buffer.length - size, null);
      if (!count) return buffer.subarray(0, size);
      size += count;
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? error.code : undefined;
      if (code === 'EINTR') continue;
      if (code === 'EIO' || code === 'EAGAIN' || code === 'EWOULDBLOCK') {
        return buffer.subarray(0, size);
      }
      throw error;
    }
  }
  throw new Error('Terminal output exceeded the Linux PTY close buffer');
}

function bindTerminalOutput(
  pty: PtyProcess,
  onData: (text: string) => void,
  onError: (error: unknown) => void,
) {
  const fd = process.platform === 'linux' ? pty.fd : undefined;
  const stream = pty._socket;
  if (fd === undefined || !stream || !pty.setEncoding) {
    pty.onData(onData);
    return;
  }

  // Keep node-pty's UTF-8 input discipline. Use a byte-preserving read encoding
  // so a character split between the stream and the last read is decoded once.
  pty.setEncoding('latin1');
  const decoder = new StringDecoder('utf8');
  pty.onData(chunk => {
    const text = decoder.write(Buffer.from(chunk, 'latin1'));
    if (text) onData(text);
  });
  const ownsMaster = () => !stream.destroyed && !stream.closed && pty._socket === stream && pty.fd === fd;
  const drain = () => {
    if (!ownsMaster()) return;
    try {
      // read() delivers queued bytes through the existing data listener even
      // when paused. They precede anything still in the kernel's PTY buffer.
      if (stream.readableLength) stream.read(stream.readableLength);
      if (!ownsMaster()) return;
      const text = decoder.write(readLinuxPtyTail(fd));
      if (text) onData(text);
    } catch (error) {
      onError(error);
    }
  };
  stream.once('end', drain);

  // node-pty can destroy a paused stream after reaping its child, skipping
  // 'end'. Its 'close' callback is too late to read the descriptor. Intercept
  // only this stream's first destroy, without delaying it or changing stop.
  const destroy = stream.destroy;
  stream.destroy = function (error) {
    stream.destroy = destroy;
    if (!error && pty._boundClose && stream.readable && !stream.readableEnded) drain();
    return destroy.call(this, error);
  };
  pty.onExit(() => {
    const text = decoder.end();
    if (text) onData(text);
  });
}

function startSessionPty(
  configDir: string,
  command: string,
  args: string[] | undefined,
  options: PtySpawnOptions,
) {
  const pty = createPtyProcess(command, args, options);
  // ConPTY publishes its identity separately once its host becomes available.
  if (process.platform === 'win32') return { process: pty, processIdentity: null, exitFinalizing: false };
  const pid = pty.pid;
  if (!pid || !Number.isSafeInteger(pid) || pid <= 1) throw new Error('Invalid terminal process id');
  try {
    const processIdentity = registerTerminalProcessGroup(configDir, pid);
    return { process: pty, processIdentity, exitFinalizing: !processIdentity };
  } catch (error) {
    // Roll back the just-created PTY only. No group was admitted for signalling.
    try {
      killPtyProcess(pty, 'SIGKILL');
    } catch {
      // Preserve the original admission error if the child already exited.
    }
    throw error;
  }
}

function normalizeShellSessionOptions(
  options: ShellSessionOptions,
): NormalizedShellSessionOptions {
  const normalized = {
    ...options,
    args: [...(options.args || [])],
    env: {
      ...(options.env || process.env)
    }
  };

  normalizeInteractiveTerminalEnv(normalized.env, {
    stripRuntimeShims: false,
    stripNodeOptions: false,
  });

  if (options.category === 'coding') {
    // Run coding agents directly to avoid user shell init side effects
    // (aliases, prompts, startup scripts, TERM mutations) that can break
    // interactive TUI bootstrapping on specific local machines.
    normalized.command = options.command;
    normalized.args = [...(options.args || [])];
    return normalized;
  }

  if (options.category !== 'other') {
    return normalized;
  }

  const shellName = normalizeExecutableBasename(options.command || '');
  // Match VS Code's terminal contract: a normal shell starts as the user's
  // interactive shell. Farming's OSC markers observe it without owning PS1.
  // The compact prompt remains an explicit privacy / screenshot mode only.
  const useControlledPrompt = normalized.env.FARMING_SHELL_CONTROLLED_PROMPT === '1'
    || normalized.env.FARMING_ANONYMIZE_SHELL_PROMPT === '1';
  const useAnonymousPrompt = normalized.env.FARMING_ANONYMIZE_SHELL_PROMPT === '1';

  if (useControlledPrompt) stripInheritedPromptEnv(normalized.env);

  if (shellName === 'bash') {
    normalized.args = normalized.args.length > 0 ? normalized.args : [];
    if (useControlledPrompt) {
      normalized.env.FARMING_SHELL_CONTROLLED_PROMPT = '1';
      normalized.env.PS1 = useAnonymousPrompt ? CONTROLLED_ANON_BASH_PROMPT : CONTROLLED_BASH_PROMPT;
    }
    normalized.env.BASH_SILENCE_DEPRECATION_WARNING = normalized.env.BASH_SILENCE_DEPRECATION_WARNING || '1';
  } else if (shellName === 'zsh') {
    normalized.args = normalized.args.length > 0 ? normalized.args : [];
    if (useControlledPrompt) {
      normalized.env.FARMING_SHELL_CONTROLLED_PROMPT = '1';
      normalized.env.PROMPT = useAnonymousPrompt ? CONTROLLED_ANON_ZSH_PROMPT : CONTROLLED_ZSH_PROMPT;
      normalized.env.PS1 = normalized.env.PROMPT;
    }
  }

  normalized.env.SHELL = normalized.env.SHELL || options.command || shellName;

  return {
    ...normalized,
    ...applyShellBusyIntegration(normalized),
    agentId: normalized.agentId,
    command: normalized.command,
  };
}

class LocalSessionEngine extends SessionEngine {
  configDir: string;
  terminalExitDataFlushMs: number | undefined;
  sessions: Map<string, LocalSession>;
  screenWorkerPool: TerminalScreenWorkerPool;

  constructor(options: LocalSessionEngineOptions = {}) {
    super();
    this.configDir = options.configDir || storageLayout.farmingConfigDir();
    this.terminalExitDataFlushMs = options.terminalExitDataFlushMs;
    this.sessions = new Map();
    this.screenWorkerPool = new TerminalScreenWorkerPool({
      size: 3,
      workerOptions: {
        cols: 80,
        rows: 30,
        previewSnapshot: false,
      },
    });
  }

  async createSession(options: ShellSessionOptions): Promise<CreateTerminalSessionResult> {
    const normalized = normalizeShellSessionOptions(options);
    const previewCols = normalized.cols || 80;
    const previewRows = normalized.rows || 30;
    const runtimeGeneration = await allocateNativePtyRuntimeGeneration(this.configDir);
    const runtimeEpoch = formatNativePtyRuntimeEpoch(runtimeGeneration);
    const screenWorker = await this.screenWorkerPool.acquire({
      cols: previewCols,
      rows: previewRows,
      runtimeEpoch,
      runtimeGeneration,
    });

    let started: ReturnType<typeof startSessionPty>;
    try {
      started = startSessionPty(this.configDir, normalized.command, normalized.args, {
        name: 'xterm-256color',
        cols: previewCols,
        rows: previewRows,
        cwd: normalized.cwd,
        env: normalized.env || process.env
      });
    } catch (error) {
      cleanupShellBusyIntegration(normalized.shellBusyIntegration);
      await screenWorker.dispose().catch(() => {});
      throw error;
    }

    const session: LocalSession = {
      id: normalized.agentId,
      command: normalized.command,
      args: normalized.args || [],
      cwd: normalized.cwd,
      ...started,
      output: '',
      outputSeq: 0,
      stateRevision: 0,
      runtimeEpoch,
      stateProofAvailable: true,
      reducerFlowControl: createTerminalReducerFlowControl(),
      reducerCommitQueue: Promise.resolve(),
      renderOutput: '',
      previewText: '',
      previewSnapshot: null,
      previewCols,
      previewRows,
      title: '',
      status: 'running',
      terminalBusy: null,
      terminalNotificationParser: new TerminalNotificationParser(),
      shellCwd: '',
      shellLastExitCode: null,
      shellLastEvent: '',
      shellCommand: '',
      shellLastCommand: '',
      shellCommandStartedAt: null,
      shellLastCommandStartedAt: null,
      shellLastCommandFinishedAt: null,
      shellLastCommandDurationMs: null,
      shellBusyMarkerPending: '',
      shellBusyIntegration: normalized.shellBusyIntegration || null,
      startedAt: Date.now(),
      lastActivityAt: Date.now(),
      screenWorker
    };

    screenWorker.on('preview', ({ previewText, title, cols, rows, previewSnapshot }) => {
      const current = this.sessions.get(session.id);
      if (current !== session) return;

      current.previewText = previewText || '';
      current.previewSnapshot = previewSnapshot || null;
      current.previewCols = cols || current.previewCols;
      current.previewRows = rows || current.previewRows;

      if (title && title !== current.title) {
        current.title = title;
        this.emit('session-title', {
          sessionId: current.id,
          title: current.title,
          runtimeEpoch: current.runtimeEpoch,
        });
      }

      this.emit('session-preview', {
        sessionId: current.id,
        previewText: current.previewText,
        cols: current.previewCols,
        rows: current.previewRows,
        previewSnapshot: current.previewSnapshot,
        runtimeEpoch: current.runtimeEpoch,
      });
    });

    screenWorker.on('error', (error) => {
      this.failSessionScreenState(session, error);
    });

    this.sessions.set(session.id, session);
    this.emit('session-started', {
      sessionId: session.id,
      status: session.status,
      startedAt: session.startedAt,
      runtimeEpoch: session.runtimeEpoch,
      outputSeq: session.outputSeq,
      stateRevision: session.stateRevision
    });

    bindTerminalOutput(session.process, data => this.handleSessionData(session.id, data, session), error => {
      session.exitFinalizing = true;
      this.failSessionScreenState(session, error);
    });

    session.process.onExit(event => {
      this.handleSessionExit(session, terminalExitCode(event)).catch(error => {
        if (this.sessions.get(session.id) !== session) return;
        this.emit('session-error', {
          sessionId: session.id,
          error: error.message,
          fatal: false,
          runtimeEpoch: session.runtimeEpoch,
        });
      });
    });

    return {
      sessionId: session.id,
      status: session.status
    };
  }

  handleSessionExit(session: LocalSession, code: number): Promise<void> {
    if (this.sessions.get(session.id) !== session || session.status === 'exited') {
      return Promise.resolve();
    }
    if (session.exitFinalizationPromise) return session.exitFinalizationPromise;
    const finalization = this.finalizeSessionExit(session, code);
    session.exitFinalizationPromise = finalization;
    return finalization;
  }

  async finalizeSessionExit(session: LocalSession, code: number): Promise<void> {
    if (session.processIdentity) {
      const cleanup = await killOwnedProcessGroup(session.processIdentity);
      if (!cleanup.identityMismatch && !cleanup.identityUnavailable) {
        unregisterConfigProcessGroup(this.configDir, 'terminal', session.processIdentity);
      }
    }
    const quiesced = await waitForTerminalExitDataQuiescence(session, {
      flushMs: this.terminalExitDataFlushMs,
      isCurrent: () => this.sessions.get(session.id) === session,
    });
    if (!quiesced) return;
    await Promise.resolve(session.reducerCommitQueue).catch(() => {});
    if (this.sessions.get(session.id) !== session) return;
    const finalCheckpoint = await captureTerminalAttachCheckpoint(session, { requireCurrentCut: true });
    if (this.sessions.get(session.id) !== session) return;

    session.status = 'exited';
    session.exitedAt = Date.now();
    resetTerminalReducerFlowControl(
      ensureTerminalReducerFlowControl(session),
      session.process,
    );
    if (finalCheckpoint) {
      session.finalCheckpoint = Object.freeze({ ...finalCheckpoint });
      session.renderOutput = finalCheckpoint.renderOutput;
      session.previewText = finalCheckpoint.previewText;
      session.previewSnapshot = finalCheckpoint.previewSnapshot;
      session.previewCols = finalCheckpoint.cols;
      session.previewRows = finalCheckpoint.rows;
      session.title = finalCheckpoint.title || session.title;
    } else {
      this.failSessionScreenState(session, new Error('Unable to capture the exact final Terminal checkpoint'));
    }
    if (session.screenWorker) {
      await session.screenWorker.dispose().catch(() => {});
      session.screenWorker = null;
    }
    cleanupShellBusyIntegration(session.shellBusyIntegration);

    this.emit('session-exited', {
      sessionId: session.id,
      code,
      exitedAt: session.exitedAt,
      runtimeEpoch: session.runtimeEpoch,
      outputSeq: session.outputSeq,
      stateRevision: session.stateRevision,
      stateProofAvailable: session.stateProofAvailable !== false,
    });
    if (finalCheckpoint) {
      this.emit('session-preview', {
        sessionId: session.id,
        previewText: session.previewText,
        cols: session.previewCols,
        rows: session.previewRows,
        previewSnapshot: session.previewSnapshot,
        runtimeEpoch: session.runtimeEpoch,
      });
    }
  }

  handleSessionData(
    sessionId: string,
    rawData: string,
    expectedSession: LocalSession | null = null,
  ): void {
    const current = this.sessions.get(sessionId);
    if (!current || (expectedSession && current !== expectedSession) || current.stateProofAvailable === false) return;
    if (!acceptTerminalExitData(current)) {
      current.finalCheckpoint = null;
      this.failSessionScreenState(current, new Error('PTY emitted data after its final checkpoint cut'));
      return;
    }

    const busyState = parseShellBusyMarkers(
      rawData,
      current.terminalBusy,
      current.shellBusyMarkerPending,
    );
    current.shellBusyMarkerPending = busyState.pending;
    if (busyState.markerSeen) {
      const markerAt = Date.now();
      current.terminalBusy = busyState.terminalBusy;
      if (busyState.cwd) current.shellCwd = busyState.cwd;
      if (busyState.exitCodeSeen) current.shellLastExitCode = busyState.lastExitCode;
      if (busyState.shellEvent) current.shellLastEvent = busyState.shellEvent;
      if (busyState.shellEvent === 'start') current.shellCommandStartedAt = markerAt;
      if (busyState.commandTextSeen) current.shellCommand = busyState.shellCommand || '';
      if (busyState.shellEvent === 'finish') {
        const commandStartedAt = current.shellCommandStartedAt;
        if (current.shellCommand) current.shellLastCommand = current.shellCommand;
        if (typeof commandStartedAt === 'number') {
          current.shellLastCommandStartedAt = commandStartedAt;
          current.shellLastCommandFinishedAt = markerAt;
          current.shellLastCommandDurationMs = Math.max(0, markerAt - commandStartedAt);
        }
        current.shellCommand = '';
        current.shellCommandStartedAt = null;
      }
      this.emit('session-busy-state', {
        sessionId: current.id,
        terminalBusy: current.terminalBusy,
        cwd: current.shellCwd || current.cwd,
        lastExitCode: current.shellLastExitCode,
        shellEvent: current.shellLastEvent,
        shellCommand: current.shellCommand,
        shellLastCommand: current.shellLastCommand,
        shellCommandStartedAt: current.shellCommandStartedAt,
        shellLastCommandStartedAt: current.shellLastCommandStartedAt,
        shellLastCommandFinishedAt: current.shellLastCommandFinishedAt,
        shellLastCommandDurationMs: current.shellLastCommandDurationMs,
        statusMarkerSeen: busyState.statusMarkerSeen,
        busyMarkerSeen: busyState.busyMarkerSeen,
        runtimeEpoch: current.runtimeEpoch,
      });
    }

    const data = busyState.data;
    if (!data) return;
    const terminalNotifications = current.terminalNotificationParser.push(data);
    const reducerDelivery = enqueueTerminalReducerData(
      ensureTerminalReducerFlowControl(current),
      current.process,
      data,
    );
    if (reducerDelivery.error) {
      this.failSessionScreenState(current, reducerDelivery.error);
      return;
    }
    current.outputSeq += 1;
    current.stateRevision += 1;
    const outputSeq = current.outputSeq;
    const stateRevision = current.stateRevision;
    current.output = `${current.output}${data}`.slice(-10000);
    current.lastActivityAt = Date.now();

    const fallbackTitle = extractLatestTerminalTitle(data);
    if (fallbackTitle && fallbackTitle !== current.title) {
      current.title = fallbackTitle;
      this.emit('session-title', {
        sessionId: current.id,
        title: current.title,
        runtimeEpoch: current.runtimeEpoch,
      });
    }

    if (!current.screenWorker) throw new TypeError('Terminal screen worker is unavailable');
    const commit = current.screenWorker.append(data, stateRevision, outputSeq);
    current.reducerCommitQueue = current.reducerCommitQueue.then(() => commit).then(() => {
      const latest = this.sessions.get(current.id);
      if (latest !== current || latest.stateProofAvailable === false) return;
      const flowError = acknowledgeTerminalReducerData(
        ensureTerminalReducerFlowControl(latest),
        latest.process,
        reducerDelivery.bytes,
      );
      if (flowError) {
        this.failSessionScreenState(latest, flowError);
        return;
      }
      this.emit('session-output', {
        sessionId: latest.id,
        data,
        runtimeEpoch: latest.runtimeEpoch,
        outputSeq,
        stateRevision,
      });
      terminalNotifications.forEach(notification => {
        this.emit('session-notification', {
          sessionId: latest.id,
          ...notification,
          runtimeEpoch: latest.runtimeEpoch,
          outputSeq,
        });
      });
      this.emit('session-activity', {
        sessionId: latest.id,
        lastActivityAt: latest.lastActivityAt,
        runtimeEpoch: latest.runtimeEpoch,
      });
    }).catch(error => this.failSessionScreenState(current, error));
  }

  failSessionScreenState(session: LocalSession, error: unknown): void {
    const current = this.sessions.get(session.id);
    if (current !== session || current.stateProofAvailable === false) return;
    current.stateProofAvailable = false;
    const message = error instanceof Error ? error.message : String(error || 'unknown reducer failure');
    this.emit('session-error', {
      sessionId: current.id,
      error: `Terminal state reducer failed: ${message}`,
      fatal: true,
      runtimeEpoch: current.runtimeEpoch,
    });
    try {
      if (!current.exitFinalizing) current.process?.kill();
    } catch {
      // The runtime cannot continue safely without its authoritative reducer.
    }
  }

  async sendInput(
    sessionId: string,
    input: TerminalInput,
    options: RuntimeEpochOptions = {},
  ): Promise<TerminalInputResult> {
    const session = this.sessions.get(sessionId);
    if (!session || !session.process || session.status === 'exited' || session.exitFinalizing === true) {
      throw new Error('Session not available');
    }

    if (options.expectedRuntimeEpoch && options.expectedRuntimeEpoch !== session.runtimeEpoch) {
      return { status: 'input-rejected', reason: 'runtime-epoch-mismatch' };
    }
    const chunks = splitPtyInputChunks(terminalInputToPtyString(input));
    for (let index = 0; index < chunks.length; index += 1) {
      const current = this.sessions.get(sessionId);
      if (current !== session || !current.process || current.status === 'exited' || current.exitFinalizing === true) {
        throw new Error('Session not available');
      }
      current.process.write(chunks[index]);
      if (index + 1 < chunks.length) {
        await new Promise<void>(resolve => setTimeout(resolve, 4));
      }
    }
    session.lastActivityAt = Date.now();
    this.emit('session-activity', {
      sessionId,
      lastActivityAt: session.lastActivityAt,
      runtimeEpoch: session.runtimeEpoch,
    });
    return { sent: true };
  }

  async interruptSession(
    sessionId: string,
    input: TerminalInput = '\x03',
    options: RuntimeEpochOptions = {},
  ): Promise<TerminalInputResult> {
    return this.sendInput(sessionId, input, options);
  }

  async getSessionAttachCheckpoint(sessionId: string): Promise<TerminalAttachCheckpoint | null> {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    const checkpoint = await captureTerminalAttachCheckpoint(session);
    return this.sessions.get(sessionId) === session ? checkpoint : null;
  }

  async resizeSession(
    sessionId: string,
    cols: number,
    rows: number,
  ): Promise<TerminalResizeResult> {
    const session = this.sessions.get(sessionId);
    if (!session || !session.process || !session.process.resize) {
      return { status: 'resize-rejected', reason: 'session-unavailable', resized: false };
    }
    if (session.status === 'exited' || session.exitFinalizing === true) {
      return { status: 'resize-rejected', reason: 'session-unavailable', resized: false };
    }

    if (cols === session.previewCols && rows === session.previewRows) {
      if (this.sessions.get(sessionId) !== session) {
        return { status: 'resize-rejected', reason: 'session-replaced', resized: false };
      }
      return {
        status: 'resize-committed',
        resized: true,
        unchanged: true,
      };
    }

    const resize = session.process.resize;
    try {
      resize.call(session.process, cols, rows);
    } catch (error) {
      if (errorMessage(error).includes('EBADF')) {
        session.status = 'exited';
        session.exitedAt = session.exitedAt || Date.now();
        return { status: 'resize-rejected', reason: 'session-unavailable', resized: false };
      }
      return {
        status: 'resize-rejected',
        reason: 'pty-resize-failed',
        resized: false,
        error: error instanceof Error ? error.message : String(error || 'unknown PTY resize failure'),
      };
    }
    if (this.sessions.get(sessionId) !== session) {
      return { status: 'resize-rejected', reason: 'session-replaced', resized: false };
    }
    session.stateRevision += 1;
    const stateRevision = session.stateRevision;
    const outputSeq = session.outputSeq;
    const runtimeEpoch = session.runtimeEpoch;
    session.previewCols = cols || session.previewCols;
    session.previewRows = rows || session.previewRows;
    if (!session.screenWorker) {
      if (this.sessions.get(sessionId) !== session) {
        return { status: 'resize-rejected', reason: 'session-replaced', resized: false };
      }
      return {
        status: 'resize-committed',
        resized: true,
        unchanged: false,
      };
    }

    const reducerCommit = session.screenWorker.resize(cols, rows, stateRevision);
    const publishedCommit = session.reducerCommitQueue.then(() => reducerCommit).then((screenState) => {
      if (this.sessions.get(sessionId) !== session) {
        throw new Error('Terminal session was replaced during resize');
      }
      if (
        screenState.runtimeEpoch !== runtimeEpoch ||
        screenState.outputSeq !== outputSeq ||
        screenState.stateRevision !== stateRevision
      ) {
        throw new Error('Terminal screen resize returned a non-authoritative state cut');
      }
      session.previewText = screenState.previewText || '';
      session.previewSnapshot = screenState.previewSnapshot || session.previewSnapshot;
      session.renderOutput = typeof screenState.renderOutput === 'string'
        ? screenState.renderOutput
        : session.renderOutput;
      session.previewCols = screenState.cols || cols || session.previewCols;
      session.previewRows = screenState.rows || rows || session.previewRows;
      if (screenState.title && screenState.title !== session.title) {
        session.title = screenState.title;
        this.emit('session-title', {
          sessionId,
          title: session.title,
          runtimeEpoch: session.runtimeEpoch,
        });
      }
      this.emit('session-transition', {
        sessionId,
        kind: 'resize',
        data: '',
        runtimeEpoch: screenState.runtimeEpoch,
        outputSeq: screenState.outputSeq,
        stateRevision: screenState.stateRevision,
        cols: screenState.cols,
        rows: screenState.rows
      });
      return screenState;
    });
    session.reducerCommitQueue = publishedCommit.catch(error => {
      this.failSessionScreenState(session, error);
    });
    try {
      await publishedCommit;
    } catch {
      return { status: 'resize-rejected', reason: 'screen-reducer-failed', resized: false };
    }
    if (this.sessions.get(sessionId) !== session) {
      return { status: 'resize-rejected', reason: 'session-replaced', resized: false };
    }
    return {
      status: 'resize-committed',
      resized: true,
      unchanged: false,
      runtimeEpoch,
      outputSeq,
      stateRevision,
      cols,
      rows,
    };
  }

  async clearBuffer(
    sessionId: string,
    options: RuntimeEpochOptions = {},
  ): Promise<TerminalClearResult> {
    const session = this.sessions.get(sessionId);
    if (!session || session.status === 'exited' || session.exitFinalizing === true) {
      return { cleared: false };
    }
    if (options.expectedRuntimeEpoch && options.expectedRuntimeEpoch !== session.runtimeEpoch) {
      return { cleared: false, reason: 'runtime-epoch-mismatch' };
    }

    session.output = '';
    session.stateRevision += 1;
    const stateRevision = session.stateRevision;
    const outputSeq = session.outputSeq;
    const runtimeEpoch = session.runtimeEpoch;
    session.renderOutput = '';
    session.previewText = '';
    session.previewSnapshot = null;
    session.lastActivityAt = Date.now();

    let exactState = {
      renderOutput: '',
      runtimeEpoch,
      outputSeq,
      stateRevision,
      cols: session.previewCols,
      rows: session.previewRows,
    };
    if (session.screenWorker) {
      const reducerCommit = session.screenWorker.clear(stateRevision, outputSeq);
      const publishedCommit = session.reducerCommitQueue.then(() => reducerCommit).then((screenState) => {
        if (this.sessions.get(sessionId) !== session) {
          throw new Error('Terminal session was replaced during clear');
        }
        if (
          screenState.runtimeEpoch !== runtimeEpoch ||
          screenState.outputSeq !== outputSeq ||
          screenState.stateRevision !== stateRevision
        ) {
          throw new Error('Terminal screen clear returned a non-authoritative state cut');
        }
        session.renderOutput = typeof screenState.renderOutput === 'string' ? screenState.renderOutput : '';
        session.previewText = screenState.previewText || '';
        session.previewSnapshot = screenState.previewSnapshot || null;
        session.previewCols = screenState.cols || session.previewCols;
        session.previewRows = screenState.rows || session.previewRows;
        exactState = screenState;
        if (screenState.title && screenState.title !== session.title) {
          session.title = screenState.title;
          this.emit('session-title', { sessionId, title: session.title, runtimeEpoch: session.runtimeEpoch });
        }
        this.emit('session-transition', {
          sessionId,
          kind: 'clear',
          data: '\x1b[2J\x1b[3J\x1b[H',
          runtimeEpoch: screenState.runtimeEpoch,
          outputSeq: screenState.outputSeq,
          stateRevision: screenState.stateRevision,
          cols: screenState.cols,
          rows: screenState.rows
        });
        return screenState;
      });
      session.reducerCommitQueue = publishedCommit.catch(error => {
        this.failSessionScreenState(session, error);
      });
      try {
        await publishedCommit;
      } catch {
        return { cleared: false };
      }
    }
    if (this.sessions.get(sessionId) !== session) return { cleared: false, reason: 'session-replaced' };
    this.emit('session-preview', {
      sessionId,
      previewText: session.previewText,
      cols: session.previewCols,
      rows: session.previewRows,
      previewSnapshot: session.previewSnapshot,
      title: session.title,
      runtimeEpoch: session.runtimeEpoch,
    });
    this.emit('session-activity', {
      sessionId,
      lastActivityAt: session.lastActivityAt,
      runtimeEpoch: session.runtimeEpoch,
    });
    return {
      cleared: true,
      runtimeEpoch: exactState.runtimeEpoch,
      outputSeq: exactState.outputSeq,
      stateRevision: exactState.stateRevision,
      cols: exactState.cols,
      rows: exactState.rows,
    };
  }

  async killSession(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session || !session.process || session.status === 'exited' || session.exitFinalizing) {
      return;
    }

    session.status = 'stopping';
    session.killRequestedAt = Date.now();
    if (session.processIdentity) {
      const cleanup = await killOwnedProcessGroup(session.processIdentity);
      if (cleanup.identityMismatch || cleanup.identityUnavailable) {
        session.status = 'running';
        throw new Error('Terminal process-group ownership changed; refusing to signal it');
      }
      if (process.platform === 'win32') {
        try {
          killPtyProcess(session.process, 'SIGKILL');
        } catch {
          // ConPTY handles may already have closed after process tree termination.
        }
      }
    } else {
      killPtyProcess(session.process, 'SIGKILL');
    }
  }

  async getSessionState(
    sessionId: string,
    options: TerminalSessionStateReadOptions = {},
  ): Promise<TerminalSessionState | null> {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    const snapshotOutput = session.output;
    const fallbackPreviewText = session.previewText;
    const fallbackPreviewSnapshot = session.previewSnapshot;
    const fallbackPreviewCols = session.previewCols;
    const fallbackPreviewRows = session.previewRows;
    const fallbackTitle = session.title;
    const stateProofAvailable = session.stateProofAvailable !== false;
    const checkpoint = stateProofAvailable
      ? await captureTerminalAttachCheckpoint(session, { scrollback: options.scrollback })
      : null;
    if (this.sessions.get(sessionId) !== session) return null;
    const title = checkpoint ? checkpoint.title : fallbackTitle;
    const previewText = checkpoint ? checkpoint.previewText : (stateProofAvailable ? fallbackPreviewText : '');
    const renderOutput = checkpoint ? checkpoint.renderOutput : (stateProofAvailable ? snapshotOutput : '');
    const output = options.scrollback === undefined ? snapshotOutput : renderOutput;

    return {
      sessionId: session.id,
      status: session.status,
      runtimeEpoch: session.runtimeEpoch,
      output,
      outputSeq: checkpoint?.outputSeq ?? null,
      stateRevision: checkpoint?.stateRevision ?? null,
      stateProofAvailable,
      renderOutput,
      renderedScrollback: checkpoint?.renderedScrollback,
      previewText,
      previewSnapshot: checkpoint ? checkpoint.previewSnapshot : (stateProofAvailable ? fallbackPreviewSnapshot : null),
      previewCols: checkpoint ? checkpoint.cols : fallbackPreviewCols,
      previewRows: checkpoint ? checkpoint.rows : fallbackPreviewRows,
      title,
      lastActivityAt: session.lastActivityAt,
      startedAt: session.startedAt,
      exitedAt: session.exitedAt || null,
      terminalBusy: session.terminalBusy,
      shellCommand: session.shellCommand || '',
      shellLastCommand: session.shellLastCommand || '',
      shellCwd: session.shellCwd || '',
      shellLastEvent: session.shellLastEvent || '',
      shellLastExitCode: session.shellLastExitCode ?? null,
      scrollbackAvailable: checkpoint?.scrollbackAvailable,
      shellCommandStartedAt: session.shellCommandStartedAt ?? null,
      shellLastCommandStartedAt: session.shellLastCommandStartedAt ?? null,
      shellLastCommandFinishedAt: session.shellLastCommandFinishedAt ?? null,
      shellLastCommandDurationMs: session.shellLastCommandDurationMs ?? null,
      terminalStatus: deriveTerminalStatus({
        command: session.command,
        cwd: session.shellCwd || session.cwd,
        status: session.status,
        title,
        previewText,
        terminalBusy: session.terminalBusy,
        shellLastExitCode: session.shellLastExitCode,
        shellLastEvent: session.shellLastEvent,
        shellCommand: session.shellCommand,
        shellLastCommand: session.shellLastCommand,
        shellCommandStartedAt: session.shellCommandStartedAt,
        shellLastCommandStartedAt: session.shellLastCommandStartedAt,
        shellLastCommandFinishedAt: session.shellLastCommandFinishedAt,
        shellLastCommandDurationMs: session.shellLastCommandDurationMs,
      })
    };
  }

  async getSessionPreview(sessionId: string): Promise<string> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      return '';
    }
    const screenState = session.screenWorker
      ? await session.screenWorker.getState({ includeRenderOutput: false }).catch(() => null)
      : null;
    if (this.sessions.get(sessionId) !== session) return '';
    return (screenState && screenState.previewText) || session.previewText;
  }

  consumeRuntimeRotation(): null {
    return null;
  }

  dispose(): Promise<PromiseSettledResult<unknown>[]> {
    const disposals: Promise<unknown>[] = [];
    this.sessions.forEach((session) => {
      try {
        if (session.screenWorker) {
          disposals.push(session.screenWorker.dispose());
        }
        cleanupShellBusyIntegration(session.shellBusyIntegration);
      } catch {
        // best effort
      }
    });
    this.sessions.clear();
    disposals.push(this.screenWorkerPool.dispose());
    return Promise.allSettled(disposals);
  }
}

export {
  LocalSessionEngine,
  createPtyProcess,
  bindTerminalOutput,
  startSessionPty,
  terminalExitCode,
  extractLatestTerminalTitle,
  normalizeShellSessionOptions,
};
export type {
  LocalSession,
  LocalSessionEngineOptions,
  NormalizedShellSessionOptions,
  PtyProcess,
  ShellSessionOptions,
};
