import { canonicalWorkspacePath } from './project-workspace-canonicalizer.cjs';
import { normalizeReadOnlyShareHours } from '../shared/read-only-share-duration.js';
import { validModelProxyUrl } from '../shared/model-proxy.js';
const fs = require('fs');
const path = require('path');
const os = require('os');
import { createHash } from 'node:crypto';
import { CHINESE_TIME_ZONES } from './haiku-token.cjs';
import { discoverAgentHomes } from './agent-home-discovery.cjs';
import { atomicWriteJson } from './atomic-json-store.cjs';
import { ensureMainAgentSkillFiles } from './main-agent-skills.cjs';
import { ensureFarmingAgentBootstrapFile } from './farming-agent-bootstrap.cjs';
import { normalizeClaudeModelValue } from './claude-settings.cjs';
import { isTemporaryProviderSessionId } from './provider-session-id.cjs';
import {
  decodeProviderSessionKey,
  providerSessionKeyFromIdentity,
} from '../shared/provider-session-identity.js';
import { FarmingSessionStore, MAX_MAIN_PAGE_SESSION_KEYS } from './farming-session-store.cjs';
import { RunHistoryStore } from './run-history-store.cjs';
import { getUserLaunchAgents, isSupportedHistoryAgent } from './cli-agents.cjs';
import type { AgentHomeDefaults } from './agent-home-defaults.cjs';
import { getProviderAdapter, listProviderDescriptors } from './provider-adapters.cjs';
import * as storageLayout from './storage-layout.cjs';
import { defaultBrowserComputerSettings, normalizeBrowserComputerSettings, type BrowserComputerSettings } from './browser-computer-settings.cjs';
import type {
  AgentRecord,
  PersistedAgentPrivateMetadata,
  ProjectMembershipPatch,
  ProjectOperation as AgentProjectOperation,
} from './agent-manager-record-types.js';

type JsonRecord = Record<string, unknown>;

interface ConfigManagerOptions {
  configDir?: string;
  writeJson?: (file: string, value: unknown) => void;
  discoverHomes?: typeof discoverAgentHomes;
}

export interface AgentHome {
  id: string;
  modelProxyUrl?: string;
  allowAcpTelemetry?: boolean;
  acpRuntime: {
    mode: 'managed' | 'custom';
    executable: string;
  };
  newAgentDefaults: AgentHomeDefaults;
  order: number;
  path: string;
}

type AgentHomes = Record<string, AgentHome[]>;

interface AgentHomeBinding {
  provider: string;
  providerHomeId: string;
  providerHomePath: string;
}

interface AgentLaunchDefaults extends JsonRecord {
  homeId: string;
  runtimeMode: 'terminal' | 'chat';
}

interface CodexLaunchProfile extends JsonRecord {
  approvalMode: string;
  homeId: string;
  model: string;
  reasoningEffort: string;
  runtimeMode: 'terminal' | 'chat';
  serviceTier: string;
  modelPreset: string;
}

interface ClaudeLaunchProfile extends JsonRecord {
  permissionMode: string;
  homeId: string;
  model: string;
  effort: string;
  runtimeMode: 'terminal' | 'chat';
}

interface AgentLaunchProfiles {
  [agentName: string]: JsonRecord;
  codex: CodexLaunchProfile;
  claude: ClaudeLaunchProfile;
}

export interface PublicSettings extends JsonRecord, BrowserComputerSettings {
  agentHomes: AgentHomes;
  agentLaunchProfiles: AgentLaunchProfiles;
  appearance: string;
  languageServerEnabled: boolean;
  codexApprovalMode: string;
  codexModel: string;
  codexModelPreset: string;
  codexReasoningEffort: string;
  codexServiceTier: string;
  codeContentFontSize: number;
  composerFollowUpBehavior: string;
  crtContentFontSize: number;
  crtDynamicHeatEnabled: boolean;
  crtSkinEffectsEnabled: boolean;
  crtTerminalFontSize: number;
  dangerouslySkipAgentPermissionsByDefault: boolean;
  defaultLaunchAgent: string;
  heartbeatInterval: number;
  instanceName: string;
  language: string;
  lastMainWorkspace: string;
  pinnedProjectWorkspaces: string[];
  projectNames: Record<string, string>;
  projectWorkspaces: string[];
  restReminderIntervalSeconds: number | null;
  searchTimeoutMs: number;
  readOnlyShareHours: number;
  stickyTurnPromptEnabled: boolean;
  telemetryEnabled: boolean | null;
  theme: string;
  version: string;
  workspace: string;
  workspaceHistory: string[];
}

export interface Settings extends PublicSettings {
  agentHomeDiscoveryExcludedPaths: Record<string, string[]>;
  ephemeralProjectWorkspaces: string[];
  projectOperations: Record<string, AgentProjectOperation>;
}

export type PublicSettingsSnapshot = PublicSettings & {
  ephemeralProjectWorkspaces?: never;
  mainPageSessionKeys: string[];
  projectOperations?: never;
  taskHistory: JsonRecord[];
};

interface SessionStoreLike {
  ensureRecordForAgent(agent: JsonRecord, patch: JsonRecord): string;
  getMainPageSessionKeys(): string[];
  getRecordForProviderSessionKey(sessionKey: string): JsonRecord | null;
  init(options: { legacyMainPageSessionKeys: unknown }): void;
  listAgentRecords(): JsonRecord[];
  rememberAgent(agent: JsonRecord): string;
  rememberMainPageSessionKey(sessionKey: string, patch: JsonRecord): string[];
  removeMainPageSessionKey(sessionKey: string): boolean;
  removeMainPageSessionKeys(keys: unknown): string[];
  persistAgentAdaptiveTitle(agent: JsonRecord, title: unknown): Promise<string>;
  purgeProviderSessionRecords?(keys: unknown): string[];
  persistAgentStatePatch?(
    agent: JsonRecord,
    patch: JsonRecord,
    options?: { beforeCommit?: () => boolean },
  ): Promise<
    | {
      status: 'committed';
      id: string;
      commit: { metadataGeneration: number; stateGeneration: number };
    }
    | { status: 'fenced' }
    | { status: 'legacy-record' }
    | { status: 'record-missing' }
    | { status: 'owner-mismatch' }
  >;
  isAgentStateCommitCurrent?(
    agent: JsonRecord,
    id: string,
    commit: { metadataGeneration: number; stateGeneration: number },
  ): boolean;
  setMainPageSessionKeys(keys: unknown): string[];
  setProviderSessionDisplayState(sessionKey: string, patch: import('../shared/session-curation.js').SessionDisplayPatch): string;
}

interface RunHistoryStoreLike {
  appendEntry(entry: JsonRecord): void;
  getEntries(): JsonRecord[];
  init(options: { legacyTaskHistory: unknown }): void;
  setEntries(entries: unknown): JsonRecord[];
}

function objectRecord(value: unknown): JsonRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonRecord
    : null;
}

function objectProperty(value: unknown, key: string): unknown {
  return value !== null && typeof value === 'object'
    ? (value as JsonRecord)[key]
    : undefined;
}

function spreadableObject(value: unknown): object {
  return value !== null && typeof value === 'object' ? value : {};
}

function validProjectOperationEntry(
  entry: [string, unknown],
): entry is [string, JsonRecord & Pick<AgentProjectOperation, 'state' | 'type'>] {
  const [id, operation] = entry;
  const record = objectRecord(operation);
  return PROJECT_OPERATION_ID_PATTERN.test(id)
    && record !== null
    && (
      record.type === 'create-worktree'
      || record.type === 'delete-worktree'
      || record.type === 'switch-branch'
    )
    && (
      record.state === 'pending'
      || record.state === 'unknown'
      || record.state === 'succeeded'
      || record.state === 'failed'
      || record.state === 'blocked'
    );
}

function splitCodexModelPreset(preset: unknown): { model: string; effort: string } {
  if (preset === 'config') {
    return { model: 'config', effort: 'config' };
  }
  if (typeof preset !== 'string') {
    return { model: 'config', effort: 'config' };
  }

  const [model, effort] = preset.split(':');
  return {
    model: model || 'config',
    effort: effort || 'config',
  };
}

function joinCodexModelPreset(model: string, effort: string): string {
  if (model === 'config') return 'config';
  return effort ? `${model}:${effort}` : model;
}

const DEFAULT_CODEX_LAUNCH_PROFILE: CodexLaunchProfile = {
  approvalMode: 'approve',
  homeId: 'default',
  model: 'config',
  reasoningEffort: 'config',
  runtimeMode: 'chat',
  serviceTier: 'config',
  modelPreset: 'config',
};

const DEFAULT_CLAUDE_LAUNCH_PROFILE: ClaudeLaunchProfile = {
  permissionMode: 'default',
  homeId: 'default',
  model: 'config',
  effort: 'config',
  runtimeMode: 'chat',
};

const DEFAULT_AGENT_LAUNCH_PROFILES: AgentLaunchProfiles = Object.assign(
  Object.fromEntries(listProviderDescriptors().map(provider => [provider.id, {
    homeId: 'default',
    runtimeMode: provider.supportedRuntimes.includes('acp') ? 'chat' : 'terminal',
  }])) as unknown as AgentLaunchProfiles,
  {
    codex: DEFAULT_CODEX_LAUNCH_PROFILE,
    claude: DEFAULT_CLAUDE_LAUNCH_PROFILE,
  },
);

const AGENT_HOME_LAUNCH_PROFILE_OVERRIDES: Record<string, JsonRecord> = {
  codex: {
    model: 'config',
    reasoningEffort: 'config',
    serviceTier: 'config',
    modelPreset: 'config',
  },
  claude: {
    model: 'config',
    effort: 'config',
  },
};

const DEFAULT_LAUNCH_AGENT_NAMES = new Set(
  getUserLaunchAgents().filter(agent => agent.interactive).map(agent => agent.name),
);

const DEFAULT_AGENT_HOMES: AgentHomes = Object.fromEntries(
  listProviderDescriptors().map((provider, order) => [provider.id, [{
    id: 'default',
    path: `~/${provider.defaultHomeDirectory}`,
    order,
    acpRuntime: { mode: 'managed', executable: '' },
    newAgentDefaults: { model: 'inherit', reasoning: 'inherit', fast: 'inherit' },
  }]]),
);

const LEGACY_DEFAULT_WORKSPACE_FILE_SEARCH_TIMEOUT_MS = 3000;
const DEFAULT_SEARCH_TIMEOUT_MS = 15000;
const MIN_SEARCH_TIMEOUT_MS = 3000;
const MAX_SEARCH_TIMEOUT_MS = 180000;
const DEFAULT_CODE_CONTENT_FONT_SIZE = 14;
const DEFAULT_CRT_CONTENT_FONT_SIZE = 14;
const MIN_CONTENT_FONT_SIZE = 10;
const MAX_CONTENT_FONT_SIZE = 20;
const DEFAULT_CRT_TERMINAL_FONT_SIZE = 15;
const MIN_CRT_TERMINAL_FONT_SIZE = 10;
const MAX_CRT_TERMINAL_FONT_SIZE = 20;
const MAX_INSTANCE_NAME_LENGTH = 80;
const MAX_PROJECT_OPERATIONS = 32;
const PROJECT_OPERATION_ID_PATTERN = /^[A-Za-z0-9._:-]{1,160}$/;

function cloneLaunchProfile<T extends object>(profile: T): T {
  return { ...profile };
}

function cloneAgentHomes(agentHomes: AgentHomes): AgentHomes {
  const cloned: AgentHomes = {};
  Object.entries(agentHomes || {}).forEach(([provider, homes]) => {
    cloned[provider] = Array.isArray(homes)
      ? homes.map(home => ({
          ...home,
          acpRuntime: { ...home.acpRuntime },
          newAgentDefaults: { ...home.newAgentDefaults },
        }))
      : [];
  });
  return cloned;
}

class ConfigManager {
  farmingDir: string;
  settings!: Settings;
  settingsFile: string;
  sessionStore: SessionStoreLike;
  runHistoryStore: RunHistoryStoreLike;
  writeJson: (file: string, value: unknown) => void;

  private readonly discoverHomes: typeof discoverAgentHomes;
  private homeDiscovery: Promise<void> | null = null;
  private projectMembershipGenerations = new Map<string, number>();

  private bumpProjectMembershipGeneration(workspace: string): void {
    if (!workspace) return;
    this.projectMembershipGenerations.set(
      workspace,
      (this.projectMembershipGenerations.get(workspace) || 0) + 1,
    );
  }

  getProjectMembershipGeneration(workspace: unknown): number {
    const expanded = this.expandWorkspacePath(workspace);
    if (!expanded) return 0;
    const resolved = path.resolve(expanded);
    const candidates = [expanded, resolved];
    try {
      const real = fs.realpathSync(resolved);
      if (!candidates.includes(real)) candidates.unshift(real);
    } catch {
      // Fall back to resolved path when directory no longer exists.
    }
    const mounted = this.settings?.projectWorkspaces || [];
    const matched = mounted.find(entry => candidates.includes(entry));
    return this.projectMembershipGenerations.get(matched || candidates[0]) || 0;
  }

  constructor(options: ConfigManagerOptions = {}) {
    this.discoverHomes = options.discoverHomes || discoverAgentHomes;
    this.farmingDir = options.configDir || storageLayout.farmingConfigDir();
    this.settingsFile = storageLayout.settingsFile(this.farmingDir);
    this.sessionStore = new FarmingSessionStore(this.farmingDir, {
      normalizeMainPageSessionKeys: (keys: unknown) => this.normalizeMainPageSessionKeys(keys),
    });
    this.runHistoryStore = new RunHistoryStore(this.farmingDir, {
      normalizeTaskHistory: (entries: unknown) => this.normalizeTaskHistory(entries),
    });
    this.writeJson = typeof options.writeJson === 'function' ? options.writeJson : atomicWriteJson;
  }

  expandWorkspacePath(workspace: unknown): string {
    if (typeof workspace !== 'string') return '';
    const value = workspace.trim();
    if (!value) return '';
    if (value === '~') return os.homedir();
    if (value.startsWith('~/')) return path.join(os.homedir(), value.slice(2));
    return value;
  }

  canonicalAgentHomePath(homePath: unknown): string {
    const expanded = this.expandWorkspacePath(homePath);
    if (!expanded) return '';
    const resolved = path.resolve(expanded);
    let canonical = resolved;
    try {
      canonical = fs.realpathSync.native(resolved);
    } catch {
      // A Home may be configured before its provider creates the directory.
    }
    return process.platform === 'win32' ? canonical.toLowerCase() : canonical;
  }

  agentHomeBindings(records: PersistedAgentPrivateMetadata[] = this.listAgentSessionRecords()): AgentHomeBinding[] {
    const bindings = new Map<string, AgentHomeBinding>();
    const canonicalByRawPath = new Map<string, string>();
    const canonicalPath = (rawPath: string): string => {
      let cached = canonicalByRawPath.get(rawPath);
      if (cached === undefined) {
        cached = this.canonicalAgentHomePath(rawPath);
        canonicalByRawPath.set(rawPath, cached);
      }
      return cached;
    };
    for (const record of records) {
      const provider = String(record.provider || '').trim().toLowerCase();
      const providerHomeId = String(record.providerHomeId || 'default').trim() || 'default';
      const providerHomePath = this.expandWorkspacePath(record.providerHomePath);
      if (!provider || !providerHomePath) continue;
      const key = `${provider}\0${providerHomeId}`;
      const existing = bindings.get(key);
      if (
        existing
        && existing.providerHomePath !== providerHomePath
        && canonicalPath(existing.providerHomePath) !== canonicalPath(providerHomePath)
      ) {
        const error = new Error(
          `${provider} Agent Home "${providerHomeId}" has persisted sessions in more than one path`,
        ) as Error & { code?: string; status?: number };
        error.code = 'AGENT_HOME_BINDING_CONFLICT';
        error.status = 409;
        throw error;
      }
      bindings.set(key, { provider, providerHomeId, providerHomePath });
    }
    return [...bindings.values()];
  }

  assertAgentHomeBindings(nextHomes: AgentHomes): void {
    for (const binding of this.agentHomeBindings()) {
      const configured = (nextHomes[binding.provider] || [])
        .find(home => home.id === binding.providerHomeId);
      if (
        configured
        && this.canonicalAgentHomePath(configured.path) !== this.canonicalAgentHomePath(binding.providerHomePath)
      ) {
        const error = new Error(
          `${binding.provider} Agent Home "${binding.providerHomeId}" already owns persisted Agent sessions at ${binding.providerHomePath}`,
        ) as Error & { code?: string; status?: number };
        error.code = 'AGENT_HOME_REFERENCED';
        error.status = 409;
        throw error;
      }
    }
  }

  isTemporaryWorkspace(workspace: unknown): boolean {
    const expanded = this.expandWorkspacePath(workspace);
    if (!expanded) return false;
    const resolved = path.resolve(expanded);
    const caseInsensitive = process.platform === 'win32';
    const normalizeForCompare = (value: string): string => (
      caseInsensitive ? value.toLowerCase() : value
    );
    const matchesRoot = (candidate: string, root: string): boolean => {
      const normalized = path.resolve(root);
      if (!normalized || normalized === path.parse(normalized).root) return false;
      const cand = normalizeForCompare(candidate);
      const base = normalizeForCompare(normalized);
      return cand === base || cand.startsWith(`${base}${path.sep}`);
    };
    const staticRoots = process.platform === 'win32'
      ? []
      : [
          '/tmp',
          '/private/tmp',
          '/var/tmp',
          '/private/var/tmp',
          '/var/folders',
          '/private/var/folders',
        ];
    if (staticRoots.some(root => matchesRoot(resolved, root))) return true;
    const dynamicRoots = new Set<string>();
    const platformTempCandidates = process.platform === 'win32'
      ? [os.tmpdir()]
      : [os.tmpdir(), '/tmp'];
    for (const candidateRoot of platformTempCandidates) {
      if (!candidateRoot) continue;
      const resolvedRoot = path.resolve(candidateRoot);
      dynamicRoots.add(resolvedRoot);
      try {
        dynamicRoots.add(fs.realpathSync(resolvedRoot));
      } catch {
        // Ignore unavailable platform temp roots.
      }
    }
    for (const root of dynamicRoots) {
      if (matchesRoot(resolved, root)) return true;
    }
    return false;
  }

  isUsableWorkspace(workspace: unknown): boolean {
    const expanded = this.expandWorkspacePath(workspace);
    if (!expanded || this.isTemporaryWorkspace(expanded)) return false;

    try {
      return fs.statSync(expanded).isDirectory();
    } catch {
      return false;
    }
  }

  isInternalWorkspace(workspace: unknown): boolean {
    const expanded = this.expandWorkspacePath(workspace);
    if (!expanded) return false;

    const resolvedWorkspace = path.resolve(expanded);
    const resolvedFarmingDir = path.resolve(this.farmingDir);
    return resolvedWorkspace === resolvedFarmingDir || path.basename(resolvedWorkspace) === '.farming';
  }

  normalizeMainWorkspace(workspace: unknown, fallback: unknown = this.farmingDir): string {
    const expanded = this.expandWorkspacePath(workspace);
    if (this.isUsableWorkspace(expanded)) {
      return expanded;
    }

    const expandedFallback = this.expandWorkspacePath(fallback);
    if (this.isUsableWorkspace(expandedFallback)) {
      return expandedFallback;
    }

    return this.farmingDir;
  }

  normalizeInstanceName(value: unknown): string {
    if (typeof value !== 'string') return '';
    return value
      .replace(/[\x00-\x1f\x7f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_INSTANCE_NAME_LENGTH);
  }

  getInstanceName(): string {
    return this.settings?.instanceName || this.normalizeInstanceName(os.hostname()) || 'Farming';
  }

  normalizeWorkspaceHistory(history: unknown): string[] {
    const entries = Array.isArray(history) ? history : [];
    const result: string[] = [];
    const seen = new Set<string>();

    for (const entry of entries) {
      const expanded = this.expandWorkspacePath(entry);
      if (!this.isUsableWorkspace(expanded) || this.isInternalWorkspace(expanded) || seen.has(expanded)) continue;
      seen.add(expanded);
      result.push(expanded);
    }

    return result.slice(0, 5);
  }

  rememberWorkspace(workspace: unknown): string[] {
    const expanded = this.expandWorkspacePath(workspace);
    if (!this.isUsableWorkspace(expanded) || this.isInternalWorkspace(expanded)) {
      throw new TypeError('Recent workspace must be an existing non-Farming directory');
    }
    const current = this.normalizeWorkspaceHistory(this.settings.workspaceHistory);
    const next = this.normalizeWorkspaceHistory([
      expanded,
      ...current.filter(entry => entry !== expanded),
    ]);
    if (next.length === current.length && next.every((entry, index) => entry === current[index])) {
      return current;
    }
    this.updateSettings({ workspaceHistory: next });
    return [...this.settings.workspaceHistory];
  }

  normalizeProjectWorkspaces(projects: unknown): string[] {
    const entries = Array.isArray(projects) ? projects : [];
    const result: string[] = [];
    const seen = new Set<string>();

    for (const entry of entries) {
      const expanded = this.expandWorkspacePath(entry);
      if (!expanded) continue;
      const resolved = path.resolve(expanded);
      if (this.isInternalWorkspace(resolved)) continue;
      let canonical = resolved;
      try {
        canonical = fs.realpathSync(resolved);
      } catch {
        // Project membership is durable. A temporarily unavailable path remains
        // until the user explicitly removes it.
      }
      if (this.isInternalWorkspace(canonical)) continue;
      if (seen.has(canonical)) continue;
      seen.add(canonical);
      result.push(canonical);
    }

    return result.slice(0, 200);
  }

  normalizeMainPageSessionKeys(keys: unknown): string[] {
    const entries = Array.isArray(keys) ? keys : [];
    const result: string[] = [];
    const seen = new Set<string>();

    for (const entry of entries) {
      if (typeof entry !== 'string') continue;
      const identity = decodeProviderSessionKey(entry.trim());
      if (!identity) continue;
      if (identity.sessionId.startsWith('-')) continue;
      if (isTemporaryProviderSessionId(identity.sessionId)) continue;
      const canonicalKey = providerSessionKeyFromIdentity(identity);
      if (seen.has(canonicalKey)) continue;
      seen.add(canonicalKey);
      result.push(canonicalKey);
    }

    return result.slice(0, MAX_MAIN_PAGE_SESSION_KEYS);
  }

  normalizeTaskHistory(history: unknown): JsonRecord[] {
    const entries = Array.isArray(history) ? history : [];
    const normalized: Array<JsonRecord & { archivedAt: number }> = [];
    for (const entry of entries) {
      const record = objectRecord(entry);
      if (!record) continue;
      if (typeof record.id !== 'string' || !record.id) continue;
      if (typeof record.agentId !== 'string' || !record.agentId) continue;
      if (typeof record.reason !== 'string' || !record.reason) continue;
      if (typeof record.archivedAt !== 'number' || !Number.isFinite(record.archivedAt)) continue;
      if (!isSupportedHistoryAgent(record.command)) continue;
      normalized.push({
        id: record.id,
        agentId: record.agentId,
        command: typeof record.command === 'string' ? record.command : '',
        cwd: typeof record.cwd === 'string' ? record.cwd : '',
        projectWorkspace: canonicalWorkspacePath(record.projectWorkspace || record.cwd),
        title: typeof record.title === 'string' ? record.title : '',
        customTitle: typeof record.customTitle === 'string' ? record.customTitle.trim().slice(0, 80) : '',
        task: typeof record.task === 'string' ? record.task : '',
        workflowTemplate: typeof record.workflowTemplate === 'string' ? record.workflowTemplate : '',
        source: typeof record.source === 'string' ? record.source : 'ui',
        reason: record.reason,
        status: typeof record.status === 'string' ? record.status : 'stopped',
        startedAt: typeof record.startedAt === 'number' ? record.startedAt : null,
        lastActivity: typeof record.lastActivity === 'number' ? record.lastActivity : null,
        archivedAt: record.archivedAt,
      });
    }
    return normalized
      .sort((a, b) => b.archivedAt - a.archivedAt)
      .slice(0, 200);
  }
  
  buildDefaultSettings(): Settings {
    return {
      workspace: this.farmingDir,
      lastMainWorkspace: this.farmingDir,
      workspaceHistory: [],
      projectWorkspaces: [],
      pinnedProjectWorkspaces: [],
      ephemeralProjectWorkspaces: [],
      projectNames: {},
      projectOperations: {},
      instanceName: '',
      theme: 'terminal',
      appearance: 'system',
      language: this.normalizeLanguage(undefined),
      restReminderIntervalSeconds: null,
      heartbeatInterval: 1000,
      dangerouslySkipAgentPermissionsByDefault: false,
      ...defaultBrowserComputerSettings,
      browserExecutablePath: process.env.FARMING_BROWSER_EXECUTABLE || '',
      languageServerEnabled: true,
      codeContentFontSize: DEFAULT_CODE_CONTENT_FONT_SIZE,
      composerFollowUpBehavior: 'queue',
      stickyTurnPromptEnabled: true,
      telemetryEnabled: null,
      crtContentFontSize: DEFAULT_CRT_CONTENT_FONT_SIZE,
      crtSkinEffectsEnabled: true,
      crtDynamicHeatEnabled: false,
      crtTerminalFontSize: DEFAULT_CRT_TERMINAL_FONT_SIZE,
      defaultLaunchAgent: 'codex',
      agentLaunchProfiles: {
        codex: cloneLaunchProfile(DEFAULT_CODEX_LAUNCH_PROFILE),
        claude: cloneLaunchProfile(DEFAULT_CLAUDE_LAUNCH_PROFILE),
      },
      agentHomes: cloneAgentHomes(DEFAULT_AGENT_HOMES),
      agentHomeDiscoveryExcludedPaths: {},
      searchTimeoutMs: DEFAULT_SEARCH_TIMEOUT_MS,
      readOnlyShareHours: 24,
      codexApprovalMode: 'approve',
      codexModel: 'config',
      codexReasoningEffort: 'config',
      codexServiceTier: 'config',
      codexModelPreset: 'config',
      version: '2'
    };
  }

  normalizePersistedSettings(
    settings: Settings,
    rawSettings: JsonRecord,
    previousMainWorkspace: string,
    options: { normalizeProjectMembership?: boolean } = {},
  ): void {
    settings.workspace = this.farmingDir;
    settings.lastMainWorkspace = this.normalizeMainWorkspace(settings.lastMainWorkspace, previousMainWorkspace);
    settings.workspaceHistory = this.normalizeWorkspaceHistory(settings.workspaceHistory);
    const shouldNormalizeProjects = options.normalizeProjectMembership !== false;
    if (shouldNormalizeProjects) {
      const rawMounted = Array.isArray(settings.projectWorkspaces) ? settings.projectWorkspaces : [];
      const rawEphemeral = Array.isArray(settings.ephemeralProjectWorkspaces) ? settings.ephemeralProjectWorkspaces : [];
      const rawEphemeralKeys = new Set(
        rawEphemeral
          .map(entry => this.expandWorkspacePath(entry))
          .filter(Boolean)
          .flatMap(expanded => [expanded, path.resolve(expanded)]),
      );
      const permanentEntries = rawMounted.filter(entry => {
        const expanded = this.expandWorkspacePath(entry);
        if (!expanded) return false;
        const resolved = path.resolve(expanded);
        return !rawEphemeralKeys.has(expanded) && !rawEphemeralKeys.has(resolved);
      });
      const permanentCanonicals = new Set(this.normalizeProjectWorkspaces(permanentEntries));
      settings.projectWorkspaces = this.normalizeProjectWorkspaces(settings.projectWorkspaces);
      settings.pinnedProjectWorkspaces = this.normalizeProjectWorkspaces(settings.pinnedProjectWorkspaces);
      const mountedSet = new Set(settings.projectWorkspaces);
      const pinnedSet = new Set(settings.pinnedProjectWorkspaces);
      settings.ephemeralProjectWorkspaces = this.normalizeProjectWorkspaces(settings.ephemeralProjectWorkspaces)
        .filter(entry => mountedSet.has(entry) && !pinnedSet.has(entry) && !permanentCanonicals.has(entry));
    } else {
      const nextProjects = [
        ...new Set((settings.projectWorkspaces || []).filter((entry): entry is string => typeof entry === 'string' && Boolean(entry.trim()))),
      ].slice(0, 200);
      const mountedSet = new Set(nextProjects);
      const nextPinned = [
        ...new Set((settings.pinnedProjectWorkspaces || []).filter((entry): entry is string => typeof entry === 'string' && mountedSet.has(entry))),
      ];
      const pinnedSet = new Set(nextPinned);
      settings.projectWorkspaces = nextProjects;
      settings.pinnedProjectWorkspaces = nextPinned;
      settings.ephemeralProjectWorkspaces = [
        ...new Set((settings.ephemeralProjectWorkspaces || []).filter((entry): entry is string => (
          typeof entry === 'string' && mountedSet.has(entry) && !pinnedSet.has(entry)
        ))),
      ];
    }
    settings.projectNames = this.normalizeProjectNames(settings.projectNames);
    settings.projectOperations = this.normalizeProjectOperations(settings.projectOperations);
    settings.instanceName = this.normalizeInstanceName(settings.instanceName);
    settings.agentHomeDiscoveryExcludedPaths = Object.fromEntries(
      Object.entries(objectRecord(settings.agentHomeDiscoveryExcludedPaths) || {})
        .filter(([provider]) => Object.hasOwn(DEFAULT_AGENT_HOMES, provider))
        .map(([provider, paths]) => [provider, Array.isArray(paths)
          ? [...new Set(paths.filter((value): value is string => typeof value === 'string' && Boolean(value.trim())))]
          : []]),
    );
    settings.agentHomes = this.normalizeAgentHomes(settings.agentHomes);
    this.assertAgentHomeBindings(settings.agentHomes);
    settings.readOnlyShareHours = normalizeReadOnlyShareHours(settings.readOnlyShareHours);
    settings.searchTimeoutMs = this.normalizeSearchTimeoutMs(settings.searchTimeoutMs);
    settings.appearance = this.normalizeAppearance(settings.appearance);
    settings.language = this.normalizeLanguage(settings.language);
    settings.restReminderIntervalSeconds = this.normalizeRestReminderIntervalSeconds(
      settings.restReminderIntervalSeconds,
    );
    Object.assign(settings, normalizeBrowserComputerSettings(settings));
    settings.languageServerEnabled = settings.languageServerEnabled !== false;
    settings.telemetryEnabled = typeof settings.telemetryEnabled === 'boolean'
      ? settings.telemetryEnabled
      : null;
    settings.codeContentFontSize = this.normalizeContentFontSize(
      settings.codeContentFontSize,
      DEFAULT_CODE_CONTENT_FONT_SIZE,
    );
    settings.composerFollowUpBehavior = this.normalizeComposerFollowUpBehavior(
      settings.composerFollowUpBehavior,
    );
    settings.stickyTurnPromptEnabled = settings.stickyTurnPromptEnabled !== false;
    const crtContentFontSize = Object.prototype.hasOwnProperty.call(rawSettings, 'crtContentFontSize')
      ? rawSettings.crtContentFontSize
      : Object.prototype.hasOwnProperty.call(rawSettings, 'crtTerminalFontSize')
        ? Number(rawSettings.crtTerminalFontSize) - 1
        : settings.crtContentFontSize;
    settings.crtContentFontSize = this.normalizeContentFontSize(
      crtContentFontSize,
      DEFAULT_CRT_CONTENT_FONT_SIZE,
    );
    settings.crtSkinEffectsEnabled = settings.crtSkinEffectsEnabled !== false;
    settings.crtDynamicHeatEnabled = settings.crtDynamicHeatEnabled === true;
    settings.crtTerminalFontSize = this.crtTerminalFontSizeFromContent(settings.crtContentFontSize);
    delete settings.updateUrl;
    delete settings.codexRuntimeMode;
    delete settings.mainPageSessionKeys;
    delete settings.taskHistory;
    this.normalizeAgentLaunchSettings(rawSettings, settings);
    this.pruneUnknownSettings(settings);
  }

  init(): void {
    if (!fs.existsSync(this.farmingDir)) {
      fs.mkdirSync(this.farmingDir, { recursive: true });
      console.log('Created farming directory:', this.farmingDir);
    }

    if (!fs.existsSync(this.settingsFile)) {
      this.writeSettingsFile(this.buildDefaultSettings());
      console.log('Created default settings:', this.settingsFile);
    }

    const rawSettings = JSON.parse(fs.readFileSync(this.settingsFile, 'utf8')) as JsonRecord;
    this.settings = {
      ...this.buildDefaultSettings(),
      ...rawSettings
    };
    if (rawSettings.searchTimeoutMs === undefined && rawSettings.workspaceFileSearchTimeoutMs !== undefined) {
      const legacyTimeoutMs = Number(rawSettings.workspaceFileSearchTimeoutMs);
      this.settings.searchTimeoutMs = legacyTimeoutMs === LEGACY_DEFAULT_WORKSPACE_FILE_SEARCH_TIMEOUT_MS
        ? DEFAULT_SEARCH_TIMEOUT_MS
        : legacyTimeoutMs;
    }
    delete this.settings.workspaceFileSearchTimeoutMs;
    if (
      this.settings.dangerouslySkipAgentPermissionsByDefault === undefined
      && this.settings.skipPermissionCheckByDefault !== undefined
    ) {
      this.settings.dangerouslySkipAgentPermissionsByDefault = this.settings.skipPermissionCheckByDefault === true;
    }
    delete this.settings.skipPermissionCheckByDefault;
    const launchRawSettings = { ...rawSettings };
    if (rawSettings.codexApprovalMode === undefined && this.settings.dangerouslySkipAgentPermissionsByDefault === true) {
      this.settings.codexApprovalMode = 'full';
      launchRawSettings.codexApprovalMode = 'full';
    }
    const legacyMainPageSessionKeys = this.normalizeMainPageSessionKeys(this.settings.mainPageSessionKeys);
    this.sessionStore.init({ legacyMainPageSessionKeys });
    const legacyTaskHistory = this.normalizeTaskHistory(this.settings.taskHistory);
    this.runHistoryStore.init({ legacyTaskHistory });
    this.normalizePersistedSettings(this.settings, launchRawSettings, this.farmingDir);
    ensureMainAgentSkillFiles(this.farmingDir);
    ensureFarmingAgentBootstrapFile(this.farmingDir);
    this.writeSettingsFile();
  }

  pruneUnknownSettings(settings: Settings = this.settings): void {
    const persistedSettingKeys = new Set(Object.keys(this.buildDefaultSettings()));
    for (const key of Object.keys(settings || {})) {
      if (!persistedSettingKeys.has(key)) {
        delete settings[key];
      }
    }
  }

  normalizeDefaultLaunchAgent(agentName: unknown): string {
    return typeof agentName === 'string' && DEFAULT_LAUNCH_AGENT_NAMES.has(agentName) ? agentName : 'codex';
  }

  normalizeSearchTimeoutMs(value: unknown): number {
    const timeoutMs = Number(value);
    if (!Number.isFinite(timeoutMs)) return DEFAULT_SEARCH_TIMEOUT_MS;
    return Math.min(
      MAX_SEARCH_TIMEOUT_MS,
      Math.max(MIN_SEARCH_TIMEOUT_MS, Math.round(timeoutMs))
    );
  }

  normalizeContentFontSize(value: unknown, fallback: number): number {
    const fontSize = Number(value);
    if (!Number.isFinite(fontSize)) return fallback;
    return Math.min(MAX_CONTENT_FONT_SIZE, Math.max(MIN_CONTENT_FONT_SIZE, Math.round(fontSize)));
  }

  normalizeComposerFollowUpBehavior(value: unknown): 'queue' | 'steer' {
    return value === 'steer' ? 'steer' : 'queue';
  }

  crtTerminalFontSizeFromContent(value: unknown): number {
    return this.normalizeCrtTerminalFontSize(
      this.normalizeContentFontSize(value, DEFAULT_CRT_CONTENT_FONT_SIZE) + 1,
    );
  }

  normalizeRestReminderIntervalSeconds(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    const seconds = Number(value);
    if (!Number.isInteger(seconds)) return null;
    if (seconds === 0 || seconds === 5) return seconds;
    return seconds >= 60 && seconds <= 240 * 60 && seconds % 60 === 0
      ? seconds
      : null;
  }

  normalizeCrtTerminalFontSize(value: unknown): number {
    const fontSize = Number(value);
    if (!Number.isFinite(fontSize)) return DEFAULT_CRT_TERMINAL_FONT_SIZE;
    return Math.min(
      MAX_CRT_TERMINAL_FONT_SIZE,
      Math.max(MIN_CRT_TERMINAL_FONT_SIZE, Math.round(fontSize))
    );
  }

  normalizeAgentHomes(agentHomes: unknown): AgentHomes {
    const source = objectRecord(agentHomes) || {};
    const normalized: AgentHomes = {};

    Object.entries(source).forEach(([rawProvider, rawHomes]) => {
      const provider = String(rawProvider || '').trim().toLowerCase();
      if (!/^[a-z0-9._-]+$/.test(provider)) return;
      if (!Object.prototype.hasOwnProperty.call(DEFAULT_AGENT_HOMES, provider)) return;
      if (!Array.isArray(rawHomes)) return;

      const seenIds = new Set<string>();
      const seenPaths = new Map<string, string>();
      const homes: AgentHome[] = [];
      rawHomes.forEach((rawHome, homeIndex) => {
        const record = objectRecord(rawHome);
        if (!record) return;
        const id = String(record.id || '').trim();
        const homePath = String(record.path || '').trim();
        if (!id || !homePath) return;
        if (!/^[A-Za-z0-9._-]+$/.test(id)) return;
        const idKey = id.toLowerCase();
        if (seenIds.has(idKey)) {
          const error = new Error(`${provider} contains more than one Agent Home named "${id}"`) as Error & { code?: string; status?: number };
          error.code = 'AGENT_HOME_DUPLICATE_ID';
          error.status = 409;
          throw error;
        }
        seenIds.add(idKey);
        const canonicalPath = this.canonicalAgentHomePath(homePath);
        const existingPathHomeId = seenPaths.get(canonicalPath);
        if (existingPathHomeId) {
          const error = new Error(
            `${provider} Agent Homes "${existingPathHomeId}" and "${id}" use the same Home path`,
          ) as Error & { code?: string; status?: number };
          error.code = 'AGENT_HOME_DUPLICATE_PATH';
          error.status = 409;
          throw error;
        }
        seenPaths.set(canonicalPath, id);
        const rawDefaults = objectRecord(record.newAgentDefaults) || {};
        const proxy = typeof record.modelProxyUrl === 'string'
          ? record.modelProxyUrl.trim() : record.modelProxyUrl;
        let modelProxyUrl: string | undefined;
        if (proxy != null && proxy !== '') {
          if (!getProviderAdapter(provider)?.modelProxyEnvKey || !validModelProxyUrl(proxy)) {
            throw new Error('Invalid model proxy for this Agent Home. Use an HTTP(S) address without credentials or a path.');
          }
          modelProxyUrl = proxy;
        }
        const model = String(rawDefaults.model || 'inherit').trim();
        const reasoning = String(rawDefaults.reasoning || 'inherit').trim();
        const fast = String(rawDefaults.fast || 'inherit').trim();
        const providerRank = Object.keys(DEFAULT_AGENT_HOMES).indexOf(provider);
        const requestedOrder = Number(record.order);
        homes.push({
          id,
          path: homePath,
          ...(modelProxyUrl ? { modelProxyUrl } : {}),
          ...(record.allowAcpTelemetry === true && getProviderAdapter(provider)?.acp.supportsTelemetryOptOut
            ? { allowAcpTelemetry: true } : {}),
          order: Number.isFinite(requestedOrder) && requestedOrder >= 0
            ? requestedOrder
            : (providerRank * 1000) + homeIndex,
          acpRuntime: { mode: 'managed', executable: '' },
          newAgentDefaults: {
            model: model && model.length <= 200 && !/[\r\n\0]/.test(model) ? model : 'inherit',
            reasoning: /^[A-Za-z0-9._-]{1,80}$/.test(reasoning) ? reasoning : 'inherit',
            fast: fast === 'on' || fast === 'off' || fast === 'ultrafast' ? fast : 'inherit',
          },
        });
      });
      if (homes.length > 0) normalized[provider] = homes;
    });

    for (const [provider, homes] of Object.entries(DEFAULT_AGENT_HOMES)) {
      const defaultHome = homes[0];
      const providerHomes = normalized[provider] || [];
      if (!providerHomes.some(home => String(home.id || '').toLowerCase() === 'default')) {
        normalized[provider] = [{
          ...defaultHome,
          acpRuntime: { ...defaultHome.acpRuntime },
          newAgentDefaults: { ...defaultHome.newAgentDefaults },
        }, ...providerHomes];
      }
    }

    for (const [provider, homes] of Object.entries(normalized)) {
      const ownersByPath = new Map<string, string>();
      for (const home of homes) {
        const canonicalPath = this.canonicalAgentHomePath(home.path);
        const existingHomeId = ownersByPath.get(canonicalPath);
        if (existingHomeId && existingHomeId !== home.id) {
          const error = new Error(
            `${provider} Agent Homes "${existingHomeId}" and "${home.id}" use the same Home path`,
          ) as Error & { code?: string; status?: number };
          error.code = 'AGENT_HOME_DUPLICATE_PATH';
          error.status = 409;
          throw error;
        }
        ownersByPath.set(canonicalPath, home.id);
      }
    }

    return Object.fromEntries(Object.keys(DEFAULT_AGENT_HOMES).map(provider => [provider, normalized[provider]]));
  }

  normalizeProjectNames(projectNames: unknown): Record<string, string> {
    const source = objectRecord(projectNames);
    if (!source) return {};
    const normalized: Record<string, string> = {};
    Object.entries(source).forEach(([workspace, name]) => {
      const key = this.expandWorkspacePath(String(workspace || '').trim());
      const value = String(name || '').trim().slice(0, 80);
      if (!key || !value) return;
      normalized[key] = value;
    });
    return normalized;
  }

  normalizeProjectOperations(projectOperations: unknown): Record<string, AgentProjectOperation> {
    const source = objectRecord(projectOperations);
    if (!source) return {};
    const entries: Array<[string, AgentProjectOperation]> = Object.entries(source)
      .filter(validProjectOperationEntry)
      .sort((left, right) => (Number(right[1].updatedAt) || 0) - (Number(left[1].updatedAt) || 0))
      .map(([id, operation]) => {
        const normalizedOperation: AgentProjectOperation = {
          id,
          type: operation.type,
          state: operation.state,
          ...(operation.phase === 'checkout' || operation.phase === 'register'
            ? { phase: operation.phase } : {}),
          signature: typeof operation.signature === 'string' ? operation.signature.slice(0, 128) : '',
          request: objectRecord(operation.request)
            ? objectRecord(JSON.parse(JSON.stringify(operation.request))) || {}
            : {},
          result: objectRecord(operation.result)
            ? objectRecord(JSON.parse(JSON.stringify(operation.result)))
            : null,
          error: typeof operation.error === 'string' ? operation.error.slice(0, 2000) : '',
          startedAt: Number(operation.startedAt) || 0,
          updatedAt: Number(operation.updatedAt) || 0,
          finishedAt: Number(operation.finishedAt) || null,
        };
        return [id, normalizedOperation];
      });
    const unresolved = entries.filter(([, operation]) => (
      ['pending', 'unknown', 'blocked'].includes(operation.state)
    ));
    const terminal = entries.filter(([, operation]) => (
      !['pending', 'unknown', 'blocked'].includes(operation.state)
    ));
    return Object.fromEntries([
      ...unresolved,
      ...terminal.slice(0, Math.max(0, MAX_PROJECT_OPERATIONS - unresolved.length)),
    ]);
  }

  setProjectName(workspace: unknown, name: unknown): { workspace: string; name: string } {
    const normalized = this.normalizeProjectNames({ [String(workspace)]: name });
    const entry = Object.entries(normalized)[0];
    if (!entry) throw new Error('Project workspace and name are required');
    const [normalizedWorkspace, normalizedName] = entry;
    const resolved = path.resolve(normalizedWorkspace);
    const aliasSet = new Set<string>([normalizedWorkspace, resolved]);
    try {
      aliasSet.add(fs.realpathSync(resolved));
    } catch {
      // Keep resolved identity when target is unavailable.
    }
    const mountedMatch = (this.settings.projectWorkspaces || []).find(candidate => aliasSet.has(candidate));
    if (mountedMatch) aliasSet.add(mountedMatch);
    const nextSettings = {
      ...this.settings,
      ephemeralProjectWorkspaces: (this.settings.ephemeralProjectWorkspaces || [])
        .filter(candidate => !aliasSet.has(candidate)),
      projectNames: {
        ...this.settings.projectNames,
        [normalizedWorkspace]: normalizedName,
      },
    };
    this.writeSettingsFile(nextSettings);
    this.settings = nextSettings;
    this.bumpProjectMembershipGeneration(mountedMatch || normalizedWorkspace);
    return {
      workspace: normalizedWorkspace,
      name: normalizedName,
    };
  }

  normalizeAppearance(appearance: unknown): string {
    return typeof appearance === 'string' && ['system', 'light', 'dark', 'paper'].includes(appearance)
      ? appearance
      : 'system';
  }

  normalizeLanguage(language: unknown): string {
    if (language === 'en' || language === 'zh') return language;
    // Config owns the default shared by its clients.
    // Token-specific locale overrides do not change the interface preference.
    return CHINESE_TIME_ZONES.has(Intl.DateTimeFormat().resolvedOptions().timeZone) ? 'zh' : 'en';
  }

  normalizeClaudePermissionMode(mode: unknown): string {
    return typeof mode === 'string'
      && ['acceptEdits', 'auto', 'bypassPermissions', 'default', 'dontAsk', 'plan'].includes(mode)
      ? mode
      : 'default';
  }

  normalizeClaudeModel(model: unknown): string {
    if (model === 'config') return model;
    return normalizeClaudeModelValue(model) || 'config';
  }

  normalizeClaudeEffort(effort: unknown): string {
    if (effort === 'config') return effort;
    if (typeof effort === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(effort)) return effort;
    return 'config';
  }

  normalizeCodexApprovalMode(mode: unknown): string {
    return typeof mode === 'string' && ['ask', 'approve', 'full', 'custom'].includes(mode) ? mode : 'approve';
  }

  normalizeCodexModelPreset(preset: unknown): string {
    if (preset === 'config') return preset;
    if (typeof preset !== 'string') return 'config';
    if (/^[A-Za-z0-9._-]+(?::[A-Za-z0-9._-]+)?$/.test(preset)) return preset;
    return 'config';
  }

  normalizeCodexModelId(model: unknown): string {
    if (model === 'config') return model;
    if (typeof model !== 'string') return 'config';
    if (/^[A-Za-z0-9._-]+$/.test(model)) return model;
    return 'config';
  }

  normalizeCodexReasoningEffort(effort: unknown): string {
    if (effort === 'config') return effort;
    if (typeof effort !== 'string') return 'config';
    if (/^[A-Za-z0-9._-]+$/.test(effort)) return effort;
    return 'config';
  }

  normalizeCodexServiceTier(tier: unknown): string {
    if (typeof tier !== 'string') return 'config';
    if (/^[A-Za-z0-9._-]+$/.test(tier)) return tier;
    return 'config';
  }

  normalizeCodexModelSettings(rawSettings: JsonRecord = {}): void {
    const codexProfile = this.normalizeCodexLaunchProfile({
      approvalMode: this.settings.codexApprovalMode,
      model: this.settings.codexModel,
      reasoningEffort: this.settings.codexReasoningEffort,
      serviceTier: this.settings.codexServiceTier,
      modelPreset: this.settings.codexModelPreset,
    }, {
      approvalMode: rawSettings.codexApprovalMode,
      model: rawSettings.codexModel,
      reasoningEffort: rawSettings.codexReasoningEffort,
      serviceTier: rawSettings.codexServiceTier,
      modelPreset: rawSettings.codexModelPreset,
    });
    this.applyCodexProfileToLegacySettings(codexProfile);
  }

  normalizeCodexLaunchProfile(
    profile: unknown = {},
    changed: JsonRecord = {},
    settings: Settings = this.settings,
  ): CodexLaunchProfile {
    const next = {
      ...DEFAULT_CODEX_LAUNCH_PROFILE,
      ...spreadableObject(profile),
    };
    next.approvalMode = this.normalizeCodexApprovalMode(next.approvalMode);

    const hasDirectModelChange = changed.model !== undefined || changed.reasoningEffort !== undefined;
    const hasPresetChange = changed.modelPreset !== undefined;
    const normalizedPreset = this.normalizeCodexModelPreset(next.modelPreset);
    if (hasPresetChange && !hasDirectModelChange) {
      const fromPreset = splitCodexModelPreset(normalizedPreset);
      next.model = fromPreset.model;
      next.reasoningEffort = fromPreset.effort;
    } else {
      next.model = this.normalizeCodexModelId(next.model);
      next.reasoningEffort = this.normalizeCodexReasoningEffort(next.reasoningEffort);
    }
    next.serviceTier = this.normalizeCodexServiceTier(next.serviceTier);
    next.modelPreset = joinCodexModelPreset(
      next.model,
      next.reasoningEffort === 'config' ? '' : next.reasoningEffort
    );
    Object.assign(next, this.normalizeAgentLaunchDefaults('codex', next, settings));
    return next as CodexLaunchProfile;
  }

  normalizeClaudeLaunchProfile(
    profile: unknown = {},
    settings: Settings = this.settings,
  ): ClaudeLaunchProfile {
    const next = {
      ...DEFAULT_CLAUDE_LAUNCH_PROFILE,
      ...spreadableObject(profile),
    };
    const defaults = this.normalizeAgentLaunchDefaults('claude', next, settings);
    return {
      permissionMode: this.normalizeClaudePermissionMode(next.permissionMode),
      homeId: defaults.homeId,
      model: this.normalizeClaudeModel(next.model),
      effort: this.normalizeClaudeEffort(next.effort),
      runtimeMode: defaults.runtimeMode,
    };
  }

  normalizeAgentLaunchDefaults(
    provider: unknown,
    profile: unknown = {},
    settings: Settings = this.settings,
  ): AgentLaunchDefaults {
    const providerId = String(provider || '').trim().toLowerCase();
    const next = spreadableObject(profile) as JsonRecord;
    const requestedHomeId = String(next.homeId || 'default').trim() || 'default';
    const homes = settings?.agentHomes?.[providerId] || [];
    const homeId = homes.some(home => home.id === requestedHomeId)
      ? requestedHomeId
      : 'default';
    const descriptor = listProviderDescriptors().find(item => item.id === providerId);
    const supportsTerminal = descriptor ? descriptor.supportedRuntimes.includes('terminal') : true;
    const runtimeMode = descriptor?.supportedRuntimes.includes('acp')
      && (!supportsTerminal || next.runtimeMode !== 'terminal')
      ? 'chat'
      : 'terminal';
    return { homeId, runtimeMode };
  }

  getChangedAgentLaunchProfiles(rawSettings: JsonRecord = {}): Record<string, JsonRecord> {
    const changedProfiles: Record<string, JsonRecord> = {};
    if (rawSettings.agentLaunchProfiles && typeof rawSettings.agentLaunchProfiles === 'object') {
      for (const [agentName, profile] of Object.entries(rawSettings.agentLaunchProfiles)) {
        if (!Object.prototype.hasOwnProperty.call(DEFAULT_AGENT_LAUNCH_PROFILES, agentName)) continue;
        if (profile && typeof profile === 'object') changedProfiles[agentName] = profile as JsonRecord;
      }
    }

    const codexChanged: JsonRecord = {};
    if (rawSettings.codexApprovalMode !== undefined) codexChanged.approvalMode = rawSettings.codexApprovalMode;
    if (rawSettings.codexModel !== undefined) codexChanged.model = rawSettings.codexModel;
    if (rawSettings.codexReasoningEffort !== undefined) codexChanged.reasoningEffort = rawSettings.codexReasoningEffort;
    if (rawSettings.codexServiceTier !== undefined) codexChanged.serviceTier = rawSettings.codexServiceTier;
    if (rawSettings.codexModelPreset !== undefined) codexChanged.modelPreset = rawSettings.codexModelPreset;
    if (Object.keys(codexChanged).length > 0) {
      changedProfiles.codex = {
        ...(changedProfiles.codex || {}),
        ...codexChanged,
      };
    }

    return changedProfiles;
  }

  mergeAgentLaunchProfiles(
    existingProfiles: unknown = {},
    incomingProfiles: unknown = {},
  ): AgentLaunchProfiles {
    const merged: AgentLaunchProfiles = {
      codex: cloneLaunchProfile(DEFAULT_CODEX_LAUNCH_PROFILE),
      claude: cloneLaunchProfile(DEFAULT_CLAUDE_LAUNCH_PROFILE),
    };
    for (const [agentName, defaultProfile] of Object.entries(DEFAULT_AGENT_LAUNCH_PROFILES)) {
      merged[agentName] = {
        ...defaultProfile,
        ...spreadableObject(objectProperty(existingProfiles, agentName)),
        ...spreadableObject(objectProperty(incomingProfiles, agentName)),
      };
    }
    return merged;
  }

  applyCodexProfileToLegacySettings(
    codexProfile: CodexLaunchProfile,
    settings: Settings = this.settings,
  ): void {
    settings.codexApprovalMode = codexProfile.approvalMode;
    settings.codexModel = codexProfile.model;
    settings.codexReasoningEffort = codexProfile.reasoningEffort;
    settings.codexServiceTier = codexProfile.serviceTier;
    settings.codexModelPreset = codexProfile.modelPreset;
  }

  normalizeAgentLaunchSettings(
    rawSettings: JsonRecord = {},
    settings: Settings = this.settings,
  ): void {
    const changedProfiles = this.getChangedAgentLaunchProfiles(rawSettings);
    const mergedProfiles = this.mergeAgentLaunchProfiles(settings.agentLaunchProfiles, changedProfiles);
    settings.agentLaunchProfiles = Object.fromEntries(listProviderDescriptors().map(provider => {
      const profile = mergedProfiles[provider.id];
      if (provider.id === 'codex') {
        return [provider.id, this.normalizeCodexLaunchProfile(profile, changedProfiles.codex || {}, settings)];
      }
      if (provider.id === 'claude') {
        return [provider.id, this.normalizeClaudeLaunchProfile(profile, settings)];
      }
      return [provider.id, this.normalizeAgentLaunchDefaults(provider.id, profile, settings)];
    })) as unknown as AgentLaunchProfiles;
    settings.defaultLaunchAgent = this.normalizeDefaultLaunchAgent(settings.defaultLaunchAgent);
    this.applyCodexProfileToLegacySettings(settings.agentLaunchProfiles.codex, settings);
  }
  
  getWorkspace(): string {
    return this.settings ? this.settings.workspace : this.farmingDir;
  }
  
  getHeartbeatInterval(): number {
    return this.settings ? (this.settings.heartbeatInterval || 1000) : 1000;
  }

  getDangerouslySkipAgentPermissionsByDefault(): boolean {
    return this.settings ? this.settings.dangerouslySkipAgentPermissionsByDefault === true : false;
  }

  getCodexApprovalMode(): string {
    if (!this.settings) return 'approve';
    return this.getAgentLaunchProfile('codex').approvalMode;
  }

  getCodexModelPreset(): string {
    if (!this.settings) return 'config';
    return this.getAgentLaunchProfile('codex').modelPreset;
  }

  getCodexModel(): string {
    if (!this.settings) return 'config';
    return this.getAgentLaunchProfile('codex').model;
  }

  getCodexReasoningEffort(): string {
    if (!this.settings) return 'config';
    return this.getAgentLaunchProfile('codex').reasoningEffort;
  }

  getCodexServiceTier(): string {
    if (!this.settings) return 'config';
    return this.getAgentLaunchProfile('codex').serviceTier;
  }


  refreshAgentHomes(): Promise<void> {
    if (this.homeDiscovery) return this.homeDiscovery;
    this.homeDiscovery = this.discoverHomes().then(discovered => {
      // Read after scanning: concurrent saves/removals must win over discovery.
      // Merge and commit without an await so no stale snapshot can overwrite them.
      const homes = cloneAgentHomes(this.settings.agentHomes);
      let bindings: ReturnType<ConfigManager['agentHomeBindings']> | null = null;
      let changed = false;
      for (const candidate of discovered) {
        const providerHomes = homes[candidate.provider];
        if (!providerHomes) continue;
        const canonical = this.canonicalAgentHomePath(candidate.path);
        if (providerHomes.some(home => this.canonicalAgentHomePath(home.path) === canonical)) continue;
        if (this.settings.agentHomeDiscoveryExcludedPaths[candidate.provider]?.includes(canonical)) continue;
        bindings ??= this.agentHomeBindings();
        const activeBindings = bindings;
        const bound = activeBindings.find(binding => binding.provider === candidate.provider
          && this.canonicalAgentHomePath(binding.providerHomePath) === canonical);
        const basename = path.basename(candidate.path).replace(/[^A-Za-z0-9._-]/g, '-').replace(/^\.+/, '').slice(0, 48) || 'home';
        const occupied = (id: string) => providerHomes.some(home => home.id.toLowerCase() === id.toLowerCase())
          || activeBindings.some(binding => binding.provider === candidate.provider && binding.providerHomeId.toLowerCase() === id.toLowerCase());
        const id = bound?.providerHomeId || (occupied(basename)
          ? `${basename}-${createHash('sha256').update(canonical).digest('hex').slice(0, 12)}`
          : basename);
        if (providerHomes.some(home => home.id.toLowerCase() === id.toLowerCase())) {
          throw new Error(`${candidate.provider} discovered Home conflicts with existing Home "${id}"`);
        }
        providerHomes.push({
          id,
          path: candidate.path,
          order: Math.max(-1, ...providerHomes.map(home => home.order)) + 1,
          acpRuntime: { mode: 'managed', executable: '' },
          newAgentDefaults: { model: 'inherit', reasoning: 'inherit', fast: 'inherit' },
        });
        changed = true;
      }
      if (changed) this.updateSettings({ agentHomes: homes });
    }).finally(() => { this.homeDiscovery = null; });
    return this.homeDiscovery;
  }

  getAgentHomes(provider: unknown): AgentHome[] {
    const providerKey = String(provider);
    const homes = this.settings && this.settings.agentHomes && this.settings.agentHomes[providerKey]
      ? this.settings.agentHomes[providerKey]
      : [];
    return [...homes].sort((left, right) => left.order - right.order).map(home => ({
      ...home,
      acpRuntime: { ...home.acpRuntime },
      newAgentDefaults: { ...home.newAgentDefaults },
      path: this.expandWorkspacePath(home.path),
    }));
  }

  getAgentHome(provider: unknown, homeId: unknown = 'default'): AgentHome | null {
    const normalizedProvider = String(provider || '').trim().toLowerCase();
    const normalizedHomeId = String(homeId || 'default').trim();
    const homes = this.getAgentHomes(normalizedProvider);
    return homes.find(home => home.id === normalizedHomeId) || null;
  }

  getKnownAgentHomes(
    provider: unknown,
    bindings: AgentHomeBinding[] = this.agentHomeBindings(),
  ): AgentHome[] {
    const normalizedProvider = String(provider || '').trim().toLowerCase();
    const homes = this.getAgentHomes(normalizedProvider);
    const knownIds = new Set(homes.map(home => home.id));
    for (const binding of bindings) {
      if (binding.provider !== normalizedProvider || knownIds.has(binding.providerHomeId)) continue;
      knownIds.add(binding.providerHomeId);
      homes.push({
        id: binding.providerHomeId,
        path: binding.providerHomePath,
        order: Number.MAX_SAFE_INTEGER,
        acpRuntime: { mode: 'managed', executable: '' },
        newAgentDefaults: { model: 'inherit', reasoning: 'inherit', fast: 'inherit' },
      });
    }
    return homes;
  }

  getKnownAgentHome(provider: unknown, homeId: unknown = 'default'): AgentHome | null {
    const normalizedHomeId = String(homeId || 'default').trim();
    const configured = this.getAgentHome(provider, normalizedHomeId);
    if (configured) return configured;
    return this.getKnownAgentHomes(provider).find(home => home.id === normalizedHomeId) || null;
  }

  getDefaultLaunchAgent(): string {
    return this.settings ? this.normalizeDefaultLaunchAgent(this.settings.defaultLaunchAgent) : 'codex';
  }

  getAgentLaunchProfiles(): AgentLaunchProfiles {
    const profiles = this.settings && this.settings.agentLaunchProfiles
      ? this.settings.agentLaunchProfiles
      : DEFAULT_AGENT_LAUNCH_PROFILES;
    return Object.fromEntries(Object.entries(profiles).map(([provider, profile]) => [
      provider,
      { ...profile },
    ])) as AgentLaunchProfiles;
  }

  getAgentLaunchProfile(agentName: 'codex'): CodexLaunchProfile;
  getAgentLaunchProfile(agentName: 'claude'): ClaudeLaunchProfile;
  getAgentLaunchProfile(agentName: unknown): JsonRecord;
  getAgentLaunchProfile(agentName: unknown): JsonRecord {
    const profiles = this.getAgentLaunchProfiles();
    const profileName = String(agentName);
    const profile = profiles[profileName] || DEFAULT_AGENT_LAUNCH_PROFILES[profileName];
    return profile ? { ...profile } : {};
  }

  updateAgentHomeDefaults(provider: string, homeId: string, homePath: string, patch: Partial<AgentHomeDefaults>): void {
    if (Object.keys(patch).length === 0) return;
    const home = this.getAgentHome(provider, homeId);
    if (!home || this.canonicalAgentHomePath(home.path) !== this.canonicalAgentHomePath(homePath)) {
      throw new Error('The Agent Home is no longer configured at its original path.');
    }
    const newAgentDefaults = { ...home.newAgentDefaults, ...patch };
    if (patch.model && patch.model !== home.newAgentDefaults.model && patch.fast === undefined
      && home.newAgentDefaults.fast === 'ultrafast') newAgentDefaults.fast = 'inherit';
    if (JSON.stringify(newAgentDefaults) === JSON.stringify(home.newAgentDefaults)) return;
    this.updateSettings({ agentHomes: {
      ...this.settings.agentHomes,
      [provider]: this.settings.agentHomes[provider].map(candidate => candidate.id === homeId
        ? { ...candidate, newAgentDefaults } : candidate),
    } });
  }

  getAgentLaunchProfileForHome(agentName: unknown, homeId: unknown = 'default'): JsonRecord {
    const provider = String(agentName || '').trim().toLowerCase();
    const profile = this.getAgentLaunchProfile(provider);
    const home = this.getAgentHome(provider, homeId);
    if (!home) return profile;
    const defaults = home.newAgentDefaults;
    const reasoningKey = getProviderAdapter(provider)?.acp.config?.reasoningProfileKey || 'reasoningEffort';
    return {
      ...profile,
      ...(AGENT_HOME_LAUNCH_PROFILE_OVERRIDES[provider] || {}),
      ...(defaults.model !== 'inherit' ? { model: defaults.model } : {}),
      ...(defaults.reasoning !== 'inherit' ? { [reasoningKey]: defaults.reasoning } : {}),
      ...(defaults.fast !== 'inherit' ? { serviceTier: defaults.fast === 'ultrafast' ? defaults.fast : defaults.fast === 'on' ? 'priority' : 'default' } : {}),
    };
  }

  getSettings(): PublicSettingsSnapshot {
    const {
      projectOperations: _privateProjectOperations,
      agentHomeDiscoveryExcludedPaths: _privateHomeDiscoveryExcludedPaths,
      ephemeralProjectWorkspaces: _privateEphemeralProjectWorkspaces,
      ...publicSettings
    } = this.settings;
    return {
      ...publicSettings,
      instanceName: this.getInstanceName(),
      workspace: this.farmingDir,
      mainPageSessionKeys: this.getMainPageSessionKeys(),
      taskHistory: this.getTaskHistory(),
    };
  }

  getEphemeralProjectWorkspaces(): string[] {
    return [...(this.settings.ephemeralProjectWorkspaces || [])];
  }

  isEphemeralProjectWorkspace(workspace: unknown): boolean {
    const expanded = this.expandWorkspacePath(workspace);
    if (!expanded) return false;
    const resolved = path.resolve(expanded);
    const mounted = this.settings.projectWorkspaces || [];
    // When this exact path is itself mounted, check ONLY its own ephemeral entry
    // so symlinking a durable Project to an ephemeral Project never turns it ephemeral.
    if (mounted.includes(expanded) || mounted.includes(resolved)) {
      return (this.settings.ephemeralProjectWorkspaces || []).some(
        entry => entry === expanded || entry === resolved,
      );
    }
    const candidates = new Set([expanded, resolved]);
    try {
      candidates.add(fs.realpathSync(resolved));
    } catch {
      // A deleted temporary workspace can still match its last canonical path.
    }
    return (this.settings.ephemeralProjectWorkspaces || []).some(entry => candidates.has(entry));
  }

  mountProjectWorkspace(
    workspace: unknown,
    options: { ephemeral?: boolean; activeWorkspaces?: ReadonlySet<string> } = {},
  ): {
    workspace: string;
    projectWorkspaces: string[];
    pinnedProjectWorkspaces: string[];
  } {
    const expanded = this.expandWorkspacePath(workspace);
    const resolved = expanded ? path.resolve(expanded) : '';
    let canonicalWorkspace = '';
    if (resolved) {
      try {
        canonicalWorkspace = fs.realpathSync(resolved);
        if (!fs.statSync(canonicalWorkspace).isDirectory()) canonicalWorkspace = '';
      } catch {
        canonicalWorkspace = '';
      }
    }
    if (
      !canonicalWorkspace
      || this.isInternalWorkspace(canonicalWorkspace)
    ) {
      throw new Error('Project workspace is invalid or unavailable');
    }
    const current = this.settings.projectWorkspaces || [];
    const currentPinned = new Set(this.settings.pinnedProjectWorkspaces || []);
    const currentEphemeral = this.settings.ephemeralProjectWorkspaces || [];
    const alreadyMounted = current.includes(canonicalWorkspace);
    const ephemeralRequested = options.ephemeral === true;
    if (!alreadyMounted) {
      const activeWorkspaces = options.activeWorkspaces;
      const isActiveEntry = (entry: string) => {
        if (!activeWorkspaces || activeWorkspaces.size === 0) return false;
        if (activeWorkspaces.has(entry)) return true;
        try {
          return activeWorkspaces.has(fs.realpathSync(entry));
        } catch {
          return false;
        }
      };
      if (current.length >= 200) {
        // Prefer evicting the oldest idle unpinned ephemeral Project; for durable admission,
        // fall back to the oldest idle unpinned durable Project. Never drop a pinned or active Project.
        const reversed = [...current].reverse();
        const ephemeralEvictRevIndex = reversed.findIndex(
          entry => currentEphemeral.includes(entry)
            && !currentPinned.has(entry)
            && !isActiveEntry(entry),
        );
        const evictRevIndex = ephemeralEvictRevIndex >= 0
          ? ephemeralEvictRevIndex
          : (ephemeralRequested
            ? -1
            : reversed.findIndex(entry => !currentPinned.has(entry) && !isActiveEntry(entry)));
        if (evictRevIndex < 0) {
          if (!ephemeralRequested) {
            throw new Error('Project limit reached; unpin or stop an active Project first');
          }
          return {
            workspace: canonicalWorkspace,
            projectWorkspaces: [...current],
            pinnedProjectWorkspaces: [...(this.settings.pinnedProjectWorkspaces || [])],
          };
        }
        const actualIndex = current.length - 1 - evictRevIndex;
        const evicted = current[actualIndex];
        const nextProjects = [
          canonicalWorkspace,
          ...current.filter((_, index) => index !== actualIndex),
        ];
        const nextEphemeral = ephemeralRequested
          ? [...currentEphemeral.filter(entry => entry !== evicted && entry !== canonicalWorkspace), canonicalWorkspace]
          : currentEphemeral.filter(entry => entry !== evicted && entry !== canonicalWorkspace);
        this.commitProjectMembership({ projectWorkspaces: nextProjects }, nextEphemeral);
        this.bumpProjectMembershipGeneration(evicted);
        if (!ephemeralRequested) this.bumpProjectMembershipGeneration(canonicalWorkspace);
      } else {
        const nextEphemeral = ephemeralRequested
          ? [...currentEphemeral.filter(entry => entry !== canonicalWorkspace), canonicalWorkspace]
          : currentEphemeral;
        this.commitProjectMembership({
          projectWorkspaces: [canonicalWorkspace, ...current],
        }, nextEphemeral);
        if (!ephemeralRequested) this.bumpProjectMembershipGeneration(canonicalWorkspace);
      }
    } else if (!ephemeralRequested && currentEphemeral.includes(canonicalWorkspace)) {
      this.commitProjectMembership(
        {},
        currentEphemeral.filter(entry => entry !== canonicalWorkspace),
      );
      this.bumpProjectMembershipGeneration(canonicalWorkspace);
    }
    return {
      workspace: canonicalWorkspace,
      projectWorkspaces: [...(this.settings.projectWorkspaces || [])],
      pinnedProjectWorkspaces: [...(this.settings.pinnedProjectWorkspaces || [])],
    };
  }

  removeExactProjectWorkspace(exactWorkspace: string): boolean {
    if (!exactWorkspace) return false;
    const current = this.settings.projectWorkspaces || [];
    const currentPinned = this.settings.pinnedProjectWorkspaces || [];
    if (!current.includes(exactWorkspace) || currentPinned.includes(exactWorkspace)) {
      return false;
    }
    const nextProjects = current.filter(entry => entry !== exactWorkspace);
    const nextEphemeral = (this.settings.ephemeralProjectWorkspaces || [])
      .filter(entry => entry !== exactWorkspace);
    this.commitProjectMembership({
      projectWorkspaces: nextProjects,
      pinnedProjectWorkspaces: currentPinned,
    }, nextEphemeral);
    this.bumpProjectMembershipGeneration(exactWorkspace);
    return true;
  }

  removeProjectWorkspace(workspace: unknown): JsonRecord {
    const expanded = this.expandWorkspacePath(workspace);
    if (!expanded) throw new Error('Project workspace is required');
    const resolved = path.resolve(expanded);
    const current = this.settings.projectWorkspaces || [];
    // Resolve a single mounted target in exact-path precedence order so replacing
    // one mounted path with a symlink to another Project can never delete both.
    let targetEntry = current.find(entry => entry === expanded || entry === resolved);
    if (!targetEntry) {
      try {
        const canonical = fs.realpathSync(resolved);
        targetEntry = current.find(entry => entry === canonical);
      } catch {
        // A deleted worktree can still be removed by its last stored path.
      }
    }
    const removedEntries = targetEntry ? [targetEntry] : [];
    const nextProjects = targetEntry ? current.filter(entry => entry !== targetEntry) : current;
    const currentPinned = this.settings.pinnedProjectWorkspaces || [];
    const nextPinned = targetEntry ? currentPinned.filter(entry => entry !== targetEntry) : currentPinned;
    const currentEphemeral = this.settings.ephemeralProjectWorkspaces || [];
    const nextEphemeral = targetEntry ? currentEphemeral.filter(entry => entry !== targetEntry) : currentEphemeral;
    if (
      nextProjects.length !== current.length
      || nextPinned.length !== currentPinned.length
      || nextEphemeral.length !== currentEphemeral.length
    ) {
      this.commitProjectMembership({
        projectWorkspaces: nextProjects,
        pinnedProjectWorkspaces: nextPinned,
      }, nextEphemeral);
      removedEntries.forEach(entry => this.bumpProjectMembershipGeneration(entry));
    }
    return {
      workspace: removedEntries[0] || resolved,
      removed: removedEntries.length > 0,
      projectWorkspaces: [...(this.settings.projectWorkspaces || [])],
      pinnedProjectWorkspaces: [...(this.settings.pinnedProjectWorkspaces || [])],
    };
  }

  setProjectWorkspacePinned(workspace: unknown, pinned: unknown): JsonRecord {
    const [canonicalWorkspace] = this.normalizeProjectWorkspaces([workspace]);
    if (!canonicalWorkspace || !(this.settings.projectWorkspaces || []).includes(canonicalWorkspace)) {
      throw new Error('Project does not exist');
    }
    const current = this.settings.pinnedProjectWorkspaces || [];
    const nextPinned = pinned
      ? [...current.filter(entry => entry !== canonicalWorkspace), canonicalWorkspace]
      : current.filter(entry => entry !== canonicalWorkspace);
    const currentEphemeral = this.settings.ephemeralProjectWorkspaces || [];
    const nextEphemeral = pinned
      ? currentEphemeral.filter(entry => entry !== canonicalWorkspace)
      : currentEphemeral;
    if (
      nextPinned.length !== current.length
      || nextPinned.some((entry, index) => entry !== current[index])
      || nextEphemeral.length !== currentEphemeral.length
    ) {
      this.commitProjectMembership({ pinnedProjectWorkspaces: nextPinned }, nextEphemeral);
      this.bumpProjectMembershipGeneration(canonicalWorkspace);
    }
    return {
      workspace: canonicalWorkspace,
      projectWorkspaces: [...(this.settings.projectWorkspaces || [])],
      pinnedProjectWorkspaces: [...(this.settings.pinnedProjectWorkspaces || [])],
    };
  }

  reorderProjectWorkspace(
    workspace: unknown,
    {
      beforeWorkspace = '',
      afterWorkspace = '',
    }: { beforeWorkspace?: unknown; afterWorkspace?: unknown } = {},
  ): JsonRecord {
    const [canonicalWorkspace] = this.normalizeProjectWorkspaces([workspace]);
    const currentProjects = this.settings.projectWorkspaces || [];
    if (!canonicalWorkspace || !currentProjects.includes(canonicalWorkspace)) {
      throw new Error('Project does not exist');
    }

    const normalizeNeighbor = (value: unknown): string => {
      if (typeof value !== 'string' || !value.trim()) return '';
      return this.normalizeProjectWorkspaces([value])[0] || '';
    };
    const canonicalBefore = normalizeNeighbor(beforeWorkspace);
    const canonicalAfter = normalizeNeighbor(afterWorkspace);
    if (
      (typeof beforeWorkspace === 'string' && beforeWorkspace.trim() && !canonicalBefore)
      || (typeof afterWorkspace === 'string' && afterWorkspace.trim() && !canonicalAfter)
    ) {
      throw new Error('Reorder neighbors are invalid');
    }
    const pinnedProjects = this.settings.pinnedProjectWorkspaces || [];
    const projectIsPinned = pinnedProjects.includes(canonicalWorkspace);
    const cohort = (projectIsPinned
      ? pinnedProjects
      : currentProjects.filter(project => !pinnedProjects.includes(project)))
      .filter(project => project !== canonicalWorkspace);
    const beforeIndex = canonicalBefore ? cohort.indexOf(canonicalBefore) : -1;
    const afterIndex = canonicalAfter ? cohort.indexOf(canonicalAfter) : -1;
    if (
      (canonicalBefore && beforeIndex < 0)
      || (canonicalAfter && afterIndex < 0)
    ) {
      throw new Error('Reorder neighbors must belong to the same Project group');
    }

    const insertIndex = canonicalAfter ? afterIndex : canonicalBefore ? beforeIndex + 1 : 0;
    const expectedBefore = insertIndex > 0 ? cohort[insertIndex - 1] || '' : '';
    const expectedAfter = insertIndex < cohort.length ? cohort[insertIndex] || '' : '';
    if (expectedBefore !== canonicalBefore || expectedAfter !== canonicalAfter) {
      throw new Error('Reorder neighbors are stale');
    }

    const reorderedCohort = [...cohort];
    reorderedCohort.splice(insertIndex, 0, canonicalWorkspace);
    const nextPinned = projectIsPinned ? reorderedCohort : [...pinnedProjects];
    const nextUnpinned = projectIsPinned
      ? currentProjects.filter(project => !pinnedProjects.includes(project))
      : reorderedCohort;
    const nextProjects = [...nextPinned, ...nextUnpinned];
    if (
      nextProjects.some((project, index) => project !== currentProjects[index])
      || nextPinned.some((project, index) => project !== pinnedProjects[index])
    ) {
      this.commitProjectMembership({
        projectWorkspaces: nextProjects,
        pinnedProjectWorkspaces: nextPinned,
      });
    }
    return {
      workspace: canonicalWorkspace,
      projectWorkspaces: [...(this.settings.projectWorkspaces || [])],
      pinnedProjectWorkspaces: [...(this.settings.pinnedProjectWorkspaces || [])],
    };
  }

  commitProjectMembership(
    settingsPatch: JsonRecord,
    nextEphemeralProjectWorkspaces?: string[],
  ): void {
    const previousSettings = this.settings;
    try {
      const rawProjects = Array.isArray(settingsPatch.projectWorkspaces)
        ? settingsPatch.projectWorkspaces
        : (this.settings.projectWorkspaces || []);
      // Existing mounted entries were already canonicalized on admission. Preserve
      // untouched entries verbatim instead of re-resolving symlinks across siblings,
      // so removing or evicting one Project cannot silently rewrite another entry.
      const nextProjects = [
        ...new Set(rawProjects.filter((entry): entry is string => typeof entry === 'string' && Boolean(entry.trim()))),
      ].slice(0, 200);
      const mountedSet = new Set(nextProjects);
      const rawPinned = Array.isArray(settingsPatch.pinnedProjectWorkspaces)
        ? settingsPatch.pinnedProjectWorkspaces
        : (this.settings.pinnedProjectWorkspaces || []);
      const nextPinned = [
        ...new Set(rawPinned.filter((entry): entry is string => typeof entry === 'string' && mountedSet.has(entry))),
      ];
      const pinnedSet = new Set(nextPinned);
      const rawEphemeral = nextEphemeralProjectWorkspaces !== undefined
        ? nextEphemeralProjectWorkspaces
        : (this.settings.ephemeralProjectWorkspaces || []);
      const nextEphemeral = [
        ...new Set(rawEphemeral.filter((entry): entry is string => (
          typeof entry === 'string' && mountedSet.has(entry) && !pinnedSet.has(entry)
        ))),
      ];
      const nextSettings: Settings = {
        ...this.settings,
        projectWorkspaces: nextProjects,
        pinnedProjectWorkspaces: nextPinned,
        ephemeralProjectWorkspaces: nextEphemeral,
        workspace: this.farmingDir,
      };
      this.writeSettingsFile(nextSettings);
      this.settings = nextSettings;
    } catch (error: unknown) {
      this.settings = previousSettings;
      throw error;
    }
  }

  getProjectOperation(requestId: unknown): AgentProjectOperation | null {
    const id = String(requestId || '').trim();
    if (!PROJECT_OPERATION_ID_PATTERN.test(id)) return null;
    const operation = this.settings.projectOperations?.[id];
    return operation ? JSON.parse(JSON.stringify(operation)) : null;
  }

  hasUnresolvedWorktreeTarget(workspace: string): boolean {
    return Object.values(this.settings.projectOperations || {}).some(operation => (
      operation.type === 'create-worktree'
      && ['pending', 'unknown', 'blocked'].includes(operation.state)
      && operation.request.workspace === workspace
    ));
  }

  commitProjectOperation(
    operation: AgentProjectOperation,
    membership: ProjectMembershipPatch = {},
  ): {
    operation: AgentProjectOperation;
    pinnedProjectWorkspaces: string[];
    projectWorkspaces: string[];
  } {
    const operationId = String(objectProperty(operation, 'id'));
    const normalized = this.normalizeProjectOperations({ [operationId]: operation });
    const nextOperation = normalized[operationId];
    if (!nextOperation) throw new Error('Project operation is invalid');
    const existingOperation = this.settings.projectOperations?.[nextOperation.id];
    const unresolvedCount = Object.values(this.settings.projectOperations || {})
      .filter(candidate => ['pending', 'unknown', 'blocked'].includes(candidate.state)).length;
    if (!existingOperation && nextOperation.state === 'pending' && unresolvedCount >= MAX_PROJECT_OPERATIONS) {
      throw new Error('Too many unresolved Project operations require reconciliation');
    }
    const nextOperations = this.normalizeProjectOperations({
      ...this.settings.projectOperations,
      [nextOperation.id]: nextOperation,
    });
    const nextSettings = {
      ...this.settings,
      projectOperations: nextOperations,
    };
    if (membership.mountWorkspace) {
      const mounted = this.normalizeProjectWorkspaces([
        membership.mountWorkspace,
        ...(this.settings.projectWorkspaces || []),
      ]);
      const [mountedWorkspace] = this.normalizeProjectWorkspaces([membership.mountWorkspace]);
      nextSettings.projectWorkspaces = mounted;
      nextSettings.pinnedProjectWorkspaces = this.normalizeProjectWorkspaces(
        this.settings.pinnedProjectWorkspaces,
      );
      nextSettings.ephemeralProjectWorkspaces = (this.settings.ephemeralProjectWorkspaces || [])
        .filter(workspace => workspace !== mountedWorkspace);
    }
    if (membership.removeWorkspace) {
      const expanded = this.expandWorkspacePath(membership.removeWorkspace);
      const resolved = expanded ? path.resolve(expanded) : '';
      const candidates = new Set([expanded, resolved].filter(Boolean));
      try {
        candidates.add(fs.realpathSync(resolved));
      } catch {
        // A deleted worktree is removed by its last canonical path.
      }
      nextSettings.projectWorkspaces = (this.settings.projectWorkspaces || [])
        .filter(workspace => !candidates.has(workspace));
      nextSettings.pinnedProjectWorkspaces = (this.settings.pinnedProjectWorkspaces || [])
        .filter(workspace => !candidates.has(workspace));
      nextSettings.ephemeralProjectWorkspaces = (this.settings.ephemeralProjectWorkspaces || [])
        .filter(workspace => !candidates.has(workspace));
    }
    this.writeSettingsFile(nextSettings);
    this.settings = nextSettings;
    return {
      operation: JSON.parse(JSON.stringify(nextOperation)),
      projectWorkspaces: [...(nextSettings.projectWorkspaces || [])],
      pinnedProjectWorkspaces: [...(nextSettings.pinnedProjectWorkspaces || [])],
    };
  }

  getMainPageSessionKeys(): string[] {
    return this.sessionStore ? this.sessionStore.getMainPageSessionKeys() : [];
  }

  setMainPageSessionKeys(keys: unknown): string[] {
    return this.sessionStore ? this.sessionStore.setMainPageSessionKeys(keys) : [];
  }

  rememberMainPageSessionKey(sessionKey: string, patch: JsonRecord = {}): string[] {
    return this.sessionStore ? this.sessionStore.rememberMainPageSessionKey(sessionKey, patch) : [];
  }

  removeMainPageSessionKey(sessionKey: string): boolean {
    return this.sessionStore ? this.sessionStore.removeMainPageSessionKey(sessionKey) : false;
  }

  removeMainPageSessionKeys(keys: unknown): string[] {
    return this.sessionStore ? this.sessionStore.removeMainPageSessionKeys(keys) : [];
  }

  purgeProviderSessionRecords(keys: unknown): string[] {
    return this.sessionStore?.purgeProviderSessionRecords?.(keys) || [];
  }

  ensureAgentSessionRecord(
    agent: AgentRecord,
    patch: Partial<PersistedAgentPrivateMetadata> = {},
  ): string {
    return this.sessionStore ? this.sessionStore.ensureRecordForAgent(agent, { ...patch }) : '';
  }

  async persistAgentAdaptiveTitle(agent: AgentRecord, title: string): Promise<string> {
    return this.sessionStore ? this.sessionStore.persistAgentAdaptiveTitle(agent, title) : '';
  }

  async persistAgentStatePatch(
    agent: AgentRecord,
    patch: JsonRecord,
    options: { beforeCommit?: () => boolean } = {},
  ): Promise<
    | {
      status: 'committed';
      id: string;
      commit: { metadataGeneration: number; stateGeneration: number };
    }
    | { status: 'fenced' }
    | { status: 'legacy-record' }
    | { status: 'record-missing' }
    | { status: 'owner-mismatch' }
  > {
    return this.sessionStore?.persistAgentStatePatch
      ? this.sessionStore.persistAgentStatePatch(agent, patch, options)
      : { status: 'record-missing' };
  }

  isAgentStateCommitCurrent(
    agent: AgentRecord,
    id: string,
    commit: { metadataGeneration: number; stateGeneration: number },
  ): boolean {
    return this.sessionStore?.isAgentStateCommitCurrent?.(agent, id, commit) === true;
  }

  getAgentSessionRecordForProviderSessionKey(sessionKey: string): PersistedAgentPrivateMetadata | null {
    const record = this.sessionStore
      ? this.sessionStore.getRecordForProviderSessionKey(sessionKey)
      : null;
    return record && typeof record.id === 'string'
      ? { ...record, id: record.id }
      : null;
  }

  setProviderSessionDisplayState(
    sessionKey: string,
    patch: import('../shared/session-curation.js').SessionDisplayPatch,
  ): string {
    return this.sessionStore
      ? this.sessionStore.setProviderSessionDisplayState(sessionKey, { ...patch })
      : '';
  }

  listAgentSessionRecords(): PersistedAgentPrivateMetadata[] {
    const records = this.sessionStore ? this.sessionStore.listAgentRecords() : [];
    return records.flatMap(record => (
      typeof record.id === 'string'
        ? [{ ...record, id: record.id }]
        : []
    ));
  }

  rememberAgentSessionRecord(agent: AgentRecord): string {
    return this.sessionStore ? this.sessionStore.rememberAgent(agent) : '';
  }

  getTaskHistory(): JsonRecord[] {
    return this.runHistoryStore ? this.runHistoryStore.getEntries() : [];
  }

  writeSettingsFile(settings: Settings = this.settings): void {
    this.writeJson(this.settingsFile, settings);
  }

  appendTaskHistory(entry: JsonRecord): void {
    if (!this.runHistoryStore) return;
    this.runHistoryStore.appendEntry(entry);
  }
  
  updateSettings(newSettings: JsonRecord): void {
    const incomingMainPageSessionKeys = Object.prototype.hasOwnProperty.call(newSettings || {}, 'mainPageSessionKeys')
      ? newSettings.mainPageSessionKeys
      : undefined;
    const settingsPatch = { ...(newSettings || {}) };
    delete settingsPatch.mainPageSessionKeys;
    delete settingsPatch.projectOperations;
    delete settingsPatch.agentHomeDiscoveryExcludedPaths;
    delete settingsPatch.ephemeralProjectWorkspaces;
    const incomingTaskHistory = Object.prototype.hasOwnProperty.call(settingsPatch, 'taskHistory')
      ? settingsPatch.taskHistory
      : undefined;
    delete settingsPatch.taskHistory;
    const previousMainWorkspace = this.settings.lastMainWorkspace || this.farmingDir;
    const previousProfiles = this.settings.agentLaunchProfiles || {};
    const incomingProfiles = settingsPatch.agentLaunchProfiles || {};
    const nextSettings = {
      ...this.settings,
      ...settingsPatch,
      agentLaunchProfiles: this.mergeAgentLaunchProfiles(previousProfiles, incomingProfiles),
      workspace: this.farmingDir
    } as Settings;
    if (incomingMainPageSessionKeys !== undefined) {
      this.setMainPageSessionKeys(incomingMainPageSessionKeys);
    }
    if (incomingTaskHistory !== undefined && this.runHistoryStore) {
      this.runHistoryStore.setEntries(incomingTaskHistory);
    }
    const touchesProjectMembership = Object.prototype.hasOwnProperty.call(settingsPatch, 'projectWorkspaces')
      || Object.prototype.hasOwnProperty.call(settingsPatch, 'pinnedProjectWorkspaces');
    this.normalizePersistedSettings(nextSettings, settingsPatch, previousMainWorkspace, {
      normalizeProjectMembership: touchesProjectMembership,
    });
    if (Object.prototype.hasOwnProperty.call(settingsPatch, 'projectNames')) {
      const previousNames = this.settings.projectNames || {};
      const promotedKeys = new Set<string>();
      for (const [key, value] of Object.entries(nextSettings.projectNames || {})) {
        if (!value || previousNames[key] === value) continue;
        const resolved = path.resolve(key);
        promotedKeys.add(key);
        promotedKeys.add(resolved);
        try {
          promotedKeys.add(fs.realpathSync(resolved));
        } catch {
          // Ignore unavailable path.
        }
      }
      if (promotedKeys.size > 0) {
        const before = nextSettings.ephemeralProjectWorkspaces || [];
        nextSettings.ephemeralProjectWorkspaces = before.filter(entry => !promotedKeys.has(entry));
        before
          .filter(entry => promotedKeys.has(entry))
          .forEach(entry => this.bumpProjectMembershipGeneration(entry));
      }
    }
    if (Object.prototype.hasOwnProperty.call(settingsPatch, 'agentHomes')) {
      const excluded = { ...this.settings.agentHomeDiscoveryExcludedPaths };
      for (const [provider, homes] of Object.entries(this.settings.agentHomes)) {
        const nextPaths = new Set((nextSettings.agentHomes[provider] || [])
          .map(home => this.canonicalAgentHomePath(home.path)));
        const removed = homes.map(home => this.canonicalAgentHomePath(home.path))
          .filter(homePath => !nextPaths.has(homePath));
        excluded[provider] = [...new Set([...(excluded[provider] || []), ...removed])]
          .filter(homePath => !nextPaths.has(homePath));
      }
      nextSettings.agentHomeDiscoveryExcludedPaths = excluded;
    }
    this.writeSettingsFile(nextSettings);
    this.settings = nextSettings;
  }
}

export {
  ConfigManager,
  DEFAULT_CODE_CONTENT_FONT_SIZE,
  DEFAULT_CRT_CONTENT_FONT_SIZE,
  DEFAULT_CRT_TERMINAL_FONT_SIZE,
  DEFAULT_SEARCH_TIMEOUT_MS,
  MAX_CONTENT_FONT_SIZE,
  MAX_CRT_TERMINAL_FONT_SIZE,
  MIN_CONTENT_FONT_SIZE,
  MIN_CRT_TERMINAL_FONT_SIZE,
};
