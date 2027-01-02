import { acpPeerPrompt, sameAcpInputContent } from './acp-peer-prompt.cjs';
import { acpPeerReplyText } from './acp-peer-reply.cjs';
import type { AcpPeerMessage } from '../shared/acp-peer-message.js';
import { COMPOSER_ADMISSION_TIMEOUT_MS } from '../shared/chat-capacity.js';
import { normalizeAgentHandoffContext } from '../shared/agent-handoff-context.js';
import type { ComposerSubmissionPhase } from '../shared/composer-submission.js';
import { EventEmitter } from 'events';
import { createHash } from 'node:crypto';
import { mergeNativeSubagentAssociation, nativeSessionId, normalizeNativeSubagentNotification } from './acp-native-subagents.cjs';
import { interruptChatTurn, type ChatTurnState } from '../shared/chat-turn-state.js';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { Readable, Writable } = require('stream');
const { pathToFileURL } = require('url');
const { promisify } = require('util');
const packageJson = require('../package.json');
import { AgyBackgroundTaskControl } from './agy-background-task-control.cjs';
import type { readAgyBackgroundTaskIds } from './agy-conversation-store.cjs';
import { readDshSessionReplayUpdates } from './dsh-session-store.cjs';
import { AcpBackgroundCommands } from './acp-background-commands.cjs';
import { AcpGoalController } from './acp-goal-controller.cjs';
import { acpSessionProviderPolicy, airBackgroundTool } from './acp-session-provider-policy.cjs';
import { AcpCheckpointStore } from './acp-checkpoint-store.cjs';
import {
  AcpSessionState,
  type AcpEntry as TranscriptEntry,
  type AcpSessionSnapshot,
  type SnapshotOptions,
  type TranscriptSliceOptions,
} from './acp-session-state.cjs';
import { AcpClientFileSystem, AcpClientTerminalManager } from './acp/client-services.cjs';
import { isSameOrDescendantPath } from './path-containment.cjs';
import { PACKAGED_CODEX_ACP_ARG } from './acp/packaged-codex-acp.cjs';
import { PACKAGED_CLAUDE_ACP_ARG } from './acp/packaged-claude-acp.cjs';
import { PACKAGED_PI_ACP_ARG } from './acp/packaged-pi-acp.cjs';
import { permissionSecurityWarnings } from './acp/permission-security.cjs';
import { patchBlock, rejectPatch } from './acp/patch-decisions.cjs';
import {
  getProviderAdapter,
  listProviderAdapters,
  normalizeProviderAcpExtensionNotification,
  providerAcpApprovalMode,
  providerConversationForkCapability,
  providerSessionIdentityRollbackArgs,
  providerSupportsSharedAcpRuntime,
  type ProviderAcpChildSessionOrigin,
  type ProviderAcpExtensionEvent,
} from './provider-adapters.cjs';
import { isSafeProviderSessionId } from './provider-session-id.cjs';
import { compareCliVersions, parseCliVersion } from './executable-discovery.cjs';
import { configInstanceFingerprint as fingerprintConfigInstance } from './config-instance.cjs';
import {
  registerConfigProcessGroup,
  unregisterConfigProcessGroup,
} from './config-process-ownership.cjs';
import { readServerProcessIdentity } from './server-process-identity.cjs';
import { terminateWindowsProcessTree, wrapWindowsBatchCommand } from './windows-command.cjs';
import {
  consumeCodexInlineVisualizationStream,
  createCodexInlineVisualizationStreamState,
  stripCodexInternalContextBlocks,
} from './codex-transcript-sanitizer.cjs';
import type { ProviderSessionIdentityResult } from './agent-manager-provider-types.js';

type UnknownRecord = Record<string, unknown>;
type PromptBlock = UnknownRecord & { type?: string; text?: string; path?: string };
type ConfigValue = string | number | boolean | null | string[];

type StartupStage = import('../shared/telemetry.js').TelemetryStartStage;
type SessionIssue = import('../shared/session-resume.js').SessionIssue;
class ActiveSessionError extends Error {}
interface ErrorLike {
  startupStage?: StartupStage;
  startupCode?: string | number;
  message?: string;
  code?: string | number;
  data?: { code?: string | number; details?: string };
  cause?: ErrorLike;
  adapterCleanupError?: ErrorLike;
  runtimeCleanupVerified?: boolean;
}
type AcpSdk = typeof import('@agentclientprotocol/sdk/unstable');
type PermissionResponse = import('@agentclientprotocol/sdk/unstable').RequestPermissionResponse;
type ElicitationResponse = import('@agentclientprotocol/sdk/unstable').CreateElicitationResponse;
type AcpSingleRequestHandler<T = unknown> = (request: UnknownRecord, signal?: AbortSignal) => T | Promise<T>;
type AcpExtensionNotificationHandler = (method: string, params: UnknownRecord, event?: ProviderAcpExtensionEvent | null) => unknown;
interface AcpClientHandlers {
  sessionUpdate: AcpSingleRequestHandler;
  extNotification: AcpExtensionNotificationHandler;
  extRequest: (method: string, params: UnknownRecord) => unknown;
  requestPermission: AcpSingleRequestHandler<PermissionResponse>;
  readTextFile: AcpSingleRequestHandler<import('@agentclientprotocol/sdk/unstable').ReadTextFileResponse>;
  writeTextFile: AcpSingleRequestHandler<import('@agentclientprotocol/sdk/unstable').WriteTextFileResponse>;
  createTerminal: AcpSingleRequestHandler<import('@agentclientprotocol/sdk/unstable').CreateTerminalResponse>;
  terminalOutput: AcpSingleRequestHandler<import('@agentclientprotocol/sdk/unstable').TerminalOutputResponse>;
  waitForTerminalExit: AcpSingleRequestHandler<import('@agentclientprotocol/sdk/unstable').WaitForTerminalExitResponse>;
  killTerminal: AcpSingleRequestHandler<import('@agentclientprotocol/sdk/unstable').KillTerminalResponse>;
  releaseTerminal: AcpSingleRequestHandler<import('@agentclientprotocol/sdk/unstable').ReleaseTerminalResponse>;
  createElicitation: AcpSingleRequestHandler<ElicitationResponse>;
  completeElicitation: AcpSingleRequestHandler;
}
type AcpSingleRequestHandlerName = Exclude<keyof AcpClientHandlers, 'extNotification' | 'extRequest'>;

interface PermissionOption { optionId: string; kind?: string }
interface PermissionRequest extends UnknownRecord { options: PermissionOption[]; sessionId?: string; toolCall?: UnknownRecord }
interface ElicitationRequest extends UnknownRecord { mode?: string; requestedSchema?: UnknownRecord; sessionId?: string }
interface SessionConfigOption extends UnknownRecord {
  id: string;
  type?: string;
  name?: string;
  category?: string;
  currentValue?: ConfigValue;
  options?: Array<{ value?: ConfigValue }>;
}
interface SessionConfigChange { configId: string; value: ConfigValue }
interface AcpCheckpoint extends UnknownRecord {
  version?: number; sessionState?: UnknownRecord; subagentStates?: unknown;
  patchDecisions?: unknown;
  deferredConfigChanges?: unknown;
  deferredModeId?: unknown;
  providerProof?: UnknownRecord & { token?: string; cwd?: string };
  complete?: boolean;
}
interface AcpConnection {
  signal?: AbortSignal;
  closed: Promise<void>;
  close(): void;
  request(method: string, params: UnknownRecord): Promise<unknown>;
  extMethod?(method: string, params: UnknownRecord): Promise<UnknownRecord>;
  initialize(params: UnknownRecord): Promise<InitializeResponse>;
  newSession(params: UnknownRecord): Promise<SessionResponse>;
  loadSession(params: UnknownRecord): Promise<SessionResponse>;
  resumeSession(params: UnknownRecord): Promise<SessionResponse>;
  unstable_forkSession(params: UnknownRecord): Promise<SessionResponse>;
  closeSession(params: UnknownRecord): Promise<unknown>;
  deleteSession(params: UnknownRecord): Promise<unknown>;
  listSessions(params: UnknownRecord): Promise<{
    sessions?: Array<UnknownRecord & { sessionId?: string; cwd?: string; checkpointRevision?: string; _meta?: UnknownRecord }>;
    nextCursor?: string;
  }>;
  prompt(params: UnknownRecord): Promise<UnknownRecord>;
  cancel(params: UnknownRecord): Promise<unknown>;
  authenticate(params: UnknownRecord, signal?: AbortSignal): Promise<unknown>;
  logout(params: UnknownRecord): Promise<unknown>;
  setSessionMode(params: UnknownRecord): Promise<SessionResponse>;
  setSessionConfigOption(params: UnknownRecord): Promise<SessionResponse>;
}
interface InitializeResponse {
  protocolVersion: number;
  agentInfo?: unknown;
  authMethods?: Array<UnknownRecord & { id?: string; type?: string }>;
  _meta?: UnknownRecord & {
    steering?: UnknownRecord & { supported?: boolean };
  };
  agentCapabilities?: UnknownRecord & {
    loadSession?: boolean;
    sessionCapabilities?: UnknownRecord & { fork?: boolean; close?: boolean; resume?: boolean };
    promptCapabilities?: UnknownRecord;
    _meta?: UnknownRecord & { codex?: UnknownRecord & { steer?: UnknownRecord & { method?: string; version?: number } } };
  };
}
interface SessionResponse extends UnknownRecord {
  sessionId?: string;
  modes?: UnknownRecord & { currentModeId?: string };
  configOptions?: SessionConfigOption[];
}
type AcpPromptOutcome = { ok: true; response: UnknownRecord } | { ok: false; error: unknown };

interface AcpTurn {
  startedAt: number;
  managedGoalVersion?: string;
  background?: AcpBackgroundCommands;
  commandIds?: Set<string>;
  id: number;
  phase: string;
  previousState: string;
  completion: Promise<unknown>;
  resolveCompletion?: (result: unknown) => void;
  controlTail: Promise<unknown>;
  terminalResult?: unknown;
  originalSettled?: boolean;
  pendingSteers?: Map<string, { accept: () => UnknownRecord; reject: (error: Error) => void }>;
  concurrentSteers?: Array<{
    content: PromptBlock[];
    clientMessageId: string;
    accepted: boolean;
    failed: boolean;
    settled: boolean;
    preHandoverRejected: boolean;
    echoedBlocks: number;
    accept: () => void;
    reject: (error: unknown) => void;
    result: Promise<AcpPromptOutcome | null>;
  }>;
  [key: string]: unknown;
}
interface SessionMutation { action: string; generation?: number; [key: string]: unknown }
interface SubagentControl {
  sessionId: string; generation: number; phase: string; state?: string; error?: string;
  cancelPromise?: Promise<unknown> | null; [key: string]: unknown;
}
const AUTONOMOUS_WAKE_CANCEL_GRACE_MS = 5_000;
const SCHEDULE_RECONCILE_GRACE_MS = 15_000;
const RECENT_SCHEDULE_WAKE_WINDOW_MS = 15_000;
const MAX_SCHEDULE_RECONCILE_DELAY_MS = 2_147_483_647;
const SCHEDULE_RECONCILE_FALLBACK_INTERVAL_MS = 60_000;
const SCHEDULE_RECONCILE_RETRY_BASE_MS = 5_000;
const MAX_VALID_WAKE_AT_MS = 8_640_000_000_000_000;
const MAX_PENDING_DEFERRED_WAKE_NOTIFICATIONS = 512;
const DEFERRED_WAKE_VERIFY_TIMEOUT_MS = 5_000;
const MAX_INITIAL_HYDRATION_RETRIES = 4;

interface ScheduledTaskState {
  entry: TranscriptEntry;
  createdAt: number;
  wakeAt?: number;
  cronExpression?: string;
  prompt?: string;
  isDaemon?: boolean;
}

interface PendingDeferredWake {
  id: string;
  trigger: string;
  turnCounter: number;
  sessionId: string;
  notifications: Array<{ notification: UnknownRecord; receivedAt: number }>;
  replay: (suppressAutonomousStart: boolean) => void;
  promise: Promise<void>;
  settle: (active: boolean, options?: { overflowed?: boolean; passive?: boolean }) => void;
}

interface AcpBinding {
  agentTasks?: AgyBackgroundTaskControl;
  detachedCommands: Map<string, TranscriptEntry>;
  scheduledTasks: Map<string, ScheduledTaskState>;
  scheduleReconcileTimer: NodeJS.Timeout | null;
  scheduleReconcileFailures: number;
  independentWorkGeneration: number;
  nativeWorkHydration: Promise<void> | null;
  nativeWorkHydrationState: 'unknown' | 'complete' | 'failed';
  lastCancelledAt: number;
  lastCompletedScheduleAt: number;
  pendingDeferredWake: PendingDeferredWake | null;
  pendingSessionSetup?: () => Promise<void>;
  chatTurn: ChatTurnState | null;
  retained?: boolean;
  nativeTurnSequence?: number;
  nativeTurnId?: string;
  agentId: string; provider: string; providerHomeId: string; providerHomePath: string;
  providerHomeIdentity: string; projectPath: string; cwd: string;
  capabilityRuntimeEpoch: string;
  sessionRequestOptions: AcpSessionRequestOptions; env: NodeJS.ProcessEnv; launch: AcpLaunch;
  restartOptions: PrepareAgentOptions; approvalMode: string; ownsProcessGroup: boolean;
  runtime: AcpRuntimeProcess | null;
  child: import('child_process').ChildProcessWithoutNullStreams | null;
  connection: AcpConnection; initializeResponse: InitializeResponse;
  sessionId: string; untrustedSessionId: string; state: string; error: string; stopReason: string;
  modes: SessionResponse['modes'] | null; configOptions: SessionConfigOption[];
  configOverrideWarnings: AcpConfigOverrideWarning[];
  pendingPermissions: Map<string, PermissionRequest>; permissionResolvers: Map<string, (value: PermissionResponse) => void>;
  pendingElicitations: Map<string, ElicitationRequest>; elicitationResolvers: Map<string, (value: ElicitationResponse) => void>;
  activeElicitations: Map<string, ElicitationRequest>; subagentStates: Map<string, AcpSessionState>;
  subagentControls: Map<string, SubagentControl>; nextSubagentGeneration: number;
  ownedSessionKeys: Map<string, string>;
  interactionOrigins: Map<string, string>; activeTurn: AcpTurn | null; nextTurnId: number;
  supportsSteer: boolean; historyReplayActive: boolean; sessionState: AcpSessionState;
  transcriptProjectionRevision: number;
  authTerminal: UnknownRecord; patchDecisions: Map<string, string>;
  patchDecisionInFlight: Map<string, { decision: string; promise: Promise<unknown> }>;
  checkpointProof: unknown; sessionMutation: SessionMutation | null; configMutationTail: Promise<unknown> | null;
  deferredConfigChanges: Map<string, SessionConfigChange>;
  deferredConfigFlush: Promise<void> | null;
  deferredModeGeneration: number;
  deferredModeId: string;
  codexInlineVisualizationStreams: Map<string, ReturnType<typeof createCodexInlineVisualizationStreamState>>;
  preOpenUpdates: Array<{ sessionId: string; notification: UnknownRecord; receivedAt: number }>;
  stderr: string; exited: boolean; retryableReconnect: boolean; updatedAt: string;
}
interface AcpProcessOwner {
  ownsProcessGroup: boolean;
  child: import('child_process').ChildProcessWithoutNullStreams | null;
}
interface AcpRuntimeProcess extends AcpProcessOwner {
  observer?: {
    sessionId: string;
    bytes: number;
    cursor?: string;
    state: AcpSessionState;
    receive?: (notification: UnknownRecord) => void;
    pending?: Promise<unknown>;
    expiry?: NodeJS.Timeout;
  };
  key: string;
  shared: boolean;
  provider: string;
  providerHomePath: string;
  projectPath: string;
  launch: AcpLaunch;
  env: NodeJS.ProcessEnv;
  connection: AcpConnection;
  initializeResponse: InitializeResponse;
  processIdentity: ProcessIdentity | null;
  bindings: Map<string, AcpBinding>;
  handlers: Map<string, AcpClientHandlers>;
  sessionOwners: Map<string, AcpBinding>;
  openingBinding: AcpBinding | null;
  openTail: Promise<unknown>;
  stderr: string;
  exited: boolean;
  stopping: boolean;
}
interface AcpConfigOverrideWarning {
  configId: string;
  message: string;
}
interface AcpLaunch { command: string; args: string[]; cwd?: string; version?: string }
interface AcpSessionRequestOptions extends UnknownRecord {
  cwd: string; additionalDirectories: string[]; mcpServers: UnknownRecord[];
}
interface AcpRuntimeOptions extends PrepareAgentOptions {
  readAgyBackgroundTaskIds?: typeof readAgyBackgroundTaskIds;
  spawn?: typeof spawn; createConnection?: (handlers: UnknownRecord, child: AcpBinding['child'], binding: AcpBinding) => Promise<AcpConnection>;
  resolveLaunch?: typeof resolveAcpLaunch; maxUpdates?: number; initializeTimeoutMs?: number;
  sessionSetupTimeoutMs?: number; requestTimeoutMs?: number; authenticationTimeoutMs?: number; cancelTimeoutMs?: number;
  historyReplayMinWaitMs?: number; historyReplayQuietMs?: number; historyReplayMaxWaitMs?: number;
  deleteProviderSessionIdentity?: typeof deleteProviderSessionIdentity; describeAcpProcessGroup?: typeof describeAcpProcessGroup;
  stopProcessAndWait?: (owner: AcpProcessOwner) => Promise<void>;
  checkpointStore?: Pick<
    AcpCheckpointStore,
    'dispose' | 'flush' | 'load' | 'markDirty' | 'schedule' | 'write'
  >;
  configDir?: string;
  checkpointOptions?: { writeDelayMs?: unknown };
  clientFileSystem?: Pick<AcpClientFileSystem, 'readTextFile' | 'writeTextFile'>;
  clientTerminals?: Pick<
    AcpClientTerminalManager,
    | 'cleanupAgent'
    | 'isLiveOwnedTerminal'
    | 'create'
    | 'display'
    | 'input'
    | 'kill'
    | 'output'
    | 'release'
    | 'resize'
    | 'waitForExit'
  >;
  terminalSpawn?: typeof spawn;
}
interface PrepareAgentOptions extends UnknownRecord {
  allowAcpTelemetry?: boolean;
  clientPromptId?: string;
  peerMessage?: AcpPeerMessage;
  retained?: boolean;
  nativeTurnSequence?: number;
  nativeTurnId?: string;
  agentId?: string; provider?: string; providerHomeId?: string; providerHomePath?: string;
  configDir?: string; projectWorkspace?: string; cwd?: string; sessionId?: string;
  capabilityRuntimeEpoch?: string;
  forkOriginSessionId?: string;
  forkSourceSessionId?: string; forkSourceCheckpoint?: UnknownRecord | null; revisionBase?: number;
  approvalMode?: string; historyMode?: string; model?: string; reasoningEffort?: string;
  serviceTier?: string; identityOnly?: boolean;
  configOverrides?: SessionConfigChange[];
  executable?: string; env?: NodeJS.ProcessEnv; runtimeEnv?: NodeJS.ProcessEnv;
  additionalDirectories?: string[]; mcpServers?: UnknownRecord[]; farmingSystemPrompt?: string;
  requireLoad?: boolean; expectedRevision?: number; retainForCleanup?: boolean;
  onProcessStarted?: (identity: ProcessIdentity) => Promise<void> | void;
  onForkSessionCreated?: (sessionId: string) => Promise<void> | void;
  refreshMcpServersForRuntime?: (
    mcpServers: UnknownRecord[],
  ) => Promise<{ capabilityRuntimeEpoch: string; mcpServers: UnknownRecord[] }>
    | { capabilityRuntimeEpoch: string; mcpServers: UnknownRecord[] };
  onTurnAdmitted?: (admission?: { previousState: string }) => Promise<void> | void;
  onTurnSettled?: (settlement: { stopReason: string }) => Promise<void> | void;
  beforePromptDispatch?: () => void;
  onGoalCommandReply?: (reply: string) => void;
  expectedTurnId?: string;
  onSubmitted?: (submission?: { steered: boolean }) => Promise<void> | void; delivery?: string;
}
interface ProcessIdentity {
  pid: number;
  processGroupId: number;
  startedAt: string;
  configInstanceFingerprint?: string;
}
interface ProviderAdapterLike { id: string; acp?: { version: string } }
interface PersistedProcessIdentity {
  pid?: number;
  processGroupId?: number;
  startedAt?: string;
  configInstanceFingerprint?: string;
}
interface ProviderSessionIdentity extends UnknownRecord {
  provider?: string; executable?: string; env?: NodeJS.ProcessEnv; cwd?: string;
  sessionId?: string; producerStopped?: boolean;
}
interface JsonSchemaProperty extends UnknownRecord {
  type?: string; minLength?: number; maxLength?: number; pattern?: string;
  minimum?: number; maximum?: number; minItems?: number; maxItems?: number;
  enum?: unknown[]; oneOf?: Array<{ const?: unknown }>;
  items?: { enum?: unknown[]; anyOf?: Array<{ const?: unknown }> };
}

function asErrorLike(error: unknown): ErrorLike {
  return error && typeof error === 'object' ? error as ErrorLike : {};
}

const ADAPTER_VERSIONS = Object.freeze(Object.fromEntries(
  listProviderAdapters()
    .filter(adapter => adapter.acp)
    .map(adapter => [adapter.id, adapter.acp!.version]),
));

const DEFAULT_INITIALIZE_TIMEOUT_MS = 15_000;
const DEFAULT_SESSION_SETUP_TIMEOUT_MS = 120_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_CANCEL_TIMEOUT_MS = 15_000;
const DEFAULT_HISTORY_REPLAY_MIN_WAIT_MS = 350;
const DEFAULT_HISTORY_REPLAY_QUIET_MS = 150;
const DEFAULT_HISTORY_REPLAY_MAX_WAIT_MS = 5_000;
const IDENTITY_ADAPTER_GRACEFUL_EXIT_MS = 3_000;
const IDENTITY_ADAPTER_TERMINATE_MS = 1_000;
const IDENTITY_ADAPTER_KILL_MS = 1_000;
const CODEX_SET_SESSION_MODEL_METHOD = 'session/set_model';
const CODEX_STEER_METHOD = '_codex/session/steer';
const SESSION_STEERING_METHOD = '_session/steering';
const CODEX_ACP_PACKAGE = '@agentclientprotocol/codex-acp';
const CODEX_ACP_VERSION = '2.18.0';
const CLAUDE_ACP_PACKAGE = '@agentclientprotocol/claude-agent-acp';
const CLAUDE_ACP_VERSION = '0.119.2';
const PI_ACP_PACKAGE = 'pi-acp';
const PI_ACP_VERSION = '0.0.36';
const CODEX_ACP_VENDOR_ENTRY = path.join(
  __dirname,
  '..',
  'dist',
  'acp',
  `codex-acp-${CODEX_ACP_VERSION}.mjs`,
);
const CLAUDE_ACP_VENDOR_ENTRY = path.join(
  __dirname,
  '..',
  'dist',
  'acp',
  `claude-agent-acp-${CLAUDE_ACP_VERSION}.mjs`,
);
const PI_ACP_VENDOR_ENTRY = path.join(
  __dirname,
  '..',
  'dist',
  'acp',
  `pi-acp-${PI_ACP_VERSION}.mjs`,
);
const execFileAsync = promisify(execFile);

function normalizeSessionConfigChanges(value: unknown): SessionConfigChange[] {
  const changes = new Map<string, SessionConfigChange>();
  for (const item of Array.isArray(value) ? value.slice(0, 64) : []) {
    if (!item || typeof item !== 'object' || typeof item.configId !== 'string') continue;
    const configId = item.configId;
    if (!configId.trim() || configId.length > 256) continue;
    const configValue = item.value;
    if (
      configValue !== null
      && !['string', 'number', 'boolean'].includes(typeof configValue)
      && !(Array.isArray(configValue) && configValue.every(entry => typeof entry === 'string'))
    ) continue;
    changes.set(configId, {
      configId,
      value: Array.isArray(configValue) ? [...configValue] : configValue as ConfigValue,
    });
  }
  return [...changes.values()];
}

const REASONING_VALUE_RANK: Record<string, number> = {
  none: 0,
  off: 0,
  minimal: 1,
  low: 2,
  medium: 3,
  med: 3,
  default: 3,
  high: 4,
  xhigh: 5,
  extra: 5,
  max: 6,
  ultra: 7,
};

function isReasoningConfigOption(configId: string, option?: SessionConfigOption) {
  return /(reasoning|thought)/i.test(`${configId} ${option?.name || ''} ${option?.category || ''}`);
}

function nearestReasoningValue(desired: string, allowed: string[]): string {
  if (allowed.includes(desired)) return desired;
  const desiredRank = REASONING_VALUE_RANK[desired.trim().toLowerCase()];
  if (desiredRank === undefined) return desired;
  let bestValue: string | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  let bestRank = Number.POSITIVE_INFINITY;
  for (const candidate of allowed) {
    const rank = REASONING_VALUE_RANK[candidate.trim().toLowerCase()];
    if (rank === undefined) continue;
    const distance = Math.abs(rank - desiredRank);
    if (distance < bestDistance || (distance === bestDistance && rank < bestRank)) {
      bestDistance = distance;
      bestRank = rank;
      bestValue = candidate;
    }
  }
  return bestValue ?? desired;
}

function sessionConfigSelectValues(option: SessionConfigOption): string[] {
  if (option.type !== 'select') return [];
  return (Array.isArray(option.options) ? option.options : []).flatMap(entry => {
    const groupOptions = entry && typeof entry === 'object' && Array.isArray((entry as UnknownRecord).options)
      ? (entry as UnknownRecord).options as unknown[]
      : null;
    const candidates = groupOptions || [entry];
    return candidates.flatMap(candidate => (
      candidate && typeof candidate === 'object' && typeof (candidate as UnknownRecord).value === 'string'
        ? [String((candidate as UnknownRecord).value)]
        : []
    ));
  });
}

function sameSessionConfigChanges(left: SessionConfigChange[], right: SessionConfigChange[]) {
  return JSON.stringify(normalizeSessionConfigChanges(left)) === JSON.stringify(normalizeSessionConfigChanges(right));
}

let sdkPromise: Promise<AcpSdk> | undefined;
function loadAcpSdk() {
  if (!sdkPromise) sdkPromise = import('@agentclientprotocol/sdk/unstable');
  return sdkPromise!;
}

function adapterEntry(packageName: string) {
  // Preparation and package acceptance own byte-integrity verification.
  // Launch only selects a prepared, pinned adapter; never an unprepared SDK copy.
  const entry = packageName === CODEX_ACP_PACKAGE ? CODEX_ACP_VENDOR_ENTRY
    : packageName === CLAUDE_ACP_PACKAGE ? CLAUDE_ACP_VENDOR_ENTRY
      : packageName === PI_ACP_PACKAGE ? PI_ACP_VENDOR_ENTRY : '';
  if (!entry || !fs.existsSync(entry) || !fs.lstatSync(entry).isFile()) {
    throw new Error(`Prepared ACP adapter ${packageName} is unavailable. Reinstall Farming or run npm run prepare:acp-vendor.`);
  }
  return entry;
}

function nodeAdapterLaunch(entry: string, env: NodeJS.ProcessEnv = process.env, packagedArg: string = '') {
  const runtimeEnv = env && typeof env === 'object' ? env : process.env;
  if ((process as NodeJS.Process & { pkg?: unknown }).pkg && packagedArg) {
    return { command: process.execPath, args: [packagedArg] };
  }
  const nodeBin = runtimeEnv.FARMING_NODE_BIN || process.execPath;
  const ldPath = runtimeEnv.FARMING_NODE_LD || '';
  const libraryPath = runtimeEnv.FARMING_NODE_LIBRARY_PATH || '';
  if (ldPath && libraryPath) {
    return {
      command: ldPath,
      args: ['--library-path', libraryPath, nodeBin, entry],
    };
  }
  return { command: nodeBin, args: [entry] };
}

function resolveAcpLaunch(provider: string, options: PrepareAgentOptions = {}) {
  const adapter = getProviderAdapter(provider);
  if (!adapter?.acp) throw new Error(`Unsupported ACP provider: ${provider}`);
  if (adapter.acp.launch) {
    return { ...adapter.acp.launch(options), version: adapter.acp.version };
  }
  if (adapter.acp.packageName) {
    const launch = nodeAdapterLaunch(
      adapterEntry(adapter.acp.packageName),
      options.runtimeEnv || process.env,
      adapter.acp.packageName === CODEX_ACP_PACKAGE
        ? PACKAGED_CODEX_ACP_ARG
        : adapter.acp.packageName === CLAUDE_ACP_PACKAGE
          ? PACKAGED_CLAUDE_ACP_ARG
          : adapter.acp.packageName === PI_ACP_PACKAGE
            ? PACKAGED_PI_ACP_ARG
            : '',
    );
    return {
      ...launch,
      args: [...launch.args, ...(adapter.acp.launchArgs?.(options) || [])],
      version: adapter.acp.version,
    };
  }
  throw new Error(`Unsupported ACP provider: ${provider}`);
}

function codexAcpEnvironment(options: PrepareAgentOptions = {}) {
  const adapter = getProviderAdapter('codex');
  if (!adapter?.prepareAcpEnvironment) {
    throw new Error('Codex ACP environment adapter is unavailable');
  }
  return adapter.prepareAcpEnvironment(options);
}

function selectedPermission(option: PermissionOption): PermissionResponse {
  return { outcome: { outcome: 'selected', optionId: option.optionId } };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function acpErrorMessage(error: unknown) {
  const failure = asErrorLike(error);
  const message = failure.message || String(error || 'ACP request failed');
  const details = failure.data?.details;
  return typeof details === 'string' && details && details !== message
    ? `${message}: ${details}`
    : message;
}

function acpErrorKind(error: unknown) {
  const failure = asErrorLike(error);
  const message = acpErrorMessage(error).toLowerCase();
  const code = String(failure.code || failure.data?.code || '').toLowerCase();
  const text = `${code} ${message}`;
  // Exhausted allowances require an account/reset action, not short rate-limit retries.
  if (/\busage[_ -]limit[_ -](?:reached|exceeded)\b|\b(?:hit|reached|exceeded) (?:your |the )?usage limit\b|\b(?:weekly|daily|monthly) (?:usage )?limit (?:reached|exceeded)\b/.test(text)) return 'usage-limit';
  if (/\b(401|unauthorized|authentication|authenticate|login|sign[ -]?in|invalid api key)\b/.test(text)) return 'authentication';
  if (/\b(402|payment|billing|credit|insufficient quota)\b/.test(text)) return 'payment';
  if (/context (?:window|length|limit)|too many tokens|max(?:imum)? tokens/.test(text)) return 'context';
  if (/\b(model_not_found|unknown model|model unavailable|unsupported model)\b/.test(text)) return 'model';
  if (/\b(429|rate[ -]?limit|too many requests)\b/.test(text)) return 'rate-limit';
  if (/\b(econn|enet|ehost|socket|network|connection|timed? out|timeout|dns)\b|stream disconnected/.test(text)) return 'network';
  if (/\b(protocol|json-rpc|parse error|invalid request|method not found)\b/.test(text)) return 'protocol';
  return 'unknown';
}

function isStructuredReconnectableFailure(binding: AcpBinding, error: unknown) {
  if (binding.connection?.signal?.aborted === true) return true;
  const failure = asErrorLike(error);
  const code = String(failure.code || failure.data?.code || '').toUpperCase();
  return new Set([
    'ACP_TRANSPORT_CLOSED',
    'ECONNABORTED',
    'ECONNRESET',
    'EPIPE',
    'ERR_STREAM_PREMATURE_CLOSE',
  ]).has(code);
}

function autoPermissionResponse(request: UnknownRecord, approvalMode: string): PermissionResponse | null {
  const options = Array.isArray(request?.options) ? request.options : [];
  if (approvalMode === 'full' || approvalMode === 'bypassPermissions') {
    const option = options.find(item => item.kind === 'allow_always')
      || options.find(item => item.kind === 'allow_once');
    return option ? selectedPermission(option) : { outcome: { outcome: 'cancelled' } };
  }
  if (approvalMode === 'ask') {
    const option = options.find(item => item.kind === 'reject_once')
      || options.find(item => item.kind === 'reject_always');
    return option ? selectedPermission(option) : { outcome: { outcome: 'cancelled' } };
  }
  return null;
}

function recordValue(value: unknown): UnknownRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : {};
}

function validateElicitationContent(request: UnknownRecord, content: unknown) {
  if (request?.mode !== 'form') return undefined;
  const value = content && typeof content === 'object' && !Array.isArray(content) ? content : {};
  const schema: UnknownRecord = request.requestedSchema && typeof request.requestedSchema === 'object'
    ? request.requestedSchema as UnknownRecord
    : {};
  const properties: Record<string, JsonSchemaProperty> = schema.properties && typeof schema.properties === 'object'
    ? schema.properties as Record<string, JsonSchemaProperty>
    : {};
  for (const name of Array.isArray(schema.required) ? schema.required : []) {
    if (!Object.prototype.hasOwnProperty.call(value, name)) throw new Error(`ACP input is required: ${name}`);
  }
  for (const [name, fieldValue] of Object.entries(value)) {
    const property = properties[name];
    if (!property || typeof property !== 'object') throw new Error(`Unknown ACP input field: ${name}`);
    if (property.type === 'string' && typeof fieldValue !== 'string') throw new Error(`ACP input must be text: ${name}`);
    if (property.type === 'number' && (typeof fieldValue !== 'number' || !Number.isFinite(fieldValue))) {
      throw new Error(`ACP input must be a number: ${name}`);
    }
    if (property.type === 'integer' && !Number.isInteger(fieldValue)) throw new Error(`ACP input must be an integer: ${name}`);
    if (property.type === 'boolean' && typeof fieldValue !== 'boolean') throw new Error(`ACP input must be true or false: ${name}`);
    if (property.type === 'array' && (!Array.isArray(fieldValue) || fieldValue.some(item => typeof item !== 'string'))) {
      throw new Error(`ACP input must be a text selection: ${name}`);
    }
    if (typeof fieldValue === 'string') {
      if (typeof property.minLength === 'number' && Number.isFinite(property.minLength) && fieldValue.length < property.minLength) throw new Error(`ACP input is too short: ${name}`);
      if (typeof property.maxLength === 'number' && Number.isFinite(property.maxLength) && fieldValue.length > property.maxLength) throw new Error(`ACP input is too long: ${name}`);
      if (typeof property.pattern === 'string') {
        let pattern;
        try {
          pattern = new RegExp(property.pattern);
        } catch {
          throw new Error(`ACP input schema has an invalid pattern: ${name}`);
        }
        if (!pattern.test(fieldValue)) throw new Error(`ACP input has an invalid format: ${name}`);
      }
      const allowed = Array.isArray(property.enum)
        ? property.enum
        : Array.isArray(property.oneOf)
          ? property.oneOf.map(option => option?.const)
          : null;
      if (allowed && !allowed.includes(fieldValue)) throw new Error(`ACP input is not an allowed choice: ${name}`);
    }
    if (typeof fieldValue === 'number') {
      if (typeof property.minimum === 'number' && Number.isFinite(property.minimum) && fieldValue < property.minimum) throw new Error(`ACP input is below the minimum: ${name}`);
      if (typeof property.maximum === 'number' && Number.isFinite(property.maximum) && fieldValue > property.maximum) throw new Error(`ACP input is above the maximum: ${name}`);
    }
    if (Array.isArray(fieldValue)) {
      if (typeof property.minItems === 'number' && Number.isFinite(property.minItems) && fieldValue.length < property.minItems) throw new Error(`ACP input needs more selections: ${name}`);
      if (typeof property.maxItems === 'number' && Number.isFinite(property.maxItems) && fieldValue.length > property.maxItems) throw new Error(`ACP input has too many selections: ${name}`);
      const allowedItems = Array.isArray(property.items?.enum)
        ? property.items.enum
        : Array.isArray(property.items?.anyOf)
          ? property.items.anyOf.map(option => option?.const)
          : null;
      if (allowedItems && fieldValue.some(item => !allowedItems.includes(item))) {
        throw new Error(`ACP input contains an unknown selection: ${name}`);
      }
    }
  }
  return JSON.parse(JSON.stringify(value));
}

function questionFields(request: ElicitationRequest, content?: unknown) {
  const properties = recordValue(request.requestedSchema?.properties);
  const answers = recordValue(content);
  return Object.entries(properties).map(([name, definition]) => {
    const property = recordValue(definition);
    const choices = property.oneOf ?? recordValue(property.items).anyOf;
    const label = typeof property.title === 'string' && property.title ? property.title : name;
    const value = answers[name];
    const display = (item: unknown) => {
      const choice = Array.isArray(choices) && choices.find(option => option?.const === item);
      return typeof choice?.title === 'string' ? choice.title : String(item);
    };
    return { label, ...(Object.hasOwn(answers, name)
      ? { answer: Array.isArray(value) ? value.map(display).join('\n') : display(value) } : {}) };
  });
}

function interactiveRuntimeState(binding: AcpBinding, fallback: string = '') {
  if (binding.pendingPermissions.size > 0) return 'waiting-for-permission';
  if (binding.activeTurn?.phase === 'running') return 'working';
  if (binding.activeTurn?.phase === 'cancelling') return 'interrupting';
  if (binding.pendingElicitations.size > 0) return 'waiting-for-input';
  if (['connecting', 'idle', 'error'].includes(String(fallback || ''))) return fallback;
  return binding.sessionId ? 'idle' : 'connecting';
}

function clone<T>(value: T): T {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

const ACP_SESSION_ENV_KEYS = [
  'FARMING_AGENT_ID',
  'FARMING_AGENT_RUNTIME',
  'FARMING_COMMUNICATION_TOKEN',
  'FARMING_PROGRESS_EPOCH',
  'FARMING_CAPABILITIES_COMMAND',
  'FARMING_CLI_BIN_DIR',
  'FARMING_CONFIG_DIR',
  'FARMING_CONTROL_URL',
  'FARMING_DISABLE_AUTH',
  'FARMING_IS_MAIN_AGENT',
  'FARMING_MAIN_WORKSPACE',
  'FARMING_PARENT_AGENT_ID',
  'FARMING_PROJECT_WORKSPACE',
  'FARMING_SKILLS_COMMAND',
  'FARMING_SKILLS_FILE',
  'FARMING_STARTUP_PROMPT_FILE',
  'FARMING_TOKEN_FILE',
] as const;

const ACP_SHARED_PROCESS_EXCLUDED_ENV_KEYS = [
  'FARMING_AGENT_ID',
  'FARMING_AGENT_RUNTIME',
  'FARMING_COMMUNICATION_TOKEN',
  'FARMING_PROGRESS_EPOCH',
  'FARMING_AGENT_TITLE_TOKEN',
  'FARMING_BROWSER_TOKEN',
  'FARMING_CAPABILITY_RUNTIME_EPOCH',
  'FARMING_COMPUTER_TOKEN',
  'FARMING_IS_MAIN_AGENT',
  'FARMING_MAIN_WORKSPACE',
  'FARMING_PARENT_AGENT_ID',
  'FARMING_PROJECT_WORKSPACE',
  'FARMING_SKILLS_FILE',
] as const;

function acpSessionEnvironment(env: NodeJS.ProcessEnv = {}) {
  return Object.fromEntries(ACP_SESSION_ENV_KEYS.flatMap(key => (
    typeof env[key] === 'string' ? [[key, String(env[key])]] : []
  )));
}

function canonicalAcpHomePath(provider: string, options: PrepareAgentOptions, env: NodeJS.ProcessEnv) {
  const adapter = getProviderAdapter(provider);
  const configured = String(
    options.providerHomePath
    || (adapter?.homeEnvKey ? env[adapter.homeEnvKey] : '')
    || '',
  ).trim();
  if (!configured) return '';
  const resolved = path.resolve(configured);
  let canonical = resolved;
  try {
    canonical = fs.realpathSync.native(resolved);
  } catch {
    // The binding must enter connecting synchronously. Its owned startup path
    // creates and canonicalizes a missing Home before acquiring a process.
  }
  return process.platform === 'win32' ? canonical.toLowerCase() : canonical;
}

async function prepareAcpHomePath(provider: string, configured: string) {
  if (!configured) return '';
  try {
    await fs.promises.mkdir(configured, { recursive: true, mode: 0o700 });
    const canonical = await fs.promises.realpath(configured);
    return process.platform === 'win32' ? canonical.toLowerCase() : canonical;
  } catch (caught) {
    throw new Error(
      `Failed to prepare ${provider} Agent Home ${configured}: ${caught instanceof Error ? caught.message : caught}`,
      { cause: caught },
    );
  }
}

async function canonicalAcpProjectPath(options: PrepareAgentOptions, cwd: string) {
  const configured = String(options.projectWorkspace || cwd || '').trim();
  const resolved = path.resolve(configured || process.cwd());
  let canonical = resolved;
  try {
    canonical = await fs.promises.realpath(resolved);
  } catch {
    // The owning Project workspace is validated by Agent Manager. Preserve a
    // stable resolved identity for direct runtime callers and recovery races.
  }
  return process.platform === 'win32' ? canonical.toLowerCase() : canonical;
}

function sharedAcpProcessEnvironment(
  provider: string,
  options: PrepareAgentOptions,
) {
  const env = { ...(options.env || process.env) };
  for (const key of ACP_SHARED_PROCESS_EXCLUDED_ENV_KEYS) delete env[key];
  delete env.INITIAL_AGENT_MODE;
  const prepare = getProviderAdapter(provider)?.prepareAcpEnvironment;
  return prepare
    ? prepare({
        env,
        executable: options.executable,
        farmingSystemPrompt: options.farmingSystemPrompt,
      })
    : env;
}

function providerAcpConfigPolicy(provider: string) {
  return getProviderAdapter(provider)?.acp.config;
}

function providerAcpHistoryReplayPolicy(provider: string) {
  return getProviderAdapter(provider)?.acp.historyReplay;
}

function acpSessionRequestOptions(options: PrepareAgentOptions = {}, cwd: string = process.cwd()): AcpSessionRequestOptions {
  const root = path.resolve(cwd || process.cwd());
  const additionalDirectories = Array.isArray(options.additionalDirectories)
    ? [...new Set(options.additionalDirectories
      .filter((directory: string) => typeof directory === 'string' && directory.trim())
      .map((directory: string) => path.resolve(root, directory)))]
    : [];
  const mcpServers = Array.isArray(options.mcpServers)
    ? clone(options.mcpServers.filter((server: UnknownRecord) => server && typeof server === 'object' && !Array.isArray(server)))
    : [];
  const result: AcpSessionRequestOptions & { _meta?: UnknownRecord } = { cwd: root, additionalDirectories, mcpServers };
  const sessionEnv = acpSessionEnvironment(options.env);
  if (Object.keys(sessionEnv).length > 0) {
    result._meta = { farming: { env: sessionEnv } };
  }
  const farmingSystemPrompt = typeof options.farmingSystemPrompt === 'string'
    ? options.farmingSystemPrompt.trim()
    : '';
  const providerMetadata = getProviderAdapter(options.provider)?.acp.sessionMetadata?.({
    farmingSystemPrompt,
    sessionEnv,
  });
  if (providerMetadata && Object.keys(providerMetadata).length > 0) {
    result._meta = {
      ...(result._meta || {}),
      ...providerMetadata,
    };
  }
  return result;
}

function supportsConversationFork(binding: AcpBinding): boolean {
  const caps = binding.initializeResponse?.agentCapabilities;
  return Boolean(caps?.loadSession && caps.sessionCapabilities?.fork
    && (caps.sessionCapabilities.close || providerConversationForkCapability(binding.provider, 'acp').strategy !== 'target-process'));
}

function supportsBinaryPromptResources(binding: AcpBinding): boolean {
  const minimum = getProviderAdapter(binding.provider)?.acp.binaryPromptResourcesSince;
  const version = parseCliVersion(recordValue(binding.initializeResponse?.agentInfo).version);
  return Boolean(minimum && version && compareCliVersions(version, minimum) >= 0
    && binding.initializeResponse?.agentCapabilities?.promptCapabilities?.embeddedContext === true);
}

function promptContentForCapabilities(content: unknown, binding: AcpBinding) {
  const capabilities = binding.initializeResponse?.agentCapabilities;
  const promptCapabilities = capabilities?.promptCapabilities || {};
  return (Array.isArray(content) ? content : []).flatMap((block: PromptBlock) => {
    if (!block || typeof block !== 'object') return [];
    if (block.type === 'resource' && typeof recordValue(block.resource).blob === 'string'
      && getProviderAdapter(binding.provider)?.acp.binaryPromptResourcesSince && !supportsBinaryPromptResources(binding)) {
      throw new Error('This ACP runtime does not support binary prompt resources.');
    }
    if (!block.type || !['image', 'audio'].includes(block.type)) return [clone(block)];
    if (promptCapabilities[block.type] === true) return [clone(block)];

    const label = block.type === 'audio' ? 'audio' : 'image';
    const attachmentPath = typeof block.path === 'string' && block.path.trim()
      ? path.resolve(block.path)
      : '';
    const name = attachmentPath ? path.basename(attachmentPath) : `attached ${label}`;
    const detail = attachmentPath
      ? `${label.charAt(0).toUpperCase()}${label.slice(1)} path: ${attachmentPath}`
      : `[The ACP Agent does not accept native ${label} content]`;
    return [{ type: 'text', text: `Attached ${label}: ${name}\n\n${detail}` }];
  });
}

const MAX_CODEX_INLINE_VISUALIZATION_BYTES = 2 * 1024 * 1024;
const trustedInlineVisualizationNotifications = new WeakSet<object>();

function codexVisualizationThreadDirectory(binding: Pick<AcpBinding, 'env' | 'sessionId' | 'sessionRequestOptions'>, sessionId: string) {
  const codexHome = path.resolve(String(binding.env?.CODEX_HOME || path.join(os.homedir(), '.codex')));
  const visualizationsDirectory = path.join(codexHome, 'visualizations');
  const threadId = String(sessionId || binding.sessionId || '');
  const uuid = threadId.match(/^([0-9a-f]{8})-([0-9a-f]{4})-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  if (!uuid) return { threadDirectory: '', visualizationsDirectory };
  const grantedThreadDirectories = (binding.sessionRequestOptions?.additionalDirectories || [])
    .map(directory => path.resolve(String(directory || '')))
    .filter(directory => {
      const relative = path.relative(visualizationsDirectory, directory);
      const parts = relative.split(path.sep);
      return isSameOrDescendantPath(visualizationsDirectory, directory)
        && parts.length === 4 && parts[3] === threadId;
    });
  if (grantedThreadDirectories.length === 1) {
    return { threadDirectory: grantedThreadDirectories[0], visualizationsDirectory };
  }
  const timestamp = Number.parseInt(`${uuid[1]}${uuid[2]}`, 16);
  const createdAt = new Date(timestamp);
  if (!Number.isFinite(createdAt.getTime())) return { threadDirectory: '', visualizationsDirectory };
  const year = String(createdAt.getUTCFullYear()).padStart(4, '0');
  const month = String(createdAt.getUTCMonth() + 1).padStart(2, '0');
  const day = String(createdAt.getUTCDate()).padStart(2, '0');
  return {
    threadDirectory: path.join(visualizationsDirectory, year, month, day, threadId),
    visualizationsDirectory,
  };
}

async function resolveCodexInlineVisualization(binding: AcpBinding, sessionId: string, requestedFile: string) {
  const requested = String(requestedFile || '').trim();
  const file = path.basename(requested);
  if (
    !requested
    || !file
    || (!path.isAbsolute(requested) && requested !== file)
    || !/\.html?$/i.test(file)
  ) return '';
  const { threadDirectory } = codexVisualizationThreadDirectory(binding, sessionId);
  if (!path.isAbsolute(requested) && !threadDirectory) return '';
  try {
    const requestedPath = path.isAbsolute(requested) ? path.resolve(requested) : path.join(threadDirectory, file);
    const candidate = await fs.promises.realpath(requestedPath);
    if (!(await fs.promises.stat(candidate)).isFile()) return '';
    const handle = await fs.promises.open(candidate, 'r');
    try {
      const metadata = await handle.stat();
      if (!metadata.isFile() || metadata.size > MAX_CODEX_INLINE_VISUALIZATION_BYTES) return '';
      const source = Buffer.alloc(MAX_CODEX_INLINE_VISUALIZATION_BYTES + 1);
      let length = 0;
      while (length < source.length) {
        const { bytesRead } = await handle.read(source, length, source.length - length, null);
        if (!bytesRead) break;
        length += bytesRead;
      }
      if (length > MAX_CODEX_INLINE_VISUALIZATION_BYTES) return '';
      new TextDecoder('utf-8', { fatal: true }).decode(source.subarray(0, length));
    } finally {
      await handle.close();
    }
    return candidate;
  } catch {
    return '';
  }
}

async function normalizeCodexHostMessageUpdate(binding: AcpBinding, notification: UnknownRecord) {
  const update = notification.update as UnknownRecord | undefined;
  const content = update?.content as UnknownRecord | undefined;
  if (update?.sessionUpdate !== 'agent_message_chunk' || content?.type !== 'text') {
    return [notification];
  }
  const messageId = String(update.messageId || '');
  const streamKey = `${String(notification.sessionId || binding.sessionId)}\0${messageId}`;
  const streaming = binding.codexInlineVisualizationStreams instanceof Map && Boolean(messageId);
  const stream = streaming
    ? binding.codexInlineVisualizationStreams.get(streamKey) || createCodexInlineVisualizationStreamState()
    : createCodexInlineVisualizationStreamState();
  if (streaming) binding.codexInlineVisualizationStreams.set(streamKey, stream);
  const consumed = consumeCodexInlineVisualizationStream(stream, content.text, !streaming);
  const directives = consumed.directives;
  const normalized: UnknownRecord[] = [];
  const visibleText = streaming ? consumed.text : stripCodexInternalContextBlocks(consumed.text);
  if (visibleText) {
    normalized.push({ ...notification, update: { ...update, content: { ...content, text: visibleText } } });
  }
  for (const directive of directives.slice(0, 8)) {
    const resolved = await resolveCodexInlineVisualization(binding, String(notification.sessionId || ''), directive.file);
    const displayFile = path.basename(directive.file);
    const normalizedNotification = {
      ...notification,
      update: {
        ...update,
        content: {
          type: 'resource_link',
          name: directive.title || displayFile,
          uri: resolved ? pathToFileURL(resolved).toString() : `farming-unavailable:${displayFile}`,
          mimeType: 'text/html',
          _meta: {
            codex: { kind: 'inline-visualization', available: Boolean(resolved) },
            farming: { presentation: 'inline-visualization', source: 'codex-host-directive', version: 1, mode: directive.mode, resourceRoot: directive.resourceRoot, requestedPath: path.isAbsolute(directive.file) ? directive.file : path.join(codexVisualizationThreadDirectory(binding, String(notification.sessionId || '')).threadDirectory, directive.file) },
          },
        },
      },
    };
    trustedInlineVisualizationNotifications.add(normalizedNotification);
    normalized.push(normalizedNotification);
  }
  return normalized;
}

function normalizeReservedPresentationMetadata(notification: UnknownRecord) {
  const update = notification.update as UnknownRecord | undefined;
  const content = update?.content as UnknownRecord | undefined;
  const contentMeta = content?._meta as UnknownRecord | undefined;
  const trusted = trustedInlineVisualizationNotifications.has(notification);
  if (!content || (!trusted && !contentMeta?.farming)) return notification;
  const nextMeta = { ...(contentMeta || {}) };
  delete nextMeta.farming;
  if (trusted) {
    const presentation = contentMeta?.farming as UnknownRecord | undefined;
    nextMeta.farming = {
      presentation: 'inline-visualization',
      source: 'codex-host-directive',
      version: 1,
      ...(presentation?.mode ? { mode: presentation.mode } : {}),
      ...(presentation?.resourceRoot ? { resourceRoot: presentation.resourceRoot } : {}),
      ...(presentation?.requestedPath ? { requestedPath: presentation.requestedPath } : {}),
    };
  }
  const nextContent = { ...content };
  delete nextContent._meta;
  if (Object.keys(nextMeta).length > 0) nextContent._meta = nextMeta;
  return {
    ...notification,
    update: {
      ...update,
      content: nextContent,
    },
  };
}

function restoreMissingHistoryMedia(replayedState: AcpSessionState, checkpointState: AcpSessionState) {
  const userEntries = (state: AcpSessionState) => state.entries.filter(entry => (
    entry?.type === 'message' && entry.role === 'user'
  ));
  const entryText = (entry: UnknownRecord) => (Array.isArray(entry.content) ? entry.content : [])
    .filter((block: UnknownRecord) => block?.type === 'text')
    .map((block: UnknownRecord) => String(block.text || ''))
    .join('');
  const replayedUsers = userEntries(replayedState);
  const checkpointUsers = userEntries(checkpointState);
  let restored = 0;
  for (let index = 0; index < Math.min(replayedUsers.length, checkpointUsers.length); index += 1) {
    const target = replayedUsers[index] as UnknownRecord;
    const source = checkpointUsers[index] as UnknownRecord;
    if (entryText(target) !== entryText(source)) continue;
    const targetContent = Array.isArray(target.content) ? target.content as UnknownRecord[] : [];
    const sourceMedia = (Array.isArray(source.content) ? source.content as UnknownRecord[] : [])
      .filter(block => block?.type === 'image' || block?.type === 'audio');
    for (const block of sourceMedia) {
      const duplicate = targetContent.some(candidate => (
        candidate?.type === block.type
        && candidate?.mimeType === block.mimeType
        && candidate?.data === block.data
        && candidate?.path === block.path
      ));
      if (duplicate) continue;
      targetContent.push(clone(block));
      restored += 1;
    }
    target.content = targetContent;
  }
  return restored;
}

function supportsCodexSteer(capabilities: InitializeResponse['agentCapabilities'] = {}) {
  const capability = capabilities?._meta?.codex?.steer;
  return capability?.method === CODEX_STEER_METHOD
    && Number.isFinite(Number(capability.version))
    && Number(capability.version) >= 1;
}

function steeringMethod(response: InitializeResponse | null | undefined, provider = '') {
  if (response?._meta?.steering?.supported === true) return SESSION_STEERING_METHOD;
  if (supportsCodexSteer(response?.agentCapabilities)) return CODEX_STEER_METHOD;
  const native = getProviderAdapter(provider)?.acp.steering;
  if (native?.kind === 'concurrent-prompt' && recordValue(response?.agentInfo).name === native.agentName) {
    return 'session/prompt';
  }
  return '';
}

function isSteerUnavailableError(error: unknown) {
  const failure = asErrorLike(error);
  const text = [
    failure.message,
    failure.data?.details,
    failure.cause?.message,
    failure.cause?.data?.details,
  ].filter(Boolean).join(' ').toLowerCase();
  return /no active (?:[a-z0-9_-]+ )?turn to steer/.test(text)
    || /expected active turn id .* but found/.test(text)
    || text.includes('cannot steer a review turn')
    || text.includes('cannot steer a compact turn');
}

function uncertainSteerError(error: unknown) {
  return Object.assign(new Error(acpErrorMessage(error), { cause: error }), { uncertain: true });
}

function childHasExited(child: import('child_process').ChildProcessWithoutNullStreams | null | undefined) {
  return !child
    || (child.exitCode !== null && child.exitCode !== undefined)
    || (child.signalCode !== null && child.signalCode !== undefined);
}

function classifyLinuxProcessGroupStats(statLines: string[], processGroupId: number) {
  let matchedExitedMember = false;
  for (const statLine of statLines) {
    const commandEnd = statLine.lastIndexOf(')');
    if (commandEnd < 0) continue;
    const fields = statLine.slice(commandEnd + 1).trim().split(/\s+/);
    const state = fields[0] || '';
    const groupId = Number(fields[2]);
    if (groupId !== processGroupId) continue;
    if (!['Z', 'X', 'x'].includes(state)) return 'live';
    matchedExitedMember = true;
  }
  return matchedExitedMember ? 'exited-only' : 'missing';
}

function inspectLinuxProcessGroup(processGroupId: number) {
  if (process.platform !== 'linux') return 'unknown';
  let processIds: string[];
  try {
    processIds = fs.readdirSync('/proc').filter((name: string) => /^\d+$/.test(name));
  } catch {
    return 'unknown';
  }
  const statLines = [];
  for (const processId of processIds) {
    try {
      statLines.push(fs.readFileSync(`/proc/${processId}/stat`, 'utf8'));
    } catch {
      // Processes may exit while /proc is being sampled.
    }
  }
  return classifyLinuxProcessGroupStats(statLines, processGroupId);
}

function processGroupHasExited(owner: AcpProcessOwner) {
  if (!owner?.ownsProcessGroup || !owner.child?.pid || process.platform === 'win32') {
    return childHasExited(owner?.child);
  }
  try {
    process.kill(-owner.child.pid, 0);
    if (!childHasExited(owner.child)) return false;
    return inspectLinuxProcessGroup(owner.child.pid) === 'exited-only';
  } catch (error) {
    return asErrorLike(error).code === 'ESRCH';
  }
}

async function waitForProcessTreeExit(owner: AcpProcessOwner, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    if (processGroupHasExited(owner)) return true;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  return processGroupHasExited(owner);
}

function signalProcessTree(owner: AcpProcessOwner, signal: NodeJS.Signals) {
  if (!owner?.child || processGroupHasExited(owner)) return;
  if (process.platform === 'win32' && owner.child.pid) {
    try {
      terminateWindowsProcessTree(owner.child.pid);
      return;
    } catch (error) {
      if (asErrorLike(error).code === 'ESRCH') return;
    }
  }
  if (owner.ownsProcessGroup && owner.child.pid && process.platform !== 'win32') {
    try {
      process.kill(-owner.child.pid, signal);
      return;
    } catch (error) {
      if (asErrorLike(error).code === 'ESRCH') return;
    }
  }
  owner.child.kill(signal);
}

async function stopProcessAndWait(owner: AcpProcessOwner) {
  if (await waitForProcessTreeExit(owner, IDENTITY_ADAPTER_GRACEFUL_EXIT_MS)) return;
  signalProcessTree(owner, 'SIGTERM');
  if (await waitForProcessTreeExit(owner, IDENTITY_ADAPTER_TERMINATE_MS)) return;
  signalProcessTree(owner, 'SIGKILL');
  if (await waitForProcessTreeExit(owner, IDENTITY_ADAPTER_KILL_MS)) return;
  throw new Error(`ACP adapter process tree ${owner.child?.pid || ''} did not exit`);
}

async function describeAcpProcessGroup(pid: number) {
  const processId = Number(pid);
  if (!Number.isSafeInteger(processId) || processId <= 0) {
    return null;
  }
  const identity = readServerProcessIdentity(processId);
  if (!identity) return null;
  if (identity.processGroupId !== processId) {
    throw new Error(`ACP process ${processId} did not become its own process-group leader`);
  }
  return identity;
}

async function readAcpProcessConfigFingerprint(pid: number) {
  const processId = Number(pid);
  if (!Number.isSafeInteger(processId) || processId <= 0) {
    return { available: false, fingerprint: '' };
  }
  if (process.platform !== 'win32') {
    try {
      const environment = fs.readFileSync(`/proc/${processId}/environ`, 'utf8')
        .split('\0')
        .filter(Boolean);
      const configEntry = environment.find((entry: string) => entry.startsWith('FARMING_CONFIG_DIR='));
      const configDir = configEntry?.slice('FARMING_CONFIG_DIR='.length) || '';
      return {
        available: true,
        fingerprint: configDir ? fingerprintConfigInstance(configDir) : '',
      };
    } catch {
      // macOS and other systems without procfs fall through to ps.
    }
  }
  try {
    const { stdout } = await execFileAsync(
      '/bin/ps',
      ['eww', '-p', String(processId), '-o', 'command='],
      { encoding: 'utf8', timeout: 1_000, maxBuffer: 1024 * 1024 },
    );
    const match = String(stdout || '').match(/(?:^|\s)FARMING_CONFIG_DIR=([^\s]+)/);
    return {
      available: true,
      fingerprint: match?.[1] ? fingerprintConfigInstance(match[1]) : '',
    };
  } catch {
    return { available: false, fingerprint: '' };
  }
}

async function stopPersistedAcpProcessGroup(
  identity: PersistedProcessIdentity | null | undefined,
  currentConfigInstanceFingerprint?: string,
) {
  const expected = identity && typeof identity === 'object' ? identity : null;
  const currentConfigFingerprint = String(currentConfigInstanceFingerprint || '').trim();
  if (!currentConfigFingerprint) {
    return { stopped: false, missingConfigScope: true };
  }
  if (
    !expected
    || !Number.isSafeInteger(Number(expected.pid))
    || !Number.isSafeInteger(Number(expected.processGroupId))
    || !String(expected.startedAt || '').trim()
  ) {
    return { stopped: false, missingProof: true };
  }
  const persistedConfigFingerprint = String(expected.configInstanceFingerprint || '').trim();
  if (
    persistedConfigFingerprint
    && persistedConfigFingerprint !== currentConfigFingerprint
  ) {
    return { stopped: false, configScopeMismatch: true };
  }
  const processGroupId = Number(expected.processGroupId);
  const groupHasExited = () => {
    try {
      process.kill(process.platform === 'win32' ? Number(expected.pid) : -processGroupId, 0);
      // After Host loss an unreaped adapter still answers signal 0.
      // A live descendant must continue to block recovery.
      return inspectLinuxProcessGroup(processGroupId) === 'exited-only';
    } catch (error) {
      return asErrorLike(error).code === 'ESRCH';
    }
  };
  const current = await describeAcpProcessGroup(Number(expected.pid));
  if (!current && groupHasExited()) return { stopped: true, alreadyExited: true };
  if (
    current
    && (
      current.processGroupId !== processGroupId
      || current.startedAt !== String(expected.startedAt)
    )
  ) {
    return { stopped: false, identityMismatch: true };
  }
  if (!persistedConfigFingerprint) {
    const observedConfig = await readAcpProcessConfigFingerprint(Number(expected.pid));
    if (!observedConfig.available || !observedConfig.fingerprint) {
      return { stopped: false, missingConfigScope: true };
    }
    if (observedConfig.fingerprint !== currentConfigFingerprint) {
      return { stopped: false, configScopeMismatch: true };
    }
  }
  const waitForExit = async (timeoutMs: number) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() <= deadline) {
      if (groupHasExited()) return true;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    return groupHasExited();
  };
  const signal = (value: NodeJS.Signals) => {
    try {
      if (process.platform === 'win32') {
        terminateWindowsProcessTree(Number(expected.pid));
        return;
      }
      process.kill(-processGroupId, value);
    } catch (error) {
      if (asErrorLike(error).code !== 'ESRCH') throw error;
    }
  };

  signal('SIGTERM');
  if (await waitForExit(IDENTITY_ADAPTER_TERMINATE_MS)) return { stopped: true };
  signal('SIGKILL');
  if (await waitForExit(IDENTITY_ADAPTER_KILL_MS)) return { stopped: true };
  return { stopped: false, timedOut: true };
}

async function deleteProviderSessionIdentity(options: PrepareAgentOptions = {}) {
  const provider = String(options.provider || '').trim().toLowerCase();
  const sessionId = String(options.sessionId || '').trim();
  if (!isSafeProviderSessionId(sessionId)) {
    throw new Error('Provider session rollback requires a safe exact session id');
  }
  const args = providerSessionIdentityRollbackArgs(provider, sessionId);
  if (!args) throw new Error(`${provider || 'Provider'} does not support identity rollback`);
  const rollbackExecutable = options.executable || getProviderAdapter(provider)?.executable;
  const invocation = wrapWindowsBatchCommand(String(rollbackExecutable || ''), args, { env: options.env });
  await execFileAsync(invocation.command, invocation.args, {
    cwd: options.cwd,
    env: options.env,
    timeout: 15_000,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
    ...(invocation.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
  });
}

function attachProviderSessionIdentity(
  error: unknown,
  identity: ProviderSessionIdentity,
  rollbackError?: unknown,
) {
  const target = error instanceof Error ? error : new Error(String(error || 'Provider session identity failed'));
  Object.defineProperty(target, 'providerSessionIdentity', {
    value: identity,
    enumerable: false,
    configurable: true,
  });
  if (rollbackError) {
    Object.defineProperty(target, 'providerSessionRollbackError', {
      value: rollbackError,
      enumerable: false,
      configurable: true,
    });
  }
  return target;
}

class AcpRuntime extends EventEmitter {
  private readonly replayDetails = new Map<string, ReturnType<AcpSessionState['captureReplayDetails']>>();
  private readonly readAgyBackgroundTaskIds?: typeof readAgyBackgroundTaskIds;
  private readonly backgroundStops = new WeakMap<TranscriptEntry, Promise<{ stopped: boolean }>>();
  private readonly goals = new AcpGoalController(this, { withTimeout, acpErrorMessage, steeringMethod });
  declare bindings: Map<string, AcpBinding>;
  declare runtimeProcesses: Map<string, AcpRuntimeProcess>;
  declare runtimeStarts: Map<string, Promise<AcpRuntimeProcess>>;
  declare activeSessionOwners: Map<string, AcpBinding>;
  declare spawn: typeof spawn;
  declare createConnection: NonNullable<AcpRuntimeOptions['createConnection']> | null;
  declare resolveLaunch: NonNullable<AcpRuntimeOptions['resolveLaunch']>;
  declare maxUpdates: number | undefined;
  declare initializeTimeoutMs: number;
  declare sessionSetupTimeoutMs: number;
  declare requestTimeoutMs: number;
  declare authenticationTimeoutMs: number;
  declare cancelTimeoutMs: number;
  declare historyReplayMinWaitMs: number;
  declare historyReplayQuietMs: number;
  declare historyReplayMaxWaitMs: number;
  declare deleteProviderSessionIdentity: NonNullable<AcpRuntimeOptions['deleteProviderSessionIdentity']>;
  declare describeProcessGroup: NonNullable<AcpRuntimeOptions['describeAcpProcessGroup']>;
  declare stopProcessTreeAndWait: NonNullable<AcpRuntimeOptions['stopProcessAndWait']>;
  declare configInstanceFingerprint: string;
  declare configDir: string;
  declare checkpointStore: Pick<
    AcpCheckpointStore,
    'dispose' | 'flush' | 'load' | 'markDirty' | 'schedule' | 'write'
  > | null;
  declare reconnectOperations: Map<string, Promise<Record<string, unknown>>>;
  declare reconnectReservations: Map<string, number>;
  declare disposing: boolean;
  declare disposePromise: Promise<void> | null;
  declare disposed: boolean;
  declare clientFileSystem: Pick<AcpClientFileSystem, 'readTextFile' | 'writeTextFile'>;
  declare clientTerminals: Pick<
    AcpClientTerminalManager,
    | 'cleanupAgent'
    | 'isLiveOwnedTerminal'
    | 'create'
    | 'display'
    | 'input'
    | 'kill'
    | 'output'
    | 'release'
    | 'resize'
    | 'waitForExit'
  >;
  constructor(options: AcpRuntimeOptions = {}) {
    super();
    this.spawn = options.spawn || spawn;
    this.createConnection = options.createConnection || null;
    this.resolveLaunch = options.resolveLaunch || resolveAcpLaunch;
    this.maxUpdates = options.maxUpdates;
    this.initializeTimeoutMs = options.initializeTimeoutMs || DEFAULT_INITIALIZE_TIMEOUT_MS;
    this.sessionSetupTimeoutMs = options.sessionSetupTimeoutMs || DEFAULT_SESSION_SETUP_TIMEOUT_MS;
    this.requestTimeoutMs = options.requestTimeoutMs || DEFAULT_REQUEST_TIMEOUT_MS;
    this.authenticationTimeoutMs = options.authenticationTimeoutMs || options.requestTimeoutMs || 180_000;
    this.readAgyBackgroundTaskIds = options.readAgyBackgroundTaskIds;
    this.cancelTimeoutMs = options.cancelTimeoutMs || DEFAULT_CANCEL_TIMEOUT_MS;
    this.historyReplayMinWaitMs = options.historyReplayMinWaitMs ?? DEFAULT_HISTORY_REPLAY_MIN_WAIT_MS;
    this.historyReplayQuietMs = options.historyReplayQuietMs ?? DEFAULT_HISTORY_REPLAY_QUIET_MS;
    this.historyReplayMaxWaitMs = options.historyReplayMaxWaitMs ?? DEFAULT_HISTORY_REPLAY_MAX_WAIT_MS;
    this.deleteProviderSessionIdentity = options.deleteProviderSessionIdentity || deleteProviderSessionIdentity;
    this.describeProcessGroup = options.describeAcpProcessGroup || describeAcpProcessGroup;
    this.stopProcessTreeAndWait = options.stopProcessAndWait || stopProcessAndWait;
    this.configDir = options.configDir || '';
    this.configInstanceFingerprint = options.configDir
      ? fingerprintConfigInstance(options.configDir)
      : '';
    this.checkpointStore = options.checkpointStore
      || (options.configDir ? new AcpCheckpointStore(options.configDir, options.checkpointOptions) : null);
    this.bindings = new Map<string, AcpBinding>();
    this.runtimeProcesses = new Map();
    this.runtimeStarts = new Map();
    this.activeSessionOwners = new Map();
    this.reconnectOperations = new Map();
    this.reconnectReservations = new Map();
    this.disposing = false;
    this.disposePromise = null;
    this.disposed = false;
    this.clientFileSystem = options.clientFileSystem || new AcpClientFileSystem();
    this.clientTerminals = options.clientTerminals || new AcpClientTerminalManager({ spawn: options.terminalSpawn });
  }

  runtimeKey(binding: AcpBinding) {
    const shared = providerSupportsSharedAcpRuntime(binding.provider)
      && Boolean(binding.providerHomePath);
    const launchEnv = shared && getProviderAdapter(binding.provider)?.acp.historyReadMethod
      ? sharedAcpProcessEnvironment(binding.provider, binding.restartOptions) : null;
    return {
      key: JSON.stringify([
        binding.provider,
        ...(shared
          ? [
              binding.providerHomePath,
              binding.projectPath,
              binding.launch.command,
              binding.launch.args,
              ...(binding.launch.cwd ? [binding.launch.cwd] : []),
              binding.launch.version || '',
              ...(launchEnv ? [createHash('sha256').update(JSON.stringify([
                launchEnv.CODEX_PATH, launchEnv.CODEX_CONFIG,
              ])).digest('hex')] : []),
            ]
          : [`agent:${binding.agentId}`]),
      ]),
      shared,
    };
  }

  attachBindingToRuntime(binding: AcpBinding, runtime: AcpRuntimeProcess) {
    if (runtime.exited || runtime.stopping) throw new Error('ACP runtime process is not available');
    runtime.bindings.set(binding.agentId, binding);
    runtime.handlers.set(binding.agentId, this.clientHandlers(binding));
    binding.runtime = runtime;
    binding.child = runtime.child;
    binding.connection = runtime.connection;
    binding.initializeResponse = runtime.initializeResponse;
    binding.ownsProcessGroup = runtime.ownsProcessGroup;
    binding.supportsSteer = Boolean(steeringMethod(runtime.initializeResponse, binding.provider));
  }

  async persistRuntimeIdentity(runtime: AcpRuntimeProcess, options: PrepareAgentOptions) {
    if (!runtime.ownsProcessGroup || typeof options.onProcessStarted !== 'function') return;
    if (!runtime.processIdentity) {
      throw new Error(`ACP process ${runtime.child?.pid || ''} has no persisted identity`);
    }
    await options.onProcessStarted(runtime.processIdentity);
  }

  async startRuntimeProcess(
    binding: AcpBinding,
    options: PrepareAgentOptions,
    key: string,
    shared: boolean,
  ) {
    const runtime: AcpRuntimeProcess = {
      key,
      shared,
      provider: binding.provider,
      providerHomePath: binding.providerHomePath,
      projectPath: binding.projectPath,
      launch: binding.launch,
      env: shared
        ? sharedAcpProcessEnvironment(binding.provider, options)
        : binding.env,
      ownsProcessGroup: process.platform !== 'win32',
      child: null,
      connection: null as unknown as AcpConnection,
      initializeResponse: null as unknown as InitializeResponse,
      processIdentity: null,
      bindings: new Map(),
      handlers: new Map(),
      sessionOwners: new Map(),
      openingBinding: null,
      openTail: Promise.resolve(),
      stderr: '',
      exited: false,
      stopping: false,
    };
    binding.runtime = runtime;
    runtime.bindings.set(binding.agentId, binding);
    runtime.handlers.set(binding.agentId, this.clientHandlers(binding));
    let startupStage: StartupStage = 'spawn';
    try {
      const gatedLaunch = runtime.ownsProcessGroup
        ? {
            command: '/bin/sh',
            args: [
              '-c',
              'IFS= read -r farming_acp_start || exit 0; exec "$@"',
              'farming-acp-start-gate',
              runtime.launch.command,
              ...runtime.launch.args,
            ],
            windowsVerbatimArguments: false,
          }
        : wrapWindowsBatchCommand(runtime.launch.command, runtime.launch.args, { env: runtime.env });
      const child = this.spawn(gatedLaunch.command, gatedLaunch.args, {
        cwd: runtime.launch.cwd || binding.cwd,
        env: runtime.env,
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: runtime.ownsProcessGroup,
        windowsHide: true,
        ...(gatedLaunch.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
      });
      runtime.child = child;
      binding.child = child;
      child.stderr.on('data', (chunk: Buffer) => {
        runtime.stderr = `${runtime.stderr}${chunk.toString('utf8')}`.slice(-16_000);
      });
      child.on('error', (error: unknown) => this.handleRuntimeExit(runtime, error));
      child.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
        // The SDK may abort its transport before this authoritative exit event.
        // That does not prove the runtime's process state has been reconciled.
        const detail = runtime.stderr.trim()
          || `ACP adapter exited with code ${code}${signal ? ` (${signal})` : ''}`;
        this.handleRuntimeExit(runtime, code === 0 ? null : new Error(detail));
      });
      if (runtime.ownsProcessGroup) {
        const processIdentity = await this.describeProcessGroup(child.pid);
        if (!processIdentity) {
          throw new Error(`ACP process ${child.pid || ''} exited before its identity was persisted`);
        }
        runtime.processIdentity = {
          ...processIdentity,
          ...(this.configInstanceFingerprint
            ? { configInstanceFingerprint: this.configInstanceFingerprint }
            : {}),
        };
        await this.persistRuntimeIdentity(runtime, options);
        if (this.configDir) {
          registerConfigProcessGroup(this.configDir, 'acp-provider', runtime.processIdentity);
        }
        await new Promise<void>((resolve, reject) => {
          child.stdin.write('start\n', (error: unknown) => {
            if (error) reject(error);
            else resolve();
          });
        });
      } else if (process.platform === 'win32' && child.pid) {
        const processIdentity = await this.describeProcessGroup(child.pid);
        if (processIdentity) {
          runtime.processIdentity = {
            ...processIdentity,
            ...(this.configInstanceFingerprint
              ? { configInstanceFingerprint: this.configInstanceFingerprint }
              : {}),
          };
          if (typeof options.onProcessStarted === 'function') {
            await options.onProcessStarted(runtime.processIdentity);
          }
          if (this.configDir) {
            registerConfigProcessGroup(this.configDir, 'acp-provider', runtime.processIdentity);
          }
        }
      }

      startupStage = 'initialize';
      const handlers = this.sharedClientHandlers(runtime);
      const connection = this.createConnection
        ? await this.createConnection(handlers, child, binding)
        : await this.officialConnection(handlers, child, binding.provider);
      runtime.connection = connection;
      binding.connection = connection;
      connection.closed.catch((error: unknown) => this.handleRuntimeExit(runtime, error));
      const sdk = await loadAcpSdk();
      if (runtime.exited || runtime.stopping) throw new Error('ACP runtime process closed during initialization');
      runtime.initializeResponse = await withTimeout(connection.initialize({
        protocolVersion: sdk.PROTOCOL_VERSION,
        clientCapabilities: {
          fs: { readTextFile: true, writeTextFile: true },
          terminal: true,
          subagents: {},
          auth: { terminal: true },
          session: { configOptions: { boolean: {} }, compaction: {}, notices: {},
            ...(getProviderAdapter(binding.provider)?.acp.historyReadMethod ? { cursors: {} } : {}) },
          elicitation: { form: {}, url: {} },
          // SDK peers that predate the typed capability negotiate the same
          // native session events through their existing AIR extension.
          _meta: { terminal_output: true, jetbrains: { air: { version: 1, capabilities: ['nativeSubagentSessions', ...(acpSessionProviderPolicy(binding.provider).asyncTaskEvents ? ['asyncTasks', 'backgroundSubagents'] : [])] } },
            ...getProviderAdapter(binding.provider)?.acp.clientCapabilityMetadata },
        },
        clientInfo: { name: 'farming', title: 'Farming', version: packageJson.version || '0.0.0' },
      }), this.initializeTimeoutMs, 'ACP initialize');
      if (runtime.initializeResponse.protocolVersion !== sdk.PROTOCOL_VERSION) {
        throw new Error(`ACP protocol version mismatch: Agent selected ${runtime.initializeResponse.protocolVersion}, Farming supports ${sdk.PROTOCOL_VERSION}`);
      }
      binding.initializeResponse = runtime.initializeResponse;
      binding.supportsSteer = Boolean(steeringMethod(runtime.initializeResponse, binding.provider));
      return runtime;
    } catch (error) {
      const startupError = error instanceof Error
        ? error
        : new Error(acpErrorMessage(error), { cause: error });
      runtime.stopping = true;
      try {
        runtime.connection?.close();
      } catch {
        // Process cleanup below remains authoritative.
      }
      if (runtime.child?.stdin?.writable && !runtime.child.stdin.destroyed) {
        try {
          runtime.child.stdin.end();
        } catch {
          // Process cleanup below remains authoritative.
        }
      }
      try {
        await this.stopProcessTreeAndWait(runtime);
        runtime.exited = true;
        if (this.configDir && runtime.processIdentity) {
          unregisterConfigProcessGroup(this.configDir, 'acp-provider', runtime.processIdentity);
        }
      } catch (cleanupError) {
        if (!this.runtimeProcesses.has(runtime.key)) {
          this.runtimeProcesses.set(runtime.key, runtime);
        }
        Object.defineProperty(startupError, 'adapterCleanupError', {
          value: cleanupError,
          enumerable: false,
          configurable: true,
        });
      }
      if (Object.isExtensible(startupError)) Object.defineProperty(startupError, 'startupStage', { value: startupStage, configurable: true });
      throw startupError;
    }
  }

  async acquireRuntimeProcess(binding: AcpBinding, options: PrepareAgentOptions) {
    const { key, shared } = this.runtimeKey(binding);
    const existing = this.runtimeProcesses.get(key);
    if (existing && !existing.exited && existing.stopping) {
      throw new Error('ACP runtime process cleanup is not verified; retry after exact process exit');
    }
    if (existing && !existing.exited && !existing.stopping) {
      this.attachBindingToRuntime(binding, existing);
      await this.persistRuntimeIdentity(existing, options);
      return existing;
    }
    const starting = this.runtimeStarts.get(key);
    if (starting) {
      const runtime = await starting;
      this.attachBindingToRuntime(binding, runtime);
      await this.persistRuntimeIdentity(runtime, options);
      return runtime;
    }
    const operation = this.startRuntimeProcess(binding, options, key, shared);
    this.runtimeStarts.set(key, operation);
    try {
      const runtime = await operation;
      this.runtimeProcesses.set(key, runtime);
      return runtime;
    } finally {
      if (this.runtimeStarts.get(key) === operation) this.runtimeStarts.delete(key);
    }
  }

  claimRuntimeSession(
    binding: AcpBinding,
    sessionId: string,
    options: { isolatedRuntimeSource?: boolean } = {},
  ) {
    const runtime = binding.runtime;
    const id = String(sessionId || '').trim();
    if (!runtime || !id) return;
    if (options.isolatedRuntimeSource) {
      if (runtime.shared) {
        throw new Error('ACP isolated fork source requires a private runtime');
      }
      const owner = runtime.sessionOwners.get(id);
      if (owner && owner !== binding && this.isOpenBinding(owner)) {
        throw new Error(`ACP session ${id} is already active in another Agent`);
      }
      runtime.sessionOwners.set(id, binding);
      return;
    }
    const ownershipKey = this.sessionOwnershipKey(binding, id);
    const activeOwner = this.activeSessionOwners.get(ownershipKey);
    if (activeOwner && activeOwner !== binding && this.isOpenBinding(activeOwner)) {
      throw new ActiveSessionError(`ACP session ${id} is already active in another Agent`);
    }
    const owner = runtime.sessionOwners.get(id);
    if (owner && owner !== binding && this.isOpenBinding(owner)) {
      throw new ActiveSessionError(`ACP session ${id} is already active in another Agent`);
    }
    this.activeSessionOwners.set(ownershipKey, binding);
    binding.ownedSessionKeys.set(id, ownershipKey);
    runtime.sessionOwners.set(id, binding);
  }

  sessionOwnershipKey(binding: AcpBinding, sessionId: string) {
    return JSON.stringify([
      binding.provider,
      binding.providerHomeIdentity
        ? `home:${binding.providerHomeIdentity}`
        : `runtime:${binding.runtime?.key || binding.agentId}`,
      sessionId,
    ]);
  }

  releaseRuntimeSessions(binding: AcpBinding) {
    for (const [sessionId, ownershipKey] of binding.ownedSessionKeys) {
      if (this.activeSessionOwners.get(ownershipKey) === binding) {
        this.activeSessionOwners.delete(ownershipKey);
      }
      binding.ownedSessionKeys.delete(sessionId);
    }
    const runtime = binding.runtime;
    if (!runtime) return;
    for (const [sessionId, owner] of runtime.sessionOwners) {
      if (owner !== binding) continue;
      runtime.sessionOwners.delete(sessionId);
    }
    if (runtime.openingBinding === binding) runtime.openingBinding = null;
  }

  bindingForRuntimeSession(runtime: AcpRuntimeProcess, sessionId: string) {
    const id = String(sessionId || '').trim();
    if (id) {
      const owner = runtime.sessionOwners.get(id);
      if (owner && this.isOpenBinding(owner)) return owner;
      const subagentOwners = [...runtime.bindings.values()].filter(binding => (
        this.isOpenBinding(binding)
        && (
          binding.subagentStates.has(id)
          || binding.sessionState?.entries.some((entry: TranscriptEntry) => (
            String(entry?._meta?.subagent_session_info?.session_id || '') === id
          ))
        )
      ));
      if (subagentOwners.length === 1) return subagentOwners[0];
    }
    if (runtime.openingBinding && this.isOpenBinding(runtime.openingBinding)) {
      return runtime.openingBinding;
    }
    if (id && runtime.shared) return null;
    const openBindings = [...runtime.bindings.values()].filter(binding => this.isOpenBinding(binding));
    return openBindings.length === 1 ? openBindings[0] : null;
  }

  assertRuntimeSessionMutationOwner(binding: AcpBinding, sessionId: string, action: string) {
    const id = String(sessionId || '').trim();
    if (!isSafeProviderSessionId(id)) {
      throw new Error(`ACP ${action} requires a safe exact session id`);
    }
    const activeOwner = this.activeSessionOwners.get(this.sessionOwnershipKey(binding, id));
    const runtimeOwner = binding.runtime?.sessionOwners.get(id);
    if (
      (activeOwner && activeOwner !== binding && this.isOpenBinding(activeOwner))
      || (runtimeOwner && runtimeOwner !== binding && this.isOpenBinding(runtimeOwner))
    ) {
      throw new Error(`ACP Agent does not own session ${id}`);
    }
    return id;
  }

  async openUnknownRuntimeSession<T>(
    runtime: AcpRuntimeProcess,
    binding: AcpBinding,
    operation: () => Promise<T>,
  ): Promise<T> {
    const previous = runtime.openTail;
    const pending = previous.catch(() => {}).then(async () => {
      this.requireOpenBinding(binding);
      if (runtime.exited || runtime.stopping) throw new Error('ACP runtime process is closed');
      runtime.openingBinding = binding;
      try {
        return await operation();
      } finally {
        if (runtime.openingBinding === binding) runtime.openingBinding = null;
      }
    });
    runtime.openTail = pending;
    try {
      return await pending;
    } finally {
      if (runtime.openTail === pending) runtime.openTail = Promise.resolve();
    }
  }

  /**
   * @param {{
   *   agentId?: string,
   *   provider?: string,
   *   forkSourceSessionId?: string,
   *   forkSourceCheckpoint?: unknown,
   *   onForkSessionCreated?: (sessionId: string) => Promise<void> | void,
   *   [key: string]: unknown,
   * }} [options]
   */
  // A reconnect-owned prepare must be admitted only while its exact
  // reservation still owns the Agent slot. Checked at admission and again
  // immediately before registration; otherwise fail closed without
  // registering, so an external unregister/delete wins over the reconnect.
  assertReconnectSlotOwnership(agentId: string, internal: { reconnectReservation?: number }) {
    if (internal.reconnectReservation === undefined) return;
    if (this.reconnectReservations.get(agentId) !== internal.reconnectReservation) {
      throw new Error('ACP reconnect reservation no longer owns this Agent slot');
    }
  }

  private makeBinding(
    options: PrepareAgentOptions = {},
    internal: { reconnectReservation?: number; recoveryCheckpoint?: AcpCheckpoint } = {},
  ) {
    if (this.disposing || this.disposed) {
      throw new Error('ACP runtime is shutting down');
    }
    const agentId = String(options.agentId || '');
    if (!agentId) throw new Error('ACP Agent id is required');
    if (this.bindings.has(agentId)) throw new Error('ACP Agent is already registered');
    this.assertReconnectSlotOwnership(agentId, internal);
    const provider = String(options.provider || '').trim().toLowerCase();
    const capabilityRuntimeEpoch = String(options.capabilityRuntimeEpoch || '').trim();
    if (capabilityRuntimeEpoch && !/^[A-Za-z0-9._:-]{1,160}$/.test(capabilityRuntimeEpoch)) {
      throw new Error('ACP capability runtime epoch is invalid');
    }
    const launch = this.resolveLaunch(provider, options);
    const cwd = path.resolve(options.cwd || process.cwd());
    const projectPath = path.resolve(String(options.projectWorkspace || cwd).trim() || cwd);
    const requestedSessionId = String(options.sessionId || '').trim();
    const forkSourceSessionId = String(options.forkSourceSessionId || '').trim();
    const forkSourceCheckpoint = options.forkSourceCheckpoint || null;
    const forkSourceSessionCheckpoint = (forkSourceCheckpoint?.version === 2
      ? forkSourceCheckpoint.sessionState
      : forkSourceCheckpoint) as (UnknownRecord & { cwd?: unknown; provider?: unknown; sessionId?: unknown }) | undefined;
    const revisionBase = Number.isFinite(Number(options.revisionBase))
      ? Math.max(0, Math.floor(Number(options.revisionBase)))
      : 0;
    let forkSourceCheckpointState = null;
    if (forkSourceSessionId) {
      if (requestedSessionId) {
        throw new Error('ACP fork startup cannot also load a target session');
      }
      if (!isSafeProviderSessionId(forkSourceSessionId)) {
        throw new Error('ACP fork startup requires a safe exact source session id');
      }
      if (!forkSourceCheckpoint) {
        throw new Error('ACP fork startup requires an exact source checkpoint');
      }
      const checkpointCwd = String(forkSourceSessionCheckpoint?.cwd || '').trim();
      if (
        String(forkSourceSessionCheckpoint?.provider || '') !== provider
        || String(forkSourceSessionCheckpoint?.sessionId || '') !== forkSourceSessionId
        || !checkpointCwd
        || path.resolve(checkpointCwd) !== cwd
      ) {
        throw new Error('ACP fork source checkpoint does not match the requested source');
      }
      forkSourceCheckpointState = AcpSessionState.fromCheckpoint(forkSourceSessionCheckpoint, {
        provider,
        sessionId: forkSourceSessionId,
        cwd,
        maxUpdates: this.maxUpdates,
      });
      if (!forkSourceCheckpointState) {
        throw new Error('ACP fork source checkpoint is invalid');
      }
    }
    const prepareEnvironment = getProviderAdapter(provider)?.prepareAcpEnvironment
      || ((value: PrepareAgentOptions) => value.env || process.env);
    const bindingEnv = prepareEnvironment(options);
    // An owned fork temporarily opens the source Session. Keep that startup on
    // an isolated connection so it cannot collide with an already-live source
    // in the shared Home runtime. The resulting child Session joins the shared
    // pool on its next reconnect.
    const providerHomeIdentity = canonicalAcpHomePath(provider, options, bindingEnv);
    const providerHomePath = forkSourceSessionId && providerSupportsSharedAcpRuntime(provider)
      ? ''
      : providerHomeIdentity;
    const sessionRequestOptions = acpSessionRequestOptions({
      ...options,
      provider,
      env: bindingEnv,
    }, cwd);
    const configOverrides = normalizeSessionConfigChanges(options.configOverrides);
    const restartOptions = {
      ...options,
      agentId,
      provider,
      providerHomePath,
      configOverrides,
    };
    delete restartOptions.retained;
    delete restartOptions.forkOriginSessionId;
    delete restartOptions.forkSourceSessionId;
    delete restartOptions.forkSourceCheckpoint;
    delete restartOptions.onForkSessionCreated;
    const binding: AcpBinding = {
      agentId,
      detachedCommands: new Map(),
      scheduledTasks: new Map(),
      scheduleReconcileTimer: null,
      scheduleReconcileFailures: 0,
      independentWorkGeneration: 0,
      nativeWorkHydration: null,
      nativeWorkHydrationState: acpSessionProviderPolicy(provider).liveScheduledTasks ? 'unknown' : 'complete',
      lastCancelledAt: Number.NEGATIVE_INFINITY,
      lastCompletedScheduleAt: Number.NEGATIVE_INFINITY,
      pendingDeferredWake: null,
      chatTurn: null,
      capabilityRuntimeEpoch,
      provider,
      providerHomeId: String(options.providerHomeId || 'default'),
      providerHomePath,
      providerHomeIdentity,
      projectPath,
      cwd,
      sessionRequestOptions,
      env: bindingEnv,
      launch,
      restartOptions,
      approvalMode: options.approvalMode || 'approve',
      ownsProcessGroup: process.platform !== 'win32',
      runtime: null,
      child: null,
      connection: null as unknown as AcpConnection,
      initializeResponse: null as unknown as InitializeResponse,
      sessionId: '',
      untrustedSessionId: '',
      state: 'connecting',
      error: '',
      stopReason: '',
      modes: null,
      configOptions: [],
      configOverrideWarnings: [],
      pendingPermissions: new Map(),
      permissionResolvers: new Map(),
      pendingElicitations: new Map(),
      elicitationResolvers: new Map(),
      activeElicitations: new Map(),
      subagentStates: new Map(),
      subagentControls: new Map(),
      nextSubagentGeneration: 1,
      ownedSessionKeys: new Map(),
      interactionOrigins: new Map(),
      // One binding owns at most one Turn. All Turn controls and its terminal
      // commit are fenced by this object before they may mutate shared state.
      activeTurn: null,
      nextTurnId: 1,
      supportsSteer: false,
      historyReplayActive: false,
      sessionState: new AcpSessionState({
        provider,
        sessionId: '',
        cwd,
        maxUpdates: this.maxUpdates,
      }),
      transcriptProjectionRevision: 0,
      authTerminal: null as unknown as UnknownRecord,
      patchDecisions: new Map(),
      patchDecisionInFlight: new Map(),
      checkpointProof: null,
      sessionMutation: null,
      configMutationTail: null,
      deferredConfigChanges: new Map(),
      deferredConfigFlush: null,
      deferredModeGeneration: 0,
      deferredModeId: '',
      codexInlineVisualizationStreams: new Map(),
      preOpenUpdates: [],
      stderr: '',
      exited: false,
      retryableReconnect: false,
      updatedAt: new Date().toISOString(),
    };
    return { binding, requestedSessionId, forkSourceSessionId, forkSourceCheckpoint, forkSourceCheckpointState,
      revisionBase, configOverrides };
  }

  private clearObserver(runtime: AcpRuntimeProcess) {
    clearTimeout(runtime.observer?.expiry);
    delete runtime.observer;
  }

  private async releaseReader(runtime: AcpRuntimeProcess) {
    this.clearObserver(runtime);
    if (runtime.bindings.size || runtime.exited || runtime.stopping) return;
    await this.stopEmptyRuntime(runtime);
  }

  // A reader is never registered in the Agent inventory, never claims a session,
  // and has no permission, filesystem, terminal or prompt handlers. Keep only a
  // short-lived, bounded tail for an exact Home / Project / session.
  async observeHistory(options: PrepareAgentOptions) {
    const provider = String(options.provider || '');
    const method = getProviderAdapter(provider)?.acp.historyReadMethod;
    const sessionId = String(options.sessionId || '');
    if (!method || !providerSupportsSharedAcpRuntime(provider) || !options.providerHomePath
      || !isSafeProviderSessionId(sessionId) || !options.cwd || !path.isAbsolute(options.cwd)) return null;
    const { binding } = this.makeBinding({ ...options, agentId: 'history-reader' });
    binding.projectPath = await canonicalAcpProjectPath(options, binding.cwd);
    const { key } = this.runtimeKey(binding);
    if (this.disposed || this.disposing || this.runtimeStarts.has(key)) return null;
    let runtime = this.runtimeProcesses.get(key);
    if (runtime && (runtime.exited || runtime.stopping || runtime.bindings.size || runtime.observer?.pending)) return null;
    if (!runtime) {
      if (this.runtimeStarts.size + [...this.runtimeProcesses.values()].filter(r => !r.bindings.size).length >= 3) return null;
      runtime = await this.acquireRuntimeProcess(binding, options);
      runtime.bindings.delete(binding.agentId);
      runtime.handlers.delete(binding.agentId);
    }
    if (this.disposed || this.disposing || runtime.bindings.size || runtime.exited || runtime.stopping) {
      await this.releaseReader(runtime);
      return null;
    }
    const metadata = runtime.initializeResponse._meta;
    if (recordValue(metadata?.sessionRead).supported !== true || !runtime.connection.extMethod) {
      await this.releaseReader(runtime);
      return null;
    }
    const previous = runtime.observer;
    const maxBytes = 8_388_608;
    // Do not restart a full replay on every file change after an overflow.
    if (previous?.sessionId === sessionId && previous.bytes > maxBytes) return null;
    const reader: NonNullable<AcpRuntimeProcess['observer']> =
      previous?.sessionId === sessionId && previous.cursor && previous.state.cwd === binding.cwd
        ? previous : { sessionId, bytes: 0, state: new AcpSessionState({ provider, sessionId, cwd: binding.cwd, maxUpdates: 1 }) };
    this.clearObserver(runtime);
    runtime.observer = reader;
    reader.receive = notification => {
      // The adapter can replay an entire rollout. Bound in-memory retention
      // independently of the paged UI and fall back to disk on overflow.
      if (reader.bytes > maxBytes) return;
      reader.bytes += Buffer.byteLength(JSON.stringify(notification));
      if (reader.bytes <= maxBytes) reader.state.apply(notification, { receivedAt: null });
    };
    const read = runtime.connection.extMethod.bind(runtime.connection);
    const operation = Promise.resolve().then(() => read(method, {
      sessionId, cwd: binding.cwd,
      replayFrom: reader.cursor ? { type: 'cursor', cursorId: reader.cursor } : { type: 'start' },
    }));
    const active = runtime;
    const expire = () => {
      if (active.observer === reader) void this.releaseReader(active).catch(error => console.warn('History reader cleanup failed', error));
    };
    // A slow optional read must not stall the native preview. A writer joining
    // this process still waits for the actual RPC, even after the UI falls back.
    const drain = operation.then(() => {}, () => {});
    reader.pending = drain;
    void drain.then(() => {
      if (active.observer !== reader || reader.pending !== drain) return;
      delete reader.receive;
      delete reader.pending;
      clearTimeout(reader.expiry);
      reader.expiry = setTimeout(expire, 15_000);
      reader.expiry.unref();
    });
    reader.expiry = setTimeout(expire, this.requestTimeoutMs);
    reader.expiry.unref();
    try {
      const result = await withTimeout(operation, Math.min(this.requestTimeoutMs, 1500), 'ACP History read');
      if (active.observer !== reader || reader.bytes > maxBytes || !result.cursorId || typeof result.cursorId !== 'string') {
        reader.cursor = undefined;
        return null;
      }
      reader.cursor = result.cursorId;
      const slice = reader.state.transcriptSlice({ maxTurns: 1, entryPatches: true });
      return { sessionId, entries: slice.entries, includesLatest: true };
    } catch {
      // Never append to a partially replayed or invalidated prefix.
      reader.cursor = undefined;
      return null;
    }
  }

  async prepareAgent(
    options: PrepareAgentOptions = {},
    internal: { reconnectReservation?: number; recoveryCheckpoint?: AcpCheckpoint } = {},
  ) {
    const { binding, requestedSessionId, forkSourceSessionId, forkSourceCheckpoint, forkSourceCheckpointState,
      revisionBase, configOverrides } = this.makeBinding(options, internal);
    const { agentId, provider, cwd, launch, sessionRequestOptions } = binding;
    // Re-validate immediately before registration: steps between admission
    // and this point may have transferred slot ownership.
    this.assertReconnectSlotOwnership(agentId, internal);
    if (acpSessionProviderPolicy(provider).agentTaskControl) {
      binding.agentTasks = new AgyBackgroundTaskControl(
        () => ({ home: binding.providerHomePath, sessionId: binding.sessionId, open: this.isOpenBinding(binding) }),
        () => { binding.sessionState.revision++; this.emitSession(binding); this.emitRuntime(binding); },
        this.readAgyBackgroundTaskIds,
      );
    }
    this.bindings.set(agentId, binding);
    if (internal.reconnectReservation === undefined) {
      // An external prepare supersedes any reconnect reservation for this
      // Agent: the fresh identity now owns the slot. A reconnect-owned
      // candidate preserves the same reservation through startup and its
      // expected cleanup, so the outer reconnect failure path can still
      // restore the old retryable binding.
      this.reconnectReservations.delete(agentId);
    }

    this.emitRuntime(binding);

    let startupStage: StartupStage = 'preflight';
    let sessionIssue: SessionIssue | undefined;
    try {
      binding.projectPath = await canonicalAcpProjectPath(options, cwd);
      this.requireOpenBinding(binding);
      if (options.retained === true) {
        if (!isSafeProviderSessionId(requestedSessionId) || !this.checkpointStore) throw new Error('Retained session requires an exact saved checkpoint');
        const saved = await this.checkpointStore.load(this.checkpointIdentity(binding, requestedSessionId), { allowDirty: true });
        this.requireOpenBinding(binding);
        const restored = this.restoreBindingCheckpoint(binding, recordValue(saved?.state) as AcpCheckpoint, { sessionId: requestedSessionId });
        if (!restored || recordValue(saved?.state).metadataOnly === true) throw new Error('Retained session checkpoint is unavailable');
        binding.sessionId = requestedSessionId;
        binding.sessionState = restored.sessionState;
        binding.subagentStates = restored.subagentStates;
        binding.retained = true;
        binding.detachedCommands.clear();
        this.clearScheduledTasks(binding);
        binding.exited = true;
        binding.state = 'closed';
        this.emitRuntime(binding);
        this.emitSession(binding);
        return { sessionId: requestedSessionId, historyMode: 'retained', configOverrides };
      }
      binding.providerHomeIdentity = await prepareAcpHomePath(provider, binding.providerHomeIdentity);
      if (binding.providerHomePath) {
        binding.providerHomePath = binding.providerHomeIdentity;
        binding.restartOptions.providerHomePath = binding.providerHomePath;
      }
      this.requireOpenBinding(binding);
      startupStage = 'spawn';
      const runtime = await this.acquireRuntimeProcess(binding, options);
      startupStage = 'configure';
      // Drain the detached stream before routing replay to a writable binding.
      if (runtime.observer) {
        await withTimeout(runtime.observer.pending ?? Promise.resolve(), this.requestTimeoutMs, 'ACP History read');
        this.clearObserver(runtime);
      }
      this.requireOpenBinding(binding);
      binding.initializeResponse = runtime.initializeResponse;
      const connection = binding.connection;
      const minimumMcpVersion = getProviderAdapter(provider)?.acp.minimumClientMcpVersion;
      if (minimumMcpVersion && binding.sessionRequestOptions.mcpServers.length) {
        const version = parseCliVersion(recordValue(binding.initializeResponse.agentInfo).version);
        if (!version || compareCliVersions(version, minimumMcpVersion) < 0) {
          throw new Error(`Client MCP servers require ${provider} ${minimumMcpVersion} or newer to keep credentials out of saved conversations.`);
        }
        const transports = recordValue(binding.initializeResponse.agentCapabilities?.mcpCapabilities);
        for (const server of binding.sessionRequestOptions.mcpServers) {
          if (server.type === undefined || server.type === 'stdio') continue;
          if ((server.type !== 'http' && server.type !== 'sse') || transports[server.type] !== true) {
            throw new Error(`${provider} did not advertise the requested MCP transport: ${String(server.type)}`);
          }
        }
      }

      const completeSessionSetup = async () => {
        const sessionRequest: AcpSessionRequestOptions = { ...binding.sessionRequestOptions, sessionId: requestedSessionId };
        let sessionResponse!: SessionResponse;
        let historyMode = 'new';
        if (forkSourceSessionId) {
          startupStage = 'session_fork';
          const capabilities = binding.initializeResponse.agentCapabilities || {};
          if (!capabilities.loadSession || !capabilities.sessionCapabilities?.fork) {
            throw new Error(`${provider} ACP Agent cannot create an owned fork`);
          }
          if (!capabilities.sessionCapabilities?.close) {
            throw new Error(`${provider} ACP Agent cannot release the loaded fork source`);
          }
          binding.sessionId = forkSourceSessionId;
          this.claimRuntimeSession(binding, forkSourceSessionId, { isolatedRuntimeSource: true });
          binding.sessionState = new AcpSessionState({
            provider,
            sessionId: forkSourceSessionId,
            cwd: binding.cwd,
            maxUpdates: this.maxUpdates,
            revisionBase,
          });
          binding.historyReplayActive = true;
          let loadedSource: SessionResponse;
          try {
            loadedSource = await withTimeout(
              connection.loadSession({ sessionId: forkSourceSessionId, ...binding.sessionRequestOptions }),
              this.sessionSetupTimeoutMs,
              'ACP fork source session/load',
            );
            this.requireOpenBinding(binding);
            if (providerAcpHistoryReplayPolicy(provider)?.waitForNotifications) {
              await this.waitForHistoryReplay(binding);
            }
            this.requireOpenBinding(binding);
          } finally {
            binding.historyReplayActive = false;
          }
          binding.sessionState.finishHistoryReplay();
          binding.codexInlineVisualizationStreams.clear();
          const forked: SessionResponse = await withTimeout(
            connection.unstable_forkSession({
              sessionId: forkSourceSessionId,
              ...binding.sessionRequestOptions,
            }),
            this.sessionSetupTimeoutMs,
            'ACP owned session/fork',
          );
          const forkedSessionId = String(forked?.sessionId || '').trim();
          if (
            !isSafeProviderSessionId(forkedSessionId)
            || forkedSessionId === forkSourceSessionId
          ) {
            throw new Error('ACP owned session/fork returned an invalid new session id');
          }
          if (typeof options.onForkSessionCreated === 'function') {
            await options.onForkSessionCreated(forkedSessionId);
          }
          this.requireOpenBinding(binding);
          await withTimeout(
            connection.closeSession({ sessionId: forkSourceSessionId }),
            this.requestTimeoutMs,
            'ACP fork source session/close',
          );
          this.requireOpenBinding(binding);
          const forkUpdates = binding.subagentStates.get(forkedSessionId);
          const restoredForkSource = this.restoreBindingCheckpoint(binding, forkSourceCheckpoint, {
            sessionId: forkedSessionId,
          });
          if (!restoredForkSource) {
            throw new Error('ACP fork source checkpoint could not be restored');
          }
          binding.sessionId = forkedSessionId;
          this.releaseRuntimeSessions(binding);
          this.claimRuntimeSession(binding, forkedSessionId);
          binding.sessionState = restoredForkSource.sessionState;
          binding.subagentStates = restoredForkSource.subagentStates;
          this.resetSubagentControls(binding);
          binding.patchDecisions = restoredForkSource.patchDecisions;
          delete binding.restartOptions.forkSourceSessionId;
          delete binding.restartOptions.forkSourceCheckpoint;
          delete binding.restartOptions.onForkSessionCreated;
          if (forkUpdates?.updates?.some(
            item => recordValue(item?.update).sessionUpdate === 'available_commands_update',
          )) {
            binding.sessionState.availableCommands = clone(forkUpdates.availableCommands);
            binding.sessionState.commandsAdvertised = true;
          }
          sessionResponse = {
            ...loadedSource,
            ...forked,
            sessionId: forkedSessionId,
            availableCommands: forked.availableCommands,
            modes: forked?.modes || loadedSource?.modes,
            configOptions: forked?.configOptions || loadedSource?.configOptions,
          };
          historyMode = 'fork';
        } else if (requestedSessionId) {
          startupStage = options.historyMode === 'resume' ? 'session_resume' : 'session_load';
          const model = configOverrides.find(change => change.configId === 'model')?.value;
          if (providerAcpConfigPolicy(provider)?.resumeWithSavedModel && typeof model === 'string') {
            const meta = recordValue(sessionRequest._meta);
            sessionRequest._meta = { ...meta, farming: { ...recordValue(meta.farming), resumeModel: model } };
          }
          const capabilities = binding.initializeResponse.agentCapabilities || {};
          try {
            this.claimRuntimeSession(binding, requestedSessionId);
          } catch (error) {
            if (error instanceof ActiveSessionError) sessionIssue = 'session_local_owner';
            throw error;
          }
          // Restrict provider diagnostics to the RPC for this exact session. Replay,
          // checkpoint and configuration errors cannot establish a writer conflict.
          const openStoredSession = async (open: () => Promise<SessionResponse>, label: string) => {
            try {
              return await withTimeout(open(), this.sessionSetupTimeoutMs, label);
            } catch (error) {
              const { code, data } = asErrorLike(error);
              const detail = recordValue(data);
              sessionIssue = getProviderAdapter(provider)?.acp.resumeIssue?.(requestedSessionId, code, detail)
                ?? (code === -32002 && detail.sessionId === requestedSessionId ? 'session_missing' : undefined)
                ?? (code === -32603 ? 'session_internal' : undefined);
              throw error;
            }
          };
          let opened = false;
          let restoredCheckpointState = null;
          let restoredCheckpoint = null;
          let saved: { state: unknown } | null = internal.recoveryCheckpoint ? { state: internal.recoveryCheckpoint } : null;
          let savedForkOrigin: unknown = null;
          let savedModelChanges: unknown = null;
          let savedInputCheckpoint: unknown = null;
          if (this.checkpointStore || saved) {
            if (!saved && this.checkpointStore) saved = await this.checkpointStore.load(
              this.checkpointIdentity(binding, requestedSessionId),
              { allowDirty: true },
            );
            this.requireOpenBinding(binding);
            const checkpoint = recordValue(saved?.state);
            savedForkOrigin = recordValue(checkpoint.version === 2 ? checkpoint.sessionState : checkpoint).forkOrigin;
            savedModelChanges = recordValue(checkpoint.version === 2 ? checkpoint.sessionState : checkpoint).modelChanges;
            savedInputCheckpoint = checkpoint.version === 2 ? checkpoint.sessionState : checkpoint;
            if (!saved && options.forkOriginSessionId && this.checkpointStore) {
              const source = await this.checkpointStore.load(
                this.checkpointIdentity(binding, options.forkOriginSessionId), { allowDirty: true },
              );
              this.requireOpenBinding(binding);
              const sourceCheckpoint = recordValue(source?.state);
              savedInputCheckpoint = sourceCheckpoint.version === 2 ? sourceCheckpoint.sessionState : sourceCheckpoint;
            }
            const shouldRestoreCheckpoint = options.historyMode === 'checkpoint'
              || (
                options.historyMode !== 'resume'
                && !capabilities.loadSession
                && Boolean(capabilities.sessionCapabilities?.resume)
              );
            if (shouldRestoreCheckpoint && saved?.state) {
              restoredCheckpoint = this.restoreBindingCheckpoint(
                binding,
                recordValue(saved.state) as AcpCheckpoint,
                { sessionId: requestedSessionId },
              );
              restoredCheckpointState = restoredCheckpoint?.sessionState || null;
              if (restoredCheckpoint?.deferredConfigChanges instanceof Map) {
                binding.deferredConfigChanges = restoredCheckpoint.deferredConfigChanges;
              }
              binding.deferredModeId = String(restoredCheckpoint?.deferredModeId || '');
            }
          }
          if (!opened && options.historyMode !== 'resume' && capabilities.loadSession) {
            const replayRevisionBase = Math.max(revisionBase, Number(restoredCheckpointState?.revision || 0));
            binding.sessionId = requestedSessionId;
            binding.sessionState = new AcpSessionState({
              provider,
              sessionId: requestedSessionId,
              cwd: binding.cwd,
              maxUpdates: this.maxUpdates,
              revisionBase: replayRevisionBase,
              resetBeforeRevision: replayRevisionBase,
            });
            binding.historyReplayActive = true;
            try {
              sessionResponse = await openStoredSession(() => connection.loadSession(sessionRequest), 'ACP session/load');
              this.requireOpenBinding(binding);
              if (providerAcpHistoryReplayPolicy(provider)?.waitForNotifications) {
                await this.waitForHistoryReplay(binding);
              }
              this.requireOpenBinding(binding);
            } finally {
              binding.historyReplayActive = false;
            }
            binding.sessionState.finishHistoryReplay();
            binding.sessionState.restoreTrustedInputMetadata(savedInputCheckpoint);
            const details = this.replayDetails.get(this.sessionOwnershipKey(binding, requestedSessionId));
            if (details) binding.sessionState.restoreReplayDetails(details);
            binding.codexInlineVisualizationStreams.clear();
            if (providerAcpHistoryReplayPolicy(provider)?.restoreMissingCheckpointMedia && restoredCheckpointState) {
              restoreMissingHistoryMedia(binding.sessionState, restoredCheckpointState);
            }
            binding.sessionState.restoreForkOrigin(savedForkOrigin);
            binding.sessionState.restoreModelChanges(savedModelChanges);
            this.restorePatchDecisions(binding, restoredCheckpoint?.patchDecisions);
            historyMode = 'load';
            opened = true;
          } else if (!opened && capabilities.sessionCapabilities?.resume) {
            startupStage = 'session_resume';
            binding.sessionId = requestedSessionId;
            const hasFullCheckpoint = Boolean(
              restoredCheckpointState && recordValue(saved?.state).metadataOnly !== true,
            );
            if (hasFullCheckpoint && restoredCheckpointState) {
              if (restoredCheckpointState.revision < revisionBase) {
                restoredCheckpointState.revision = revisionBase;
              }
              binding.sessionState = restoredCheckpointState;
              binding.subagentStates = restoredCheckpoint?.subagentStates || new Map();
              this.resetSubagentControls(binding);
              this.restorePatchDecisions(binding, restoredCheckpoint?.patchDecisions);
            } else {
              const replayRevisionBase = Math.max(revisionBase, Number(restoredCheckpointState?.revision || 0));
              binding.sessionState = new AcpSessionState({
                provider,
                sessionId: requestedSessionId,
                cwd: binding.cwd,
                maxUpdates: this.maxUpdates,
                revisionBase: replayRevisionBase,
                resetBeforeRevision: replayRevisionBase,
              });
              if (options.historyMode !== 'resume' && provider === 'dsh') {
                const replayUpdates = readDshSessionReplayUpdates(binding.providerHomePath, requestedSessionId);
                if (replayUpdates.length > 0) {
                  for (const update of replayUpdates) {
                    binding.sessionState.apply(
                      { sessionId: requestedSessionId, update },
                      { receivedAt: null },
                    );
                  }
                  binding.sessionState.finishHistoryReplay();
                }
              }
              binding.sessionState.restoreTrustedInputMetadata(savedInputCheckpoint);
              this.restorePatchDecisions(binding, restoredCheckpoint?.patchDecisions);
            }
            sessionResponse = await openStoredSession(() => connection.resumeSession(sessionRequest), 'ACP session/resume');
            this.requireOpenBinding(binding);
            binding.sessionState.restoreForkOrigin(savedForkOrigin);
            binding.sessionState.restoreModelChanges(savedModelChanges);
            historyMode = hasFullCheckpoint ? 'checkpoint' : 'resume';
            opened = true;
          } else {
            if (!opened) throw new Error(`${provider} ACP Agent cannot load or resume session ${requestedSessionId}`);
          }
          // Never import a parent's objective through fork input metadata.
          const savedState = recordValue(saved?.state);
          binding.sessionState.restoreGoalMetadata(savedState.version === 2 ? savedState.sessionState : savedState);
        } else {
          startupStage = 'session_new';
          sessionResponse = await this.openUnknownRuntimeSession(runtime, binding, async () => {
            const response = await withTimeout(
              connection.newSession(binding.sessionRequestOptions),
              this.sessionSetupTimeoutMs,
              'ACP session/new'
            );
            this.requireOpenBinding(binding);
            const returnedSessionId = String(response.sessionId || '').trim();
            if (!isSafeProviderSessionId(returnedSessionId)) {
              binding.untrustedSessionId = returnedSessionId;
              throw new Error('ACP session/new returned an invalid resumable session id');
            }
            binding.sessionId = returnedSessionId;
            this.claimRuntimeSession(binding, returnedSessionId);
            const preOpenUpdates = binding.preOpenUpdates.filter(item => item.sessionId === returnedSessionId);
            binding.preOpenUpdates = [];
            binding.sessionState = new AcpSessionState({ provider, sessionId: binding.sessionId, cwd: binding.cwd, maxUpdates: this.maxUpdates });
            for (const item of preOpenUpdates) {
              binding.sessionState.apply(item.notification, { receivedAt: item.receivedAt });
            }
            return response;
          });
        }
        this.requireOpenBinding(binding);
        startupStage = 'configure';
        const normalizeModes = getProviderAdapter(provider)?.acp.normalizeModes;
        binding.modes = (normalizeModes
          ? normalizeModes(sessionResponse?.modes || null, recordValue(binding.initializeResponse.agentInfo))
          : sessionResponse?.modes) as SessionResponse['modes'] || null;
        binding.configOptions = this.normalizeClientPermissionOptions(binding, sessionResponse?.configOptions || []);
        const initializedSessionState = this.requireSessionState(binding);
        const responseAvailableCommands = (sessionResponse as SessionResponse & { availableCommands?: unknown })?.availableCommands;
        if (
          Array.isArray(responseAvailableCommands)
          && responseAvailableCommands.length > 0
          && !initializedSessionState.commandsAdvertised
        ) {
          initializedSessionState.availableCommands = JSON.parse(JSON.stringify(responseAvailableCommands));
          initializedSessionState.commandsAdvertised = true;
        }
        const goalInitialization = this.goals.initialize(binding);
        if (goalInitialization) {
          await goalInitialization;
          this.requireOpenBinding(binding);
        }
        if (options.forkOriginSessionId) {
          initializedSessionState.captureForkOrigin(options.forkOriginSessionId);
          // Publish a usable child only after its lineage boundary is durable.
          await this.writeCheckpoint(binding);
        }
        initializedSessionState.currentModeId = String(binding.modes?.currentModeId || '');
        initializedSessionState.configOptions = JSON.parse(JSON.stringify(binding.configOptions));
        this.syncSessionPermissionMode(binding);
        const configPolicy = providerAcpConfigPolicy(provider);
        const launchConfigIds = new Set<string>();
        if (configPolicy?.launchModelAndReasoning || options.model || options.reasoningEffort) {
          const changes: SessionConfigChange[] = [];
          if (options.model && options.model !== 'config') {
            const modelOption = binding.configOptions.find(option => (
              option.type === 'select'
              && (
                option.category === 'model'
                || /(^|[\s_-])model([\s_-]|$)/i.test(`${option.id} ${option.name || ''}`)
              )
            ));
            if (!modelOption) {
              throw new Error(`${provider} ACP Agent did not advertise a Model configuration option`);
            }
            changes.push({ configId: modelOption.id, value: options.model });
          }
          if (options.reasoningEffort && options.reasoningEffort !== 'config') {
            const reasoningOption = binding.configOptions.find(option => (
              option.type === 'select'
              && (
                option.category === 'thought_level'
                || /(reasoning|thought|effort)/i.test(`${option.id} ${option.name || ''}`)
              )
            ));
            if (!reasoningOption && !options.model) {
              throw new Error(`${provider} ACP Agent did not advertise a Reasoning configuration option`);
            }
            changes.push({ configId: reasoningOption?.id || 'thought_level', value: options.reasoningEffort });
          }
          if (changes.length > 0) {
            const appliedResult = await this.applySessionConfigOptionsNow(binding, changes);
            const appliedList = Array.isArray(appliedResult?.appliedConfigOptions)
              ? appliedResult.appliedConfigOptions
              : [];
            if (appliedList.length > 0) {
              for (const entry of appliedList) {
                if (entry.status !== 'omitted') launchConfigIds.add(entry.appliedConfigId || entry.configId);
              }
            } else {
              for (const change of changes) launchConfigIds.add(change.configId);
            }
          }
        }
        if (configPolicy?.approvalModes) {
          const modeId = configPolicy.approvalModes[binding.approvalMode];
          const approvalOption = this.findApprovalConfigOption(binding.configOptions, configPolicy);
          const availableModes = Array.isArray(binding.modes?.availableModes)
            ? binding.modes.availableModes
            : [];
          if (modeId && approvalOption) {
            if (!sessionConfigSelectValues(approvalOption).includes(modeId)) {
              throw new Error(`${provider} ACP Agent did not advertise permission mode ${modeId}`);
            }
            // The config response is authoritative for the Composer as well as
            // execution. set_mode alone may leave that option at its old value.
            await this.applySessionConfigOption(binding, approvalOption.id, modeId, { maxAttempts: 1 });
            launchConfigIds.add(approvalOption.id);
          } else if (modeId && !configPolicy.approvalConfigId && binding.modes) {
            if (!availableModes.some(mode => String(recordValue(mode).id || '') === modeId)) {
              throw new Error(`${provider} ACP Agent did not advertise permission mode ${modeId}`);
            }
            if (String(binding.modes.currentModeId || '') !== modeId) {
              await this.setSessionModeNow(binding, modeId);
            }
          }
        }
        if (options.serviceTier && options.serviceTier !== 'config') {
          const tierOption = binding.configOptions.find(option => option.id === configPolicy?.serviceTier?.configId);
          const fastOption = tierOption || binding.configOptions.find(option => (
            option.type === 'boolean'
            && /(fast|speed)/i.test(`${option.id || ''} ${option.name || ''} ${option.category || ''}`)
          ));
          const fastEnabled = (configPolicy?.serviceTier?.enabledValues || ['priority', 'fast']).includes(options.serviceTier);
          const value = fastOption?.type === 'select' ? (options.serviceTier === 'fast' ? 'priority' : options.serviceTier) : fastEnabled;
          if (configPolicy?.serviceTier && options.serviceTier !== 'default' && !fastEnabled
            && (!fastOption || fastOption.type !== 'select' || !sessionConfigSelectValues(fastOption).includes(options.serviceTier))) {
            throw new Error(`The current model does not offer service tier ${options.serviceTier}`);
          }
          if (fastOption && fastOption.currentValue !== value) {
            await this.applySessionConfigOption(binding, fastOption.id, value, { emit: false });
          }
          if (fastOption) launchConfigIds.add(fastOption.id);
        }
        if (configOverrides.length > 0) await this.restoreSessionConfigOverrides(binding, configOverrides);
        if (historyMode === 'new' && launchConfigIds.size > 0) {
          // Freeze inherited launch choices for this Session so process recovery
          // does not depend on later Home defaults or provider persistence.
          this.rememberSessionConfigOverrides(binding, binding.configOptions
            .filter(option => launchConfigIds.has(option.id)
              && !configOverrides.some(override => override.configId === option.id))
            .flatMap(option => option.currentValue === undefined
              ? [] : [{ configId: option.id, value: option.currentValue }]));
        }
        this.requireOpenBinding(binding);
        binding.state = 'idle';
        const modelRecoveryError = this.savedSessionModelError(binding);
        if (modelRecoveryError) {
          binding.state = 'error';
          binding.error = modelRecoveryError;
          binding.stopReason = 'error';
          binding.retryableReconnect = isSafeProviderSessionId(binding.sessionId);
        }
        binding.updatedAt = new Date().toISOString();
        this.scheduleCheckpoint(binding, { exact: true });
        this.emitRuntime(binding);
        this.emitSession(binding);
        if (historyMode === 'new') {
          binding.nativeWorkHydrationState = 'complete';
        } else if (binding.state === 'idle') {
          const hydration = this.reconcileNativeBackgroundWork(binding);
          binding.nativeWorkHydration = hydration;
          void hydration.finally(() => {
            if (binding.nativeWorkHydration === hydration) binding.nativeWorkHydration = null;
          });
        }
        void this.flushDeferredSessionChanges(binding);
        // A successful prepare consumes any reconnect reservation it carried.
        this.reconnectReservations.delete(agentId);
        return {
          sessionId: binding.sessionId,
          historyMode,
          protocolVersion: binding.initializeResponse.protocolVersion,
          agentInfo: binding.initializeResponse.agentInfo || null,
          capabilities: binding.initializeResponse.agentCapabilities || {},
          adapter: launch,
          configOverrides: normalizeSessionConfigChanges(binding.restartOptions.configOverrides),
        };
      };
      try {
        return await completeSessionSetup();
      } catch (error) {
        // ACP -32000 rejects session creation before a session exists. Keep the
        // initialized connection so its advertised authentication can complete.
        if (options.identityOnly !== true && !requestedSessionId && !forkSourceSessionId
          && !binding.sessionId && !binding.untrustedSessionId
          && asErrorLike(error).code === -32000
          && binding.initializeResponse.authMethods?.length && this.isOpenBinding(binding)) {
          binding.pendingSessionSetup = async () => { await completeSessionSetup(); };
          binding.state = 'error';
          binding.error = acpErrorMessage(error);
          binding.stopReason = 'error';
          binding.updatedAt = new Date().toISOString();
          this.emitRuntime(binding);
          this.emitSession(binding);
          return {
            sessionId: '', historyMode: 'authentication',
            protocolVersion: binding.initializeResponse.protocolVersion,
            agentInfo: binding.initializeResponse.agentInfo || null,
            capabilities: binding.initializeResponse.agentCapabilities || {},
            adapter: launch, configOverrides,
          };
        }
        throw error;
      }
    } catch (error) {
      const runtimeError = new Error(acpErrorMessage(error), { cause: error });
      Object.defineProperties(runtimeError, {
        startupStage: { value: asErrorLike(error).startupStage || startupStage },
        startupCode: { value: asErrorLike(error).code ?? asErrorLike(error).cause?.code },
        sessionIssue: { value: sessionIssue },
      });
      const startupCleanupError = asErrorLike(error).adapterCleanupError;
      if (startupCleanupError) {
        Object.defineProperty(runtimeError, 'adapterCleanupError', {
          value: startupCleanupError,
          enumerable: false,
          configurable: true,
        });
      }
      if (binding.runtime?.shared && !binding.runtime.exited) {
        binding.state = 'error';
        binding.error = runtimeError.message;
        binding.stopReason = 'error';
        binding.updatedAt = new Date().toISOString();
        this.emitRuntime(binding);
      } else {
        this.handleExit(binding, runtimeError);
      }
      if (options.identityOnly === true) {
        const returnedIdentity = binding.sessionId || binding.untrustedSessionId;
        const identity = returnedIdentity
          ? {
              provider,
              executable: options.executable || getProviderAdapter(provider)?.executable,
              env: binding.env,
              cwd: binding.cwd,
              sessionId: returnedIdentity,
              producerStopped: false,
            }
          : null;
        let producerStopped = false;
        try {
          await this.unregisterAgentAndWait(agentId);
          producerStopped = true;
          if (identity) identity.producerStopped = true;
        } catch (cleanupError) {
          Object.defineProperty(runtimeError, 'adapterCleanupError', {
            value: cleanupError,
            enumerable: false,
            configurable: true,
          });
          if (identity) attachProviderSessionIdentity(runtimeError, identity);
        }
        if (identity && producerStopped && isSafeProviderSessionId(identity.sessionId)) {
          try {
            await this.deleteProviderSessionIdentity(identity);
          } catch (rollbackError) {
            attachProviderSessionIdentity(runtimeError, identity, rollbackError);
          }
        } else if (identity && producerStopped) {
          attachProviderSessionIdentity(runtimeError, identity);
        }
      } else {
        let runtimeCleanupVerified = false;
        try {
          if (this.isCurrentBinding(binding)) {
            if (!binding.runtime) {
              this.bindings.delete(agentId);
              runtimeCleanupVerified = true;
            } else {
              runtimeCleanupVerified = await this.unregisterAgentAndWait(agentId, binding);
            }
          } else {
            const detachedRuntime = binding.runtime;
            this.releaseRuntimeSessions(binding);
            detachedRuntime?.bindings.delete(binding.agentId);
            detachedRuntime?.handlers.delete(binding.agentId);
            if (!detachedRuntime || detachedRuntime.bindings.size === 0) {
              try {
                binding.connection?.close();
              } catch {
                // Process-tree cleanup below remains authoritative.
              }
              await this.stopProcessTreeAndWait(detachedRuntime || binding);
            }
            runtimeCleanupVerified = true;
          }
        } catch (cleanupError) {
          Object.defineProperty(runtimeError, 'adapterCleanupError', {
            value: cleanupError,
            enumerable: false,
            configurable: true,
          });
        }
        Object.defineProperties(runtimeError, {
          runtimeCleanupAttempted: {
            value: true,
            enumerable: false,
            configurable: true,
          },
          runtimeCleanupVerified: {
            value: runtimeCleanupVerified === true,
            enumerable: false,
            configurable: true,
          },
        });
        if (!runtimeCleanupVerified && !this.isCurrentBinding(binding)) {
          try {
            binding.connection?.close();
          } catch {
            // The detached binding remains only as an error cleanup handle.
          }
        }
      }
      throw runtimeError;
    }
  }

  async createSessionIdentity(
    options: PrepareAgentOptions = {},
  ): Promise<ProviderSessionIdentityResult> {
    const agentId = `provider-session-${crypto.randomUUID()}`;
    let prepared = null;
    let result = null;
    let failure = null;
    let identity = null;
    try {
      prepared = await this.prepareAgent({
        ...options,
        agentId,
        identityOnly: true,
        sessionId: '',
      });
      const binding = this.requireBinding(agentId);
      identity = {
        provider: String(options.provider || '').trim().toLowerCase(),
        executable: options.executable || getProviderAdapter(options.provider)?.executable,
        env: binding.env,
        cwd: binding.cwd,
        sessionId: prepared.sessionId,
        producerStopped: false,
      };
      result = {
        ...prepared,
        sessionRequestOptions: this.getSessionRequestOptions(agentId),
      };
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error || 'Provider session identity failed'));
    }

    if (prepared) {
      let producerStopped = false;
      try {
        await this.unregisterAgentAndWait(agentId);
        producerStopped = true;
        if (identity) identity.producerStopped = true;
      } catch (cleanupError) {
        if (!failure) {
          failure = cleanupError instanceof Error
            ? cleanupError
            : new Error(String(cleanupError || 'ACP identity adapter cleanup failed'));
        } else {
          Object.defineProperty(failure, 'adapterCleanupError', {
            value: cleanupError,
            enumerable: false,
            configurable: true,
          });
        }
        if (identity) failure = attachProviderSessionIdentity(failure, identity);
      }
      if (failure && identity?.sessionId && producerStopped) {
        try {
          await this.deleteProviderSessionIdentity(identity);
        } catch (rollbackError) {
          failure = attachProviderSessionIdentity(failure, identity, rollbackError);
        }
      }
    }
    if (failure) throw failure;
    if (!result) {
      throw new Error('Provider session identity completed without a result');
    }
    return result;
  }

  isCurrentBinding(binding: AcpBinding) {
    return Boolean(binding) && this.bindings.get(binding.agentId) === binding;
  }

  requireCurrentBinding(binding: AcpBinding) {
    if (!this.isCurrentBinding(binding)) {
      throw new Error('ACP Agent binding is no longer active');
    }
    return binding;
  }

  isOpenBinding(binding: AcpBinding) {
    return this.isCurrentBinding(binding) && binding.exited !== true;
  }

  requireOpenBinding(binding: AcpBinding) {
    if (this.disposing || this.disposed) throw new Error('ACP runtime is shutting down');
    this.requireCurrentBinding(binding);
    if (binding.exited) throw new Error('ACP Agent connection is closed');
    return binding;
  }

  isCurrentTurn(binding: AcpBinding, turn: AcpTurn | null) {
    return this.isOpenBinding(binding) && binding.activeTurn === turn;
  }

  requireCurrentTurn(
    binding: AcpBinding,
    turn: AcpTurn | null,
    phases: readonly string[] | null = null,
  ): asserts turn is AcpTurn {
    this.requireOpenBinding(binding);
    if (
      binding.activeTurn !== turn
      || (Array.isArray(phases) && !phases.includes(turn?.phase))
    ) {
      throw new Error('No active ACP turn to steer');
    }
  }

  beginTurn(binding: AcpBinding): AcpTurn {
    this.requireOpenBinding(binding);
    if (binding.activeTurn) throw new Error(`ACP Agent is not ready (${binding.state})`);
    this.flushPendingDeferredWakePassive(binding);
    binding.independentWorkGeneration += 1;
    let resolveCompletion;
    const completion = new Promise(resolve => {
      resolveCompletion = resolve;
    });
    const turn = {
      id: binding.nextTurnId++,
      startedAt: Date.now(),
      phase: 'admitting',
      previousState: binding.state,
      providerSettled: false,
      nativeCompleted: false,
      controlTail: Promise.resolve(),
      cancelPromise: null,
      completion,
      resolveCompletion,
    };
    binding.activeTurn = turn;
    return turn;
  }

  finishTurn(binding: AcpBinding, turn: AcpTurn, result: unknown, flushConfig = true) {
    if (binding.activeTurn !== turn) return false;
    const state = binding.sessionState;
    if (turn.managedGoalVersion === state?.goalVersion && (state?.localGoal === 'prompt' || state?.localGoal === 'command') && state.goal) {
      state.setLocalGoal(state.localGoal, { ...state.goal, status: binding.stopReason === 'end_turn' ? 'waiting' : 'paused' });
    }
    this.rejectUndeliveredSteers(turn);
    turn.background?.close();
    binding.activeTurn = null;
    binding.codexInlineVisualizationStreams.clear();
    turn.phase = 'completed';
    turn.resolveCompletion?.(result);
    if (flushConfig) void this.flushDeferredSessionChanges(binding);
    return true;
  }

  awaitedWork(binding: AcpBinding) {
    const turn = binding.activeTurn;
    const tasks: { id: string; title: string; command: string; terminalId: string; canStop: boolean; stopMode?: 'agent'; taskReference?: string }[] = [];
    if (!turn) return tasks;
    const terminalReferences = new Map<string, number>();
    const recordTerminalReferences = (entry: TranscriptEntry) => {
      const ids = (entry.content || []).flatMap(block => block.type === 'terminal' && typeof block.terminalId === 'string' ? [block.terminalId] : []);
      for (const id of ids) terminalReferences.set(id, (terminalReferences.get(id) || 0) + 1);
      return ids;
    };
    for (const entry of binding.detachedCommands.values()) recordTerminalReferences(entry);
    for (const id of turn.background?.commandIds ?? turn.commandIds ?? []) {
      const entry = binding.sessionState.toolEntries.get(id);
      if (!entry) continue;
      const native = binding.agentTasks?.descriptor(entry);
      if (!turn.background && !native) continue;
      const input = recordValue(entry.rawInput);
      const command = input.command || input.CommandLine;
      const terminals = recordTerminalReferences(entry);
      tasks.push({
        id: `awaited:${turn.id}:${id}`,
        title: String(entry.title || id).slice(0, 256),
        command: typeof command === 'string' ? command.slice(0, 4096) : '',
        terminalId: terminals.length === 1 ? terminals[0] : '',
        canStop: false,
        ...native,
      });
    }
    for (const task of tasks) {
      if (task.stopMode) continue;
      task.canStop = terminalReferences.get(task.terminalId) === 1 && !binding.detachedCommands.has(task.id)
        && this.clientTerminals.isLiveOwnedTerminal(binding, task.terminalId);
    }
    return tasks;
  }

  clearScheduledTasks(binding: AcpBinding) {
    if (binding.scheduleReconcileTimer) {
      clearTimeout(binding.scheduleReconcileTimer);
      binding.scheduleReconcileTimer = null;
    }
    binding.scheduleReconcileFailures = 0;
    binding.scheduledTasks.clear();
    if (binding.pendingDeferredWake) {
      binding.pendingDeferredWake.settle(false, { passive: true });
    }
  }

  flushPendingDeferredWakePassive(binding: AcpBinding) {
    const pending = binding.pendingDeferredWake;
    if (!pending) return;
    pending.settle(false, { passive: true });
  }

  nextScheduledWakeAt(binding: AcpBinding): number | null {
    let earliest = Infinity;
    for (const item of binding.scheduledTasks.values()) {
      if (typeof item.wakeAt === 'number' && Number.isSafeInteger(item.wakeAt)
        && item.wakeAt > 0 && item.wakeAt <= MAX_VALID_WAKE_AT_MS) {
        earliest = Math.min(earliest, item.wakeAt);
      }
    }
    return Number.isFinite(earliest) ? earliest : null;
  }

  independentTasks(binding: AcpBinding): Map<string, TranscriptEntry> {
    const combined = new Map<string, TranscriptEntry>(binding.detachedCommands);
    for (const [id, item] of binding.scheduledTasks) combined.set(id, item.entry);
    return combined;
  }

  armScheduleReconcile(binding: AcpBinding) {
    if (binding.scheduleReconcileTimer) {
      clearTimeout(binding.scheduleReconcileTimer);
      binding.scheduleReconcileTimer = null;
    }
    const needsHydrationRetry = binding.nativeWorkHydrationState !== 'complete'
      && binding.scheduleReconcileFailures > 0
      && binding.scheduleReconcileFailures <= MAX_INITIAL_HYDRATION_RETRIES;
    if (!this.isOpenBinding(binding) || (binding.scheduledTasks.size === 0 && !needsHydrationRetry)) {
      if (binding.scheduledTasks.size === 0 && binding.nativeWorkHydrationState === 'complete') {
        binding.scheduleReconcileFailures = 0;
      }
      return;
    }
    const policy = acpSessionProviderPolicy(binding.provider);
    if (!policy.liveScheduledTasks) return;
    const earliestWakeAt = this.nextScheduledWakeAt(binding);
    let rawDelayMs: number;
    if (binding.scheduleReconcileFailures > 0) {
      rawDelayMs = Math.min(
        SCHEDULE_RECONCILE_RETRY_BASE_MS * 2 ** Math.min(binding.scheduleReconcileFailures - 1, 4),
        SCHEDULE_RECONCILE_FALLBACK_INTERVAL_MS,
      );
    } else if (earliestWakeAt !== null) {
      rawDelayMs = Math.max(1_000, earliestWakeAt + SCHEDULE_RECONCILE_GRACE_MS - Date.now());
    } else {
      // Cron-only schedules without a concrete wakeAt still get low-frequency
      // reconciliation so missed terminal notifications cannot stick forever.
      rawDelayMs = SCHEDULE_RECONCILE_FALLBACK_INTERVAL_MS;
    }
    const clampedDelayMs = Math.min(rawDelayMs, MAX_SCHEDULE_RECONCILE_DELAY_MS);
    const targetWakeAt = earliestWakeAt;
    binding.scheduleReconcileTimer = setTimeout(() => {
      binding.scheduleReconcileTimer = null;
      if (
        rawDelayMs > MAX_SCHEDULE_RECONCILE_DELAY_MS
        && targetWakeAt !== null
        && Date.now() < targetWakeAt
      ) {
        this.armScheduleReconcile(binding);
        return;
      }
      void this.reconcileScheduledTasks(binding);
    }, clampedDelayMs);
    binding.scheduleReconcileTimer.unref?.();
  }

  async reconcileScheduledTasks(binding: AcpBinding) {
    if (!this.isOpenBinding(binding) || !binding.sessionId) return;
    const policy = acpSessionProviderPolicy(binding.provider);
    if (!policy.liveScheduledTasks) {
      binding.nativeWorkHydrationState = 'complete';
      return;
    }
    const snapshot = await policy.liveScheduledTasks(binding.providerHomePath, binding.sessionId).catch(() => null);
    if (!this.isOpenBinding(binding)) return;
    if (!snapshot) {
      if (binding.nativeWorkHydrationState !== 'complete') {
        binding.nativeWorkHydrationState = 'failed';
      }
      binding.scheduleReconcileFailures += 1;
      this.armScheduleReconcile(binding);
      return;
    }
    if (snapshot.complete) {
      binding.nativeWorkHydrationState = 'complete';
      binding.scheduleReconcileFailures = 0;
    } else {
      if (binding.nativeWorkHydrationState !== 'complete') {
        binding.nativeWorkHydrationState = 'failed';
      }
      binding.scheduleReconcileFailures += 1;
    }
    const live = snapshot.tasks;
    const liveByCallId = new Map(live.map(item => [item.callId, item]));
    let changed = false;
    // Never prune tracked schedules from an incomplete/truncated SQLite snapshot.
    if (snapshot.complete) {
      for (const id of [...binding.scheduledTasks.keys()]) {
        if (!liveByCallId.has(id)) {
          binding.scheduledTasks.delete(id);
          // Do not synthesize a 'completed' tool update: SQLite disappearance
          // alone does not establish exit reason and must not falsely reject Stop.
          binding.agentTasks?.forget(id);
          binding.independentWorkGeneration += 1;
          changed = true;
        }
      }
    }
    for (const item of live) {
      const existing = binding.scheduledTasks.get(item.callId);
      const entry = binding.sessionState.toolEntries.get(item.callId) || existing?.entry || {
        id: item.callId,
        type: 'tool',
        kind: 'other',
        name: 'schedule',
        title: 'Run schedule',
        status: 'in_progress',
        rawInput: {
          ...(item.cronExpression ? { CronExpression: item.cronExpression } : {}),
          ...(item.prompt ? { Prompt: item.prompt } : {}),
          ...(item.isDaemon ? { IsDaemon: true } : {}),
        },
      };
      const nextState: ScheduledTaskState = {
        entry,
        createdAt: item.createdAtMs || existing?.createdAt || Date.now(),
        ...(item.wakeAt !== undefined ? { wakeAt: item.wakeAt } : existing?.wakeAt !== undefined ? { wakeAt: existing.wakeAt } : {}),
        ...(item.cronExpression ? { cronExpression: item.cronExpression } : existing?.cronExpression ? { cronExpression: existing.cronExpression } : {}),
        ...(item.prompt ? { prompt: item.prompt } : existing?.prompt ? { prompt: existing.prompt } : {}),
        ...(item.isDaemon || existing?.isDaemon ? { isDaemon: true } : {}),
      };
      if (
        !existing
        || existing.entry !== entry
        || existing.wakeAt !== nextState.wakeAt
        || existing.cronExpression !== nextState.cronExpression
        || existing.prompt !== nextState.prompt
      ) {
        if (!existing) binding.independentWorkGeneration += 1;
        binding.scheduledTasks.set(item.callId, nextState);
        binding.agentTasks?.observe(entry, true);
        changed = true;
      }
    }
    this.armScheduleReconcile(binding);
    if (changed) {
      binding.sessionState.revision += 1;
      binding.updatedAt = new Date().toISOString();
      this.emitSession(binding);
      this.emitRuntime(binding);
    }
  }

  async reconcileNativeBackgroundWork(binding: AcpBinding) {
    if (!this.isOpenBinding(binding) || !binding.sessionId) return;
    await this.reconcileScheduledTasks(binding);
    if (!this.isOpenBinding(binding) || binding.activeTurn || binding.sessionMutation || binding.state !== 'idle') return;
    const policy = acpSessionProviderPolicy(binding.provider);
    if (!policy.backgroundReplyEndsWithUsage || !policy.hasActiveWork) return;
    const detached = new Set(binding.detachedCommands.keys());
    const active = await policy.hasActiveWork(binding.providerHomePath, binding.sessionId, detached).catch(() => false);
    if (!active || !this.isOpenBinding(binding) || binding.activeTurn || binding.sessionMutation || binding.state !== 'idle') return;
    this.startBackgroundReply(binding, 'background:recover:' + ((binding.nativeTurnSequence || 0) + 1), 'background');
  }

  detachedWorkSnapshot(binding: AcpBinding) {
    const nextWakeAt = this.nextScheduledWakeAt(binding);
    return {
      awaitedTasks: this.awaitedWork(binding).map(({ terminalId: _terminalId, ...task }) => task),
      detachedCommands: binding.detachedCommands.size,
      detachedTasks: [...binding.detachedCommands.entries()].slice(0, 128).map(([id, entry]) => {
        const input = recordValue(entry.rawInput);
        const source = typeof input.sourceToolCallId === 'string' ? binding.sessionState.toolEntries.get(input.sourceToolCallId) : entry;
        const sourceInput = recordValue(source?.rawInput);
        const command = sourceInput.command || sourceInput.CommandLine;
        return { id, title: String(entry.title || id).slice(0, 256),
          command: typeof command === 'string' ? command.slice(0, 4096) : '',
          canStop: acpSessionProviderPolicy(binding.provider).asyncTaskEvents === true && input.canStop === true && id === 'air-task:' + input.asyncTaskId,
          ...binding.agentTasks?.descriptor(entry) };
      }),
      scheduledTaskCount: binding.scheduledTasks.size,
      nextWakeAt,
      scheduledTasks: [...binding.scheduledTasks.entries()].slice(0, 128).map(([id, item]) => {
        const label = item.prompt || (item.cronExpression ? `Cron ${item.cronExpression}` : String(item.entry.title || 'Scheduled wake'));
        return {
          id,
          kind: 'schedule' as const,
          title: String(item.entry.title || 'Scheduled wake').slice(0, 256),
          command: label.slice(0, 4096),
          ...(item.wakeAt !== undefined ? { wakeAt: item.wakeAt } : {}),
          ...(item.cronExpression ? { cronExpression: item.cronExpression } : {}),
          canStop: false,
          ...binding.agentTasks?.descriptor(item.entry),
        };
      }),
    };
  }

  canStartAutonomousReplySync(binding: AcpBinding): boolean {
    if (binding.activeTurn || binding.sessionMutation || binding.state !== 'idle') return false;
    if (binding.stopReason === 'end_turn') return true;
    // After reconnect (stopReason === '') or cancellation, passive timers,
    // detached tasks, or an elapsed cancel window are NOT proof of resumed
    // execution. Only a schedule that just completed in this live epoch or
    // explicit native verification can open an autonomous turn.
    return binding.stopReason === ''
      && Date.now() - binding.lastCompletedScheduleAt <= RECENT_SCHEDULE_WAKE_WINDOW_MS;
  }

  canVerifyDeferredAutonomousWake(binding: AcpBinding): boolean {
    if (binding.activeTurn || binding.sessionMutation || binding.state !== 'idle' || binding.nativeWorkHydration) return false;
    const policy = acpSessionProviderPolicy(binding.provider);
    if (!policy.backgroundReplyEndsWithUsage || !policy.hasActiveWork) return false;
    if (binding.stopReason === '') return true;
    if (binding.stopReason === 'cancelled') {
      return Date.now() >= binding.lastCancelledAt + AUTONOMOUS_WAKE_CANCEL_GRACE_MS;
    }
    return false;
  }

  startDeferredAutonomousWakeCheck(
    binding: AcpBinding,
    id: string,
    trigger: string,
    firstNotification: UnknownRecord,
    receivedAt: number,
    replayOne: (notification: UnknownRecord, receivedAt: number, suppressAutonomousStart: boolean) => void,
  ) {
    const policy = acpSessionProviderPolicy(binding.provider);
    let resolvePromise: (() => void) | null = null;
    const promise = new Promise<void>(resolve => { resolvePromise = resolve; });
    let timeoutHandle: NodeJS.Timeout | null = null;
    let settled = false;
    const pending: PendingDeferredWake = {
      id,
      trigger,
      turnCounter: binding.nextTurnId,
      sessionId: binding.sessionId,
      notifications: [{ notification: firstNotification, receivedAt }],
      replay: suppressAutonomousStart => {
        for (const item of pending.notifications) {
          replayOne(item.notification, item.receivedAt, suppressAutonomousStart);
        }
      },
      promise,
      settle: (active, options) => {
        if (settled) return;
        settled = true;
        if (timeoutHandle) {
          clearTimeout(timeoutHandle);
          timeoutHandle = null;
        }
        if (binding.pendingDeferredWake === pending) {
          binding.pendingDeferredWake = null;
        }
        try {
          if (this.isOpenBinding(binding) && binding.sessionId === pending.sessionId) {
            if (!options?.passive && active && !binding.activeTurn && !binding.sessionMutation
              && binding.state === 'idle' && binding.nextTurnId === pending.turnCounter) {
              this.startBackgroundReply(binding, pending.id, pending.trigger);
            }
            pending.replay(true);
            if (options?.overflowed) {
              // Track follow-up authoritative reconciliation BEFORE resolving
              // pending.promise so non-forced idle release awaits it instead of
              // unregistering a genuinely waking Agent after timeout or overflow.
              if (policy.liveScheduledTasks) {
                binding.nativeWorkHydrationState = 'unknown';
              }
              const hydration = this.reconcileNativeBackgroundWork(binding);
              binding.nativeWorkHydration = hydration;
              void hydration.finally(() => {
                if (binding.nativeWorkHydration === hydration) binding.nativeWorkHydration = null;
              });
            }
          }
        } finally {
          resolvePromise?.();
        }
      },
    };
    binding.pendingDeferredWake = pending;
    binding.independentWorkGeneration += 1;
    timeoutHandle = setTimeout(() => {
      timeoutHandle = null;
      pending.settle(false, { overflowed: true });
    }, DEFERRED_WAKE_VERIFY_TIMEOUT_MS);
    timeoutHandle.unref?.();
    void (async () => {
      let active = false;
      try {
        const detached = new Set(binding.detachedCommands.keys());
        if (policy.hasActiveWork) {
          active = await policy.hasActiveWork(binding.providerHomePath, pending.sessionId, detached).catch(() => false);
        }
      } finally {
        pending.settle(active);
      }
    })();
  }

  observeBackgroundWork(
    binding: AcpBinding,
    update: TranscriptEntry,
    toolId: string,
    entry: TranscriptEntry | undefined,
    previousStatus: unknown,
    appendedEntry?: TranscriptEntry,
    suppressAutonomousStart = false,
  ) {
    let turn = binding.activeTurn;
    const policy = acpSessionProviderPolicy(binding.provider);
    const previousDetached = binding.detachedCommands.size;
    const previousScheduled = binding.scheduledTasks.size;
    const previousNextWakeAt = this.nextScheduledWakeAt(binding);
    const kind = String(update.sessionUpdate);
    const canStartAutonomousReply = !suppressAutonomousStart && this.canStartAutonomousReplySync(binding);
    const wakeTrigger = Date.now() - binding.lastCompletedScheduleAt <= RECENT_SCHEDULE_WAKE_WINDOW_MS ? 'schedule' : 'background';
    if (!turn && !binding.sessionMutation && binding.state === 'idle') {
      const taskId = policy.backgroundNotificationId?.(update);
      if (taskId) this.applyBackgroundTurn(binding, 'notification:' + taskId, 'started', undefined, 'notification', appendedEntry);
      turn = binding.activeTurn;
    }
    let followupTool = false;
    if (entry && (kind === 'tool_call' || kind === 'tool_call_update')) {
      const input = recordValue(entry.rawInput);
      const scheduleInfo = policy.scheduleTool?.(entry) || null;
      const existing = binding.scheduledTasks.get(toolId);
      const isAgyStoppableTool = Boolean(scheduleInfo || existing)
        || (Boolean(policy.commandOwnership(entry))
          && (typeof input.CommandLine === 'string' || typeof input.Script === 'string' || typeof input.ScriptPath === 'string'));
      binding.agentTasks?.observe(entry, isAgyStoppableTool);
      const airTask = policy.asyncTaskEvents && toolId === 'air-task:' + input.asyncTaskId;
      if (airTask && input.taskType === 'turn') {
        if (!turn || turn.providerInitiated && turn.nativeTurnId === toolId) {
          const status = entry.status === 'in_progress' ? 'started' : entry.status;
          this.applyBackgroundTurn(binding, toolId, String(status), undefined, 'background', appendedEntry);
          turn = binding.activeTurn;
        }
      } else if (scheduleInfo || existing) {
        if (['pending', 'in_progress'].includes(String(entry.status))) {
          if (scheduleInfo) {
            const createdAt = existing?.createdAt
              ?? (typeof entry.lastActivityAt === 'number' && Number.isFinite(entry.lastActivityAt) ? entry.lastActivityAt : Date.now());
            const computedWake = scheduleInfo.durationSeconds !== undefined
              ? createdAt + Math.round(scheduleInfo.durationSeconds * 1000)
              : existing?.wakeAt;
            const wakeAt = typeof computedWake === 'number' && Number.isSafeInteger(computedWake)
              && computedWake > 0 && computedWake <= MAX_VALID_WAKE_AT_MS
              ? computedWake
              : undefined;
            if (!existing) binding.independentWorkGeneration += 1;
            binding.scheduledTasks.set(toolId, {
              entry,
              createdAt,
              ...(wakeAt !== undefined ? { wakeAt } : {}),
              ...(scheduleInfo.cronExpression ? { cronExpression: scheduleInfo.cronExpression } : existing?.cronExpression ? { cronExpression: existing.cronExpression } : {}),
              ...(scheduleInfo.prompt ? { prompt: scheduleInfo.prompt } : existing?.prompt ? { prompt: existing.prompt } : {}),
              ...(scheduleInfo.isDaemon || existing?.isDaemon ? { isDaemon: true } : {}),
            });
            this.armScheduleReconcile(binding);
          }
        } else if (existing && binding.scheduledTasks.delete(toolId)) {
          binding.independentWorkGeneration += 1;
          this.armScheduleReconcile(binding);
          if (entry.status === 'completed') {
            binding.lastCompletedScheduleAt = Date.now();
            const cancelBlocked = binding.stopReason === 'cancelled'
              && Date.now() < binding.lastCancelledAt + AUTONOMOUS_WAKE_CANCEL_GRACE_MS;
            if (!cancelBlocked && !turn && !binding.sessionMutation && binding.state === 'idle' && policy.backgroundReplyEndsWithUsage && policy.hasPendingWake) {
              const wakeId = 'background:schedule:' + toolId;
              const fenceTurnId = binding.nextTurnId;
              const fenceSessionId = binding.sessionId;
              void policy.hasPendingWake(binding.providerHomePath, fenceSessionId, existing.createdAt).then(pending => {
                if (pending && this.isOpenBinding(binding) && binding.sessionId === fenceSessionId
                  && binding.nextTurnId === fenceTurnId && !binding.activeTurn && !binding.sessionMutation && binding.state === 'idle') {
                  this.startBackgroundReply(binding, wakeId, 'schedule');
                }
              }).catch(() => {});
            }
          }
        }
      } else {
        const ownership = airTask ? 'detached' : policy.commandOwnership(entry);
        const isRootTool = !entry._meta?.subagent_session_info && !entry._meta?.farming?.nativeSubagent;
        if (airTask && typeof input.sourceToolCallId === 'string') {
          if (binding.detachedCommands.delete(input.sourceToolCallId)) binding.independentWorkGeneration += 1;
          turn?.commandIds?.delete(input.sourceToolCallId);
          turn?.background?.release(input.sourceToolCallId);
        }
        if (ownership === 'detached' && ['pending', 'in_progress'].includes(String(entry.status))) {
          turn?.background?.release(toolId);
          if (!binding.detachedCommands.has(toolId)) binding.independentWorkGeneration += 1;
          binding.detachedCommands.set(toolId, entry);
        } else if (binding.detachedCommands.delete(toolId) && policy.backgroundReplyEndsWithUsage
          && (entry.status === 'completed' || entry.status === 'failed')) {
          binding.independentWorkGeneration += 1;
          if (canStartAutonomousReply) {
            this.startBackgroundReply(binding, 'background:' + toolId, 'background');
            turn = binding.activeTurn;
          }
        } else if (policy.backgroundReplyEndsWithUsage && isRootTool && (
          (ownership === 'awaited' && previousStatus === 'in_progress' && (entry.status === 'completed' || entry.status === 'failed'))
          || (kind === 'tool_call' && previousStatus === undefined && ownership !== 'detached' && ['pending', 'in_progress'].includes(String(entry.status)))
        )) {
          const insertBefore = kind === 'tool_call' && previousStatus === undefined ? appendedEntry : undefined;
          if (canStartAutonomousReply) {
            this.startBackgroundReply(binding, 'background:' + toolId, wakeTrigger, { insertBeforeEntry: insertBefore });
            turn = binding.activeTurn;
          }
        }
        followupTool = Boolean(turn?.background && (!ownership || (ownership === 'awaited' && entry.status === 'pending'))
          && kind === 'tool_call' && previousStatus === undefined && isRootTool);
        if (turn && ownership === 'awaited' && entry.status === 'in_progress'
          && (previousStatus === undefined || previousStatus === 'pending' || turn.commandIds?.has(toolId))) {
          (turn.commandIds ??= new Set()).add(toolId);
        }
      }
    } else if (policy.backgroundReplyEndsWithUsage
      && (kind === 'agent_thought_chunk' || kind === 'agent_message_chunk')) {
      const wakeId = 'background:wake:' + ((binding.nativeTurnSequence || 0) + 1);
      if (canStartAutonomousReply) {
        this.startBackgroundReply(binding, wakeId, wakeTrigger, { insertBeforeEntry: appendedEntry });
        turn = binding.activeTurn;
      }
    }
    if (
      binding.detachedCommands.size !== previousDetached
      || binding.scheduledTasks.size !== previousScheduled
      || this.nextScheduledWakeAt(binding) !== previousNextWakeAt
    ) {
      this.emitRuntime(binding);
    }
    if (turn?.background) {
      const count = binding.chatTurn?.backgroundCommands;
      turn.background.observe(kind, entry, turn.commandIds?.has(toolId) === true, turn.phase === 'cancelling', followupTool);
      if (turn.background.count !== count && binding.chatTurn) {
        binding.chatTurn = { ...binding.chatTurn, backgroundCommands: turn.background.count, updatedAt: Date.now() };
        this.emitRuntime(binding);
      }
    }
  }

  startBackgroundReply(
    binding: AcpBinding,
    id: string,
    trigger: string = 'background',
    options: { insertBeforeEntry?: TranscriptEntry } = {},
  ) {
    this.applyBackgroundTurn(binding, id, 'started', undefined, trigger, options.insertBeforeEntry);
    const turn = binding.activeTurn;
    if (!turn?.providerInitiated || turn.nativeTurnId !== id) return;
    const work = turn.background = this.backgroundCommands(binding, turn, []);
    if (binding.chatTurn) binding.chatTurn = { ...binding.chatTurn, backgroundCommands: 0 };
    void work.completion.then(reason => {
      if (this.isCurrentTurn(binding, turn)) this.applyBackgroundTurn(binding, id, reason === 'cancelled' ? 'cancelled' : 'completed');
    }, (error: Error) => {
      if (this.isCurrentTurn(binding, turn)) this.applyBackgroundTurn(binding, id, 'failed', error.message);
    });
  }

  backgroundCommands(binding: AcpBinding, turn: AcpTurn, running: TranscriptEntry[]) {
    const policy = acpSessionProviderPolicy(binding.provider);
    const pendingWake = policy.hasPendingWake;
    const hasActiveWork = policy.hasActiveWork;
    return new AcpBackgroundCommands(running, policy.backgroundReplyEndsWithUsage === true,
      () => binding.pendingPermissions.size > 0 || binding.pendingElicitations.size > 0
        || Boolean(binding.activeTurn?.concurrentSteers?.some(request => !request.settled)),
      pendingWake ? () => pendingWake(binding.providerHomePath, binding.sessionId, turn.startedAt) : undefined,
      hasActiveWork ? () => hasActiveWork(binding.providerHomePath, binding.sessionId, new Set(binding.detachedCommands.keys())) : undefined);
  }

  applyBackgroundTurn(
    binding: AcpBinding,
    id: string,
    status: string,
    error?: string,
    trigger?: string,
    insertBeforeEntry?: TranscriptEntry,
  ) {
    this.applyNativeTurn(binding, { sessionUpdate: 'session_info_update', _meta: {
      farmingTurn: {
        version: 1,
        turnId: id,
        status,
        error,
        ...(trigger ? { trigger } : {}),
        sequence: (binding.nativeTurnSequence || 0) + 1,
      },
    } }, { insertBeforeEntry });
  }

  // Adapter-normalized live lifecycle. Request settlement cannot retire a later
  // provider-owned turn, and history replay cannot create live execution.
  applyNativeTurn(
    binding: AcpBinding,
    update: UnknownRecord,
    options: { insertBeforeEntry?: TranscriptEntry } = {},
  ) {
    const meta = update?._meta as UnknownRecord | undefined;
    const event = meta?.farmingTurn as UnknownRecord | undefined;
    if (binding.historyReplayActive || update?.sessionUpdate !== 'session_info_update'
      || event?.version !== 1 || typeof event.turnId !== 'string' || !event.turnId
      || event.turnId.length > 512 || !Number.isSafeInteger(event.sequence)
      || Number(event.sequence) <= (binding.nativeTurnSequence || 0)
      || !['started', 'completed', 'cancelled', 'failed'].includes(String(event.status))) return;
    binding.nativeTurnSequence = Number(event.sequence);
    let turn = binding.activeTurn;
    if (event.status === 'started') {
      if (binding.nativeTurnId === event.turnId) return;
      if (turn?.nativeTurnId && !turn.nativeCompleted) return;
      if (turn?.nativeCompleted) {
        this.finishTurn(binding, turn, { status: 'completed' }, false);
        turn = null;
      }
      binding.nativeTurnId = event.turnId;
      if (!turn) {
        turn = this.beginTurn(binding);
        turn.providerInitiated = true;
        turn.phase = 'running';
        this.requireSessionState(binding).beginAutonomousTurn(
          event.turnId,
          typeof event.trigger === 'string' && event.trigger ? event.trigger : 'background',
          { insertBeforeEntry: options.insertBeforeEntry },
        );
        binding.chatTurn = {
          turnId: `${binding.capabilityRuntimeEpoch}:${turn.id}`,
          status: 'active', message: '', updatedAt: Date.now(),
        };
      }
      turn.nativeTurnId = event.turnId;
      binding.state = 'working';
      binding.error = '';
      binding.stopReason = '';
    } else {
      if (!turn || turn.nativeTurnId !== event.turnId) return;
      turn.nativeCompleted = true;
      turn.providerSettled = true;
      const stopReason = event.status === 'completed' ? 'end_turn' : String(event.status);
      if (stopReason === 'cancelled') binding.lastCancelledAt = Date.now();
      this.requireSessionState(binding).completePrompt(stopReason, this.independentTasks(binding));
      // A submitted ACP request still owns its own response/notification barrier.
      if (!turn.providerInitiated) { this.emitRuntime(binding); return; }
      binding.state = event.status === 'failed' ? 'error' : 'idle';
      binding.error = event.status === 'failed'
        ? acpErrorMessage(event.error || event.message || 'Agent turn failed') : '';
      binding.stopReason = stopReason;
      if (binding.chatTurn) binding.chatTurn = {
        ...binding.chatTurn, status: event.status as 'completed' | 'cancelled' | 'failed',
        message: binding.error,
        updatedAt: Date.now(),
      };
      this.finishTurn(binding, turn, { status: event.status });
      this.scheduleCheckpoint(binding);
    }
    binding.updatedAt = new Date().toISOString();
    this.emitRuntime(binding);
    this.emitSession(binding);
  }

  async flushDeferredSessionChanges(binding: AcpBinding) {
    if (
      !this.isOpenBinding(binding)
      || (binding.activeTurn && binding.activeTurn.phase !== 'admitting')
      || binding.deferredConfigFlush
      || (!binding.deferredModeId && binding.deferredConfigChanges.size === 0)
    ) return;
    const modeId = binding.deferredModeId;
    const modeGeneration = binding.deferredModeGeneration;
    const originalModeId = String(binding.sessionState?.currentModeId || binding.modes?.currentModeId || '');
    const changes = [...binding.deferredConfigChanges.values()];
    const flush = this.enqueueSessionConfigMutation(binding, async () => {
      let modeApplied = false;
      try {
        if (modeId) {
          await this.setSessionModeNow(binding, modeId);
          modeApplied = true;
        }
        if (changes.length > 0) await this.setSessionConfigOptionsNow(binding, changes);
      } catch (error) {
        if (modeApplied && originalModeId && originalModeId !== modeId) {
          try {
            await this.setSessionModeNow(binding, originalModeId);
          } catch (rollbackError) {
            if (error && typeof error === 'object') {
              Object.defineProperty(error, 'modeRollbackError', {
                value: rollbackError,
                enumerable: false,
                configurable: true,
              });
            }
          }
        }
        throw error;
      }
    })
      .then(() => {
        if (binding.deferredModeGeneration === modeGeneration) binding.deferredModeId = '';
        for (const change of changes) {
          if (binding.deferredConfigChanges.get(change.configId) === change) {
            binding.deferredConfigChanges.delete(change.configId);
          }
        }
        if (changes.length > 0) {
          this.rememberSessionConfigOverrides(binding, changes);
          this.emit('config-applied', {
            agentId: binding.agentId,
            configOptions: binding.configOptions,
            changes,
          });
        }
        this.clearDeferredSessionError(binding);
      }, error => {
        if (binding.deferredModeGeneration === modeGeneration) binding.deferredModeId = '';
        for (const change of changes) {
          if (binding.deferredConfigChanges.get(change.configId) === change) {
            binding.deferredConfigChanges.delete(change.configId);
          }
        }
        const rollbackError = recordValue(error).modeRollbackError;
        const configRollbackError = recordValue(error).configRollbackError;
        binding.error = `Deferred session change was not applied: ${acpErrorMessage(error)}${
          configRollbackError ? ` Configuration rollback also failed: ${acpErrorMessage(configRollbackError)}` : ''
        }${
          rollbackError ? ` Permission mode rollback also failed: ${acpErrorMessage(rollbackError)}` : ''
        }`;
      })
      .finally(() => {
        if (binding.deferredConfigFlush === flush) binding.deferredConfigFlush = null;
        if (!this.isOpenBinding(binding)) return;
        binding.updatedAt = new Date().toISOString();
        this.scheduleCheckpoint(binding, { exact: true });
        this.emitRuntime(binding);
        void this.flushDeferredSessionChanges(binding);
      });
    binding.deferredConfigFlush = flush;
  }

  clearDeferredSessionError(binding: AcpBinding) {
    if (!binding.error.startsWith('Deferred session change was not applied:')) return false;
    binding.error = '';
    return true;
  }

  cancelAdmittingTurn(binding: AcpBinding, turn: AcpTurn) {
    if (binding.activeTurn !== turn || turn.phase !== 'admitting') return false;
    binding.activeTurn = null;
    turn.phase = 'cancelled';
    binding.state = String(turn.previousState || 'idle');
    turn.resolveCompletion?.({ status: 'cancelled-before-submission' });
    this.emitRuntime(binding);
    void this.flushDeferredSessionChanges(binding);
    return true;
  }

  async enqueueTurnControl<T>(turn: AcpTurn, operation: () => Promise<T> | T): Promise<T> {
    const previous = turn.controlTail || Promise.resolve();
    const pending = previous.catch(() => {}).then(operation);
    turn.controlTail = pending;
    try {
      return await pending;
    } finally {
      if (turn.controlTail === pending) turn.controlTail = Promise.resolve();
    }
  }

  ensureSubagentControl(binding: AcpBinding, sessionId: string) {
    const id = String(sessionId || '');
    if (!id) throw new Error('ACP subagent control requires a session id');
    let control = binding.subagentControls.get(id);
    if (!control) {
      control = {
        sessionId: id,
        generation: binding.nextSubagentGeneration++,
        phase: 'active',
        error: '',
        cancelPromise: null,
      };
      binding.subagentControls.set(id, control);
    }
    return control;
  }

  resetSubagentControls(binding: AcpBinding) {
    binding.subagentControls.clear();
    for (const sessionId of binding.subagentStates.keys()) {
      const control = this.ensureSubagentControl(binding, sessionId);
      const association = binding.subagentStates.get(sessionId)?.nativeSubagent;
      if (association) {
        // Checkpoints preserve conversation evidence, not live activity or
        // mutation grants from the previous provider connection.
        association.state = null;
        association.capabilities = null;
        control.phase = 'unknown';
        continue;
      }
      const parentTool = [binding.sessionState, ...binding.subagentStates.values()].flatMap(state => state?.entries || []).find((entry: TranscriptEntry) => (
        entry?.type === 'tool'
        && String(entry?._meta?.subagent_session_info?.session_id || '') === sessionId
      ));
      if (parentTool) {
        this.updateSubagentControlFromParent(binding, parentTool);
      } else {
        // Restored evidence without a parent Tool cannot prove that a child
        // from the previous adapter process is still active.
        control.phase = 'completed';
      }
    }
  }

  isNativeSubagent(binding: AcpBinding, sessionId: string): boolean {
    return Boolean(binding.subagentStates.get(sessionId)?.nativeSubagent)
      || [binding.sessionState, ...binding.subagentStates.values()].some(state =>
      state?.entries.some(entry => entry.id === `native-subagent:${sessionId}`));
  }

  activeSubagentSessionIds(binding: AcpBinding) {
    return [...binding.subagentStates.keys()].filter((sessionId: string) => {
      const association = binding.subagentStates.get(sessionId)?.nativeSubagent;
      if (association && !['idle', 'error'].includes(association.state?.state || '')) return true;
      const control = this.ensureSubagentControl(binding, sessionId);
      if (control?.cancelPromise || ['active', 'cancelling'].includes(control?.phase)) return true;
      const hasInteraction = [...binding.pendingPermissions.values(), ...binding.pendingElicitations.values()]
        .some((request: UnknownRecord) => String(request?.sessionId || '') === sessionId);
      if (hasInteraction) return true;
      const parentTool = [binding.sessionState, ...binding.subagentStates.values()].flatMap(state => state?.entries || []).find((entry: TranscriptEntry) => (
        entry?.type === 'tool'
        && String(entry?._meta?.subagent_session_info?.session_id || '') === sessionId
      ));
      return ['pending', 'in_progress', 'in-progress', 'running']
        .includes(String(parentTool?.status || '').toLowerCase());
    });
  }

  updateSubagentControlFromParent(binding: AcpBinding, update: TranscriptEntry) {
    const sessionId = String(update?._meta?.subagent_session_info?.session_id || '');
    if (!sessionId || !binding.subagentStates.has(sessionId)) return;
    const control = this.ensureSubagentControl(binding, sessionId);
    const status = String(update?.status || '').toLowerCase();
    if (update._meta?.farming?.nativeSubagent === true && update._meta.farming.state === 'running'
      && control.phase !== 'cancelling') {
      control.phase = 'active';
      control.error = '';
      return;
    }
    if (['cancelled', 'canceled'].includes(status)
      || (update._meta?.farming?.nativeSubagent === true && update._meta.farming.state === 'cancelled')) {
      control.phase = 'cancelled';
      control.error = '';
    } else if (['completed', 'complete'].includes(status)) {
      control.phase = 'completed';
      control.error = '';
    } else if (['failed', 'error'].includes(status)) {
      control.phase = 'error';
      control.error = String(update?.title || 'Subagent failed');
    } else if (
      ['pending', 'in_progress', 'in-progress', 'running'].includes(status)
      && !['cancelling', 'cancelled', 'completed', 'error'].includes(control.phase)
    ) {
      control.phase = 'active';
      control.error = '';
    }
  }

  applyNativeSubagentAssociation(binding: AcpBinding, notification: UnknownRecord): void {
    const update = notification.update as UnknownRecord;
    const parentId = nativeSessionId(notification.sessionId);
    const childId = nativeSessionId(update.sessionId);
    if (parentId !== binding.sessionId && !binding.subagentStates.has(parentId)) {
      throw new Error('Native subagent parent has not been announced');
    }
    if (childId === binding.sessionId || binding.runtime?.sessionOwners.has(childId)
      || [...binding.runtime?.bindings.values() || []].some(owner => owner !== binding && owner.subagentStates.has(childId))) {
      throw new Error('Native subagent identity conflicts with an owned session');
    }
    const existing = binding.subagentStates.get(childId);
    if (existing && !existing.nativeSubagent) throw new Error('Native subagent identity is already in use');
    if (!existing && binding.subagentStates.size >= 128) throw new Error('Native subagent inventory exceeds the session limit');
    const association = mergeNativeSubagentAssociation(parentId, update, existing?.nativeSubagent);
    const child = existing || new AcpSessionState({ provider: binding.provider, sessionId: childId, cwd: binding.cwd, maxUpdates: this.maxUpdates });
    child.nativeSubagent = association;
    child.title = association.title || '';
    child.revision += 1;
    binding.subagentStates.set(childId, child);
    const control = this.ensureSubagentControl(binding, childId);
    control.phase = control.cancelPromise ? 'cancelling' : association.state?.state === 'idle' ? 'idle'
      : ['running', 'requires_action'].includes(association.state?.state || '') ? 'active' : 'unknown';
    control.error = '';
    binding.sessionState.touchCurrentTurn();
    binding.updatedAt = new Date().toISOString();
    if (!binding.historyReplayActive && !binding.activeTurn) this.scheduleCheckpoint(binding, { exact: true });
    if (!binding.historyReplayActive) this.emitSession(binding);
  }

  beginSessionMutation(
    binding: AcpBinding,
    action: string,
    options: { allowActiveTurn?: boolean } = {},
  ) {
    this.requireOpenBinding(binding);
    const activeTurnAllowed = options.allowActiveTurn === true
      && binding.activeTurn?.phase === 'running'
      && binding.state === 'working';
    if (
      binding.sessionMutation
      || this.goals.changing(binding)
      || binding.configMutationTail
      || binding.patchDecisionInFlight.size > 0
      || (binding.activeTurn && !activeTurnAllowed)
      || (!['idle', 'error'].includes(binding.state) && !activeTurnAllowed)
    ) {
      throw new Error(`ACP Agent is not ready for ${action} (${binding.state})`);
    }
    const mutation = { action };
    binding.sessionMutation = mutation;
    return mutation;
  }

  endSessionMutation(binding: AcpBinding, mutation: SessionMutation) {
    if (binding.sessionMutation === mutation) binding.sessionMutation = null;
  }

  requireConfigMutationReady(binding: AcpBinding) {
    this.requireOpenBinding(binding);
    if (
      binding.sessionMutation
      || this.goals.changing(binding)
      || binding.patchDecisionInFlight.size > 0
      || binding.activeTurn
      || !['idle', 'error'].includes(binding.state)
    ) {
      throw new Error(`ACP Agent is not ready for configuration changes (${binding.state})`);
    }
  }

  checkpointIdentity(binding: AcpBinding, sessionId: string = binding?.sessionId) {
    if (!binding || !sessionId) return null;
    return {
      provider: binding.provider,
      providerHomeId: binding.providerHomeId || 'default',
      sessionId,
      cwd: binding.cwd,
    };
  }

  scheduleCheckpoint(binding: AcpBinding, _options: PrepareAgentOptions = {}) {
    if (!this.isOpenBinding(binding)) return;
    const identity = this.checkpointIdentity(binding);
    if (!this.checkpointStore || !identity || !binding.sessionState) return;
    // ACP currently has no conditional resume or provider-owned revision
    // token. A timestamp/list check has a TOCTOU window, so runtime snapshots
    // remain dirty and are used only as revision/reset fences. Full history
    // load is the authoritative recovery path until such a proof is available.
    this.checkpointStore.schedule(identity, this.recoveryCheckpoint(binding), { exact: false });
  }

  async writeCheckpoint(binding: AcpBinding, _options: PrepareAgentOptions = {}) {
    this.requireOpenBinding(binding);
    const identity = this.checkpointIdentity(binding);
    if (!this.checkpointStore || !identity || !binding.sessionState) return;
    await this.checkpointStore.write(identity, this.recoveryCheckpoint(binding), { exact: false });
    this.requireOpenBinding(binding);
  }

  recoveryCheckpoint(binding: AcpBinding) {
    return {
      exportCheckpoint: () => ({
        version: 2, complete: false, metadataOnly: true,
        sessionState: binding.sessionState?.exportRecoveryCheckpoint(
          providerAcpHistoryReplayPolicy(binding.provider)?.restoreMissingCheckpointMedia === true,
        ) || null,
        subagentStates: [],
        patchDecisions: [...binding.patchDecisions.entries()],
        deferredConfigChanges: [...binding.deferredConfigChanges.entries()].map(([id, change]) => [id, clone(change.value)]),
        deferredModeId: binding.deferredModeId,
      }),
    };
  }

  bindingCheckpoint(binding: AcpBinding) {
    return {
      exportCheckpointChunks: async () => {
        const main = binding.sessionState;
        const revision = main.revision;
        const metadata = JSON.stringify({
          version: 2, complete: false,
          patchDecisions: [...binding.patchDecisions.entries()],
          deferredConfigChanges: [...binding.deferredConfigChanges.entries()].map(([id, change]) => [id, change.value]),
          deferredModeId: binding.deferredModeId, providerProof: binding.checkpointProof || null,
        });
        const chunks = [metadata.slice(0, -1), ',"sessionState":', ...await main.exportCheckpointChunks(), ',"subagentStates":['];
        let first = true;
        for (const [sessionId, state] of binding.subagentStates) {
          chunks.push(`${first ? '' : ','}{"sessionId":${JSON.stringify(sessionId)},"state":`, ...await state.exportCheckpointChunks(), '}');
          first = false;
        }
        if (binding.sessionState !== main || main.revision !== revision) throw new Error('ACP checkpoint changed while encoding');
        chunks.push(']}');
        return chunks;
      },
      exportCheckpoint: () => ({
        version: 2,
        complete: false,
        sessionState: binding.sessionState?.exportCheckpoint() || null,
        subagentStates: [...binding.subagentStates.entries()].map(([sessionId, state]) => ({
          sessionId,
          state: state.exportCheckpoint(),
        })),
        patchDecisions: [...binding.patchDecisions.entries()],
        deferredConfigChanges: [...binding.deferredConfigChanges.entries()].map(([configId, change]) => [
          configId,
          clone(change.value),
        ]),
        deferredModeId: binding.deferredModeId,
        providerProof: binding.checkpointProof ? clone(binding.checkpointProof) : null,
      }),
    };
  }

  restoreBindingCheckpoint(binding: AcpBinding, checkpoint: AcpCheckpoint | null, options: PrepareAgentOptions = {}) {
    if (!checkpoint) return null;
    const mainCheckpoint = checkpoint.version === 2
      ? checkpoint.sessionState
      : checkpoint;
    const sessionState = AcpSessionState.fromCheckpoint(mainCheckpoint, {
      provider: binding.provider,
      sessionId: options.sessionId || binding.sessionId,
      cwd: binding.cwd,
      maxUpdates: this.maxUpdates,
    });
    if (!sessionState) return null;
    const subagentStates = new Map();
    if (checkpoint.version === 2 && Array.isArray(checkpoint.subagentStates)) {
      for (const item of checkpoint.subagentStates.slice(0, 128)) {
        const sessionId = String(item?.sessionId || '');
        if (!sessionId) continue;
        const state = AcpSessionState.fromCheckpoint(item?.state, {
          provider: binding.provider,
          sessionId,
          cwd: binding.cwd,
          maxUpdates: this.maxUpdates,
        });
        if (state) subagentStates.set(sessionId, state);
      }
    }
    const patchDecisions = new Map();
    if (checkpoint.version === 2 && Array.isArray(checkpoint.patchDecisions)) {
      for (const item of checkpoint.patchDecisions) {
        if (!Array.isArray(item) || item.length !== 2) continue;
        const key = String(item[0] || '');
        const decision = String(item[1] || '');
        if (key && ['kept', 'reverted'].includes(decision)) patchDecisions.set(key, decision);
      }
    }
    const deferredConfigChanges = new Map<string, SessionConfigChange>();
    if (checkpoint.version === 2 && Array.isArray(checkpoint.deferredConfigChanges)) {
      for (const item of checkpoint.deferredConfigChanges.slice(0, 32)) {
        if (!Array.isArray(item) || item.length !== 2) continue;
        const configId = String(item[0] || '');
        const value = item[1] as ConfigValue;
        if (!configId || !['string', 'boolean', 'number'].includes(typeof value)) continue;
        deferredConfigChanges.set(configId, { configId, value });
      }
    }
    const deferredModeId = checkpoint.version === 2 && typeof checkpoint.deferredModeId === 'string'
      ? checkpoint.deferredModeId
      : '';
    return {
      sessionState,
      subagentStates,
      patchDecisions,
      deferredConfigChanges,
      deferredModeId,
      providerProof: checkpoint.version === 2 ? clone(checkpoint.providerProof) : null,
      complete: checkpoint.version === 2 && checkpoint.complete === true,
    };
  }

  restorePatchDecisions(binding: AcpBinding, decisions: unknown) {
    if (!(decisions instanceof Map) || !binding.sessionState) return;
    for (const [key, decision] of decisions) {
      const separator = key.indexOf('\n');
      if (separator <= 0) continue;
      const toolCallId = key.slice(0, separator);
      const requestedPath = key.slice(separator + 1);
      const entry = binding.sessionState.toolEntries.get(toolCallId);
      if (!entry || binding.sessionState.isInternalEntry(entry)) continue;
      try {
        patchBlock(entry, binding.cwd, requestedPath);
      } catch {
        continue;
      }
      binding.patchDecisions.set(key, decision);
      entry._meta = { ...(entry._meta || {}) };
      entry._meta.farming_patch_decisions = {
        ...(entry._meta.farming_patch_decisions || {}),
        [requestedPath]: decision,
      };
    }
  }

  async officialConnection(handlers: AcpClientHandlers, child: import('child_process').ChildProcessWithoutNullStreams, provider: string): Promise<AcpConnection> {
    const sdk = await loadAcpSdk();
    const stream = sdk.ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout));
    // The v1 SDK drops unknown tool statuses. Preserve the legacy cancellation
    // across validation while all other fields follow the normal SDK decoder.
    const cancelledToolMarker = 'farming/wireCancelledTool';
    const readable = stream.readable.pipeThrough(new TransformStream({
      async transform(message, controller) {
        if ('method' in message && message.method === 'session/update' && message.params) {
          const params = message.params as UnknownRecord;
          if (acpSessionProviderPolicy(provider).asyncTaskEvents && String(recordValue(params.update).sessionUpdate).startsWith('async_task_')) {
            const update = airBackgroundTool(recordValue(params.update));
            if (update) await handlers.sessionUpdate({ ...params, update });
            return;
          }
          const normalized = normalizeNativeSubagentNotification(params);
          const update = recordValue(normalized.update);
          const toolUpdate = update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update';
          const cancelled = toolUpdate && (update.status === 'cancelled' || update.status === 'canceled');
          if (cancelled) {
            message = { ...message, params: { ...normalized,
              _meta: { ...recordValue(normalized._meta), [cancelledToolMarker]: true },
              update: { ...update, status: 'failed' },
            } };
          } else {
            const metadata = recordValue(normalized._meta);
            if (Object.hasOwn(metadata, cancelledToolMarker)) delete metadata[cancelledToolMarker];
            message = { ...message, params: normalized };
          }
        }
        if ('method' in message && !('id' in message)
          && !Object.values(sdk.CLIENT_METHODS).some(method => method === message.method)
          && message.method !== sdk.PROTOCOL_METHODS.cancel_request) {
          await handlers.extNotification(message.method, recordValue(message.params));
          return;
        }
        controller.enqueue(message);
      },
    }));
    const app = sdk.client()
      .onNotification('session/update', async ({ params }) => {
        if (params._meta?.[cancelledToolMarker]) {
          const { [cancelledToolMarker]: _cancelled, ...metadata } = params._meta;
          await handlers.sessionUpdate({ ...params, _meta: metadata, update: { ...params.update, status: 'cancelled' } });
        } else await handlers.sessionUpdate(params);
      })
      .onNotification('elicitation/complete', async ({ params }) => { await handlers.completeElicitation(params); })
      .onRequest('session/request_permission', ({ params, signal }) => handlers.requestPermission(params, signal))
      .onRequest('elicitation/create', ({ params, signal }) => handlers.createElicitation(params, signal))
      .onRequest('fs/read_text_file', ({ params }) => handlers.readTextFile(params))
      .onRequest('fs/write_text_file', ({ params }) => handlers.writeTextFile(params))
      .onRequest('terminal/create', ({ params }) => handlers.createTerminal(params))
      .onRequest('terminal/output', ({ params }) => handlers.terminalOutput(params))
      .onRequest('terminal/wait_for_exit', ({ params }) => handlers.waitForTerminalExit(params))
      .onRequest('terminal/kill', ({ params }) => handlers.killTerminal(params))
      .onRequest('terminal/release', ({ params }) => handlers.releaseTerminal(params));
    const steering = getProviderAdapter(provider)?.acp.steering;
    if (steering?.kind === 'pull') {
      app.onRequest(steering.method, recordValue, ({ params }) => handlers.extRequest(steering.method, params));
    }
    const backgroundTurnRequest = acpSessionProviderPolicy(provider).backgroundTurnRequest;
    if (backgroundTurnRequest) {
      app.onRequest(backgroundTurnRequest, recordValue, ({ params }) => handlers.extRequest(backgroundTurnRequest, params));
    }
    const connection = app.connect({ ...stream, readable });
    const sessionRequest = (method: string) => (params: UnknownRecord) => connection.agent.request<SessionResponse>(method, params);
    return {
      signal: connection.signal,
      closed: connection.closed,
      close: () => connection.close(),
      request: (method, params) => connection.agent.request(method, params),
      extMethod: (method, params) => connection.agent.request<UnknownRecord>(method, params),
      initialize: params => connection.agent.request<InitializeResponse>('initialize', params),
      newSession: sessionRequest('session/new'),
      loadSession: sessionRequest('session/load'),
      resumeSession: sessionRequest('session/resume'),
      unstable_forkSession: sessionRequest('session/fork'),
      closeSession: sessionRequest('session/close'),
      deleteSession: sessionRequest('session/delete'),
      listSessions: params => connection.agent.request('session/list', params),
      prompt: params => connection.agent.request<UnknownRecord>('session/prompt', params),
      cancel: params => connection.agent.notify('session/cancel', params),
      authenticate: (params, signal) => connection.agent.request('authenticate', params, { cancellationSignal: signal, stopWaitingOnCancel: true }),
      logout: params => connection.agent.request('logout', params),
      setSessionMode: sessionRequest('session/set_mode'),
      setSessionConfigOption: sessionRequest('session/set_config_option'),
    };
  }

  async waitForHistoryReplay(binding: AcpBinding) {
    const startedAt = Date.now();
    let lastUpdateCount = binding.sessionState?.updates.length || 0;
    let lastChangedAt = startedAt;
    while (Date.now() - startedAt < this.historyReplayMaxWaitMs) {
      await new Promise(resolve => setTimeout(resolve, 50));
      if (!this.isOpenBinding(binding)) return;
      const now = Date.now();
      const updateCount = binding.sessionState?.updates.length || 0;
      if (updateCount !== lastUpdateCount) {
        lastUpdateCount = updateCount;
        lastChangedAt = now;
      }
      if (
        now - startedAt >= this.historyReplayMinWaitMs
        && now - lastChangedAt >= this.historyReplayQuietMs
      ) return;
    }
  }

  sharedClientHandlers(runtime: AcpRuntimeProcess) {
    const handler = <K extends AcpSingleRequestHandlerName>(name: K, request: UnknownRecord): AcpClientHandlers[K] | null => {
      const binding = this.bindingForRuntimeSession(runtime, String(request?.sessionId || ''));
      return binding ? runtime.handlers.get(binding.agentId)?.[name] ?? null : null;
    };
    const request = <T,>(target: AcpSingleRequestHandler<T> | null, params: UnknownRecord) => {
      if (!target) throw new Error('ACP request does not match an active Session');
      return target(params);
    };
    return {
      sessionUpdate: (notification: UnknownRecord) => {
        const reader = runtime.observer;
        if (reader?.receive && notification.sessionId === reader.sessionId) return reader.receive(notification);
        return handler('sessionUpdate', notification)?.(notification);
      },
      extNotification: (method: string, params: UnknownRecord) => {
        const event = normalizeProviderAcpExtensionNotification(runtime.provider, method, params);
        const binding = this.bindingForRuntimeSession(runtime, event?.sessionId ?? String(params?.sessionId || ''));
        return binding ? runtime.handlers.get(binding.agentId)?.extNotification(method, params, event) : undefined;
      },
      extRequest: async (method: string, params: UnknownRecord) => {
        const binding = typeof params.sessionId === 'string' && this.bindingForRuntimeSession(runtime, params.sessionId);
        const target = binding && runtime.handlers.get(binding.agentId);
        if (!target) {
          const { RequestError } = await loadAcpSdk();
          throw RequestError.invalidParams(undefined, 'ACP request does not match an active Session');
        }
        return target.extRequest(method, params);
      },
      requestPermission: async (params: UnknownRecord, signal?: AbortSignal): Promise<PermissionResponse> => {
        const target = handler('requestPermission', params);
        return target ? target(params, signal) : { outcome: { outcome: 'cancelled' } };
      },
      readTextFile: (params: UnknownRecord) => request(handler('readTextFile', params), params),
      writeTextFile: (params: UnknownRecord) => request(handler('writeTextFile', params), params),
      createTerminal: (params: UnknownRecord) => request(handler('createTerminal', params), params),
      terminalOutput: (params: UnknownRecord) => request(handler('terminalOutput', params), params),
      waitForTerminalExit: (params: UnknownRecord) => request(handler('waitForTerminalExit', params), params),
      killTerminal: (params: UnknownRecord) => request(handler('killTerminal', params), params),
      releaseTerminal: (params: UnknownRecord) => request(handler('releaseTerminal', params), params),
      createElicitation: async (params: UnknownRecord, signal?: AbortSignal): Promise<ElicitationResponse> => {
        const target = handler('createElicitation', params);
        return target ? target(params, signal) : { action: 'cancel' };
      },
      completeElicitation: (notification: UnknownRecord) => (
        handler('completeElicitation', notification)?.(notification)
      ),
    };
  }

  clientHandlers(binding: AcpBinding) {
    const openClientRequest = <T,>(handler: (request: UnknownRecord) => Promise<T> | T) => async (request: UnknownRecord) => {
      this.requireOpenBinding(binding);
      if (binding.state === 'closed') throw new Error('ACP session is closed');
      const response = await handler(request);
      this.requireOpenBinding(binding);
      if (binding.state === 'closed') throw new Error('ACP session is closed');
      return response;
    };
    const handlers: AcpClientHandlers = {
      sessionUpdate: (notification: UnknownRecord) => {
        notification = this.routeProviderChildUpdate(binding, notification);
        const applyNotification = (
          normalizedNotification: UnknownRecord,
          suppressAutonomousStart = false,
          overrideReceivedAt?: number,
        ) => {
          if (!this.isOpenBinding(binding) || binding.state === 'closed') return;
          const raw = normalizedNotification.update as UnknownRecord | undefined;
          if (raw?.sessionUpdate === 'subagent_update') {
            this.applyNativeSubagentAssociation(binding, normalizedNotification);
            return;
          }
          if (raw && ['session_message', 'session_message_chunk'].includes(String(raw.sessionUpdate))) {
            const enclosingId = nativeSessionId(normalizedNotification.sessionId);
            for (const id of [enclosingId, raw.senderSessionId, raw.recipientSessionId]) {
              if (id == null) continue;
              if (nativeSessionId(id) !== binding.sessionId && !binding.subagentStates.has(String(id))) {
                throw new Error('Inter-session message names an unannounced session');
              }
            }
          }
          notification = normalizeReservedPresentationMetadata(normalizeNativeSubagentNotification(normalizedNotification));
          const native = notification.update as UnknownRecord;
          const nativeId = String((native?._meta as { subagent_session_info?: { session_id?: string } })?.subagent_session_info?.session_id || '');
          if (String(native?.toolCallId || '').startsWith('native-subagent:') && nativeId) {
            const owner = binding.runtime?.sessionOwners.get(nativeId);
            if (owner) throw new Error('Native subagent identity conflicts with an owned session');
            if (!binding.subagentStates.has(nativeId) && binding.subagentStates.size >= 128) {
              throw new Error('Native subagent inventory exceeds the session limit');
            }
            if (native.sessionUpdate === 'tool_call') {
              const control = this.ensureSubagentControl(binding, nativeId);
              control.phase = 'active';
              control.error = '';
            }
            if (!binding.subagentStates.has(nativeId) && binding.subagentStates.size < 128) {
              binding.subagentStates.set(nativeId, new AcpSessionState({ provider: binding.provider, sessionId: nativeId, cwd: binding.cwd, maxUpdates: this.maxUpdates }));
            }
            const child = binding.subagentStates.get(nativeId);
            if (child && native.title) child.title = String(native.title);
          }
        const notificationSessionId = String(notification?.sessionId || '');
        // Commands and notices can precede the session/new result. Apply
        // only those for the exact returned session, even on shared hosts.
        if (native?.sessionUpdate === 'notice' || native?.sessionUpdate === 'available_commands_update') {
          if (!binding.sessionId && binding.runtime?.openingBinding === binding && notificationSessionId) {
            if (binding.preOpenUpdates.length < 64) {
              binding.preOpenUpdates.push({
                sessionId: notificationSessionId,
                notification,
                receivedAt: Date.now(),
              });
            }
            return;
          }
          // Fork targets can advertise commands before session/fork returns.
          // Route those to their own temporary state below.
          if (native.sessionUpdate === 'notice' && notificationSessionId !== binding.sessionId
            && !binding.subagentStates.has(notificationSessionId)) return;
        }
        const isPrimarySession = !binding.sessionId || !notificationSessionId || notificationSessionId === binding.sessionId;
        if (isPrimarySession) this.applyNativeTurn(binding, native);
        let targetState = isPrimarySession ? binding.sessionState : binding.subagentStates.get(notificationSessionId);
        if (!targetState && notificationSessionId && binding.subagentStates.size < 32) {
          targetState = new AcpSessionState({
            provider: binding.provider,
            sessionId: notificationSessionId,
            cwd: binding.cwd,
            maxUpdates: this.maxUpdates,
          });
          binding.subagentStates.set(notificationSessionId, targetState);
        }
        if (!isPrimarySession && targetState) {
          this.ensureSubagentControl(binding, notificationSessionId);
          const parentTool = [binding.sessionState, ...binding.subagentStates.values()].flatMap(state => state?.entries || []).find((entry: TranscriptEntry) => (
            entry?.type === 'tool'
            && String(entry?._meta?.subagent_session_info?.session_id || '') === notificationSessionId
          ));
          if (parentTool) this.updateSubagentControlFromParent(binding, parentTool);
        }
        // The concurrent-prompt transport echoes an idless user block before
        // answering the replacement prompt. Bind only an exact pending input.
        if (isPrimarySession && !binding.historyReplayActive && native?.sessionUpdate === 'user_message_chunk' && !native.messageId) {
          const echoed = recordValue(native.content);
          for (const pending of binding.activeTurn?.concurrentSteers || []) {
            if (pending.failed || pending.echoedBlocks >= pending.content.length) continue;
            const remaining = pending.content.slice(pending.echoedBlocks);
            // Text-only echoes can omit preceding attachments, but may not
            // skip an earlier text block in order to claim another input.
            const firstText = echoed.type === 'text' ? remaining.findIndex(block => block.type === 'text') : 0;
            if (firstText < 0) continue;
            const next = remaining[firstText];
            const exactBlock = sameAcpInputContent([next], [echoed])
              || (echoed.type === 'text' && next.type === 'text' && typeof next.text === 'string' && next.text === echoed.text);
            const textSuffix = remaining.slice(firstText);
            const joinedText = !exactBlock && echoed.type === 'text' && textSuffix.every(block => block.type === 'text')
              && ['', '\n', '\n\n'].some(separator => textSuffix.map(block => block.text).join(separator) === echoed.text);
            if (!exactBlock && !joinedText) continue;
            pending.echoedBlocks += exactBlock ? firstText + 1 : remaining.length;
            pending.accept();
            notification = { ...notification, update: { ...native, messageId: pending.clientMessageId } };
            break;
          }
        }
        const providerPolicy = acpSessionProviderPolicy(binding.provider);
        const toolId = String(native?.toolCallId || '');
        const previousTool = toolId ? targetState?.toolEntries.get(toolId) : undefined;
        const previousStatus = previousTool?.status;
        if (previousTool && native?.sessionUpdate === 'tool_call_update' && native.status === 'completed') {
          const childId = getProviderAdapter(binding.provider)?.acp.childSessionFromToolResult?.(previousTool.name, native.rawOutput);
          if (childId && binding.subagentStates.get(childId)?.nativeSubagent?.parentSessionId === notificationSessionId) {
            native._meta = { ...recordValue(native._meta), subagent_session_info: { session_id: childId } };
          }
        }
        if (previousTool && toolId.startsWith('air-task:') && native?.sessionUpdate === 'tool_call_update' && native.rawInput) {
          // Claude may publish the originating tool ID after the task itself.
          native.rawInput = { ...recordValue(previousTool.rawInput), ...recordValue(native.rawInput) };
        }
        // A delayed progress packet cannot resurrect an already settled async, execute, schedule, or workflow task.
        const isMonotonicTask = Boolean(
          previousTool && (
            toolId.startsWith('air-task:')
            || previousTool.kind === 'execute'
            || providerPolicy.scheduleTool?.(previousTool)
            || providerPolicy.commandOwnership(previousTool) !== null
          ),
        );
        if (['cancelled', 'completed', 'failed'].includes(String(previousStatus))
          && isMonotonicTask
          && !['cancelled', 'completed', 'failed'].includes(String(native?.status))) return;
        const effectiveReceivedAt = overrideReceivedAt ?? Date.now();
        if (isPrimarySession && !binding.historyReplayActive && !suppressAutonomousStart && native
          && providerPolicy.backgroundReplyEndsWithUsage === true) {
          if (binding.pendingDeferredWake) {
            if (binding.pendingDeferredWake.notifications.length < MAX_PENDING_DEFERRED_WAKE_NOTIFICATIONS) {
              binding.pendingDeferredWake.notifications.push({ notification, receivedAt: effectiveReceivedAt });
              return;
            }
            // Buffer reached capacity while verification is still pending: flush
            // passively without fabricating an unverified autonomous turn, preserve
            // notification ordering, and schedule tracked authoritative reconciliation.
            binding.pendingDeferredWake.settle(false, { overflowed: true });
          }
          const updateKind = String(native.sessionUpdate || '');
          const isChunkWake = updateKind === 'agent_thought_chunk' || updateKind === 'agent_message_chunk';
          const syntheticTool: TranscriptEntry | null = (updateKind === 'tool_call' || updateKind === 'tool_call_update')
            ? {
                id: toolId,
                type: 'tool',
                kind: native.kind ?? previousTool?.kind,
                name: native.name ?? previousTool?.name,
                title: native.title ?? previousTool?.title,
                status: native.status ?? previousTool?.status,
                rawInput: native.rawInput ?? previousTool?.rawInput,
                _meta: (native._meta ?? previousTool?._meta) as TranscriptEntry['_meta'],
              }
            : null;
          const isScheduleTool = Boolean(syntheticTool && (providerPolicy.scheduleTool?.(syntheticTool) || binding.scheduledTasks.has(toolId)));
          const toolOwnership = syntheticTool && !isScheduleTool ? providerPolicy.commandOwnership(syntheticTool) : null;
          const isRootSyntheticTool = Boolean(syntheticTool && !syntheticTool._meta?.subagent_session_info && !syntheticTool._meta?.farming?.nativeSubagent);
          const isToolWakeCandidate = Boolean(syntheticTool && !isScheduleTool && isRootSyntheticTool && (
            (binding.detachedCommands.has(toolId) && (syntheticTool.status === 'completed' || syntheticTool.status === 'failed'))
            || (toolOwnership === 'awaited' && previousStatus === 'in_progress' && (syntheticTool.status === 'completed' || syntheticTool.status === 'failed'))
            || (updateKind === 'tool_call' && previousStatus === undefined && toolOwnership !== 'detached' && ['pending', 'in_progress'].includes(String(syntheticTool.status)))
          ));
          if (binding.sessionMutation && (isChunkWake || isToolWakeCandidate)) {
            binding.independentWorkGeneration += 1;
          }
          if (isChunkWake && this.canStartAutonomousReplySync(binding)) {
            const wakeTrigger = Date.now() - binding.lastCompletedScheduleAt <= RECENT_SCHEDULE_WAKE_WINDOW_MS ? 'schedule' : 'background';
            this.startBackgroundReply(binding, 'background:wake:' + ((binding.nativeTurnSequence || 0) + 1), wakeTrigger);
          } else if ((isChunkWake || isToolWakeCandidate) && !this.canStartAutonomousReplySync(binding) && this.canVerifyDeferredAutonomousWake(binding)) {
            const wakeTrigger = Date.now() - binding.lastCompletedScheduleAt <= RECENT_SCHEDULE_WAKE_WINDOW_MS ? 'schedule' : 'background';
            const wakeId = isChunkWake
              ? 'background:wake:' + ((binding.nativeTurnSequence || 0) + 1)
              : 'background:' + toolId;
            this.startDeferredAutonomousWakeCheck(
              binding,
              wakeId,
              wakeTrigger,
              notification,
              effectiveReceivedAt,
              (item, itemReceivedAt, suppress) => applyNotification(item, suppress, itemReceivedAt),
            );
            return;
          }
        }
        const previousLastEntry = isPrimarySession ? targetState?.entries.at(-1) : undefined;
        if (targetState?.apply(notification, {
          receivedAt: binding.historyReplayActive ? null : effectiveReceivedAt,
        })) {
          const appendedEntry = isPrimarySession && targetState.entries.at(-1) !== previousLastEntry
            ? targetState.entries.at(-1)
            : undefined;
          if (!isPrimarySession && native?.sessionUpdate === 'notice') binding.sessionState.revision += 1;
          const update = notification.update as TranscriptEntry | undefined;
          if (isPrimarySession && !binding.historyReplayActive && update) {
            this.observeBackgroundWork(binding, update, toolId,
              toolId ? targetState.toolEntries.get(toolId) : undefined, previousStatus, appendedEntry, suppressAutonomousStart);
          }
          if (update) this.updateSubagentControlFromParent(binding, update);
          const configPolicy = providerAcpConfigPolicy(binding.provider);
          const previousPermissionMode = this.findApprovalConfigOption(binding.configOptions, configPolicy)?.currentValue;
          if (isPrimarySession && update?.sessionUpdate === 'current_mode_update') {
            if (binding.modes) binding.modes = { ...binding.modes, currentModeId: String(update.currentModeId || '') };
            if (configPolicy?.approvalModes && !configPolicy.approvalConfigId) {
              binding.configOptions = this.normalizeClientPermissionOptions(binding, binding.configOptions.map(option => (
                option.category === 'mode' ? { ...option, currentValue: String(update.currentModeId || '') } : option
              )), String(update.currentModeId || ''));
              this.syncSessionPermissionMode(binding);
            } else {
              binding.configOptions = binding.configOptions.map(option => (
                option.category === 'mode' ? { ...option, currentValue: String(update.currentModeId || '') } : option
              ));
              binding.sessionState.configOptions = JSON.parse(JSON.stringify(binding.configOptions));
            }
          }
          if (isPrimarySession && update?.sessionUpdate === 'config_option_update') {
            binding.configOptions = this.normalizeClientPermissionOptions(binding, JSON.parse(JSON.stringify(update.configOptions || [])));
            this.syncSessionPermissionMode(binding);
          }
          if (isPrimarySession && !binding.historyReplayActive
            && (update?.sessionUpdate === 'current_mode_update' || update?.sessionUpdate === 'config_option_update')) {
            const approvalOption = this.findApprovalConfigOption(binding.configOptions, configPolicy);
            const saved = binding.restartOptions.configOverrides?.find(change => change.configId === approvalOption?.id);
            if (configPolicy?.approvalModes && approvalOption
              && typeof approvalOption.currentValue === 'string'
              && (saved ? approvalOption.currentValue !== saved.value
                : previousPermissionMode !== undefined && approvalOption.currentValue !== previousPermissionMode)
              && sessionConfigSelectValues(approvalOption).includes(approvalOption.currentValue)) {
              // Native permission changes supersede the saved policy too. A
              // successful client mutation records its final policy afterward.
              this.rememberSessionConfigOverrides(binding, [{ configId: approvalOption.id, value: approvalOption.currentValue }]);
            }
          }
          if (!isPrimarySession && binding.sessionState) {
            const parentTool = binding.sessionState.entries.find((entry: TranscriptEntry) => (
              entry?.type === 'tool'
              && String(entry?._meta?.subagent_session_info?.session_id || '') === notificationSessionId
            ));
            if (parentTool) binding.sessionState.touchEntry(parentTool);
            else if (targetState.nativeSubagent && update?.sessionUpdate !== 'notice') binding.sessionState.revision += 1;
          }
          binding.updatedAt = new Date().toISOString();
          if (isPrimarySession && update?.sessionUpdate !== 'notice' && !binding.historyReplayActive && !binding.activeTurn) {
            this.scheduleCheckpoint(binding, { exact: true });
          }
          // A loaded history can contain hundreds of ordered updates. Applying
          // them one by one is necessary, but broadcasting every replay step
          // makes clients repeatedly abort/refetch and remount rich content.
          // prepareAgent emits one complete snapshot after the replay settles.
          if (!binding.historyReplayActive) {
            if (
              isPrimarySession
              && (update?.sessionUpdate === 'current_mode_update' || update?.sessionUpdate === 'config_option_update')
            ) {
              this.emitRuntime(binding);
            }
            this.emitSession(binding);
          }
        }
        };
        const update = notification.update as UnknownRecord | undefined;
        const content = update?.content as UnknownRecord | undefined;
        const shouldNormalizeHostMessage = getProviderAdapter(binding.provider)?.acp.normalizeHostMessageChunks === true
          && update?.sessionUpdate === 'agent_message_chunk'
          && content?.type === 'text';
        if (!shouldNormalizeHostMessage) return applyNotification(notification);
        return normalizeCodexHostMessageUpdate(binding, notification).then(normalized => {
          for (const item of normalized) applyNotification(item);
        });
      },
      extNotification: (method: string, params: UnknownRecord, event = normalizeProviderAcpExtensionNotification(binding.provider, method, params)) => {
        if (!this.isOpenBinding(binding) || binding.state === 'closed') return;
        if (acpSessionProviderPolicy(binding.provider).backgroundTurnRequest && method === '_qwencode/end_turn'
          && params.sessionId === binding.sessionId && params.source === 'background_notification') {
          const activeId = binding.activeTurn?.nativeTurnId;
          // Qwen 0.21 serializes native notifications and omits the turn ID.
          // Such an end may only close a turn opened by the matching message path.
          if (typeof activeId !== 'string' || !(typeof params.turnId === 'string'
            ? activeId === 'background:' + params.turnId : params.turnId === undefined && activeId.startsWith('notification:'))) return;
          const reason = params.reason;
          this.applyBackgroundTurn(binding, activeId,
            reason === 'end_turn' || reason === 'completed' ? 'completed' : reason === 'cancelled' ? 'cancelled' : 'failed');
          return;
        }
        if (event?.kind === 'child-session-update' || event?.kind === 'child-session-state') {
          if (event.sessionId !== binding.sessionId || binding.historyReplayActive) return;
          try {
            if (event.kind === 'child-session-update') {
              return handlers.sessionUpdate({ sessionId: event.sessionId, update: event.update });
            }
            return this.routeProviderChildOrigin(binding, event.sessionId, event.child, event.state);
          } catch {
            // Invalid lineage cannot affect the root or terminate the ACP stream.
            return;
          }
        }
        if (
          !event
          || event.kind !== 'prompt-suggestion'
          || event.sessionId !== binding.sessionId
          || !binding.sessionState?.setPromptSuggestion({
            text: event.text,
            promptId: event.promptId,
          })
        ) {
          return;
        }
        binding.updatedAt = new Date().toISOString();
        this.emitSession(binding);
      },
      extRequest: (method: string, params: UnknownRecord) => {
        if (method !== acpSessionProviderPolicy(binding.provider).backgroundTurnRequest) return this.drainMidTurnInput(binding, method, params);
        if (!this.isOpenBinding(binding) || binding.historyReplayActive || binding.sessionMutation || binding.state === 'closed'
          || params.sessionId !== binding.sessionId || params.source !== 'background_notification'
          || typeof params.turnId !== 'string' || !params.turnId || params.turnId.length > 256
          || typeof params.taskId !== 'string' || !params.taskId || params.taskId.length > 256
          || !['agent', 'monitor', 'shell', 'workflow', 'peer'].includes(String(params.kind))
          || typeof params.startedAt !== 'number' || !Number.isFinite(params.startedAt) || params.startedAt < 0) return { accepted: false };
        const id = 'background:' + params.turnId;
        if (binding.activeTurn || binding.nativeTurnId === id) return { accepted: binding.activeTurn?.nativeTurnId === id };
        this.applyBackgroundTurn(binding, id, 'started');
        return { accepted: true };
      },
      requestPermission: (request: UnknownRecord, signal?: AbortSignal) => {
        const routed = this.routeProviderChildUpdate(binding, { sessionId: request.sessionId, update: recordValue(request.toolCall) });
        return this.requestPermission(binding, { ...request, sessionId: routed.sessionId }, signal);
      },
      readTextFile: openClientRequest((request: UnknownRecord) => this.clientFileSystem.readTextFile(binding, request)),
      writeTextFile: openClientRequest((request: UnknownRecord) => this.clientFileSystem.writeTextFile(binding, request)),
      createTerminal: openClientRequest((request: UnknownRecord) => this.clientTerminals.create(binding, request)),
      terminalOutput: openClientRequest((request: UnknownRecord) => this.clientTerminals.output(binding, request)),
      waitForTerminalExit: openClientRequest((request: UnknownRecord) => this.clientTerminals.waitForExit(binding, request)),
      killTerminal: openClientRequest((request: UnknownRecord) => this.clientTerminals.kill(binding, request)),
      releaseTerminal: openClientRequest((request: UnknownRecord) => this.clientTerminals.release(binding, request)),
      createElicitation: (request: UnknownRecord, signal?: AbortSignal) => {
        if (signal?.aborted || !this.isOpenBinding(binding) || binding.state === 'closed') return { action: 'cancel' };
        const adapter = getProviderAdapter(binding.provider)?.acp;
        const origin = adapter?.childSessionOrigin?.(request);
        if (origin) {
          const sessionId = this.routeProviderChildOrigin(binding, request.sessionId, origin);
          return this.requestElicitation(binding, { ...request, sessionId }, signal);
        }
        if (request.sessionId === binding.sessionId && typeof request.toolCallId === 'string'
          && !binding.sessionState.toolEntries.has(request.toolCallId)) {
          const childId = adapter?.childSessionFromToolId?.(request.toolCallId);
          const child = childId ? binding.subagentStates.get(childId) : undefined;
          if (child?.nativeSubagent && child.toolEntries.has(request.toolCallId)) {
            return this.requestElicitation(binding, { ...request, sessionId: childId }, signal);
          }
        }
        return this.requestElicitation(binding, request, signal);
      },
      completeElicitation: (notification: UnknownRecord) => this.completeElicitation(binding, notification),
    };
    return handlers;
  }

  routeProviderChildUpdate(binding: AcpBinding, notification: UnknownRecord): UnknownRecord {
    if (!this.isOpenBinding(binding) || binding.state === 'closed') return notification;
    const origin = getProviderAdapter(binding.provider)?.acp.childSessionOrigin?.(recordValue(notification.update));
    if (!origin) return notification;
    return { ...notification, sessionId: this.routeProviderChildOrigin(binding, notification.sessionId, origin) };
  }

  private routeProviderChildOrigin(binding: AcpBinding, rootId: unknown, origin: ProviderAcpChildSessionOrigin, state?: { state: string; stopReason?: string }) {
    if (rootId !== binding.sessionId) throw new Error('Child event does not belong to the owning Session');
    const previous = binding.subagentStates.get(origin.sessionId)?.nativeSubagent;
    if (previous && previous.parentSessionId !== origin.parentSessionId) throw new Error('Native subagent parent cannot change');
    let ancestor = origin.parentSessionId;
    for (let depth = 1; depth < origin.depth; depth += 1) {
      const parent = binding.subagentStates.get(ancestor)?.nativeSubagent?.parentSessionId;
      if (!parent) throw new Error('Native subagent parent has not been announced at the reported depth');
      ancestor = parent;
    }
    if (ancestor !== binding.sessionId) throw new Error('Native subagent depth does not match its owning Session');
    if (state || !previous || (origin.title !== undefined && previous.title !== origin.title)) {
      this.applyNativeSubagentAssociation(binding, {
        sessionId: origin.parentSessionId,
        update: { sessionUpdate: 'subagent_update', sessionId: origin.sessionId,
          ...(state ? { state } : {}),
          ...(origin.title !== undefined ? { title: origin.title } : {}) },
      });
    }
    // A parent-session envelope does not make child output a parent answer.
    // The extension grants observation only, never child cancel/history rights.
    return origin.sessionId;
  }

  async requestPermission(binding: AcpBinding, request: UnknownRecord, signal?: AbortSignal): Promise<PermissionResponse> {
    if (signal?.aborted || !this.isOpenBinding(binding) || binding.state === 'closed') {
      return { outcome: { outcome: 'cancelled' } };
    }
    const requestSessionId = String(request?.sessionId || '');
    if (
      !requestSessionId
      || (
        requestSessionId !== binding.sessionId
        && !binding.subagentStates.has(requestSessionId)
      )
    ) {
      return { outcome: { outcome: 'cancelled' } };
    }
    const configPolicy = providerAcpConfigPolicy(binding.provider);
    const currentMode = this.findApprovalConfigOption(binding.configOptions, configPolicy)?.currentValue
      || ((configPolicy?.clientFullAccess || configPolicy?.approvalConfigId) ? '' : binding.sessionState?.currentModeId);
    // A later explicit Session choice supersedes the launch default. Providers
    // without permission modes (e.g. OpenCode) delegate approvals to the client.
    const approvalMode = providerAcpApprovalMode(
      binding.provider,
      {
        configOptions: binding.configOptions as unknown as readonly Record<string, unknown>[],
        currentModeId: binding.sessionState?.currentModeId,
      },
      binding.approvalMode,
    );
    // Host Full access must not create persistent allow rules that survive a
    // later downgrade to manual/auto. Approve only this exact tool request.
    const clientFullAccess = this.hasClientFullAccess(binding)
      && currentMode === 'bypassPermissions';
    const automatic = clientFullAccess
      ? autoPermissionResponse({ ...request, options: (Array.isArray(request.options) ? request.options : [])
        .filter(option => option.kind === 'allow_once') }, 'full')
      : autoPermissionResponse(request, approvalMode);
    if (automatic) return automatic;
    const requestId = `acp-permission-${crypto.randomUUID()}`;
    binding.interactionOrigins.set(requestId, binding.state);
    binding.state = 'waiting-for-permission';
    const pending = { ...JSON.parse(JSON.stringify(request)), requestId };
    const reviewDetail = acpSessionProviderPolicy(binding.provider).toolReviewDetail;
    const review = reviewDetail?.(request._meta) || reviewDetail?.(recordValue(request.toolCall)._meta);
    if (review) pending.toolReviewDetail = review;
    pending.origin = String(request?.sessionId || '') && String(request.sessionId) !== binding.sessionId
      ? 'subagent'
      : 'agent';
    pending.securityWarnings = permissionSecurityWarnings(pending);
    binding.pendingPermissions.set(requestId, pending);
    const response = this.waitForInteraction(binding, requestId, binding.permissionResolvers, signal, () => {
      this.respondPermission(binding.agentId, requestId, '', true);
    });
    this.emitRuntime(binding);
    return response;
  }

  private waitForInteraction<T>(
    binding: AcpBinding,
    requestId: string,
    resolvers: Map<string, (value: T) => void>,
    signal: AbortSignal | undefined,
    cancel: () => void,
  ): Promise<T> {
    return new Promise(resolve => {
      const onAbort = () => {
        // Request cancellation belongs to this exact live binding and request.
        // A replacement runtime or a winning user response cannot be affected.
        if (this.isOpenBinding(binding) && resolvers.get(requestId) === settle) cancel();
      };
      const settle = (value: T) => {
        signal?.removeEventListener('abort', onAbort);
        resolve(value);
      };
      resolvers.set(requestId, settle);
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) onAbort();
    });
  }

  respondPermission(agentId: string, requestId: string, optionId: string, cancelled: boolean = false) {
    const binding = this.requireBinding(agentId);
    const pending = binding.pendingPermissions.get(String(requestId || ''));
    const resolve = binding.permissionResolvers.get(String(requestId || ''));
    if (!pending || pending.requestId !== requestId || !resolve) throw new Error('ACP permission request is no longer pending');
    let response: PermissionResponse = { outcome: { outcome: 'cancelled' } };
    if (!cancelled) {
      const option = pending.options.find((item: PermissionOption) => item.optionId === optionId);
      if (!option) throw new Error('Unknown ACP permission option');
      response = selectedPermission(option);
    }
    binding.permissionResolvers.delete(requestId);
    binding.pendingPermissions.delete(requestId);
    const origin = binding.interactionOrigins.get(requestId);
    binding.interactionOrigins.delete(requestId);
    binding.state = interactiveRuntimeState(binding, origin);
    resolve(response);
    this.emitRuntime(binding);
    return response;
  }

  async requestElicitation(binding: AcpBinding, request: UnknownRecord, signal?: AbortSignal): Promise<ElicitationResponse> {
    if (signal?.aborted || !this.isOpenBinding(binding) || binding.state === 'closed') return { action: 'cancel' };
    const hasSessionScope = typeof request?.sessionId === 'string' && request.sessionId.length > 0;
    const requestSessionId = hasSessionScope ? String(request.sessionId) : '';
    const isPrimarySession = hasSessionScope && requestSessionId === binding.sessionId;
    const isRequestScoped = !hasSessionScope;
    const signIn = isRequestScoped && binding.sessionMutation?.action === 'authentication';
    if (isRequestScoped && binding.pendingSessionSetup && !signIn) return { action: 'cancel' };
    if (!isRequestScoped && !isPrimarySession && !binding.subagentStates.has(requestSessionId)) {
      throw new Error('ACP elicitation does not match an active session');
    }
    if (!['form', 'url'].includes(String(request?.mode || ''))) {
      return { action: 'cancel' };
    }
    const requestId = `acp-elicitation-${crypto.randomUUID()}`;
    const cloned = JSON.parse(JSON.stringify(request));
    const protocolRequestId = Object.prototype.hasOwnProperty.call(cloned, 'requestId')
      ? cloned.requestId
      : undefined;
    delete cloned.requestId;
    const presentation = recordValue(recordValue(cloned._meta).farming);
    const pending = {
      ...cloned,
      ...(protocolRequestId !== undefined ? { protocolRequestId } : {}),
      messageIsInstructions: presentation.messageIsInstructions === true,
      requestId,
      origin: signIn ? 'authentication' : isRequestScoped ? 'request' : isPrimarySession ? 'agent' : 'subagent',
    };
    binding.interactionOrigins.set(requestId, binding.state);
    binding.pendingElicitations.set(requestId, pending);
    // Login can precede the very first session. One-time codes belong only
    // to the live request, never to a transcript or its checkpoints.
    if (!signIn) {
      binding.sessionState.pushEntry({
        id: requestId, type: 'question', status: 'pending', message: String(pending.message || ''),
        fields: questionFields(pending),
        ...(pending.messageIsInstructions ? { messageIsInstructions: true } : {}),
        ...(typeof presentation.answerMessageId === 'string' ? { answerMessageId: presentation.answerMessageId } : {}),
      });
      this.emitSession(binding);
      this.scheduleCheckpoint(binding);
    }
    binding.state = interactiveRuntimeState(binding, binding.state);
    const response = this.waitForInteraction(binding, requestId, binding.elicitationResolvers, signal, () => {
      this.respondElicitation(binding.agentId, requestId, 'cancel', undefined);
    });
    this.emitRuntime(binding);
    return response;
  }

  respondElicitation(agentId: string, requestId: string, action: string, content: unknown) {
    const binding = this.requireBinding(agentId);
    const id = String(requestId || '');
    const pending = binding.pendingElicitations.get(id);
    const resolve = binding.elicitationResolvers.get(id);
    if (!pending || !resolve) throw new Error('ACP input request is no longer pending');
    const normalizedAction = String(action || 'cancel');
    if (!['accept', 'decline', 'cancel'].includes(normalizedAction)) throw new Error('Unknown ACP input action');
    const response: ElicitationResponse = normalizedAction === 'accept'
      ? { action: 'accept', ...(pending.mode === 'form' ? { content: validateElicitationContent(pending, content) } : {}) }
      : { action: normalizedAction };
    binding.elicitationResolvers.delete(id);
    binding.pendingElicitations.delete(id);
    const question = binding.sessionState.pendingQuestionEntries.get(id);
    if (question) {
      question.status = normalizedAction === 'accept' ? 'answered' : normalizedAction === 'decline' ? 'skipped' : 'closed';
      if (response.action === 'accept' && pending.mode === 'form') question.fields = questionFields(pending, response.content);
      binding.sessionState.touchEntry(question);
      this.emitSession(binding);
      this.scheduleCheckpoint(binding);
    }
    if (pending.mode === 'url' && normalizedAction === 'accept') {
      binding.activeElicitations.set(String(pending.elicitationId || id), { ...pending, status: 'accepted' });
    }
    const origin = binding.interactionOrigins.get(id);
    binding.interactionOrigins.delete(id);
    binding.state = interactiveRuntimeState(binding, origin);
    resolve(response);
    this.emitRuntime(binding);
    return response;
  }

  completeElicitation(binding: AcpBinding, notification: UnknownRecord) {
    if (!this.isOpenBinding(binding) || binding.state === 'closed') return;
    const elicitationId = String(notification?.elicitationId || '');
    if (elicitationId) binding.activeElicitations.delete(elicitationId);
    this.emitRuntime(binding);
  }

  admissionRemaining(options: PrepareAgentOptions): number {
    const remaining = Number(options.admissionDeadline) - Date.now();
    if (!Number.isFinite(remaining) || remaining <= 0) throw new Error('Chat admission expired before dispatch; the message was not sent');
    return remaining;
  }

  submissionPhase(binding: AcpBinding, options: PrepareAgentOptions, phase: ComposerSubmissionPhase) {
    if (phase === 'dispatching') options.beforePromptDispatch?.();
    this.emit('submission-phase', { agentId: binding.agentId, clientPromptId: String(options.clientPromptId || ''), phase });
  }

  async submitMessage(agentId: string, prompt: PromptBlock[], options: PrepareAgentOptions = {}) {
    options = { ...options, admissionDeadline: options.admissionDeadline || Date.now() + COMPOSER_ADMISSION_TIMEOUT_MS };
    this.admissionRemaining(options);
    const binding = this.requireBinding(agentId);
    const delivery = options.delivery === 'prompt' || options.delivery === 'steer'
      ? options.delivery
      : 'auto';
    if (delivery === 'steer') {
      this.requireOpenBinding(binding);
      if (options.expectedTurnId && binding.chatTurn?.turnId !== options.expectedTurnId) {
        throw new Error('The selected Chat turn has ended. Choose the current turn or send a new prompt.');
      }
      const turn = binding.activeTurn;
      if (
        turn?.phase !== 'running'
        || turn.providerSettled === true
        || binding.supportsSteer !== true
      ) {
        throw new Error('No active ACP turn to steer');
      }
      const result = await this.steer(agentId, prompt, options);
      options.onSubmitted?.({ steered: true });
      return { steered: true, ...result };
    }
    while (true) {
      this.requireOpenBinding(binding);
      const turn = binding.activeTurn;
      if (turn?.phase === 'blocked') {
        throw new Error(`ACP Agent is not ready (${binding.state})`);
      }
      if (
        delivery === 'auto'
        && turn?.phase === 'running'
        && turn.providerSettled !== true
        && binding.supportsSteer === true
      ) {
        try {
          const result = await this.steer(agentId, prompt, options);
          options.onSubmitted?.({ steered: true });
          return { steered: true, ...result };
        } catch (error) {
          if (!isSteerUnavailableError(error)) throw error;
          this.requireOpenBinding(binding);
        }
      }
      if (binding.activeTurn === turn && turn) {
        this.submissionPhase(binding, options, 'waiting-turn');
        await withTimeout(turn.completion, this.admissionRemaining(options), 'Chat waiting for the active turn');
        continue;
      }
      if (binding.activeTurn) continue;
      return this.prompt(agentId, prompt, options);
    }
  }

  async prompt(agentId: string, prompt: PromptBlock[], options: PrepareAgentOptions = {}) {
    options = { ...options, admissionDeadline: options.admissionDeadline || Date.now() + COMPOSER_ADMISSION_TIMEOUT_MS };
    this.admissionRemaining(options);
    const binding = this.requireBinding(agentId);
    if (
      !binding.sessionId
      || binding.pendingSessionSetup
      || binding.exited
      || binding.sessionMutation
      || binding.activeTurn
      || !['idle', 'error'].includes(binding.state)
    ) {
      throw new Error(`ACP Agent is not ready (${binding.state})`);
    }
    const rawContent = Array.isArray(prompt) ? prompt : [{ type: 'text', text: String(prompt || '') }];
    const content = promptContentForCapabilities(rawContent, binding);
    const turn = this.beginTurn(binding);
    try {
      options.onTurnAdmitted?.({ previousState: String(turn.previousState || 'idle') });
    } catch (error) {
      if (this.isCurrentTurn(binding, turn)) {
        binding.state = turn.previousState;
        this.finishTurn(binding, turn, { status: 'admission-failed' });
      }
      throw error;
    }
    try {
      this.submissionPhase(binding, options, 'preparing');
      const settledPromises = new Set<Promise<unknown>>();
      for (let pass = 0; pass < 16; pass += 1) {
        if (!binding.deferredConfigFlush && (binding.deferredModeId || binding.deferredConfigChanges.size > 0)) {
          void this.flushDeferredSessionChanges(binding);
        }
        const configMutation = binding.configMutationTail && !settledPromises.has(binding.configMutationTail)
          ? binding.configMutationTail : null;
        const deferredFlush = binding.deferredConfigFlush && !settledPromises.has(binding.deferredConfigFlush)
          ? binding.deferredConfigFlush : null;
        const patchDecisions = [...binding.patchDecisionInFlight.values()]
          .map(item => item.promise)
          .filter(promise => !settledPromises.has(promise));
        const pending = [
          ...(configMutation ? [configMutation] : []),
          ...(deferredFlush ? [deferredFlush] : []),
          ...patchDecisions,
        ];
        if (pending.length === 0) break;
        await withTimeout(Promise.allSettled(pending), this.admissionRemaining(options), 'Chat configuration and decisions');
        for (const promise of pending) settledPromises.add(promise);
        if (!this.isCurrentTurn(binding, turn) || turn.phase !== 'admitting') {
          throw new Error('ACP prompt was cancelled before submission');
        }
      }
      if (
        (binding.configMutationTail && !settledPromises.has(binding.configMutationTail))
        || (binding.deferredConfigFlush && !settledPromises.has(binding.deferredConfigFlush))
        || binding.deferredModeId
        || binding.deferredConfigChanges.size > 0
        || [...binding.patchDecisionInFlight.values()].some(item => !settledPromises.has(item.promise))
      ) {
        throw new Error('Chat configuration and decisions did not settle before submission');
      }
      if (binding.error.startsWith('Deferred session change was not applied:')) {
        throw new Error(binding.error);
      }
      this.requireSavedSessionModel(binding);
      this.admissionRemaining(options);
      if (!this.isCurrentTurn(binding, turn) || turn.phase !== 'admitting') {
        throw new Error('ACP prompt was cancelled before submission');
      }
      this.requireSavedSessionModel(binding);
    } catch (error) {
      if (this.isCurrentTurn(binding, turn)) {
        binding.state = turn.previousState;
        this.finishTurn(binding, turn, { status: 'admission-failed' });
      }
      throw error;
    }
    const handoffContext = content.length === 1
      ? normalizeAgentHandoffContext(recordValue(content[0]._meta).farmingHandoff)
      : null;
    if (handoffContext) {
      const metadata = { ...recordValue(content[0]._meta) };
      delete metadata.farmingHandoff;
      if (Object.keys(metadata).length) content[0]._meta = metadata;
      else delete content[0]._meta;
    }
    const inputState = this.requireSessionState(binding);
    const inputEntry = inputState.beginPrompt(content, handoffContext, options.peerMessage, options.clientPromptId);
    turn.phase = 'running';
    binding.chatTurn = {
      turnId: `${binding.capabilityRuntimeEpoch}:${turn.id}`,
      status: 'active',
      message: '',
      updatedAt: Date.now(),
    };
    binding.state = 'working';
    binding.error = '';
    binding.stopReason = '';
    let response: UnknownRecord;
    try {
      // Observers may reject the durable state write. Settle that failure in
      // the same Turn before releasing admission, without dispatching a prompt.
      this.emitRuntime(binding);
      this.emitSession(binding);
      this.admissionRemaining(options);
      this.submissionPhase(binding, options, 'dispatching');
      const responsePromise = binding.connection.prompt({ sessionId: binding.sessionId, prompt: acpPeerPrompt(content, options.peerMessage) });
      if (!handoffContext && !options.peerMessage && content.length === 1 && content[0].type === 'text') {
        this.goals.noteCommand(binding, turn, String(content[0].text));
      }
      try {
        options.onSubmitted?.({ steered: false });
      } catch {
        // Submission is already owned by the provider; admission callbacks cannot roll it back.
      }
      let outcome = await responsePromise.then<AcpPromptOutcome, AcpPromptOutcome>(
        response => {
          turn.originalSettled = true;
          if (response.stopReason !== 'cancelled' && this.isOpenBinding(binding)
            && inputState.confirmPromptInput(inputEntry)) this.emitSession(binding);
          this.settleConcurrentPromptOwner(binding, turn, -1, response.stopReason !== 'cancelled');
          return { ok: true, response };
        }, error => {
          turn.originalSettled = true;
          this.settleConcurrentPromptOwner(binding, turn, -1, false);
          if (this.goals.isGoalInterruption(binding, turn, error)) return { ok: true, response: { stopReason: 'cancelled' } };
          return { ok: false, error };
        },
      );
      // Concurrent-prompt agents can complete the original RPC at handover,
      // while the same logical Turn continues under the later prompt RPC.
      let steerIndex = 0;
      for (; steerIndex < (turn.concurrentSteers?.length || 0); steerIndex += 1) {
        // A failed request can precede a later handover. The latest result
        // owns completion, and no outstanding successor may be left running.
        const result = await turn.concurrentSteers![steerIndex].result;
        if (result) outcome = result;
      }
      if (outcome.ok === false) throw outcome.error;
      response = outcome.response;
      if (!turn.nativeCompleted && response.stopReason === 'end_turn' && this.isCurrentTurn(binding, turn)) {
        const policy = acpSessionProviderPolicy(binding.provider);
        const running = [...turn.commandIds || []].map(id => inputState.toolEntries.get(id))
          .filter((entry): entry is TranscriptEntry => entry?.status === 'in_progress' && policy.commandOwnership(entry) === 'awaited');
        if (running.length || turn.commandIds?.size && policy.hasPendingWake) {
          const background = turn.background = this.backgroundCommands(binding, turn, running);
          try {
            if (await background.needsHold() && this.isCurrentTurn(binding, turn)) {
              turn.providerSettled = false;
              if (binding.chatTurn) binding.chatTurn = { ...binding.chatTurn, backgroundCommands: background.count, updatedAt: Date.now() };
              inputState.revision++;
              this.emitSession(binding);
              this.emitRuntime(binding);
              const stopReason = await Promise.race([background.completion, turn.completion.then(() => {
                throw new Error('Session ended while awaiting background commands');
              })]);
              response = { ...response, stopReason };
              // A steer submitted during the wait still owns its RPC and its output.
              for (; steerIndex < (turn.concurrentSteers?.length || 0); steerIndex += 1) {
                const result = await turn.concurrentSteers![steerIndex].result;
                if (result?.ok === false) throw result.error;
                if (result?.ok && result.response.stopReason !== 'end_turn') response = result.response;
              }
            }
          } finally {
            background.close();
            delete turn.background;
          }
        }
      }
      turn.providerSettled = true;
      if (this.isCurrentTurn(binding, turn)) this.emitRuntime(binding);
    } catch (error) {
      turn.providerSettled = true;
      const runtimeError = new Error(acpErrorMessage(error), { cause: error });
      if (!this.isCurrentTurn(binding, turn)) throw runtimeError;
      await this.enqueueTurnControl(turn, async () => {
        if (!this.isCurrentTurn(binding, turn)) return;
        binding.stopReason = 'error';
        // JSON-RPC implementations commonly move the actionable provider text
        // into error.data.details. Classify the normalized message so the
        // ordered transcript and runtime snapshot cannot disagree.
        const sessionState = this.requireSessionState(binding);
        sessionState.recordError(runtimeError.message, acpErrorKind(runtimeError));
        const cancelled = binding.chatTurn?.status === 'cancelling';
        if (cancelled) binding.lastCancelledAt = Date.now();
        sessionState.completePrompt(cancelled ? 'cancelled' : binding.stopReason, this.independentTasks(binding));
        binding.state = 'error';
        binding.error = runtimeError.message;
        if (binding.chatTurn) {
          binding.chatTurn = {
            ...binding.chatTurn,
            status: cancelled ? 'cancelled' : 'failed',
            message: cancelled ? '' : runtimeError.message,
            updatedAt: Date.now(),
          };
        }
        binding.retryableReconnect = isStructuredReconnectableFailure(binding, error)
          && isSafeProviderSessionId(binding.sessionId);
        binding.updatedAt = new Date().toISOString();
        try {
          options.onTurnSettled?.({ stopReason: 'error' });
        } catch {
          // Turn evidence is already authoritative; observers cannot roll it back.
        }
        this.finishTurn(binding, turn, { status: 'error', error: runtimeError });
        this.scheduleCheckpoint(binding, { exact: true });
        this.emitSession(binding);
        this.emitRuntime(binding);
      });
      throw runtimeError;
    }
    return this.enqueueTurnControl(turn, async () => {
      this.requireOpenBinding(binding);
      // Native autonomous work may have replaced this already-completed turn.
      if (binding.activeTurn !== turn && turn.nativeCompleted) return response;
      this.requireCurrentTurn(binding, turn);
      binding.stopReason = String(response?.stopReason || '');
      if (binding.stopReason === 'cancelled') binding.lastCancelledAt = Date.now();
      if (binding.chatTurn) {
        binding.chatTurn = {
          ...binding.chatTurn,
          status: binding.stopReason === 'cancelled' ? 'cancelled' : 'completed',
          message: '',
          updatedAt: Date.now(),
        };
      }
      this.requireSessionState(binding).completePrompt(binding.stopReason, this.independentTasks(binding));
      const goalRefresh = this.goals.refreshAfterTurn(binding, String(inputEntry.id), options.onGoalCommandReply);
      if (goalRefresh) {
        await goalRefresh;
        this.requireCurrentTurn(binding, turn);
      }
      const peerReplyText = options.peerMessage
        ? acpPeerReplyText(this.requireSessionState(binding).entries, String(inputEntry.id))
        : undefined;
      binding.state = 'idle';
      binding.error = '';
      binding.updatedAt = new Date().toISOString();
      try {
        options.onTurnSettled?.({ stopReason: binding.stopReason });
      } catch {
        // Turn evidence is already authoritative; observers cannot roll it back.
      }
      this.finishTurn(binding, turn, { status: 'completed', stopReason: binding.stopReason });
      this.scheduleCheckpoint(binding, { exact: true });
      this.emitSession(binding);
      this.emitRuntime(binding);
      return { sessionId: binding.sessionId, stopReason: binding.stopReason,
        ...(peerReplyText !== undefined ? { peerReplyText } : {}),
      };
    });
  }

  canSteer(agentId: string) {
    const binding = this.bindings.get(agentId);
    return binding?.supportsSteer === true
      && binding.activeTurn?.phase === 'running'
      && binding.activeTurn?.providerSettled !== true
      && Boolean(binding.sessionId)
      && Boolean(binding.connection);
  }

  rejectUndeliveredSteers(turn: AcpTurn) {
    for (const pending of turn.pendingSteers?.values() || []) {
      pending.reject(new Error('No active ACP turn to steer; queued input was not delivered'));
    }
    turn.pendingSteers?.clear();
    for (const pending of turn.concurrentSteers || []) {
      if (!pending.accepted) pending.reject(uncertainSteerError('ACP turn ended before steer acceptance; delivery is uncertain'));
    }
  }

  steerAdmissionRemaining(options: PrepareAgentOptions): number {
    return options.admissionDeadline === undefined ? this.requestTimeoutMs
      : Math.min(this.requestTimeoutMs, this.admissionRemaining(options));
  }

  async drainMidTurnInput(binding: AcpBinding, method: string, params: UnknownRecord) {
    const native = getProviderAdapter(binding.provider)?.acp.steering;
    if (native?.kind !== 'pull' || native.method !== method) {
      throw Object.assign(new Error('Method not found'), { code: -32601 });
    }
    this.requireOpenBinding(binding);
    if (!binding.sessionId || params.sessionId !== binding.sessionId || binding.state === 'closed') {
      throw new Error('Mid-turn input request does not match the owning Session');
    }
    if (!binding.supportsSteer) {
      binding.supportsSteer = true;
      this.emitRuntime(binding);
    }
    const turn = binding.activeTurn;
    if (!turn) return { items: [], hasQueuedPrompt: false };
    return this.enqueueTurnControl(turn, () => {
      if (!this.isCurrentTurn(binding, turn) || turn.phase !== 'running' || turn.providerSettled) {
        return { items: [], hasQueuedPrompt: false };
      }
      // Qwen consumes at most ten entries in a drain response. Leave the rest
      // owned by this Turn for its next pull; never silently truncate input.
      const items: UnknownRecord[] = [];
      for (const [id, pending] of turn.pendingSteers || []) {
        turn.pendingSteers!.delete(id);
        try { items.push(pending.accept()); } catch (error) { pending.reject(new Error(acpErrorMessage(error), { cause: error })); }
        if (items.length === 10) break;
      }
      return { items, hasQueuedPrompt: false };
    });
  }

  async queueMidTurnInput(binding: AcpBinding, turn: AcpTurn, content: PromptBlock[], clientMessageId: string, options: PrepareAgentOptions, noticeIds: string[]) {
    let accept!: (value: { sessionId: string; clientMessageId: string; turnId: string }) => void;
    let reject!: (error: Error) => void;
    const receipt = new Promise<{ sessionId: string; clientMessageId: string; turnId: string }>((resolve, fail) => {
      accept = resolve;
      reject = fail;
    });
    // Handle rejection even if cancellation wins while admission is queued.
    void receipt.catch(() => {});
    const timeoutMs = this.steerAdmissionRemaining(options);
    const expiresAt = Date.now() + timeoutMs;
    const timer = setTimeout(() => {
      turn.pendingSteers?.delete(clientMessageId);
      reject(new Error('ACP steer timed out before the Agent pulled the input; it was not delivered'));
    }, timeoutMs);
    const rejectPending = (error: Error) => { clearTimeout(timer); reject(error); };
    try {
      await this.enqueueTurnControl(turn, () => {
        if (Date.now() >= expiresAt) throw new Error('ACP steer expired before admission; input was not delivered');
        this.steerAdmissionRemaining(options);
        this.requireCurrentTurn(binding, turn, ['running']);
        if (turn.providerSettled) throw new Error('No active ACP turn to steer');
        this.requireSavedSessionModel(binding);
        turn.pendingSteers ??= new Map();
        if (turn.pendingSteers.size >= 32) throw new Error('ACP mid-turn input queue is full');
        turn.pendingSteers.set(clientMessageId, {
          reject: rejectPending,
          accept: () => {
            if (Date.now() >= expiresAt) throw new Error('ACP steer expired before delivery');
            this.steerAdmissionRemaining(options);
            this.submissionPhase(binding, options, 'dispatching');
            const state = this.requireSessionState(binding);
            const turnId = String(turn.id);
            state.recordAcceptedSteer(content, { composerRequestId: options.clientPromptId, messageId: clientMessageId, turnId, peerMessage: options.peerMessage, noticeIds });
            this.emitSession(binding);
            clearTimeout(timer);
            accept({ sessionId: binding.sessionId, clientMessageId, turnId });
            const prompt = acpPeerPrompt(content, options.peerMessage);
            return { content: prompt, displayText: content.filter(block => block.type === 'text').map(block => block.text || '').join('\n') };
          },
        });
      });
      return await receipt;
    } finally {
      clearTimeout(timer);
      turn.pendingSteers?.delete(clientMessageId);
    }
  }

  nextConcurrentSteerSuccessor(turn: AcpTurn, afterIndex: number) {
    const steers = turn.concurrentSteers;
    if (!steers) return null;
    for (let index = afterIndex + 1; index < steers.length; index += 1) {
      const candidate = steers[index];
      if (candidate.preHandoverRejected) continue;
      return candidate;
    }
    return null;
  }

  settleConcurrentPromptOwner(binding: AcpBinding, turn: AcpTurn, ownerIndex: number, handedOver: boolean) {
    const successor = handedOver ? this.nextConcurrentSteerSuccessor(turn, ownerIndex) : null;
    if (successor) {
      if (this.isCurrentTurn(binding, turn) && turn.phase === 'running' && !successor.settled && !successor.failed) {
        successor.accept();
      }
      return;
    }
    if (turn.background && handedOver && turn.originalSettled !== false
      && (turn.concurrentSteers || []).every(item => item.settled)) {
      turn.background.promptEnded();
    }
    if (!turn.background && turn.originalSettled === true && (turn.concurrentSteers || []).every(item => item.settled)) {
      turn.providerSettled = true;
    }
  }

  async steerConcurrentPrompt(binding: AcpBinding, turn: AcpTurn, content: PromptBlock[], clientMessageId: string, options: PrepareAgentOptions, noticeIds: string[]) {
    const { RequestError } = await loadAcpSdk();
    let resolveReceipt!: (value: { sessionId: string; clientMessageId: string; turnId: string }) => void;
    let rejectReceipt!: (error: unknown) => void;
    const receipt = new Promise<{ sessionId: string; clientMessageId: string; turnId: string }>((resolve, reject) => {
      resolveReceipt = resolve;
      rejectReceipt = reject;
    });
    void receipt.catch(() => {});
    await this.enqueueTurnControl(turn, () => {
      this.steerAdmissionRemaining(options);
      this.requireCurrentTurn(binding, turn, ['running']);
      if (turn.providerSettled) throw new Error('No active ACP turn to steer');
      this.requireSavedSessionModel(binding);
      if (turn.concurrentSteers?.some(pending => !pending.failed
        && (!pending.accepted || (pending.echoedBlocks > 0 && pending.echoedBlocks < pending.content.length)))) {
        throw new Error('Waiting for Antigravity to confirm the previous steer');
      }
      const hasActivePromptRpc = (!turn.providerInitiated && turn.originalSettled !== true)
        || Boolean(turn.concurrentSteers?.some(item => !item.settled));
      const state = this.requireSessionState(binding);
      const insertionIndex = state.entries.length;
      const prompt = acpPeerPrompt(content, options.peerMessage);
      // A failed admission or synchronous transport throw creates no successor.
      this.submissionPhase(binding, options, 'dispatching');
      const responsePromise = binding.connection.prompt({ sessionId: binding.sessionId, prompt });
      const pendingIndex = turn.concurrentSteers?.length || 0;
      const pending: NonNullable<AcpTurn['concurrentSteers']>[number] = {
        content: prompt, clientMessageId, accepted: false, failed: false, settled: false, preHandoverRejected: false, echoedBlocks: 0,
        reject: rejectReceipt,
        accept: () => {
          if (pending.accepted || !this.isCurrentTurn(binding, turn)) return;
          pending.accepted = true;
          const turnId = String(turn.id);
          state.recordAcceptedSteer(content, { composerRequestId: options.clientPromptId, messageId: clientMessageId, turnId, insertionIndex, peerMessage: options.peerMessage, noticeIds });
          this.emitSession(binding);
          resolveReceipt({ sessionId: binding.sessionId, clientMessageId, turnId });
        },
        result: responsePromise.then<AcpPromptOutcome | null, AcpPromptOutcome | null>(response => {
          pending.settled = true;
          if (response.stopReason === 'cancelled' && !pending.accepted) {
            pending.preHandoverRejected = true;
            rejectReceipt(new Error('ACP steer was cancelled before acceptance'));
            this.settleConcurrentPromptOwner(binding, turn, pendingIndex, false);
            return null;
          }
          if (response.stopReason !== 'cancelled') pending.accept();
          this.settleConcurrentPromptOwner(binding, turn, pendingIndex, response.stopReason !== 'cancelled');
          return { ok: true, response };
        }, error => {
          pending.failed = true;
          pending.settled = true;
          if (!pending.accepted) pending.preHandoverRejected = true;
          this.settleConcurrentPromptOwner(binding, turn, pendingIndex, false);
          // Only a protocol-level rejection proves no execution. An internal
          // error can arrive after handover but before the first input echo.
          const rejected = error instanceof RequestError && [-32600, -32601, -32602].includes(error.code);
          rejectReceipt(rejected ? error : uncertainSteerError(error));
          return !pending.accepted && rejected ? null : { ok: false, error };
        }),
      };
      (turn.concurrentSteers ??= []).push(pending);
      // Without an active predecessor prompt RPC (for example during a
      // background-command wait or autonomous wake), there is no handover RPC
      // to settle; confirm dispatch immediately like prompt() while keeping the
      // echo slot open so older adapters still deduplicate late echoes.
      if (!hasActivePromptRpc) pending.accept();
    });
    // Do not hold the Turn control lock while waiting for handover/echo/completion:
    // cancellation must still reach the Agent during a long native tool call.
    // Admission already bounds the caller's wait as unknown. After dispatch,
    // retain this receipt until provider evidence or Turn termination settles it;
    // rejecting it on that deadline loses late acceptance and falsely permits replay.
    return receipt;
  }

  async steer(agentId: string, prompt: PromptBlock[], options: PrepareAgentOptions = {}) {
    const binding = this.requireBinding(agentId);
    const method = steeringMethod(binding.initializeResponse, binding.provider);
    const native = getProviderAdapter(binding.provider)?.acp.steering;
    if ((!method && native?.kind !== 'pull') || binding.supportsSteer !== true) {
      throw new Error(`${binding.provider} ACP Agent does not support steer`);
    }
    const rawContent = Array.isArray(prompt) ? prompt : [{ type: 'text', text: String(prompt || '') }];
    const content = promptContentForCapabilities(rawContent, binding);
    const turn = binding.activeTurn;
    this.requireCurrentTurn(binding, turn, ['running']);
    const clientMessageId = `farming-steer-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const noticeIds = binding.sessionState.notices.map(notice => notice.id);
    if (!method && native?.kind === 'pull') {
      return this.queueMidTurnInput(binding, turn, content, clientMessageId, options, noticeIds);
    }
    if (method === 'session/prompt') {
      return this.steerConcurrentPrompt(binding, turn, content, clientMessageId, options, noticeIds);
    }
    const operation = async () => {
      if (options.admissionDeadline !== undefined) this.admissionRemaining(options);
      this.requireCurrentTurn(binding, turn, ['running']);
      if (turn.providerSettled) throw new Error('No active ACP turn to steer');
      this.requireSavedSessionModel(binding);
      const sessionState = this.requireSessionState(binding);
      const insertionIndex = sessionState.entries.length;
      if (options.admissionDeadline !== undefined) this.admissionRemaining(options);
      this.submissionPhase(binding, options, 'dispatching');
      const sessionId = binding.sessionId;
      const receipt = binding.connection.request(method, {
        sessionId, prompt: acpPeerPrompt(content, options.peerMessage), clientMessageId,
        ...(method === SESSION_STEERING_METHOD
          ? { _meta: { steering: { idleBehavior: 'promptRequired',
            ...(options.expectedTurnId && turn.nativeTurnId ? { expectedTurnId: turn.nativeTurnId } : {}) } } }
          : {}),
      }).then(response => {
        const accepted = response as UnknownRecord | null;
        if (accepted?.outcome === 'promptRequired') {
          throw new Error('No active ACP turn to steer');
        }
        const turnId = typeof accepted?.turnId === 'string' ? accepted.turnId : '';
        if (accepted?.outcome !== 'injected' && !(accepted?.outcome === undefined && turnId)) {
          throw uncertainSteerError('The provider did not confirm steering delivery');
        }
        if (this.isCurrentTurn(binding, turn) && sessionState.recordAcceptedSteer(content, {
          composerRequestId: options.clientPromptId, noticeIds, messageId: clientMessageId,
          peerMessage: options.peerMessage, turnId, insertionIndex,
        })) this.emitSession(binding);
        return { sessionId, turnId, clientMessageId };
      }, async (error: unknown) => {
        const { RequestError } = await loadAcpSdk();
        if (isSteerUnavailableError(error) || (error instanceof RequestError && [-32600, -32601, -32602].includes(error.code))) throw error;
        throw uncertainSteerError(error);
      });
      // Release the control lock at its deadline so cancellation can proceed.
      // A tracked submission still owns its RPC receipt after the client times out.
      const timeout = Symbol('steer observation deadline');
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const observed = await Promise.race([receipt, new Promise<typeof timeout>(resolve => {
          timer = setTimeout(() => resolve(timeout), this.requestTimeoutMs);
          timer.unref?.();
        })]);
        if (observed !== timeout) return { receipt: Promise.resolve(observed) };
        if (!options.clientPromptId) throw uncertainSteerError('ACP steer confirmation timed out');
        return { receipt: Promise.race([receipt, turn.completion.then(() => {
          throw uncertainSteerError('ACP turn ended before its steering receipt arrived');
        })]) };
      } finally {
        clearTimeout(timer);
      }
    };
    const dispatched = await this.enqueueTurnControl(turn, operation);
    return dispatched.receipt;
  }

  controlGoal(agentId: string, input: unknown) {
    return this.goals.controlGoal(agentId, input);
  }

  async cancelBackgroundTask(agentId: string, taskId: string, expectedEpoch: string) {
    const binding = this.requireBinding(agentId);
    this.requireOpenBinding(binding);
    if (!expectedEpoch || this.bindingEpoch(agentId) !== expectedEpoch) throw new Error('Background task belongs to an earlier runtime');
    if (taskId.startsWith('native-task:') && binding.agentTasks) {
      const entry = binding.agentTasks.entryFor(taskId.slice('native-task:'.length));
      if (!entry) throw new Error('The selected Antigravity task is no longer available');
      const existing = this.backgroundStops.get(entry);
      if (existing) return existing;
      const operation = binding.agentTasks.stop(entry, async (text, beforePromptDispatch) => {
        this.requireOpenBinding(binding);
        if (this.bindingEpoch(agentId) !== expectedEpoch) throw new Error('Background task belongs to an earlier runtime');
        const message = [{ type: 'text', text }];
        // Fixed delivery forbids queueing a stale stop for a later turn.
        const options = { beforePromptDispatch, admissionDeadline: Date.now() + COMPOSER_ADMISSION_TIMEOUT_MS };
        return binding.activeTurn ? this.steer(agentId, message, options) : this.prompt(agentId, message, options);
      }, this.requestTimeoutMs);
      this.backgroundStops.set(entry, operation);
      try { return await operation; }
      finally { this.backgroundStops.delete(entry); }
    }
    if (taskId.startsWith('awaited:') && !binding.detachedCommands.has(taskId)) {
      const task = this.awaitedWork(binding).find(item => item.id === taskId);
      if (!task?.canStop) throw new Error('This command has no live, individually stoppable terminal');
      const params = { sessionId: binding.sessionId, terminalId: task.terminalId };
      this.clientTerminals.kill(binding, params);
      await withTimeout(Promise.resolve(this.clientTerminals.waitForExit(binding, params)), this.cancelTimeoutMs, 'ACP terminal exit');
      if (!this.isOpenBinding(binding) || this.bindingEpoch(agentId) !== expectedEpoch) {
        throw new Error('Session closed before background task stop was confirmed');
      }
      return { stopped: true };
    }
    const entry = binding.detachedCommands.get(taskId);
    const input = recordValue(entry?.rawInput);
    if (!entry || !acpSessionProviderPolicy(binding.provider).asyncTaskEvents || input.canStop !== true
      || typeof input.asyncTaskId !== 'string' || taskId !== 'air-task:' + input.asyncTaskId) throw new Error('Background task cannot be stopped');
    const pending = this.backgroundStops.get(entry);
    if (pending) return pending;
    const operation = (async () => {
      try {
        await withTimeout(binding.connection.request('_session/async_task/stop', { sessionId: binding.sessionId, asyncTaskId: input.asyncTaskId }),
          this.cancelTimeoutMs, 'ACP background task stop');
      } catch (error) {
        if (binding.detachedCommands.has(taskId) || !this.isOpenBinding(binding)) throw error;
      }
      await this.confirmBackgroundStops(binding, [taskId]);
      return { stopped: true };
    })();
    this.backgroundStops.set(entry, operation);
    try { return await operation; }
    finally { this.backgroundStops.delete(entry); }
  }

  async confirmBackgroundStops(binding: AcpBinding, ids: string[]) {
    const stopped = () => ids.every(id => !binding.detachedCommands.has(id));
    if (stopped()) return;
    let check!: () => void;
    const confirmation = new Promise<void>((resolve, reject) => {
      check = () => {
        if (!this.isOpenBinding(binding)) reject(new Error('Session closed before background task stop was confirmed'));
        else if (stopped()) resolve();
      };
      this.on('agent-runtime', check);
      check();
    });
    try { await withTimeout(confirmation, this.cancelTimeoutMs, 'ACP background task stop confirmation'); }
    finally { this.off('agent-runtime', check); }
  }

  async cancel(agentId: string, managedGoalVersion?: string) {
    const binding = this.requireBinding(agentId);
    this.requireOpenBinding(binding);
    if (binding.state === 'closed') throw new Error('ACP session is closed');
    if (!binding.sessionId) return false;
    const turn = binding.activeTurn;
    if (turn?.phase === 'admitting') {
      this.cancelAdmittingTurn(binding, turn);
      return true;
    }
    if (!turn && (
      binding.sessionMutation
      || binding.configMutationTail
      || binding.patchDecisionInFlight.size > 0
    )) {
      throw new Error(`ACP Agent is not ready for cancellation (${binding.state})`);
    }
    if (turn?.cancelPromise) return turn.cancelPromise;

    const stateBeforeCancellation = binding.state;
    let cancelAcknowledged = false;
    let cancellationStarted = false;
    const cancelOperation = async () => {
      const activeSubagentSessionIds = this.activeSubagentSessionIds(binding);
      if (managedGoalVersion && (turn?.managedGoalVersion !== managedGoalVersion
        || binding.sessionState.goalVersion !== managedGoalVersion || activeSubagentSessionIds.length || binding.detachedCommands.size)) {
        throw new Error('Cannot isolate the goal turn. Check the current turn and background work before stopping it.');
      }
      const tasksToStop = [...binding.detachedCommands].filter(([id, entry]) => {
        const input = recordValue(entry.rawInput);
        return acpSessionProviderPolicy(binding.provider).asyncTaskEvents && input.canStop === true && id === 'air-task:' + input.asyncTaskId;
      });
      const stoppedIds = acpSessionProviderPolicy(binding.provider).cancelStopsDetachedCommands
        ? [...binding.detachedCommands.keys()] : tasksToStop.map(([id]) => id);
      if (turn) {
        this.requireCurrentTurn(binding, turn, ['running']);
        if (turn.providerSettled) throw new Error('No active turn to cancel');
        turn.phase = 'cancelling';
        this.rejectUndeliveredSteers(turn);
        if (binding.chatTurn) {
          binding.chatTurn = { ...binding.chatTurn, status: 'cancelling', updatedAt: Date.now() };
        }
      }
      cancellationStarted = true;
      binding.state = 'interrupting';
      for (const resolve of binding.permissionResolvers.values()) {
        resolve({ outcome: { outcome: 'cancelled' } });
      }
      for (const resolve of binding.elicitationResolvers.values()) resolve({ action: 'cancel' });
      binding.permissionResolvers.clear();
      binding.pendingPermissions.clear();
      binding.elicitationResolvers.clear();
      binding.pendingElicitations.clear();
      binding.activeElicitations.clear();
      binding.interactionOrigins.clear();
      this.emitRuntime(binding);
      await Promise.all([
        withTimeout(
          binding.connection.cancel({ sessionId: binding.sessionId }),
          this.cancelTimeoutMs,
          'ACP session/cancel'
        ),
        ...tasksToStop.map(([id]) => this.cancelBackgroundTask(agentId, id, this.bindingEpoch(agentId))),
        ...activeSubagentSessionIds.filter(sessionId => !this.isNativeSubagent(binding, sessionId)).map((sessionId: string) => this.cancelSubagentControl(binding, sessionId)),
      ]);
      this.requireOpenBinding(binding);
      if (turn?.background && !turn.background.hasOpenWork) turn.background.cancelled();
      cancelAcknowledged = true;
      await this.confirmBackgroundStops(binding, stoppedIds);
      return true;
    };
    const cancellation = (async () => {
      try {
        if (turn) await this.enqueueTurnControl(turn, cancelOperation);
        else await cancelOperation();
        if (!turn) {
          if (binding.state === 'interrupting') {
            binding.state = ['idle', 'error'].includes(stateBeforeCancellation)
              ? stateBeforeCancellation
              : 'idle';
          }
          binding.updatedAt = new Date().toISOString();
          this.emitRuntime(binding);
          return true;
        }
        await withTimeout(turn.completion, this.cancelTimeoutMs, 'ACP turn cancellation');
        return true;
      } catch (error) {
        const runtimeError = new Error(acpErrorMessage(error), { cause: error });
        if (!this.isOpenBinding(binding) || (managedGoalVersion && !cancellationStarted)) throw runtimeError;
        const markBlocked = () => {
          if (turn && binding.activeTurn !== turn) return;
          if (turn) turn.phase = 'blocked';
          binding.state = 'error';
          binding.error = runtimeError.message;
          binding.stopReason = turn && cancelAcknowledged ? 'cancel_timeout' : 'cancel_error';
          binding.updatedAt = new Date().toISOString();
          this.emitSession(binding);
          this.emitRuntime(binding);
        };
        if (turn) await this.enqueueTurnControl(turn, markBlocked);
        else markBlocked();
        throw runtimeError;
      }
    })();
    if (turn) turn.cancelPromise = cancellation;
    try {
      return await cancellation;
    } finally {
      if (turn?.cancelPromise === cancellation) turn.cancelPromise = null;
    }
  }

  cancelSubagentControl(binding: AcpBinding, targetSessionId: string) {
    const control = this.ensureSubagentControl(binding, targetSessionId);
    if (control.cancelPromise) return control.cancelPromise;
    if (['cancelled', 'completed', 'idle'].includes(control.phase)) {
      return Promise.resolve({ cancelled: true, sessionId: targetSessionId });
    }
    control.phase = 'cancelling';
    control.error = '';
    for (const [requestId, pending] of binding.pendingPermissions.entries()) {
      if (String(pending?.sessionId || '') !== targetSessionId) continue;
      binding.permissionResolvers.get(requestId)?.({ outcome: { outcome: 'cancelled' } });
      binding.permissionResolvers.delete(requestId);
      binding.pendingPermissions.delete(requestId);
      binding.interactionOrigins.delete(requestId);
    }
    for (const [requestId, pending] of binding.pendingElicitations.entries()) {
      if (String(pending?.sessionId || '') !== targetSessionId) continue;
      binding.elicitationResolvers.get(requestId)?.({ action: 'cancel' });
      binding.elicitationResolvers.delete(requestId);
      binding.pendingElicitations.delete(requestId);
      binding.interactionOrigins.delete(requestId);
    }
    for (const [elicitationId, active] of binding.activeElicitations.entries()) {
      if (String(active?.sessionId || '') === targetSessionId) binding.activeElicitations.delete(elicitationId);
    }
    binding.state = interactiveRuntimeState(binding, binding.state);
    this.emitRuntime(binding);
    const cancellation = (async () => {
      let releaseIdleWait = () => {};
      try {
        const native = binding.subagentStates.get(targetSessionId)?.nativeSubagent;
        const idle = native ? new Promise<void>((resolve, reject) => {
          const check = () => {
            if (!this.isOpenBinding(binding)) reject(new Error('ACP parent runtime closed during child cancellation'));
            else if (binding.subagentStates.get(targetSessionId)?.nativeSubagent?.state?.state === 'idle') resolve();
          };
          this.on('session', check);
          this.on('runtime', check);
          releaseIdleWait = () => { this.off('session', check); this.off('runtime', check); };
        }) : null;
        await withTimeout(
          Promise.all([binding.connection.cancel({ sessionId: targetSessionId }), ...(idle ? [idle] : [])]),
          this.cancelTimeoutMs,
          'ACP subagent session/cancel'
        );
        this.requireOpenBinding(binding);
        if (binding.subagentControls.get(targetSessionId) !== control) {
          throw new Error('ACP subagent control is no longer active');
        }
        const currentState = binding.subagentStates.get(targetSessionId)?.nativeSubagent?.state?.state;
        control.phase = native ? currentState === 'idle' ? 'idle'
          : ['running', 'requires_action'].includes(currentState || '') ? 'active' : 'unknown' : 'cancelled';
        control.error = '';
        binding.updatedAt = new Date().toISOString();
        this.emitSession(binding);
        this.emitRuntime(binding);
        return { cancelled: true, sessionId: targetSessionId };
      } catch (error) {
        if (this.isOpenBinding(binding) && binding.subagentControls.get(targetSessionId) === control) {
          control.phase = 'error';
          control.error = acpErrorMessage(error);
          binding.updatedAt = new Date().toISOString();
          this.emitSession(binding);
          this.emitRuntime(binding);
        }
        throw error;
      } finally {
        releaseIdleWait();
      }
    })();
    control.cancelPromise = cancellation;
    void cancellation.finally(() => {
      if (binding.subagentControls.get(targetSessionId) === control && control.cancelPromise === cancellation) {
        control.cancelPromise = null;
      }
    }).catch(() => {});
    return cancellation;
  }

  async cancelSubagent(agentId: string, sessionId: string) {
    const binding = this.requireBinding(agentId);
    this.requireOpenBinding(binding);
    const targetSessionId = String(sessionId || '');
    if (!targetSessionId || targetSessionId === binding.sessionId || !binding.subagentStates.has(targetSessionId)) {
      throw new Error('ACP subagent session not found');
    }
    const association = binding.subagentStates.get(targetSessionId)?.nativeSubagent;
    if (this.isNativeSubagent(binding, targetSessionId) && !association?.capabilities?.cancel) {
      throw new Error('This native subagent is controlled by its parent');
    }
    return this.cancelSubagentControl(binding, targetSessionId);
  }

  async listSessions(agentId: string, options: PrepareAgentOptions = {}) {
    const binding = this.requireBinding(agentId);
    this.requireOpenBinding(binding);
    const capabilities = binding.initializeResponse?.agentCapabilities?.sessionCapabilities;
    if (!capabilities?.list) throw new Error(`${binding.provider} ACP Agent does not support session/list`);
    const response = await withTimeout(binding.connection.listSessions({
      ...(options.cwd ? { cwd: path.resolve(options.cwd) } : {}),
      ...(Array.isArray(options.additionalDirectories)
        ? { additionalDirectories: acpSessionRequestOptions(options, options.cwd || binding.cwd).additionalDirectories }
        : {}),
      ...(options.cursor ? { cursor: String(options.cursor) } : {}),
    }), this.requestTimeoutMs, 'ACP session/list');
    this.requireOpenBinding(binding);
    return response;
  }

  getSessionRequestOptions(agentId: string) {
    const binding = this.requireBinding(agentId);
    return clone(binding.sessionRequestOptions);
  }

  async authenticate(agentId: string, methodId: string) {
    const binding = this.requireBinding(agentId);
    this.requireOpenBinding(binding);
    if (binding.state === 'closed') throw new Error('ACP session is closed');
    const mutation = this.beginSessionMutation(binding, 'authentication');
    const method = binding.initializeResponse?.authMethods?.find(
      (item: UnknownRecord & { id?: string }) => item.id === methodId,
    );
    let terminalReservationTransferred = false;
    try {
      if (!method) throw new Error('Unknown ACP authentication method');
      if (
        method.type === 'terminal'
        || recordValue(method._meta).type === 'terminal'
        || recordValue(method._meta)['terminal-auth']
      ) {
        const result = await this.startTerminalAuthentication(binding, method, mutation);
        terminalReservationTransferred = true;
        return result;
      }
      const login = new AbortController();
      try {
        await withTimeout(
          binding.connection.authenticate({ methodId }, login.signal),
          this.authenticationTimeoutMs,
          'ACP authenticate'
        );
      } catch (error) {
        login.abort();
        throw error;
      } finally {
        if (this.isOpenBinding(binding) && binding.sessionMutation === mutation) {
          for (const [id, pending] of binding.pendingElicitations) {
            if (pending.origin === 'authentication') this.respondElicitation(agentId, id, 'cancel', undefined);
          }
          for (const [id, active] of binding.activeElicitations) {
            if (active.origin === 'authentication') this.completeElicitation(binding, { elicitationId: id });
          }
        }
      }
      this.requireOpenBinding(binding);
      if (binding.pendingSessionSetup) {
        try {
          await binding.pendingSessionSetup();
          this.requireOpenBinding(binding);
          // Identity is now confirmed; publish the retained launch scope and
          // overrides through the ordinary durable session-options owner.
          this.rememberSessionConfigOverrides(binding, []);
          delete binding.pendingSessionSetup;
        } catch (error) {
          if (this.isOpenBinding(binding)) {
            binding.state = 'error';
            binding.error = acpErrorMessage(error);
            binding.stopReason = 'error';
            if (binding.sessionId || asErrorLike(error).code !== -32000) delete binding.pendingSessionSetup;
            this.emitRuntime(binding);
            this.emitSession(binding);
          }
          throw error;
        }
      }
      binding.error = '';
      binding.stopReason = '';
      binding.state = interactiveRuntimeState(binding, 'idle');
      binding.updatedAt = new Date().toISOString();
      this.emitRuntime(binding);
      this.emitSession(binding);
      return { authenticated: true, methodId };
    } finally {
      if (!terminalReservationTransferred) this.endSessionMutation(binding, mutation);
    }
  }

  async logout(agentId: string) {
    const binding = this.requireBinding(agentId);
    this.requireOpenBinding(binding);
    const mutation = this.beginSessionMutation(binding, 'logout');
    try {
      if (!recordValue(binding.initializeResponse?.agentCapabilities?.auth).logout) {
        throw new Error(`${binding.provider} ACP Agent does not support logout`);
      }
      await withTimeout(binding.connection.logout({}), this.requestTimeoutMs, 'ACP logout');
      this.requireOpenBinding(binding);
      binding.error = '';
      binding.stopReason = '';
      binding.updatedAt = new Date().toISOString();
      this.emitRuntime(binding);
      this.emitSession(binding);
      return { loggedOut: true };
    } finally {
      this.endSessionMutation(binding, mutation);
    }
  }

  terminalAuthenticationLaunch(binding: AcpBinding, method: UnknownRecord & { id?: string; type?: string; command?: string; args?: string[] }) {
    const metadata = method._meta && typeof method._meta === 'object' ? method._meta as UnknownRecord : {};
    const legacy = metadata['terminal-auth'] as UnknownRecord | undefined;
    if (legacy && typeof legacy === 'object' && legacy.command) {
      return {
        command: String(legacy.command),
        args: Array.isArray(legacy.args) ? legacy.args.map(String) : [],
        env: legacy.env && typeof legacy.env === 'object' ? legacy.env : {},
      };
    }
    const terminalMethod = method.type === 'terminal'
      ? method
      : metadata.type === 'terminal'
        ? metadata
        : null;
    if (!terminalMethod) throw new Error('ACP authentication method is not terminal based');
    return {
      command: binding.launch.command,
      args: [
        ...binding.launch.args,
        ...(Array.isArray(terminalMethod.args) ? terminalMethod.args.map(String) : []),
      ],
      env: terminalMethod.env && typeof terminalMethod.env === 'object' ? terminalMethod.env : {},
    };
  }

  async startTerminalAuthentication(binding: AcpBinding, method: UnknownRecord & { id?: string; type?: string; command?: string; args?: string[] }, mutation: SessionMutation) {
    this.requireOpenBinding(binding);
    if (binding.sessionMutation !== mutation) throw new Error('ACP authentication reservation is no longer active');
    if (binding.authTerminal?.state === 'running') throw new Error('ACP terminal authentication is already running');
    const launch = this.terminalAuthenticationLaunch(binding, method);
    const created = await this.clientTerminals.create(binding, {
      sessionId: binding.sessionId,
      command: launch.command,
      args: launch.args,
      cwd: binding.cwd,
      env: Object.entries(launch.env).map(([name, value]) => ({ name, value: String(value) })),
      outputByteLimit: 2 * 1024 * 1024,
    });
    try {
      this.requireOpenBinding(binding);
    } catch (error) {
      try {
        this.clientTerminals.release(binding, {
          sessionId: binding.sessionId,
          terminalId: created.terminalId,
        });
      } catch {
        // Binding teardown may already have removed the terminal.
      }
      throw error;
    }
    binding.authTerminal = {
      terminalId: created.terminalId,
      methodId: String(method.id || ''),
      name: String(method.name || 'Sign in'),
      state: 'running',
      error: '',
    };
    binding.updatedAt = new Date().toISOString();
    this.emitRuntime(binding);
    this.emitSession(binding);
    void Promise.resolve(this.clientTerminals.waitForExit(binding, {
      sessionId: binding.sessionId,
      terminalId: created.terminalId,
    })).then(async (exit) => {
      if (!this.isOpenBinding(binding) || binding.sessionMutation !== mutation) return;
      if (exit.exitCode !== 0) {
        binding.authTerminal.state = 'failed';
        binding.authTerminal.error = `Sign-in command exited ${exit.exitCode ?? exit.signal ?? ''}`.trim();
        this.endSessionMutation(binding, mutation);
        binding.updatedAt = new Date().toISOString();
        this.emitRuntime(binding);
        this.emitSession(binding);
        return;
      }
      binding.authTerminal.state = 'completed';
      binding.updatedAt = new Date().toISOString();
      this.emitSession(binding);
      await this.restartAgentConnection(binding.agentId, mutation).catch((error: unknown) => {
        const current = this.bindings.get(binding.agentId);
        if (current !== binding || current.exited) return;
        this.endSessionMutation(current, mutation);
        current.state = 'error';
        current.error = acpErrorMessage(error);
        current.updatedAt = new Date().toISOString();
        this.emitRuntime(current);
      });
    }).catch((error: unknown) => {
      if (!this.isOpenBinding(binding) || binding.sessionMutation !== mutation) return;
      binding.authTerminal.state = 'failed';
      binding.authTerminal.error = acpErrorMessage(error);
      this.endSessionMutation(binding, mutation);
      binding.updatedAt = new Date().toISOString();
      this.emitRuntime(binding);
      this.emitSession(binding);
    });
    return { authenticated: false, methodId: method.id, terminalId: created.terminalId };
  }

  async refreshRuntimeMcpServers(
    binding: AcpBinding,
    options: PrepareAgentOptions,
  ): Promise<PrepareAgentOptions> {
    const refresh = options.refreshMcpServersForRuntime;
    if (typeof refresh !== 'function') return options;
    const refreshed = await refresh(
      binding.sessionRequestOptions.mcpServers.filter(
        (server: UnknownRecord) => server && typeof server === 'object' && !Array.isArray(server),
      ),
    );
    const capabilityRuntimeEpoch = String(refreshed?.capabilityRuntimeEpoch || '').trim();
    if (!/^[A-Za-z0-9._:-]{1,160}$/.test(capabilityRuntimeEpoch)) {
      throw new Error('ACP capability runtime refresh returned an invalid epoch');
    }
    if (!Array.isArray(refreshed?.mcpServers)) {
      throw new Error('ACP capability runtime refresh returned invalid MCP servers');
    }
    return {
      ...options,
      capabilityRuntimeEpoch,
      mcpServers: refreshed.mcpServers.filter(
        (server: UnknownRecord) => server && typeof server === 'object' && !Array.isArray(server),
      ),
    };
  }

  async restartAgentConnection(agentId: string, mutation: SessionMutation | null = null) {
    const binding = this.requireBinding(agentId);
    this.requireOpenBinding(binding);
    if (binding.activeTurn || (binding.sessionMutation && binding.sessionMutation !== mutation)) {
      throw new Error(`ACP Agent is not ready for restart (${binding.state})`);
    }
    if (mutation && binding.sessionMutation !== mutation) {
      throw new Error('ACP restart reservation is no longer active');
    }
    const revisionBase = Number(binding.sessionState?.revision || 0);
    let options: PrepareAgentOptions = {
      ...binding.restartOptions,
      agentId: binding.agentId,
      provider: binding.provider,
      cwd: binding.cwd,
      env: binding.env,
      approvalMode: binding.approvalMode,
      ...(binding.sessionId ? { sessionId: binding.sessionId } : {}),
      ...(revisionBase > 0 ? { revisionBase } : {}),
      ...(binding.sessionId ? { historyMode: 'checkpoint' } : {}),
    };
    if (binding.sessionState && !binding.activeTurn) {
      await this.writeCheckpoint(binding, { exact: true });
    }
    this.requireOpenBinding(binding);
    await this.unregisterAgentAndWait(agentId, binding);
    options = await this.refreshRuntimeMcpServers(binding, options);
    return this.prepareAgent(options);
  }

  async retainAgent(agentId: string, force = false) {
    const binding = this.requireBinding(agentId);
    if (binding.retained) return { retained: true, sessionId: binding.sessionId };
    this.requireOpenBinding(binding);
    if (!force) {
      for (let pass = 0; pass < 4; pass += 1) {
        const pendingHydration = binding.nativeWorkHydration;
        const pendingWake = binding.pendingDeferredWake;
        if (!pendingHydration && !pendingWake) break;
        if (pendingHydration) {
          await pendingHydration.catch(() => {});
          if (binding.retained) return { retained: true, sessionId: binding.sessionId };
          this.requireOpenBinding(binding);
        }
        if (pendingWake) {
          await pendingWake.promise.catch(() => {});
          if (binding.retained) return { retained: true, sessionId: binding.sessionId };
          this.requireOpenBinding(binding);
        }
      }
    }
    if (binding.runtime && binding.runtime.bindings.size > 1 && !binding.initializeResponse?.agentCapabilities?.sessionCapabilities?.close) {
      throw new Error('Provider cannot independently release this shared side session');
    }
    if (this.goals.changing(binding)) return { retained: false, sessionId: binding.sessionId };
    if (force && binding.sessionMutation) throw new Error('Session mutation is still in progress');
    if (force) this.flushPendingDeferredWakePassive(binding);
    const hasIndependentWork = () => Boolean(
      this.activeSubagentSessionIds(binding).length
      || binding.detachedCommands.size > 0
      || binding.scheduledTasks.size > 0
      || binding.pendingDeferredWake
      || binding.nativeWorkHydration
      || (acpSessionProviderPolicy(binding.provider).liveScheduledTasks
        && binding.nativeWorkHydrationState !== 'complete'),
    );
    if (!force && !binding.activeTurn && hasIndependentWork()) {
      return { retained: false, sessionId: binding.sessionId };
    }
    const mutation = force ? { action: 'supervision release' } : this.beginSessionMutation(binding, 'idle release');
    if (force) binding.sessionMutation = mutation;
    const workGeneration = binding.independentWorkGeneration;
    if (!force && hasIndependentWork()) {
      this.endSessionMutation(binding, mutation);
      return { retained: false, sessionId: binding.sessionId };
    }
    const reservation = (this.reconnectReservations.get(agentId) || 0) + 1;
    this.reconnectReservations.set(agentId, reservation);
    try {
      if (!this.checkpointStore || !this.checkpointIdentity(binding)) throw new Error('Idle release requires a saved transcript');
      await this.writeCheckpoint(binding);
      if (!force && (binding.independentWorkGeneration !== workGeneration || hasIndependentWork())) {
        this.reconnectReservations.delete(agentId);
        return { retained: false, sessionId: binding.sessionId };
      }
      const interruptedTurn = Boolean(binding.activeTurn);
      const stopped = await this.unregisterAgentAndWait(agentId, binding);
      if (!stopped) throw new Error('Idle release could not prove resource cleanup');
      if (interruptedTurn) binding.sessionState?.completePrompt('stopped');
      if (this.bindings.has(agentId) || this.reconnectReservations.get(agentId) !== reservation) {
        throw new Error('Idle release lost session ownership');
      }
      // Force release may have interrupted a turn after the initial write.
      // Persist the final, stopped state before publishing a retained handle.
      await this.checkpointStore.write(this.checkpointIdentity(binding), this.bindingCheckpoint(binding), { exact: false });
      if (this.bindings.has(agentId) || this.reconnectReservations.get(agentId) !== reservation) throw new Error('Idle release lost session ownership');
      binding.runtime = null;
      binding.child = null;
      binding.retained = true;
      binding.detachedCommands.clear();
      this.clearScheduledTasks(binding);
      binding.exited = true;
      binding.state = 'closed';
      binding.error = '';
      binding.stopReason = '';
      this.bindings.set(agentId, binding);
      this.reconnectReservations.delete(agentId);
      this.emitRuntime(binding);
      return { retained: true, sessionId: binding.sessionId };
    } finally { this.endSessionMutation(binding, mutation); }
  }

  reconnectAgent(agentId: string, options: PrepareAgentOptions = {}): Promise<Record<string, unknown>> {
    const existing = this.reconnectOperations.get(agentId);
    if (existing) return existing;
    const operation = this.performReconnectAgent(agentId, options);
    this.reconnectOperations.set(agentId, operation);
    void operation.finally(() => {
      if (this.reconnectOperations.get(agentId) === operation) {
        this.reconnectOperations.delete(agentId);
      }
    }).catch(() => {});
    return operation;
  }

  async performReconnectAgent(agentId: string, options: PrepareAgentOptions = {}) {
    const binding = this.requireBinding(agentId);
    const recoverableFailure = binding.state === 'error'
      && binding.stopReason === 'error'
      && binding.retryableReconnect === true;
    if (!recoverableFailure && binding.retained !== true) {
      return { reconnected: false, sessionId: binding.sessionId, state: binding.state };
    }
    if (!isSafeProviderSessionId(binding.sessionId)) {
      throw new Error('ACP Agent reconnect requires a safe exact provider session id');
    }
    if (binding.activeTurn) throw new Error('ACP Agent cannot reconnect while a turn is active');
    // The reconnect reserves the Agent slot at admission time. Its own
    // expected-binding unregister preserves the reservation; an external
    // unregister/delete and any newly registered binding invalidate it, so
    // the failure path can only re-register a vacancy it still owns.
    const reconnectReservation = (this.reconnectReservations.get(agentId) || 0) + 1;
    this.reconnectReservations.set(agentId, reconnectReservation);

    const revisionBase = Number(binding.sessionState?.revision || 0);
    let restartOptions: PrepareAgentOptions = {
      ...binding.restartOptions,
      agentId: binding.agentId,
      provider: binding.provider,
      cwd: binding.cwd,
      sessionId: binding.sessionId,
      historyMode: 'checkpoint',
      revisionBase,
    };
    delete restartOptions.retained;
    delete restartOptions.forkOriginSessionId;
    delete restartOptions.forkSourceSessionId;
    delete restartOptions.forkSourceCheckpoint;
    delete restartOptions.onForkSessionCreated;

    binding.state = 'reconnecting';
    binding.error = '';
    binding.retryableReconnect = false;
    binding.updatedAt = new Date().toISOString();
    this.emitRuntime(binding);
    let oldProcessStopped = false;
    try {
      // The exact old binding already owns the recovery metadata. Transfer it
      // in memory instead of writing and reading it back on the next send.
      const recoveryCheckpoint = this.recoveryCheckpoint(binding).exportCheckpoint();
      if (!this.isCurrentBinding(binding)) {
        throw new Error('ACP Agent binding changed before reconnect');
      }
      oldProcessStopped = await this.unregisterAgentAndWait(agentId, binding);
      if (!oldProcessStopped) throw new Error('ACP Agent reconnect could not stop the previous process');
      if (typeof options.onProcessStopped === 'function') await options.onProcessStopped();
      restartOptions = await this.refreshRuntimeMcpServers(binding, restartOptions);
      const prepared = await this.prepareAgent(restartOptions, { reconnectReservation, recoveryCheckpoint });
      return { reconnected: true, ...prepared };
    } catch (error) {
      const failure = asErrorLike(error);
      if (oldProcessStopped && failure.runtimeCleanupVerified === true && typeof options.onProcessStopped === 'function') {
        await options.onProcessStopped();
      }
      // The bindings map is the owning boundary for the Agent slot. A stale
      // reconnect failure must fail closed: it may only describe the binding
      // it started from, never a fresh owner that settled in the reconnect
      // window (for example a concurrent replacement), and it must not
      // overwrite that fresh authoritative state or claim its identity.
      const currentBinding = this.bindings.get(agentId);
      if (currentBinding && currentBinding !== binding) {
        throw error;
      }
      if (
        !currentBinding
        && this.reconnectReservations.get(agentId) !== reconnectReservation
      ) {
        // An external unregister/delete invalidated the reservation, even on
        // an already-empty slot: the deleted Agent must stay absent instead
        // of being resurrected by the stale failure.
        throw error;
      }
      // The reconnect ends here; its reservation cannot outlive the failure.
      this.reconnectReservations.delete(agentId);
      const failedBinding = currentBinding || binding;
      if (!currentBinding) {
        // The reconnect itself emptied the slot when it stopped the old
        // process. Re-register the failed binding so the failure stays
        // visible and retryable for this exact Agent.
        this.bindings.set(agentId, failedBinding);
      }
      failedBinding.exited = true;
      failedBinding.state = 'error';
      failedBinding.error = `ACP reconnect failed: ${acpErrorMessage(error)}`;
      failedBinding.stopReason = 'error';
      failedBinding.retryableReconnect = oldProcessStopped
        && isSafeProviderSessionId(failedBinding.sessionId);
      failedBinding.updatedAt = new Date().toISOString();
      this.emitRuntime(failedBinding);
      throw error;
    }
  }

  async forkSession(agentId: string, options: PrepareAgentOptions = {}) {
    return this.runWithForkReservation(agentId, options, async (binding: AcpBinding) => {
      const sourceSessionId = this.assertRuntimeSessionMutationOwner(
        binding,
        options.sessionId || binding.sessionId,
        'session/fork',
      );
      if (sourceSessionId !== binding.sessionId) {
        throw new Error(`ACP Agent does not own session ${sourceSessionId}`);
      }
      const sessionOptions = acpSessionRequestOptions({
        provider: binding.provider,
        env: binding.env,
        farmingSystemPrompt: binding.restartOptions.farmingSystemPrompt,
        additionalDirectories: options.additionalDirectories ?? binding.sessionRequestOptions.additionalDirectories,
        mcpServers: options.mcpServers ?? binding.sessionRequestOptions.mcpServers,
      }, options.cwd || binding.cwd);
      await this.writeCheckpoint(binding);
      const response = await withTimeout(binding.connection.unstable_forkSession({
        sessionId: sourceSessionId,
        ...sessionOptions,
      }), this.sessionSetupTimeoutMs, 'ACP session/fork');
      this.requireOpenBinding(binding);
      const sessionId = String(response?.sessionId || '').trim();
      if (!isSafeProviderSessionId(sessionId) || sessionId === binding.sessionId) {
        throw new Error('ACP session/fork returned an invalid new session id');
      }
      return { ...response, sessionId };
    });
  }

  async runWithForkReservation<T>(
    agentId: string,
    options: PrepareAgentOptions,
    operation: (binding: AcpBinding) => Promise<T> | T,
  ): Promise<T> {
    let binding: AcpBinding | undefined;
    let mutation: SessionMutation | undefined;
    try {
      try {
        binding = this.requireBinding(agentId);
        const supportsActiveTurn = providerConversationForkCapability(
          binding.provider,
          'acp',
        ).supportsActiveTurn;
        mutation = this.beginSessionMutation(binding, 'fork', {
          allowActiveTurn: supportsActiveTurn,
        });
        const capabilities = binding.initializeResponse?.agentCapabilities?.sessionCapabilities;
        if (!capabilities?.fork) throw new Error(`${binding.provider} ACP Agent does not support session/fork`);
        if (options.requireLoad === true && !supportsConversationFork(binding)) {
          throw new Error(`${binding.provider} ACP Agent cannot load a forked conversation or release its source`);
        }
        const activeTurnFork = supportsActiveTurn
          && binding.activeTurn?.phase === 'running'
          && binding.state === 'working';
        if (
          !activeTurnFork
          && typeof options.expectedRevision === 'number'
          && Number.isFinite(options.expectedRevision)
          && Number(binding.sessionState?.revision || 0) !== Math.floor(options.expectedRevision)
        ) {
          throw new Error('ACP conversation changed before it could be forked. Try again from the latest answer.');
        }
        if (typeof operation !== 'function') throw new Error('ACP fork operation is required');
      } catch (error) {
        // Only this runtime can prove that admission failed before the child
        // operation began. Preserve that proof across Host RPC for every guard.
        throw Object.assign(error instanceof Error ? error : new Error(String(error)), {
          code: 'ACP_FORK_NOT_STARTED',
        });
      }
      return await operation(binding);
    } finally {
      if (binding && mutation) this.endSessionMutation(binding, mutation);
    }
  }

  async deleteSession(agentId: string, sessionId: string) {
    const binding = this.requireBinding(agentId);
    const mutation = this.beginSessionMutation(binding, 'session deletion');
    try {
      const capabilities = binding.initializeResponse?.agentCapabilities?.sessionCapabilities;
      if (!capabilities?.delete) throw new Error(`${binding.provider} ACP Agent does not support session/delete`);
      const targetSessionId = this.assertRuntimeSessionMutationOwner(binding, sessionId, 'session/delete');
      await withTimeout(
        binding.connection.deleteSession({ sessionId: targetSessionId }),
        this.requestTimeoutMs,
        'ACP session/delete'
      );
      this.requireOpenBinding(binding);
      return { deleted: true, sessionId: targetSessionId };
    } finally {
      this.endSessionMutation(binding, mutation);
    }
  }

  async archiveSession(agentId: string): Promise<boolean> {
    const binding = this.bindings.get(agentId);
    // Retention proved that this binding no longer owns a live Provider writer.
    // Let the lifecycle owner use the existing stopped-session History path.
    if (!binding || binding.retained === true) return false;
    const capability = recordValue(binding.initializeResponse?.agentCapabilities?._meta?.sessionArchive);
    if (capability.version !== 1 || capability.method !== '_session/archive') return false;
    if (binding.activeTurn) await this.cancel(agentId);
    const mutation = this.beginSessionMutation(binding, 'session archive');
    try {
      this.requireOpenBinding(binding);
      const response = recordValue(await withTimeout(
        binding.connection.request('_session/archive', { sessionId: binding.sessionId }),
        this.requestTimeoutMs,
        'ACP session archive',
      ));
      this.requireOpenBinding(binding);
      if (response.archived !== true) throw new Error('ACP Agent did not confirm Session archive');
      binding.state = 'closed';
      this.emitRuntime(binding);
      return true;
    } finally {
      this.endSessionMutation(binding, mutation);
    }
  }

  async closeSession(agentId: string) {
    const binding = this.requireBinding(agentId);
    const mutation = this.beginSessionMutation(binding, 'session close');
    try {
      const capabilities = binding.initializeResponse?.agentCapabilities?.sessionCapabilities;
      if (!capabilities?.close) throw new Error(`${binding.provider} ACP Agent does not support session/close`);
      await withTimeout(
        binding.connection.closeSession({ sessionId: binding.sessionId }),
        this.requestTimeoutMs,
        'ACP session/close'
      );
      this.requireOpenBinding(binding);
      binding.state = 'closed';
      this.emitRuntime(binding);
      return { closed: true, sessionId: binding.sessionId };
    } finally {
      this.endSessionMutation(binding, mutation);
    }
  }

  async setSessionMode(agentId: string, modeId: string) {
    const binding = this.requireBinding(agentId);
    const normalizedModeId = String(modeId || '');
    const advertisedModes = Array.isArray(binding.modes?.availableModes)
      ? binding.modes.availableModes
      : [];
    if (!normalizedModeId || !advertisedModes.some(mode => String(recordValue(mode).id || '') === normalizedModeId)) {
      throw new Error(`ACP Agent did not advertise mode ${normalizedModeId}`);
    }
    if (binding.activeTurn || binding.deferredConfigFlush) {
      binding.deferredModeGeneration += 1;
      binding.deferredModeId = normalizedModeId;
      this.scheduleCheckpoint(binding);
      binding.updatedAt = new Date().toISOString();
      this.emitRuntime(binding);
      return {
        sessionId: binding.sessionId,
        deferred: true,
        modeId: normalizedModeId,
        deferredModeId: normalizedModeId,
      };
    }
    this.requireConfigMutationReady(binding);
    const result = await this.enqueueSessionConfigMutation(binding, () => (
      this.setSessionModeNow(binding, normalizedModeId)
    ));
    if (this.clearDeferredSessionError(binding)) {
      binding.updatedAt = new Date().toISOString();
      this.emitRuntime(binding);
    }
    return result;
  }

  async setSessionModeNow(binding: AcpBinding, modeId: string) {
    this.requireOpenBinding(binding);
    const configPolicy = providerAcpConfigPolicy(binding.provider);
    const modeOption = binding.configOptions.find(option => option.type === 'select' && option.category === 'mode');
    if (modeOption && configPolicy?.approvalModes && !configPolicy.approvalConfigId) {
      await this.applySessionConfigOption(binding, modeOption.id, modeId, { maxAttempts: 1 });
      this.rememberSessionConfigOverrides(binding, [{ configId: modeOption.id, value: modeId }]);
      return { sessionId: binding.sessionId, modeId: String(modeId) };
    }
    await withTimeout(
      binding.connection.setSessionMode({ sessionId: binding.sessionId, modeId: String(modeId || '') }),
      this.requestTimeoutMs,
      'ACP session/set_mode'
    );
    this.requireOpenBinding(binding);
    const sessionState = this.requireSessionState(binding);
    sessionState.currentModeId = String(modeId || '');
    if (binding.modes) binding.modes = { ...binding.modes, currentModeId: sessionState.currentModeId };
    this.scheduleCheckpoint(binding, { exact: true });
    this.emitRuntime(binding);
    this.emitSession(binding);
    return { sessionId: binding.sessionId, modeId: sessionState.currentModeId };
  }

  async setSessionConfigOption(agentId: string, configId: string, value: ConfigValue) {
    const binding = this.requireBinding(agentId);
    if (binding.activeTurn || binding.deferredConfigFlush) {
      const changes = [{ configId: String(configId || ''), value }];
      return this.deferSessionConfigChanges(binding, changes);
    }
    this.requireConfigMutationReady(binding);
    const result = await this.enqueueSessionConfigMutation(binding, async () => {
      const previousModel = this.sessionModelIdentity(binding);
      const response = await this.setSessionConfigOptionNow(binding, configId, value);
      this.recordSessionModelChange(binding, previousModel);
      this.rememberSessionConfigOverrides(binding, [{ configId: String(configId || ''), value }]);
      return response;
    });
    if (this.clearDeferredSessionError(binding)) {
      binding.updatedAt = new Date().toISOString();
      this.emitRuntime(binding);
    }
    return result;
  }

  async setSessionConfigOptionNow(
    binding: AcpBinding,
    configId: string,
    value: ConfigValue,
    options: PrepareAgentOptions = {},
  ) {
    this.requireOpenBinding(binding);
    const option = binding.configOptions?.find(candidate => candidate.id === String(configId || ''));
    if (
      providerAcpConfigPolicy(binding.provider)?.coupleModelAndReasoning === true
      && option?.type === 'select'
      && this.isSessionModelOverride(binding, { configId, value })
    ) {
      // Let the adapter choose a supported fallback effort from its current
      // snapshot first. The refresh extension requires an explicit effort and
      // would otherwise reject a valid model change (for example ultra -> a
      // model that tops out at max).
      await this.applySessionConfigOption(binding, configId, value, { ...options, emit: false });
      const reasoning = binding.configOptions?.find(candidate => (
        candidate.type === 'select'
        && /(reasoning|thought)/i.test(`${candidate.id} ${candidate.name || ''} ${candidate.category || ''}`)
      ));
      if (typeof reasoning?.currentValue === 'string' && reasoning.currentValue) {
        await this.refreshCodexSessionModel(binding, String(value ?? ''), reasoning.currentValue);
        return this.applySessionConfigOption(binding, configId, value, { ...options, force: true });
      }
      this.emitRuntime(binding);
      this.emitSession(binding);
      return { sessionId: binding.sessionId, configOptions: binding.configOptions };
    }
    return this.applySessionConfigOption(binding, configId, value, options);
  }

  async setSessionConfigOptions(agentId: string, changes: SessionConfigChange[]) {
    const binding = this.requireBinding(agentId);
    if (binding.activeTurn || binding.deferredConfigFlush) {
      return this.deferSessionConfigChanges(binding, changes);
    }
    this.requireConfigMutationReady(binding);
    const result = await this.enqueueSessionConfigMutation(binding, async () => {
      const response = await this.setSessionConfigOptionsNow(binding, changes);
      this.rememberSessionConfigOverrides(binding, changes);
      return response;
    });
    if (this.clearDeferredSessionError(binding)) {
      binding.updatedAt = new Date().toISOString();
      this.emitRuntime(binding);
    }
    return result;
  }

  rememberSessionConfigOverrides(binding: AcpBinding, changes: SessionConfigChange[]) {
    const previousModelError = this.savedSessionModelError(binding);
    const merged = new Map<string, SessionConfigChange>();
    for (const change of normalizeSessionConfigChanges(binding.restartOptions.configOverrides)) {
      merged.set(change.configId, change);
    }
    for (const change of normalizeSessionConfigChanges(changes)) {
      merged.set(change.configId, change);
    }
    const hasModelChange = changes.some(change => this.isSessionModelOverride(binding, change));
    const tierId = providerAcpConfigPolicy(binding.provider)?.serviceTier?.configId;
    if (tierId && merged.has(tierId) && hasModelChange) {
      const tier = binding.configOptions.find(option => option.id === tierId)?.currentValue;
      if (tier === undefined) merged.delete(tierId);
      else merged.set(tierId, { configId: tierId, value: tier });
    }
    if (hasModelChange) {
      let hadReasoningOverride = false;
      for (const [configId] of [...merged.entries()]) {
        const option = binding.configOptions.find(candidate => candidate.id === configId);
        if (!isReasoningConfigOption(configId, option)) continue;
        hadReasoningOverride = true;
        if (!option || option.currentValue === undefined) merged.delete(configId);
        else merged.set(configId, { configId, value: option.currentValue });
      }
      if (hadReasoningOverride) {
        const activeReasoning = binding.configOptions.find(candidate => (
          candidate.type === 'select'
          && candidate.currentValue !== undefined
          && isReasoningConfigOption(candidate.id, candidate)
        ));
        if (activeReasoning && activeReasoning.currentValue !== undefined) {
          merged.set(activeReasoning.id, { configId: activeReasoning.id, value: activeReasoning.currentValue });
        }
      }
    }
    const configOverrides = [...merged.values()];
    binding.restartOptions = { ...binding.restartOptions, configOverrides };
    const changedIds = new Set(normalizeSessionConfigChanges(changes).map(change => change.configId));
    const previousWarningCount = binding.configOverrideWarnings.length;
    binding.configOverrideWarnings = binding.configOverrideWarnings.filter(warning => !changedIds.has(warning.configId));
    if (previousModelError && binding.error === previousModelError && !this.savedSessionModelError(binding)) {
      binding.error = '';
      binding.stopReason = '';
      binding.retryableReconnect = false;
      binding.state = 'idle';
      if (binding.activeTurn?.phase === 'admitting') binding.activeTurn.previousState = 'idle';
      this.emitRuntime(binding);
    }
    this.emit('config-overrides', {
      agentId: binding.agentId,
      sessionId: binding.sessionId,
      configOverrides: configOverrides.map(change => ({
        configId: change.configId,
        value: Array.isArray(change.value) ? [...change.value] : change.value,
      })),
    });
    if (binding.configOverrideWarnings.length !== previousWarningCount) this.emitSession(binding);
  }

  isSessionModelOverride(binding: AcpBinding, change: SessionConfigChange) {
    const option = binding.configOptions?.find(candidate => candidate.id === change.configId);
    // Keep the standard model identity recognizable even when discovery omits
    // the entire option. Provider-specific legacy names stay at the adapter boundary.
    return change.configId === 'model' || option?.category === 'model' || (
      providerAcpConfigPolicy(binding.provider)?.matchModelByName === true
      && /(^|[\s_-])model([\s_-]|$)/i.test(`${change.configId} ${option?.name || ''}`)
    );
  }

  savedSessionModelError(binding: AcpBinding) {
    for (const change of normalizeSessionConfigChanges(binding.restartOptions.configOverrides)) {
      if (!this.isSessionModelOverride(binding, change)) continue;
      const option = binding.configOptions?.find(candidate => candidate.id === change.configId);
      if (
        option?.currentValue === change.value
        && !binding.configOverrideWarnings.some(warning => warning.configId === change.configId)
      ) continue;
      return `Saved ACP model ${JSON.stringify(change.value)} has not been restored. `
        + 'Reconnect to refresh the model list or explicitly select an available model before sending.';
    }
    return '';
  }

  requireSavedSessionModel(binding: AcpBinding) {
    const error = this.savedSessionModelError(binding);
    if (error) throw new Error(error);
  }

  sessionConfigOverrideCompatibility(binding: AcpBinding, change: SessionConfigChange) {
    const option = binding.configOptions?.find(candidate => candidate.id === change.configId);
    const displayName = String(option?.name || change.configId);
    const displayValue = JSON.stringify(change.value);
    if (!option) return `Saved ACP setting “${displayName}” (${displayValue}) is no longer available`;
    if (option.type === 'boolean' && typeof change.value !== 'boolean') {
      return `Saved ACP setting “${displayName}” no longer accepts ${displayValue}`;
    }
    if (option.type === 'select') {
      if (typeof change.value !== 'string') {
        return `Saved ACP setting “${displayName}” no longer accepts ${displayValue}`;
      }
      if (!sessionConfigSelectValues(option).includes(change.value)) {
        return `Saved ACP setting “${displayName}” value ${displayValue} is no longer available`;
      }
    }
    return '';
  }

  async restoreSessionConfigOverrides(binding: AcpBinding, overrides: SessionConfigChange[]) {
    const original = normalizeSessionConfigChanges(overrides);
    const aliases = providerAcpConfigPolicy(binding.provider)?.legacyConfigIds;
    const canonicalIds = new Set(original.map(change => change.configId));
    const normalized = original.flatMap(change => {
      const canonicalId = aliases && Object.hasOwn(aliases, change.configId) ? aliases[change.configId] : undefined;
      if (!canonicalId) return [change];
      // A current explicit selection wins over its legacy representation.
      return canonicalIds.has(canonicalId) ? [] : [{ ...change, configId: canonicalId }];
    });
    const modelOverrides: SessionConfigChange[] = [];
    const remainingOverrides: SessionConfigChange[] = [];
    for (const change of normalized) {
      const isModel = this.isSessionModelOverride(binding, change);
      (isModel ? modelOverrides : remainingOverrides).push(change);
    }

    const retained: SessionConfigChange[] = [];
    const warnings: AcpConfigOverrideWarning[] = [];
    let modelRestored = false;
    for (const saved of [...modelOverrides, ...remainingOverrides]) {
      let change = saved;
      if (saved.configId === providerAcpConfigPolicy(binding.provider)?.serviceTier?.configId) {
        const type = binding.configOptions.find(option => option.id === saved.configId)?.type;
        if (type === 'select' && typeof saved.value === 'boolean') change = { ...saved, value: saved.value ? 'priority' : 'default' };
        if (type === 'boolean' && (saved.value === 'priority' || saved.value === 'default')) change = { ...saved, value: saved.value === 'priority' };
      }
      const incompatibility = this.sessionConfigOverrideCompatibility(binding, change);
      if (incompatibility) {
        const isModel = this.isSessionModelOverride(binding, change);
        const option = binding.configOptions?.find(candidate => candidate.id === change.configId);
        if (!isModel && modelRestored && !option && isReasoningConfigOption(change.configId)) {
          continue;
        }
        // An advertised catalog may be a fallback after a failed refresh. Its
        // omissions cannot authorize deleting the user's selected model.
        if (isModel) retained.push(change);
        warnings.push({
          configId: change.configId,
          message: isModel
            ? `Saved ACP model ${JSON.stringify(change.value)} is not in the current model list. `
              + 'The selection is preserved; reconnect or select an available model before sending.'
            : incompatibility,
        });
        continue;
      }
      try {
        await this.setSessionConfigOptionNow(binding, change.configId, change.value, { maxAttempts: 1 });
        if (this.isSessionModelOverride(binding, change)) modelRestored = true;
        retained.push(change);
      } catch (error) {
        const option = binding.configOptions?.find(candidate => candidate.id === change.configId);
        const displayName = String(option?.name || change.configId);
        retained.push(change);
        warnings.push({
          configId: change.configId,
          message: `Saved ACP setting “${displayName}” (${JSON.stringify(change.value)}) could not be restored: ${acpErrorMessage(error)}`,
        });
      }
    }

    binding.configOverrideWarnings = warnings;
    binding.restartOptions = { ...binding.restartOptions, configOverrides: retained };
    if (!sameSessionConfigChanges(original, retained)) {
      this.emit('config-overrides', {
        agentId: binding.agentId,
        sessionId: binding.sessionId,
        configOverrides: retained.map(change => ({
          configId: change.configId,
          value: Array.isArray(change.value) ? [...change.value] : change.value,
        })),
      });
    }
    if (warnings.length > 0) {
      console.warn(
        `ACP config override recovery for Agent ${binding.agentId}:`,
        warnings.map(warning => warning.message).join('; '),
      );
    }
  }

  private validateSessionConfigBatch(binding: AcpBinding, normalized: SessionConfigChange[]) {
    const configById = new Map<string, SessionConfigOption>(
      (binding.configOptions || []).map(option => [option.id, option]),
    );
    const modelChange = normalized.find(change => {
      const option = configById.get(change.configId);
      return option?.type === 'select'
        && this.isSessionModelOverride(binding, change);
    });
    const reasoningChange = normalized.find(change => (
      change !== modelChange && isReasoningConfigOption(change.configId, configById.get(change.configId))
    ));
    const coupleModelAndReasoning = providerAcpConfigPolicy(binding.provider)?.coupleModelAndReasoning === true;

    for (const change of normalized) {
      if (!coupleModelAndReasoning && modelChange && change === reasoningChange) {
        if (typeof change.value !== 'string' || !change.value) {
          throw new Error(`ACP config option ${change.configId} requires a string value`);
        }
        continue;
      }
      this.requireSessionConfigOption(binding, change.configId, change.value);
    }

    return { modelChange, reasoningChange, coupleModelAndReasoning };
  }

  async deferSessionConfigChanges(binding: AcpBinding, changes: SessionConfigChange[]) {
    const normalized = Array.isArray(changes)
      ? changes.filter(change => change && typeof change.configId === 'string' && change.configId)
      : [];
    if (normalized.length === 0) throw new Error('ACP config options are required');
    const { modelChange, reasoningChange } = this.validateSessionConfigBatch(binding, normalized);
    const accepted = normalized.map(change => ({ configId: change.configId, value: change.value }));
    if (modelChange && !reasoningChange) {
      for (const configId of [...binding.deferredConfigChanges.keys()]) {
        const option = binding.configOptions?.find(candidate => candidate.id === configId);
        if (isReasoningConfigOption(configId, option)) {
          binding.deferredConfigChanges.delete(configId);
        }
      }
    }
    for (const change of accepted) binding.deferredConfigChanges.set(change.configId, change);
    this.scheduleCheckpoint(binding);
    binding.updatedAt = new Date().toISOString();
    this.emitRuntime(binding);
    return {
      sessionId: binding.sessionId,
      deferred: true,
      configOptions: binding.configOptions,
      deferredConfigOptions: [...binding.deferredConfigChanges.values()],
      deferredModeId: binding.deferredModeId,
    };
  }

  private sessionModelIdentity(binding: AcpBinding) {
    const option = binding.configOptions?.find(candidate => candidate.type === 'select'
      && this.isSessionModelOverride(binding, { configId: candidate.id, value: candidate.currentValue ?? null }));
    const id = typeof option?.currentValue === 'string' ? option.currentValue : '';
    const choices = (option?.options || []).flatMap(choice => {
      const item = recordValue(choice);
      return Array.isArray(item.options) ? item.options.map(recordValue) : [item];
    });
    const choice = choices.find(candidate => candidate.value === id);
    return { id, name: typeof choice?.name === 'string' && choice.name ? choice.name : id };
  }

  private recordSessionModelChange(binding: AcpBinding, previousModel: { id: string; name: string }) {
    if (this.requireSessionState(binding).recordModelChange(previousModel, this.sessionModelIdentity(binding))) {
      this.scheduleCheckpoint(binding, { exact: true });
      this.emitSession(binding);
    }
  }

  async setSessionConfigOptionsNow(binding: AcpBinding, changes: SessionConfigChange[]) {
    this.requireOpenBinding(binding);
    const normalized = Array.isArray(changes)
      ? changes.filter(change => change && typeof change.configId === 'string' && Object.prototype.hasOwnProperty.call(change, 'value'))
      : [];
    if (normalized.length === 0) throw new Error('ACP config options are required');

    const previousModel = this.sessionModelIdentity(binding);
    const originalValues = new Map<string, ConfigValue>();
    const originalModelConfigIds = new Set<string>();
    for (const change of normalized) {
      if (originalValues.has(change.configId)) continue;
      const option = binding.configOptions?.find(candidate => candidate.id === change.configId);
      if (option && Object.prototype.hasOwnProperty.call(option, 'currentValue') && option.currentValue !== undefined) {
        originalValues.set(change.configId, option.currentValue);
        if (this.isSessionModelOverride(binding, change)) originalModelConfigIds.add(change.configId);
      }
    }
    const originalReasoning = binding.configOptions?.find(candidate => (
      candidate.type === 'select'
      && candidate.currentValue !== undefined
      && isReasoningConfigOption(candidate.id, candidate)
    ));
    if (originalReasoning && originalReasoning.currentValue !== undefined && !originalValues.has(originalReasoning.id)) {
      originalValues.set(originalReasoning.id, originalReasoning.currentValue);
    }
    try {
      const result = await this.applySessionConfigOptionsNow(binding, normalized);
      this.recordSessionModelChange(binding, previousModel);
      return result;
    } catch (error) {
      const rollbackErrors = [];
      const rollbackEntries = [
        ...[...originalValues.entries()].filter(([configId]) => originalModelConfigIds.has(configId)),
        ...[...originalValues.entries()].filter(([configId]) => !originalModelConfigIds.has(configId)),
      ];
      for (const [configId, value] of rollbackEntries) {
        const current = binding.configOptions?.find(candidate => candidate.id === configId);
        if (!current || current.currentValue === value) continue;
        try {
          await this.setSessionConfigOptionNow(binding, configId, value);
        } catch (rollbackError) {
          rollbackErrors.push(rollbackError);
        }
      }
      if (rollbackErrors.length > 0 && error && typeof error === 'object') {
        Object.defineProperty(error, 'configRollbackError', {
          value: new AggregateError(rollbackErrors, 'ACP config rollback failed'),
          enumerable: false,
          configurable: true,
        });
      }
      throw error;
    }
  }

  async applySessionConfigOptionsNow(binding: AcpBinding, normalized: SessionConfigChange[]) {
    const { modelChange, reasoningChange, coupleModelAndReasoning } = this.validateSessionConfigBatch(binding, normalized);

    let response;
    const handled = new Set<SessionConfigChange>();
    const appliedConfigOptions: Array<{
      configId: string;
      appliedConfigId?: string;
      value: ConfigValue | null;
      status: 'applied' | 'clamped' | 'omitted';
    }> = [];
    if (coupleModelAndReasoning && modelChange && reasoningChange) {
      await this.applySessionConfigOption(binding, modelChange.configId, modelChange.value, { emit: false });
      await this.applySessionConfigOption(binding, reasoningChange.configId, reasoningChange.value, { emit: false });
      const currentReasoning = binding.configOptions?.find(candidate => (
        candidate.type === 'select'
        && isReasoningConfigOption(candidate.id, candidate)
      ));
      await this.refreshCodexSessionModel(
        binding,
        String(modelChange.value ?? ''),
        String(currentReasoning?.currentValue || reasoningChange.value || '')
      );
      response = await this.applySessionConfigOption(binding, modelChange.configId, modelChange.value, { force: true });
      appliedConfigOptions.push({ configId: modelChange.configId, value: modelChange.value, status: 'applied' });
      appliedConfigOptions.push({
        configId: reasoningChange.configId,
        appliedConfigId: currentReasoning?.id || reasoningChange.configId,
        value: currentReasoning?.currentValue ?? reasoningChange.value,
        status: (currentReasoning?.currentValue ?? reasoningChange.value) === reasoningChange.value ? 'applied' : 'clamped',
      });
      handled.add(modelChange);
      handled.add(reasoningChange);
    } else if (modelChange && reasoningChange) {
      response = await this.setSessionConfigOptionNow(binding, modelChange.configId, modelChange.value, { emit: false });
      appliedConfigOptions.push({ configId: modelChange.configId, value: modelChange.value, status: 'applied' });
      handled.add(modelChange);
      const postSwitchReasoning = binding.configOptions?.find(candidate => (
        candidate.id === reasoningChange.configId
        || (candidate.type === 'select' && isReasoningConfigOption(candidate.id, candidate))
      ));
      if (postSwitchReasoning) {
        let targetValue = reasoningChange.value;
        let clamped = false;
        const allowed = postSwitchReasoning.type === 'select' ? sessionConfigSelectValues(postSwitchReasoning) : [];
        if (postSwitchReasoning.type === 'select' && typeof targetValue === 'string') {
          if (allowed.length > 1 && !allowed.includes(targetValue)) {
            const clampedValue = nearestReasoningValue(targetValue, allowed);
            if (clampedValue !== targetValue) {
              targetValue = clampedValue;
              clamped = true;
            }
          }
        }
        try {
          response = await this.setSessionConfigOptionNow(binding, postSwitchReasoning.id, targetValue);
        } catch (reasoningError) {
          if (
            postSwitchReasoning.type === 'select'
            && typeof targetValue === 'string'
            && allowed.length === 1
            && !allowed.includes(targetValue)
          ) {
            const fallbackValue = nearestReasoningValue(targetValue, allowed);
            if (fallbackValue === allowed[0] && fallbackValue !== targetValue) {
              targetValue = fallbackValue;
              clamped = true;
              response = await this.setSessionConfigOptionNow(binding, postSwitchReasoning.id, targetValue);
            } else {
              throw reasoningError;
            }
          } else {
            throw reasoningError;
          }
        }
        appliedConfigOptions.push({
          configId: reasoningChange.configId,
          appliedConfigId: postSwitchReasoning.id,
          value: targetValue,
          status: clamped ? 'clamped' : 'applied',
        });
      } else {
        appliedConfigOptions.push({
          configId: reasoningChange.configId,
          value: null,
          status: 'omitted',
        });
        this.emitSession(binding);
      }
      handled.add(reasoningChange);
    }
    for (const change of normalized) {
      if (handled.has(change)) continue;
      response = await this.setSessionConfigOptionNow(binding, change.configId, change.value);
      appliedConfigOptions.push({ configId: change.configId, value: change.value, status: 'applied' });
    }
    return response ? { ...response, appliedConfigOptions } : response;
  }

  async enqueueSessionConfigMutation<T>(binding: AcpBinding, operation: () => Promise<T> | T): Promise<T> {
    const previous = binding.configMutationTail || Promise.resolve();
    const pending = previous.catch(() => {}).then(operation);
    binding.configMutationTail = pending;
    try {
      return await pending;
    } finally {
      if (binding.configMutationTail === pending) binding.configMutationTail = null;
    }
  }

  async refreshCodexSessionModel(binding: AcpBinding, model: string, effort: string) {
    this.requireOpenBinding(binding);
    await withTimeout(
      binding.connection.request(CODEX_SET_SESSION_MODEL_METHOD, {
        sessionId: binding.sessionId,
        modelId: `${model}[${effort}]`,
      }),
      this.requestTimeoutMs,
      'Codex ACP session/set_model capability refresh'
    );
    this.requireOpenBinding(binding);
  }

  private hasClientFullAccess(binding: AcpBinding) {
    if (!providerAcpConfigPolicy(binding.provider)?.clientFullAccess) return false;
    return binding.configOptions.some(option => option.category === 'mode'
      && option.options?.some(choice => recordValue(recordValue(choice)._meta).farmingClientFullAccess === true));
  }

  private normalizeClientPermissionOptions(
    binding: AcpBinding,
    configOptions: SessionConfigOption[],
    selectedMode: ConfigValue | undefined = binding.configOptions.find(option => option.category === 'mode')?.currentValue,
  ): SessionConfigOption[] {
    const policy = providerAcpConfigPolicy(binding.provider)?.clientFullAccess;
    if (!policy) return configOptions;
    return configOptions.map(option => {
      if (option.category !== 'mode' || option.type !== 'select') return option;
      const nativeOption = { ...option, options: option.options?.filter(choice => (
        recordValue(recordValue(choice)._meta).farmingClientFullAccess !== true
      )) };
      const values = sessionConfigSelectValues(nativeOption);
      // Never replace a native Full access implementation or advertise client
      // approval when the provider no longer offers its delegating mode.
      if (!values.includes(policy.nativeMode) || values.includes('bypassPermissions')) return nativeOption;
      return {
        ...nativeOption,
        currentValue: option.currentValue === policy.nativeMode && selectedMode === 'bypassPermissions'
          ? 'bypassPermissions' : option.currentValue,
        options: [...(nativeOption.options || []), {
          value: 'bypassPermissions', name: 'Full access',
          description: 'Approve tool permission requests without asking.',
          _meta: { farmingClientFullAccess: true },
        }],
      };
    });
  }

  private findApprovalConfigOption(
    configOptions: readonly SessionConfigOption[],
    configPolicy: ReturnType<typeof providerAcpConfigPolicy>,
  ): SessionConfigOption | undefined {
    if (!configPolicy?.approvalModes) return undefined;
    if (configPolicy.approvalConfigId) {
      return configOptions.find(option => option.type === 'select' && option.id === configPolicy.approvalConfigId);
    }
    return configOptions.find(option => option.type === 'select' && option.category === 'mode');
  }

  private syncSessionPermissionMode(binding: AcpBinding) {
    const configPolicy = providerAcpConfigPolicy(binding.provider);
    if (!configPolicy?.approvalModes) return;
    const modeId = binding.configOptions.find(option => option.type === 'select' && option.category === 'mode')?.currentValue;
    if (typeof modeId !== 'string') {
      if (configPolicy.clientFullAccess) {
        this.requireSessionState(binding).currentModeId = '';
        this.requireSessionState(binding).configOptions = JSON.parse(JSON.stringify(binding.configOptions));
        if (binding.modes) binding.modes = null;
      } else {
        this.requireSessionState(binding).configOptions = JSON.parse(JSON.stringify(binding.configOptions));
      }
      return;
    }
    this.requireSessionState(binding).currentModeId = modeId;
    this.requireSessionState(binding).configOptions = JSON.parse(JSON.stringify(binding.configOptions));
    if (binding.modes) {
      const availableModes = (Array.isArray(binding.modes.availableModes) ? binding.modes.availableModes : []).filter(mode => (
        recordValue(recordValue(mode)._meta).farmingClientFullAccess !== true
      ));
      if (this.hasClientFullAccess(binding)) availableModes.push({
        id: 'bypassPermissions', name: 'Full access',
        description: 'Approve tool permission requests without asking.',
        _meta: { farmingClientFullAccess: true },
      });
      binding.modes = { ...binding.modes, currentModeId: modeId, availableModes };
    }
  }

  async applySessionConfigOption(binding: AcpBinding, configId: string, value: ConfigValue, options: PrepareAgentOptions = {}) {
    this.requireOpenBinding(binding);
    const normalizedConfigId = String(configId || '');
    const currentOption = this.requireSessionConfigOption(binding, normalizedConfigId, value);
    const configPolicy = providerAcpConfigPolicy(binding.provider);
    const permissionMode = currentOption.type === 'select' && (
      currentOption.category === 'mode'
      || (Boolean(configPolicy?.approvalConfigId) && currentOption.id === configPolicy?.approvalConfigId)
    );
    const clientPolicy = configPolicy?.clientFullAccess;
    const nativeValue = currentOption.category === 'mode' && value === 'bypassPermissions' && clientPolicy && this.hasClientFullAccess(binding)
      ? clientPolicy.nativeMode : value;
    if (options.force !== true && currentOption?.currentValue === value) {
      this.syncSessionPermissionMode(binding);
      if (options.emit !== false) this.emitSession(binding);
      return { sessionId: binding.sessionId, configOptions: binding.configOptions };
    }
    const request = typeof value === 'boolean'
      ? { sessionId: binding.sessionId, configId: normalizedConfigId, type: 'boolean', value }
      : { sessionId: binding.sessionId, configId: normalizedConfigId, value: String(nativeValue ?? '') };
    const sessionState = this.requireSessionState(binding);
    const previousSerializedConfig = JSON.stringify(sessionState.configOptions || []);
    let response;
    const maxAttempts = permissionMode || options.maxAttempts === 1 ? 1 : 2;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      response = await withTimeout(
        binding.connection.setSessionConfigOption(request),
        this.requestTimeoutMs,
        'ACP session/set_config_option'
      );
      this.requireOpenBinding(binding);
      const nativeOptions = response?.configOptions || [];
      const nativeConfirmed = !permissionMode || nativeOptions.find(candidate => candidate.id === normalizedConfigId)?.currentValue === request.value;
      binding.configOptions = this.normalizeClientPermissionOptions(binding, response?.configOptions || binding.configOptions,
        permissionMode ? (nativeConfirmed ? value : undefined) : binding.configOptions.find(option => option.category === 'mode')?.currentValue);
      if (permissionMode) this.syncSessionPermissionMode(binding);
      const confirmed = binding.configOptions?.find(candidate => candidate.id === normalizedConfigId);
      if (nativeConfirmed && confirmed?.currentValue === value) break;
      if (attempt === maxAttempts - 1) {
        throw new Error(`ACP Agent did not confirm config option ${normalizedConfigId}`);
      }
    }
    const nextConfigOptions = JSON.parse(JSON.stringify(binding.configOptions));
    sessionState.configOptions = nextConfigOptions;
    if (JSON.stringify(nextConfigOptions) !== previousSerializedConfig) {
      sessionState.revision += 1;
    }
    this.syncSessionPermissionMode(binding);
    this.scheduleCheckpoint(binding, { exact: true });
    if (options.emit !== false) {
      this.emitRuntime(binding);
      this.emitSession(binding);
    }
    return { sessionId: binding.sessionId, configOptions: binding.configOptions };
  }

  requireSessionConfigOption(binding: AcpBinding, configId: string, value: ConfigValue) {
    const option = binding.configOptions?.find(candidate => candidate.id === configId);
    if (!option) throw new Error(`ACP Agent did not advertise config option ${configId}`);
    if (option.type === 'boolean' && typeof value !== 'boolean') {
      throw new Error(`ACP config option ${configId} requires a boolean value`);
    }
    if (option.type === 'select' && typeof value !== 'string') {
      throw new Error(`ACP config option ${configId} requires a string value`);
    }
    return option;
  }

  dismissNotice(agentId: string, sessionId: string, noticeId: string) {
    const binding = this.requireBinding(agentId);
    const state = sessionId === binding.sessionId ? binding.sessionState : binding.subagentStates.get(sessionId);
    if (!state) throw new Error('ACP notice session does not match an active Session');
    if (state.dismissNotice(noticeId)) {
      // Child feedback must invalidate the parent's revision-driven readers too.
      if (state !== binding.sessionState) binding.sessionState.revision += 1;
      binding.updatedAt = new Date().toISOString();
      this.emitSession(binding);
    }
    return { dismissed: true };
  }

  getSession(
    agentId: string,
    options: SnapshotOptions = {},
  ): AcpSessionSnapshot {
    const binding = this.requireBinding(agentId);
    const errorKind = binding.error ? acpErrorKind(binding.error) : '';
    const authMethods = binding.initializeResponse?.authMethods || [];
    const signInHint = errorKind === 'authentication' && getProviderAdapter(binding.provider)?.acp.signInHint;
    // A shared adapter may have been launched by another binding. Only its
    // actual process environment determines which sign-in options work.
    const processEnv = binding.runtime?.env;
    const runtimeState = {
      goalControl: this.goals.snapshot(binding).goalControl,
      lastProgressAt: binding.sessionState.lastProgressAt,
      state: binding.state,
      error: binding.error,
      errorKind,
      retryableReconnect: binding.retryableReconnect === true,
      stopReason: binding.stopReason,
      chatTurn: binding.chatTurn,
      ...this.detachedWorkSnapshot(binding),
      providerTurnId: binding.activeTurn?.providerInitiated ? String(binding.activeTurn.nativeTurnId) : null,
      supportsSteer: binding.supportsSteer === true,
      canSteer: this.canSteer(binding.agentId),
      supportsFork: supportsConversationFork(binding),
      protocolVersion: binding.initializeResponse?.protocolVersion || null,
      supportsBinaryPromptResources: supportsBinaryPromptResources(binding),
      agentInfo: binding.initializeResponse?.agentInfo || null,
      capabilities: binding.initializeResponse?.agentCapabilities || {},
      authMethods: signInHint && processEnv ? authMethods.map(method => {
        const meta = recordValue(method._meta);
        if (!method.id || (method.type && method.type !== 'agent') || meta.type === 'terminal' || meta['terminal-auth']) return method;
        const hint = signInHint(method.id, processEnv);
        return hint ? { ...method, signInHint: hint } : method;
      }) : authMethods,
      modes: binding.modes,
      configOptions: binding.configOptions,
      configOverrideWarnings: binding.configOverrideWarnings,
      deferredConfigOptions: [...binding.deferredConfigChanges.values()],
      deferredModeId: binding.deferredModeId,
      pendingPermission: binding.pendingPermissions.values().next().value || null,
      pendingPermissions: [...binding.pendingPermissions.values()],
      pendingElicitation: binding.pendingElicitations.values().next().value || null,
      pendingElicitations: [...binding.pendingElicitations.values()],
      activeElicitations: [...binding.activeElicitations.values()],
      adapter: binding.launch,
      authTerminal: binding.authTerminal
        ? { ...binding.authTerminal, terminal: this.clientTerminals.display(binding.authTerminal.terminalId) }
        : null,
      updatedAt: binding.updatedAt,
    };
    return binding.sessionState.snapshot(runtimeState, options);
  }

  async getSessionForRead(
    agentId: string,
    options: SnapshotOptions = {},
  ): Promise<AcpSessionSnapshot> {
    return this.getSession(agentId, options);
  }

  private nativeChatReferences(binding: AcpBinding) {
    const references = [];
    for (const [sessionId, child] of binding.subagentStates) {
      const association = child.nativeSubagent;
      if (!association || (!association.capabilities?.history && !child.entries.length)) continue;
      const metadata = association._meta?.farming;
      const name = metadata && typeof metadata === 'object' && 'name' in metadata && typeof metadata.name === 'string'
        ? metadata.name : '';
      references.push({ sessionId, title: association.title || sessionId, name, state: association.state?.state || 'unknown' });
    }
    return { nativeAgentReferences: references, parentRuntimeEpoch: binding.capabilityRuntimeEpoch };
  }

  getTranscriptSession(agentId: string, options: TranscriptSliceOptions = {}) {
    const binding = this.requireBinding(agentId);
    const slice = binding.sessionState.transcriptSlice(options);
    return {
      version: 2,
      protocol: 'acp',
      provider: binding.provider,
      sessionId: binding.sessionId,
      cwd: binding.cwd,
      title: binding.sessionState.title,
      updatedAt: binding.updatedAt,
      truncated: binding.sessionState.truncated === true,
      state: binding.state,
      error: binding.error,
      errorKind: binding.error ? acpErrorKind(binding.error) : '',
      retryableReconnect: binding.retryableReconnect === true,
      stopReason: binding.stopReason,
      chatTurn: binding.chatTurn,
      ...this.detachedWorkSnapshot(binding),
      plan: binding.sessionState.plan == null
        ? null
        : JSON.parse(JSON.stringify(binding.sessionState.plan)),
      ...slice,
      ...this.nativeChatReferences(binding),
    };
  }

  transcriptSessionFromState(
    binding: AcpBinding,
    state: AcpSessionState,
    options: TranscriptSliceOptions = {},
  ) {
    const slice = state.transcriptSlice(options);
    return {
      version: 2,
      protocol: 'acp',
      provider: binding.provider,
      sessionId: binding.sessionId,
      cwd: binding.cwd,
      title: state.title,
      updatedAt: binding.updatedAt,
      truncated: state.truncated === true,
      state: binding.state,
      error: binding.error,
      errorKind: binding.error ? acpErrorKind(binding.error) : '',
      retryableReconnect: binding.retryableReconnect === true,
      stopReason: binding.stopReason,
      chatTurn: binding.chatTurn,
      ...this.detachedWorkSnapshot(binding),
      plan: state.plan == null ? null : JSON.parse(JSON.stringify(state.plan)),
      ...slice,
    };
  }

  async getTranscriptSessionForRead(agentId: string, options: TranscriptSliceOptions = {}) {
    return this.getTranscriptSession(agentId, options);
  }

  getToolEntry(agentId: string, toolCallId: string) {
    const binding = this.requireBinding(agentId);
    const state = binding.sessionState;
    const entry = state?.toolEntries.get(String(toolCallId || ''));
    if (!entry || !state || state.isInternalEntry(entry)) return null;
    const visible = JSON.parse(JSON.stringify(entry));
    visible.content = (Array.isArray(visible.content) ? visible.content : []).map((block: PromptBlock) => {
      if (block?.type !== 'terminal') return block;
      const terminal = this.clientTerminals.display(block.terminalId);
      return terminal ? { ...block, terminal } : block;
    });
    return visible;
  }

  async getToolEntryForRead(agentId: string, toolCallId: string) {
    return this.getToolEntry(agentId, toolCallId);
  }

  getTranscriptEntry(agentId: string, entryId: string) {
    const binding = this.requireBinding(agentId);
    const state = binding.sessionState;
    const entries = (state?.entries || []).filter((candidate: TranscriptEntry) => (
      String(candidate?.id || '') === String(entryId || '')
    ));
    if (entries.length !== 1) return null;
    const [entry] = entries;
    if (!entry || !state || state.isInternalEntry(entry)) return null;
    return entry;
  }

  async getTranscriptEntryForRead(agentId: string, entryId: string) {
    return this.getTranscriptEntry(agentId, entryId);
  }

  getTranscriptEntryForSessionRead(agentId: string, sessionId: string, entryId: string, subagentOnly = false) {
    const binding = this.requireBinding(agentId);
    const id = String(sessionId || '');
    if (subagentOnly) {
      if (id === binding.sessionId) return null;
      const referenced = Boolean(binding.subagentStates.get(id)?.nativeSubagent)
        || [binding.sessionState, ...binding.subagentStates.values()].some(candidateState => (
        candidateState.entries.some((candidate: TranscriptEntry) => (
          String(candidate?._meta?.subagent_session_info?.session_id || '') === id
        ))
      ));
      if (!referenced) return null;
    }
    const state = id === binding.sessionId
      ? binding.sessionState
      : binding.subagentStates.get(id);
    if (!state) return null;
    const entries = state.entries.filter((candidate: TranscriptEntry) => (
      String(candidate?.id || '') === String(entryId || '')
    ));
    if (entries.length !== 1) return null;
    const [entry] = entries;
    if (!entry || state.isInternalEntry(entry)) return null;
    return entry;
  }

  getPatchDecision(agentId: string, toolCallId: string, requestedPath: string) {
    const binding = this.requireBinding(agentId);
    return binding.patchDecisions.get(`${String(toolCallId || '')}\n${String(requestedPath || '')}`) || '';
  }

  async decidePatch(agentId: string, toolCallId: string, requestedPath: string, decision: 'keep' | 'revert') {
    const binding = this.requireBinding(agentId);
    this.requireOpenBinding(binding);
    if (
      binding.sessionMutation
      || binding.configMutationTail
      || binding.activeTurn
      || !['idle', 'error'].includes(binding.state)
    ) {
      throw new Error('Wait for the Agent to finish before deciding a patch');
    }
    const state = this.requireSessionState(binding);
    const entry = state.toolEntries.get(String(toolCallId || ''));
    if (entry && state.isInternalEntry(entry)) throw new Error('ACP tool call not found');
    if (!entry) throw new Error('ACP tool call not found');
    const normalizedDecision = String(decision || '').trim().toLowerCase();
    if (!['keep', 'revert'].includes(normalizedDecision)) throw new Error('ACP patch decision is invalid');
    const key = `${String(toolCallId || '')}\n${String(requestedPath || '')}`;
    const expectedAction = normalizedDecision === 'keep' ? 'kept' : 'reverted';
    const existing = binding.patchDecisionInFlight.get(key);
    if (existing) {
      if (existing.decision !== normalizedDecision) {
        throw new Error('ACP patch file already has a different decision in progress');
      }
      return existing.promise;
    }
    const committed = binding.patchDecisions.get(key);
    if (committed) {
      if (committed !== expectedAction) throw new Error('ACP patch file already has a different decision');
      const operation = (async () => {
        this.scheduleCheckpoint(binding);
        return {
          action: committed,
          path: String(requestedPath || ''),
          toolCallId: String(toolCallId || ''),
        };
      })();
      const pending = { decision: normalizedDecision, promise: operation };
      binding.patchDecisionInFlight.set(key, pending);
      try {
        return await operation;
      } finally {
        if (binding.patchDecisionInFlight.get(key) === pending) {
          binding.patchDecisionInFlight.delete(key);
        }
      }
    }
    const operation = (async () => {
      let result = { action: 'kept', path: String(requestedPath || '') };
      if (normalizedDecision === 'revert') {
        result = await rejectPatch({ entry, root: binding.cwd, requestedPath });
        this.requireOpenBinding(binding);
      }
      binding.patchDecisions.set(key, result.action);
      entry._meta = { ...(entry._meta || {}) };
      entry._meta.farming_patch_decisions = {
        ...(entry._meta.farming_patch_decisions || {}),
        [String(requestedPath || '')]: result.action,
      };
      binding.sessionState?.touchEntry(entry);
      binding.updatedAt = new Date().toISOString();
      this.scheduleCheckpoint(binding);
      this.emitSession(binding);
      return { ...result, toolCallId: String(toolCallId || '') };
    })();
    const pending = { decision: normalizedDecision, promise: operation };
    binding.patchDecisionInFlight.set(key, pending);
    try {
      return await operation;
    } finally {
      if (binding.patchDecisionInFlight.get(key) === pending) {
        binding.patchDecisionInFlight.delete(key);
      }
    }
  }

  killTerminal(agentId: string, terminalId: string) {
    const binding = this.requireBinding(agentId);
    this.requireOpenBinding(binding);
    this.clientTerminals.kill(binding, {
      sessionId: binding.sessionId,
      terminalId: String(terminalId || ''),
    });
    return { killed: true, terminalId: String(terminalId || '') };
  }

  inputTerminal(agentId: string, terminalId: string, input: string) {
    const binding = this.requireBinding(agentId);
    this.requireOpenBinding(binding);
    return this.clientTerminals.input(binding, {
      sessionId: binding.sessionId,
      terminalId,
      input,
    });
  }

  resizeTerminal(agentId: string, terminalId: string, cols: number, rows: number) {
    const binding = this.requireBinding(agentId);
    this.requireOpenBinding(binding);
    return this.clientTerminals.resize(binding, {
      sessionId: binding.sessionId,
      terminalId,
      cols,
      rows,
    });
  }

  relatedReadMethod(binding: AcpBinding): string {
    const capability = binding.initializeResponse?.agentCapabilities?._meta?.relatedSessionRead as UnknownRecord | undefined;
    return capability?.version === 1 && typeof capability.method === 'string' ? capability.method : '';
  }

  private async readProviderRelatedInventory(agentId: string, binding: AcpBinding) {
    const parentSessionId = binding.sessionId;
    const capability = binding.initializeResponse?.agentCapabilities?._meta?.relatedSessionRead as UnknownRecord | undefined;
    const listMethod = capability?.version === 1 && typeof capability.listMethod === 'string' ? capability.listMethod : '';
    if (!listMethod) return null;
    if (!binding.connection.extMethod) throw new Error('ACP connection does not support related inventory reads');
    const response = await withTimeout(binding.connection.extMethod(listMethod, {
      parentSessionId,
    }), this.requestTimeoutMs, 'ACP related session inventory');
    this.requireOpenBinding(binding);
    if (this.bindings.get(agentId) !== binding || binding.sessionId !== parentSessionId || response.sessionId !== parentSessionId
      || !Array.isArray(response.children) || response.children.length > 1000
      || !response.children.every((child: UnknownRecord) => child && typeof child.sessionId === 'string'
        && child.sessionId.length > 0 && child.sessionId !== parentSessionId
        && typeof child.title === 'string' && typeof child.state === 'string')) {
      throw new Error('Invalid or stale related session inventory');
    }
    return response.children as Array<{ sessionId: string; title: string; state: string }>;
  }

  async listSubagents(agentId: string) {
    const binding = this.requireBinding(agentId);
    this.requireOpenBinding(binding);
    const inventory = await this.readProviderRelatedInventory(agentId, binding)
      ?? (binding.sessionState.codexSubagents?.agents || [])
        .filter(child => child.parentThreadId === binding.sessionId)
        .map(child => ({ sessionId: child.threadId, title: child.name, state: child.status }));
    const children = new Map<string, { sessionId: string; title: string; state: string; stopReason?: string; readable: boolean }>();
    for (const [sessionId, state] of binding.subagentStates) {
      if (state.nativeSubagent && state.nativeSubagent.parentSessionId !== binding.sessionId) continue;
      const transcript = this.getSubagentTranscriptSession(agentId, sessionId, { maxTurns: 1 });
      children.set(sessionId, { sessionId, title: state.title || 'Subagent', state: transcript?.state || '', stopReason: transcript?.stopReason || '', readable: true });
    }
    for (const child of inventory) {
      children.set(child.sessionId, { ...child, title: child.title || 'Subagent', readable: Boolean(this.relatedReadMethod(binding)) });
    }
    return { sessionId: binding.sessionId, children: [...children.values()] };
  }

  getSubagentTranscriptSession(
    agentId: string,
    sessionId: string,
    options: TranscriptSliceOptions = {},
  ) {
    const binding = this.requireBinding(agentId);
    const id = String(sessionId || '');
    const state = binding.subagentStates.get(id);
    if (!state) return null;
    const parentTool = [binding.sessionState, ...binding.subagentStates.values()].flatMap(state => state?.entries || []).find((entry: TranscriptEntry) => (
      entry?.type === 'tool'
      && String(entry?._meta?.subagent_session_info?.session_id || '') === id
    ));
    const status = String(parentTool?.status || '').toLowerCase();
    const pendingPermission = [...binding.pendingPermissions.values()]
      .some((request: UnknownRecord) => String(request?.sessionId || '') === id);
    const pendingElicitation = [...binding.pendingElicitations.values()]
      .some((request: UnknownRecord) => String(request?.sessionId || '') === id);
    const control = this.ensureSubagentControl(binding, id);
    const association = state.nativeSubagent;
    const active = ['pending', 'in_progress', 'in-progress', 'running'].includes(status);
    const failed = ['failed', 'error'].includes(status);
    const stateName = association ? pendingPermission ? 'waiting-for-permission'
      : pendingElicitation ? 'waiting-for-input'
      : control.phase === 'cancelling' ? 'interrupting'
      : control.phase === 'error' ? 'error'
      : association.state?.state === 'error' ? 'error'
      : association.state?.state === 'running' ? 'working'
      : association.state?.state === 'requires_action' ? 'waiting-for-input'
      : association.state?.state === 'idle' ? 'idle' : 'unknown'
      : pendingPermission
      ? 'waiting-for-permission'
      : pendingElicitation && !active
        ? 'waiting-for-input'
        : control.phase === 'cancelling'
          ? 'interrupting'
          : control.phase === 'error'
            ? 'error'
            : ['cancelled', 'completed'].includes(control.phase)
              ? 'idle'
              : active
                ? 'working'
                : failed
                  ? 'error'
                  : status === 'completed' ? 'idle' : status || 'unknown';
    const controlFailed = control.phase === 'error';
    const cancelled = control.phase === 'cancelled' || ['cancelled', 'canceled', 'interrupted'].includes(status);
    return {
      version: 2,
      protocol: 'acp',
      provider: binding.provider,
      canCancel: association ? Boolean(association.capabilities?.cancel) : !String(parentTool?.id || '').startsWith('native-subagent:'),
      sessionId: id,
      cwd: binding.cwd,
      title: state.title || '',
      updatedAt: binding.updatedAt,
      truncated: state.truncated === true,
      state: stateName,
      error: controlFailed ? control.error : failed ? String(parentTool?.title || 'Subagent failed') : '',
      errorKind: controlFailed || failed ? 'agent' : '',
      stopReason: association ? association.state?.stopReason || ''
        : controlFailed || failed ? 'error' : cancelled ? 'cancelled' : stateName === 'idle' ? 'end_turn' : '',
      ...state.transcriptSlice(options),
      notices: state.snapshot({}, { includeEntries: false }).notices,
      ...this.nativeChatReferences(binding),
    };
  }

  async getSubagentTranscriptSessionForRead(
    agentId: string,
    sessionId: string,
    options: TranscriptSliceOptions = {},
  ) {
    const binding = this.requireBinding(agentId);
    this.requireOpenBinding(binding);
    const method = this.relatedReadMethod(binding);
    let providerHistory = Boolean(binding.subagentStates.get(sessionId)?.nativeSubagent?.capabilities?.history)
      || [binding.sessionState, ...binding.subagentStates.values()].some(state => state?.entries.some(entry =>
        entry._meta?.subagent_session_info?.session_id === sessionId
        && entry._meta.subagent_session_info.historyRead === true));
    if (method && this.isNativeSubagent(binding, sessionId) && !providerHistory) {
      // Older checkpoints predate per-child history grants. Only a fresh provider
      // inventory can prove that this exact opaque ID names a readable conversation.
      providerHistory = (await this.readProviderRelatedInventory(agentId, binding))
        ?.some(child => child.sessionId === sessionId) === true;
    }
    if (!method || (this.isNativeSubagent(binding, sessionId) && !providerHistory)) {
      return this.getSubagentTranscriptSession(agentId, sessionId, options);
    }
    const parentSessionId = binding.sessionId;
    if (!binding.connection.extMethod) throw new Error('ACP connection does not support related history reads');
    const response = await withTimeout(binding.connection.extMethod(method, {
      parentSessionId, sessionId, maxTurns: options.maxTurns || 24, cursor: options.cursor || null,
    }), this.requestTimeoutMs, 'ACP related session read');
    this.requireOpenBinding(binding);
    if (binding.sessionId !== parentSessionId || response.sessionId !== sessionId
      || !Array.isArray(response.updates) || response.updates.length > 20000) {
      throw new Error('Invalid or stale related session response');
    }
    // A read projects a private snapshot, never overwriting the live reducer.
    const snapshot = new AcpSessionState({ provider: binding.provider, sessionId, cwd: binding.cwd, maxUpdates: this.maxUpdates });
    for (const update of response.updates) {
      if (recordValue(update).sessionUpdate !== 'notice') snapshot.apply({ sessionId, update });
    }
    const status = typeof response.status === 'string' ? response.status : 'unknown';
    const failed = ['systemError', 'error', 'failed', 'errored'].includes(status);
    const cancelled = ['cancelled', 'canceled', 'interrupted'].includes(status);
    return { version: 2, protocol: 'acp', provider: binding.provider, sessionId,
      cwd: binding.cwd, title: String(response.title || 'Subagent'),
      state: ['active', 'running'].includes(status) ? 'working' : failed ? 'error' : status,
      canCancel: false, inlineReadMedia: true,
      error: failed ? acpErrorMessage(response.error || 'Subagent failed') : '',
      stopReason: typeof response.stopReason === 'string' && response.stopReason
        ? response.stopReason : failed ? 'error' : cancelled ? 'cancelled' : '',
      // The adapter owns this bounded page and its continuation. Peer messages
      // can create extra display turns; trimming again would skip them forever.
      ...snapshot.transcriptSlice({ ...options, cursor: undefined, maxTurns: response.updates.length || 1 }),
      notices: binding.subagentStates.get(sessionId)?.snapshot({}, { includeEntries: false }).notices || [],
      ...this.nativeChatReferences(binding),
      includesLatest: !options.cursor,
      nextCursor: typeof response.nextCursor === 'string' ? response.nextCursor : null,
      truncated: response.truncated === true, hasMoreBefore: response.truncated === true,
    };
  }

  hasBinding(agentId: string) {
    return this.bindings.has(agentId);
  }

  bindingEpoch(agentId: string): string {
    return String(this.bindings.get(agentId)?.capabilityRuntimeEpoch || '');
  }

  transcriptProjectionRevision(agentId: string): number {
    return Number(this.bindings.get(agentId)?.transcriptProjectionRevision || 0);
  }

  lastProgressAt(agentId: string) {
    return this.bindings.get(agentId)?.sessionState.lastProgressAt;
  }

  transcriptSettled(agentId: string): boolean {
    const binding = this.bindings.get(agentId);
    return Boolean(
      binding
      && !binding.historyReplayActive
      && binding.state !== 'connecting'
      && binding.state !== 'reconnecting'
    );
  }

  requireBinding(agentId: string) {
    const binding = this.bindings.get(agentId);
    if (!binding) throw new Error('ACP Agent is not registered');
    return binding;
  }

  requireSessionState(binding: AcpBinding) {
    if (!binding.sessionState) throw new Error('ACP session reducer is not loaded');
    return binding.sessionState;
  }

  emitRuntime(binding: AcpBinding) {
    if (!this.isCurrentBinding(binding)) return false;
    let questionsClosed = false;
    for (const entry of binding.sessionState?.pendingQuestionEntries.values() || []) {
      if (entry.status !== 'pending') binding.sessionState.pendingQuestionEntries.delete(String(entry.id));
      if (entry.type === 'question' && entry.status === 'pending' && !binding.pendingElicitations.has(String(entry.id))) {
        entry.status = 'closed';
        binding.sessionState.pendingQuestionEntries.delete(String(entry.id));
        binding.sessionState.touchEntry(entry);
        questionsClosed = true;
      }
    }
    if (questionsClosed) {
      this.emitSession(binding);
      this.scheduleCheckpoint(binding);
    }
    binding.transcriptProjectionRevision += 1;
    this.emit('agent-runtime', {
      agentId: binding.agentId,
      provider: binding.provider,
      sessionId: binding.sessionId,
      state: binding.state,
      error: binding.error,
      errorKind: binding.error ? acpErrorKind(binding.error) : '',
      retryableReconnect: binding.retryableReconnect === true,
      stopReason: binding.stopReason,
      chatTurn: binding.chatTurn,
      detachedCommands: binding.detachedCommands.size,
      scheduledTaskCount: binding.scheduledTasks.size,
      nextWakeAt: this.nextScheduledWakeAt(binding),
      providerTurnId: binding.activeTurn?.providerInitiated ? String(binding.activeTurn.nativeTurnId) : null,
      supportsSteer: binding.supportsSteer === true,
      canSteer: this.canSteer(binding.agentId),
      supportsFork: supportsConversationFork(binding),
      supportsBinaryPromptResources: supportsBinaryPromptResources(binding),
      pendingPermission: binding.pendingPermissions.values().next().value || null,
      pendingPermissions: [...binding.pendingPermissions.values()],
      pendingElicitation: binding.pendingElicitations.values().next().value || null,
      pendingElicitations: [...binding.pendingElicitations.values()],
      activeElicitations: [...binding.activeElicitations.values()],
      updatedAt: binding.updatedAt,
    });
    return true;
  }

  emitSession(binding: AcpBinding) {
    if (!this.isCurrentBinding(binding)) return false;
    binding.transcriptProjectionRevision += 1;
    this.emit('session', {
      agentId: binding.agentId,
      updatedAt: binding.updatedAt,
      revision: binding.sessionState.revision,
      lastProgressAt: binding.sessionState.lastProgressAt,
      title: binding.sessionState.title,
    });
    return true;
  }

  handleRuntimeExit(runtime: AcpRuntimeProcess, error: unknown) {
    if (!runtime || runtime.exited) return;
    this.clearObserver(runtime);
    runtime.exited = true;
    if (this.runtimeProcesses.get(runtime.key) === runtime) {
      this.runtimeProcesses.delete(runtime.key);
    }
    for (const binding of runtime.bindings.values()) this.handleExit(binding, error);
  }

  handleExit(binding: AcpBinding, error: unknown) {
    if (!this.isCurrentBinding(binding) || binding.exited) return;
    binding.detachedCommands.clear();
    this.clearScheduledTasks(binding);
    binding.exited = true;
    const turn = binding.activeTurn;
    if (turn) { turn.background?.close(); this.rejectUndeliveredSteers(turn); }
    const promptWasActive = Boolean(turn && turn.phase !== 'admitting');
    if (promptWasActive) {
      binding.chatTurn = interruptChatTurn(
        binding.chatTurn,
        error ? acpErrorMessage(error) : 'Agent exited before the Chat turn completed',
      );
    }
    binding.activeTurn = null;
    if (error) {
      binding.state = 'error';
      binding.error = acpErrorMessage(error);
      binding.stopReason = 'error';
      binding.retryableReconnect = isSafeProviderSessionId(binding.sessionId);
    } else if (binding.state !== 'error') {
      binding.state = 'stopped';
      binding.stopReason = promptWasActive ? 'stopped' : binding.stopReason;
    }
    if (promptWasActive && binding.sessionState) {
      if (error) binding.sessionState.recordError(binding.error, acpErrorKind(error));
      binding.sessionState.completePrompt(binding.stopReason);
    }
    if (turn) {
      turn.phase = 'completed';
      turn.resolveCompletion?.({ status: 'connection-closed', error: error || null });
    }
    for (const resolve of binding.permissionResolvers.values()) {
      resolve({ outcome: { outcome: 'cancelled' } });
    }
    for (const resolve of binding.elicitationResolvers.values()) resolve({ action: 'cancel' });
    binding.permissionResolvers.clear();
    binding.pendingPermissions.clear();
    binding.elicitationResolvers.clear();
    binding.pendingElicitations.clear();
    binding.activeElicitations.clear();
    binding.interactionOrigins.clear();
    binding.subagentStates.clear();
    binding.subagentControls.clear();
    binding.agentTasks?.close();
    this.clientTerminals.cleanupAgent(binding.agentId);
    if (promptWasActive) this.emitSession(binding);
    this.emitRuntime(binding);
  }

  detachAgentBinding(binding: AcpBinding, options: PrepareAgentOptions = {}) {
    if (!binding || this.bindings.get(binding.agentId) !== binding) return false;
    const runtime = binding.runtime;
    if (!this.disposing && !binding.activeTurn && binding.sessionId && binding.sessionState
      && this.activeSessionOwners.get(this.sessionOwnershipKey(binding, binding.sessionId)) === binding) {
      const key = this.sessionOwnershipKey(binding, binding.sessionId);
      const details = binding.sessionState.captureReplayDetails();
      this.replayDetails.delete(key);
      if (details.times.size || details.edits.size) this.replayDetails.set(key, details);
      if (this.replayDetails.size > 32) this.replayDetails.delete(this.replayDetails.keys().next().value!);
    }
    if (binding.sessionState && !binding.activeTurn) this.scheduleCheckpoint(binding, { exact: true });
    if (options.retainForCleanup !== true) this.bindings.delete(binding.agentId);
    binding.detachedCommands.clear();
    this.clearScheduledTasks(binding);
    binding.exited = true;
    const turn = binding.activeTurn;
    if (turn) { turn.background?.close(); this.rejectUndeliveredSteers(turn); }
    if (turn && binding.chatTurn && ['active', 'cancelling'].includes(binding.chatTurn.status)) {
      // Lifecycle removal owns this interruption. A retained binding must not
      // later turn it into an unexpected-loss marker during Host recovery.
      binding.chatTurn = { ...binding.chatTurn, status: 'cancelled', message: '', updatedAt: Date.now() };
    }
    binding.activeTurn = null;
    if (turn) {
      turn.phase = 'completed';
      turn.resolveCompletion?.({ status: 'binding-detached' });
    }
    for (const resolve of binding.permissionResolvers.values()) resolve({ outcome: { outcome: 'cancelled' } });
    for (const resolve of binding.elicitationResolvers.values()) resolve({ action: 'cancel' });
    binding.permissionResolvers.clear();
    binding.pendingPermissions.clear();
    binding.elicitationResolvers.clear();
    binding.pendingElicitations.clear();
    binding.activeElicitations.clear();
    binding.interactionOrigins.clear();
    binding.subagentStates.clear();
    binding.subagentControls.clear();
    binding.agentTasks?.close();
    this.clientTerminals.cleanupAgent(binding.agentId);
    this.releaseRuntimeSessions(binding);
    if (runtime) {
      runtime.bindings.delete(binding.agentId);
      runtime.handlers.delete(binding.agentId);
    }
    return true;
  }

  unregisterAgent(agentId: string, expectedBinding: AcpBinding | null = null) {
    // Any ownership claim that is not the exact expected-binding operation
    // invalidates a reconnect reservation, even when the slot is already
    // empty: an external delete/kill arriving after a reconnect removed the
    // old binding must not be resurrected by the stale failure path.
    if (!(expectedBinding && this.bindings.get(agentId) === expectedBinding)) {
      this.reconnectReservations.delete(agentId);
    }
    const binding = this.bindings.get(agentId);
    if (expectedBinding && binding !== expectedBinding) return;
    if (!binding) return;
    const runtime = binding.runtime;
    if (runtime && !runtime.exited && !runtime.stopping && runtime.bindings.size > 1) {
      const connection = binding.connection;
      const sessionId = binding.sessionId;
      const closeSession = sessionId
        && binding.state !== 'closed'
        && Boolean(binding.initializeResponse?.agentCapabilities?.sessionCapabilities?.close);
      if (!this.detachAgentBinding(binding)) return;
      void (async () => {
        if (closeSession) {
          await withTimeout(
            connection.closeSession({ sessionId }),
            this.requestTimeoutMs,
            'ACP shared session/close',
          );
        }
      })().catch(() => {});
      return;
    }
    if (!this.detachAgentBinding(binding)) return;
    if (!runtime || runtime.bindings.size > 0) return;
    runtime.stopping = true;
    this.runtimeStarts.delete(runtime.key);
    if (this.runtimeProcesses.get(runtime.key) === runtime) this.runtimeProcesses.delete(runtime.key);
    try {
      runtime.connection?.close();
    } catch {
      // Process signaling below remains authoritative.
    }
    if (runtime.child?.stdin?.writable && !runtime.child.stdin.destroyed) {
      try {
        runtime.child.stdin.end();
      } catch {
        // Process signaling below remains authoritative.
      }
    }
    signalProcessTree(runtime, 'SIGTERM');
  }

  async unregisterAgentAndWait(agentId: string, expectedBinding: AcpBinding | null = null) {
    // Same reservation rule as unregisterAgent: only the exact
    // expected-binding operation preserves a reconnect reservation; any
    // other ownership claim invalidates it even when the slot is empty.
    if (!(expectedBinding && this.bindings.get(agentId) === expectedBinding)) {
      this.reconnectReservations.delete(agentId);
    }
    const binding = this.bindings.get(agentId);
    if (expectedBinding && binding !== expectedBinding) return false;
    if (!binding) return false;
    if (binding.retained === true) {
      this.bindings.delete(agentId);
      return true;
    }
    const runtime = binding.runtime;
    if (!runtime) return false;
    if (!runtime.exited && !runtime.stopping && runtime.bindings.size > 1) {
      if (binding.activeTurn) await this.cancel(agentId);
      if (binding.sessionId && binding.state !== 'closed') {
        const capabilities = binding.initializeResponse?.agentCapabilities?.sessionCapabilities;
        if (capabilities?.close) {
          await withTimeout(
            binding.connection.closeSession({ sessionId: binding.sessionId }),
            this.requestTimeoutMs,
            'ACP shared session/close',
          );
          if (!this.isOpenBinding(binding)) {
            throw new Error('ACP Agent binding closed before shared Session release completed');
          }
        }
      }
      if (!this.detachAgentBinding(binding, { retainForCleanup: true })) return false;
      if (this.bindings.get(agentId) === binding) this.bindings.delete(agentId);
      return true;
    }
    runtime.stopping = true;
    if (!this.detachAgentBinding(binding, { retainForCleanup: true })) return false;
    await this.stopEmptyRuntime(runtime);
    if (this.bindings.get(agentId) === binding) this.bindings.delete(agentId);
    return true;
  }

  private async stopEmptyRuntime(runtime: AcpRuntimeProcess) {
    this.clearObserver(runtime);
    runtime.stopping = true;
    this.runtimeStarts.delete(runtime.key);
    try {
      runtime.connection?.close();
    } catch {
      // Process cleanup below remains authoritative.
    }
    if (runtime.child?.stdin?.writable && !runtime.child.stdin.destroyed) {
      try {
        runtime.child.stdin.end();
      } catch {
        // Process cleanup below remains authoritative.
      }
    }
    await this.stopProcessTreeAndWait(runtime);
    runtime.exited = true;
    if (this.configDir && runtime.processIdentity) {
      unregisterConfigProcessGroup(this.configDir, 'acp-provider', runtime.processIdentity);
    }
    if (this.runtimeProcesses.get(runtime.key) === runtime) {
      this.runtimeProcesses.delete(runtime.key);
    }
  }

  dispose() {
    if (this.disposed) return Promise.resolve();
    if (this.disposePromise) return this.disposePromise;

    this.disposing = true;
    this.replayDetails.clear();
    const disposePromise = this.performDispose();
    this.disposePromise = disposePromise;
    void disposePromise.finally(() => {
      if (this.disposePromise === disposePromise) this.disposePromise = null;
      if (!this.disposed) this.disposing = false;
    }).catch(() => {});
    return disposePromise;
  }

  resumeAfterDisposeAbort() {
    this.disposed = false;
    this.disposing = false;
  }

  async performDispose() {
    for (const binding of this.bindings.values()) {
      if (binding.sessionState && !binding.activeTurn) this.scheduleCheckpoint(binding, { exact: true });
    }
    if (this.checkpointStore) await this.checkpointStore.flush();
    const failures = [];
    await Promise.allSettled(this.runtimeStarts.values());
    for (const runtime of this.runtimeProcesses.values()) {
      if (runtime.observer) {
        try { await this.releaseReader(runtime); } catch (error) { failures.push(error); }
      }
    }
    for (const agentId of [...this.bindings.keys()]) {
      try {
        await this.unregisterAgentAndWait(agentId);
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length > 0) {
      throw new AggregateError(failures, 'One or more ACP Agent process trees did not exit');
    }
    if (this.checkpointStore) await this.checkpointStore.dispose();
    this.disposed = true;
  }
}

export {
  type AcpBinding,
  type AcpTurn,
  type PromptBlock,
  AcpRuntime,
  ADAPTER_VERSIONS,
  acpSessionRequestOptions,
  acpErrorKind,
  autoPermissionResponse,
  classifyLinuxProcessGroupStats,
  codexAcpEnvironment,
  describeAcpProcessGroup,
  promptContentForCapabilities,
  resolveAcpLaunch,
  stopPersistedAcpProcessGroup,
  supportsCodexSteer,
  steeringMethod,
  isSteerUnavailableError,
  normalizeCodexHostMessageUpdate,
  CODEX_STEER_METHOD,
  SESSION_STEERING_METHOD,
  deleteProviderSessionIdentity,
};
