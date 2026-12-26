import * as os from 'os';
import * as fsp from 'fs/promises';
import * as path from 'path';
import {
  agentSessionHistoryProviders,
  compareAgentSessions,
  isSafePiSessionId,
  isSafeSessionId,
  listAgentSessions,
  normalizeProvider,
  readPiSessionMetadata,
  resolvePiSessionSource,
} from './agent-session-history.cjs';
import type {
  AgentProvider,
  AgentSession,
  ProviderListOptions,
  ProviderHome,
  ProviderSessionHomeBinding,
} from './agent-session-history.cjs';
import { AuthoritativeInventoryCache } from './authoritative-inventory-cache.cjs';
import { decodeDshSegment, parseDshGenerationFilename } from './dsh-session-store.cjs';

interface AgentSessionInventoryMetadata {
  providerHomes: Partial<Record<AgentProvider, ProviderHome[]>>;
  providerSessionBindings?: ProviderSessionHomeBinding[];
}

interface AgentSessionInventoryOptions {
  cacheFile: string;
  listSessions?: typeof listAgentSessions;
}

interface AuthoritativeProviderHome {
  homeId: string;
  homePath: string;
  provider: AgentProvider;
}

interface AgentSessionInventorySnapshot {
  authoritativeHomes: AuthoritativeProviderHome[];
  sessions: AgentSession[];
}

interface ResolvedProviderHome {
  id: string;
  path: string;
}

const INVENTORY_LIMIT = 5000;

const NESTED_WORKTREE_RE = /^(.+?)[\\/](?:\.(?:qoder|claude|codex|farming|git)[\\/]worktrees|\.worktrees)[\\/][^\\/]+(?:[\\/].*)?$/;
const SIBLING_WORKTREE_RE = /^(.+?)[\\/]([^\\/]+)-worktrees[\\/][^\\/]+(?:[\\/].*)?$/;

async function resolveExistingRepoRoot(candidate: string): Promise<string | null> {
  try {
    await fsp.lstat(path.join(candidate, '.git'));
    return await fsp.realpath(candidate).catch(() => candidate);
  } catch {
    return null;
  }
}

async function resolveGitWorktreeMainRepo(dirPath: string): Promise<string | null> {
  const nestedMatch = dirPath.match(NESTED_WORKTREE_RE);
  const expectedNestedParent = nestedMatch?.[1] ? path.resolve(nestedMatch[1]) : null;
  let current = dirPath;
  for (let depth = 0; depth < 4; depth += 1) {
    const dotGit = path.join(current, '.git');
    try {
      const stat = await fsp.lstat(dotGit);
      if (stat.isDirectory()) {
        // Walking out of a deleted nested worktree (e.g. <repo>/.worktrees/missing)
        // lands directly on the parent repository's .git directory, whereas an
        // independently owned nested git repo has its own .git at a deeper path.
        if (expectedNestedParent && path.resolve(current) === expectedNestedParent) {
          return await fsp.realpath(current).catch(() => current);
        }
        return null;
      }
      if (stat.isFile() && stat.size > 0 && stat.size <= 4096) {
        const text = await fsp.readFile(dotGit, 'utf8');
        const match = text.match(/^\s*gitdir:\s*(.+?)\s*$/m);
        if (match?.[1]) {
          const gitDir = path.resolve(current, match[1]);
          try {
            const commonRaw = (await fsp.readFile(path.join(gitDir, 'commondir'), 'utf8')).trim();
            if (commonRaw) {
              const commonGitDir = path.resolve(gitDir, commonRaw);
              if (path.basename(commonGitDir) === '.git') {
                const repoRoot = path.dirname(commonGitDir);
                return await fsp.realpath(repoRoot).catch(() => repoRoot);
              }
            }
          } catch {
            // Fall through to standard <repo>/.git/worktrees/<name> structure.
          }
          const normalizedGitDir = gitDir.replace(/\\/g, '/');
          const wtIndex = normalizedGitDir.lastIndexOf('/.git/worktrees/');
          if (wtIndex > 0) {
            const repoRoot = gitDir.slice(0, wtIndex);
            return await fsp.realpath(repoRoot).catch(() => repoRoot);
          }
        }
        return null;
      }
    } catch {
      // Directory missing or no .git here; try parent.
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  if (expectedNestedParent) {
    const repoRoot = await resolveExistingRepoRoot(expectedNestedParent);
    if (repoRoot) return repoRoot;
  }
  const sibling = dirPath.match(SIBLING_WORKTREE_RE);
  if (sibling?.[1] && sibling?.[2]) {
    const repoRoot = await resolveExistingRepoRoot(path.join(sibling[1], sibling[2]));
    if (repoRoot) return repoRoot;
  }
  return null;
}

async function canonicalSessionWorkspaces(sessions: AgentSession[]): Promise<AgentSession[]> {
  // Resolve after the provider cache: moving a directory behind a symlink does
  // not change the provider's history files or their cache fingerprint.
  const paths = [...new Set(sessions.filter(session => !session.projectless)
    .map(session => session.workspace || session.cwd || '').filter(Boolean))];
  const canonical = new Map<string, string>();
  const projectRoots = new Map<string, string>();
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(16, paths.length) }, async () => {
    while (next < paths.length) {
      const candidate = paths[next++];
      let resolved = candidate;
      try { resolved = await fsp.realpath(candidate); }
      catch { resolved = candidate; }
      canonical.set(candidate, resolved);
      const repoRoot = await resolveGitWorktreeMainRepo(resolved);
      if (repoRoot && repoRoot !== resolved) projectRoots.set(resolved, repoRoot);
    }
  }));
  return sessions.map(session => {
    if (session.projectless) return session;
    const raw = session.workspace || session.cwd || '';
    const workspace = canonical.get(raw) || raw;
    const historyProjectId = projectRoots.get(workspace);
    return {
      ...session,
      workspace,
      ...(historyProjectId ? { historyProjectId } : {}),
    };
  });
}

function openCodeDataRoots(): string[] {
  return [...new Set([
    String(process.env.XDG_DATA_HOME || '').trim()
      ? path.join(String(process.env.XDG_DATA_HOME).trim(), 'opencode')
      : '',
    String(process.env.LOCALAPPDATA || '').trim()
      ? path.join(String(process.env.LOCALAPPDATA).trim(), 'opencode')
      : '',
    String(process.env.APPDATA || '').trim()
      ? path.join(String(process.env.APPDATA).trim(), 'opencode')
      : '',
    path.join(os.homedir(), '.local', 'share', 'opencode'),
    path.join(os.homedir(), 'Library', 'Application Support', 'opencode'),
  ].filter(Boolean))];
}

interface InventoryProviderPolicy {
  applyActivity?: (
    sessions: AgentSession[],
    activity: Map<string, SessionActivity>,
    previousActivity: Map<string, SessionActivity> | undefined,
    sourceIdentityChanged: () => void,
  ) => Promise<AgentSession[]>;
  activityDirectoryDepth: number;
  appendOnlyRoots: (homePath: string) => string[];
  appendTolerantPaths: (homePath: string) => string[];
  bindingsAffectSource?: boolean;
  enrichWithAppendOnlyActivity?: boolean;
  fingerprintDepth: number;
  resolveSource?: (homePath: string) => Promise<ResolvedInventorySource>;
  loadPresentation?: (
    sessions: AgentSession[],
    homePath: string,
  ) => Promise<AgentSession[]>;
  singleHome?: boolean;
  sourceMayChangeDuringLoad?: boolean;
  watchPaths: (homePath: string) => string[];
}

interface ResolvedInventorySource {
  activityDirectoryDepth: number;
  activityRoots: string[];
  appendOnlyIdentityOnly?: boolean;
  appendOnlyRoots: string[];
  fingerprintDepth: number;
  fingerprintPaths: string[];
  listOptions?: Pick<ProviderListOptions, 'piSessionSource'>;
}

interface SessionActivity {
  filePath: string;
  mtimeMs: number;
  size: number;
}

const INVENTORY_PROVIDER_POLICIES = {
  codex: {
    activityDirectoryDepth: 3,
    appendOnlyRoots: homePath => [
      path.join(homePath, 'sessions'),
      path.join(homePath, 'archived_sessions'),
    ],
    appendTolerantPaths: homePath => [path.join(homePath, 'session_index.jsonl')],
    enrichWithAppendOnlyActivity: true,
    fingerprintDepth: 4,
    loadPresentation: async (sessions, homePath) => applyCodexSessionPresentation(
      sessions,
      await readCodexSessionPresentation(homePath),
    ),
    watchPaths: homePath => [
      path.join(homePath, 'sessions'),
      path.join(homePath, 'archived_sessions'),
      path.join(homePath, 'session_index.jsonl'),
      path.join(homePath, 'automations'),
    ],
  },
  claude: {
    activityDirectoryDepth: 1,
    appendOnlyRoots: homePath => [path.join(homePath, 'projects')],
    appendTolerantPaths: homePath => [path.join(homePath, 'history.jsonl')],
    enrichWithAppendOnlyActivity: true,
    fingerprintDepth: 2,
    watchPaths: homePath => [path.join(homePath, 'projects'), path.join(homePath, 'history.jsonl')],
  },
  opencode: {
    activityDirectoryDepth: 1,
    appendOnlyRoots: () => [],
    appendTolerantPaths: () => [],
    bindingsAffectSource: true,
    fingerprintDepth: 4,
    singleHome: true,
    sourceMayChangeDuringLoad: true,
    watchPaths: () => openCodeDataRoots().flatMap(dataRoot => [
      path.join(dataRoot, 'opencode.db'),
      path.join(dataRoot, 'opencode.db-wal'),
      path.join(dataRoot, 'opencode.db-shm'),
      path.join(dataRoot, 'storage'),
    ]),
  },
  pi: {
    applyActivity: applyPiSessionActivity,
    activityDirectoryDepth: 1,
    appendOnlyRoots: homePath => [path.join(homePath, 'sessions')],
    appendTolerantPaths: () => [],
    enrichWithAppendOnlyActivity: true,
    fingerprintDepth: 2,
    resolveSource: async homePath => {
      const source = await resolvePiSessionSource(homePath);
      const root = source?.root || '';
      const custom = source?.layout === 'custom';
      return {
        activityDirectoryDepth: custom ? 0 : 1,
        activityRoots: root ? [root] : [],
        appendOnlyIdentityOnly: true,
        appendOnlyRoots: root ? [root] : [],
        fingerprintDepth: custom ? 1 : 2,
        fingerprintPaths: [path.join(homePath, 'settings.json'), root].filter(Boolean),
        listOptions: { piSessionSource: source },
      };
    },
    watchPaths: homePath => [path.join(homePath, 'settings.json'), path.join(homePath, 'sessions')],
  },
  qoder: {
    activityDirectoryDepth: 1,
    appendOnlyRoots: homePath => [path.join(homePath, 'projects')],
    appendTolerantPaths: () => [],
    enrichWithAppendOnlyActivity: true,
    fingerprintDepth: 2,
    watchPaths: homePath => [path.join(homePath, 'projects')],
  },
  qwen: {
    activityDirectoryDepth: 2,
    appendOnlyRoots: homePath => [path.join(homePath, 'projects')],
    appendTolerantPaths: () => [],
    enrichWithAppendOnlyActivity: true,
    fingerprintDepth: 3,
    watchPaths: homePath => [path.join(homePath, 'projects')],
  },
  agy: {
    activityDirectoryDepth: 1,
    appendOnlyRoots: homePath => [path.join(homePath, 'brain')],
    appendTolerantPaths: () => [],
    enrichWithAppendOnlyActivity: true,
    fingerprintDepth: 1,
    resolveSource: async homePath => {
      const brainRoot = path.join(homePath, 'brain');
      let entries: import('fs').Dirent[] = [];
      try {
        entries = await fsp.readdir(brainRoot, { withFileTypes: true });
      } catch (caught) {
        const error = caught as NodeJS.ErrnoException;
        if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw caught;
      }
      const logRoots = entries
        .filter(entry => entry.isDirectory() && isSafeSessionId(entry.name))
        .map(entry => path.join(brainRoot, entry.name, '.system_generated', 'logs'))
        .sort((left, right) => left.localeCompare(right));
      return {
        activityDirectoryDepth: 1,
        activityRoots: logRoots,
        appendOnlyRoots: [brainRoot],
        fingerprintDepth: 1,
        fingerprintPaths: [
          path.join(homePath, 'conversation_summaries.db'),
          path.join(homePath, 'conversations'),
          ...logRoots,
        ],
      };
    },
    sourceMayChangeDuringLoad: true,
    watchPaths: homePath => [
      path.join(homePath, 'conversation_summaries.db'),
      path.join(homePath, 'conversations'),
      path.join(homePath, 'brain'),
    ],
  },
  dsh: {
    activityDirectoryDepth: 2,
    appendOnlyRoots: homePath => [path.join(homePath, 'sessions')],
    appendTolerantPaths: () => [],
    enrichWithAppendOnlyActivity: true,
    fingerprintDepth: 3,
    watchPaths: homePath => [path.join(homePath, 'sessions')],
  },
  copilot: {
    activityDirectoryDepth: 2,
    appendOnlyRoots: homePath => [path.join(homePath, 'session-state')],
    appendTolerantPaths: () => [],
    enrichWithAppendOnlyActivity: true,
    fingerprintDepth: 2,
    watchPaths: homePath => [path.join(homePath, 'session-state')],
  },
} satisfies Record<AgentProvider, InventoryProviderPolicy>;

function inventoryProviderPolicy(provider: AgentProvider): InventoryProviderPolicy {
  return INVENTORY_PROVIDER_POLICIES[provider];
}

function historyWatchPaths(provider: AgentProvider, homePath: string): string[] {
  return inventoryProviderPolicy(provider).watchPaths(homePath);
}

function appendOnlyHistoryRoots(provider: AgentProvider, homePath: string): string[] {
  return inventoryProviderPolicy(provider).appendOnlyRoots(homePath);
}

function appendTolerantHistoryPaths(provider: AgentProvider, homePath: string): string[] {
  return inventoryProviderPolicy(provider).appendTolerantPaths(homePath);
}

function historyFingerprintDepth(provider: AgentProvider): number {
  return inventoryProviderPolicy(provider).fingerprintDepth;
}

function historyActivityDirectoryDepth(provider: AgentProvider): number {
  return inventoryProviderPolicy(provider).activityDirectoryDepth;
}

async function resolveInventorySource(
  provider: AgentProvider,
  homePath: string,
): Promise<ResolvedInventorySource> {
  const policy = inventoryProviderPolicy(provider);
  if (policy.resolveSource) return policy.resolveSource(homePath);
  return {
    activityDirectoryDepth: historyActivityDirectoryDepth(provider),
    activityRoots: appendOnlyHistoryRoots(provider, homePath),
    appendOnlyRoots: appendOnlyHistoryRoots(provider, homePath),
    fingerprintDepth: historyFingerprintDepth(provider),
    fingerprintPaths: historyWatchPaths(provider, homePath),
  };
}

function stringSet(value: unknown): Set<string> {
  return new Set(Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []);
}

function stringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
}

interface CodexSessionPresentation {
  pinnedIds: Set<string>;
  projectlessIds: Set<string>;
  unreadIds: Set<string>;
  workspaceHints: Record<string, string>;
}

async function readCodexSessionPresentation(homePath: string): Promise<CodexSessionPresentation | null> {
  let state: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(await fsp.readFile(path.join(homePath, '.codex-global-state.json'), 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      state = parsed as Record<string, unknown>;
    }
  } catch {
    return null;
  }
  const atom = state['electron-persisted-atom-state'];
  const unreadByHost = atom && typeof atom === 'object' && !Array.isArray(atom)
    ? (atom as Record<string, unknown>)['unread-thread-ids-by-host-v1']
    : null;
  const localUnread = unreadByHost && typeof unreadByHost === 'object' && !Array.isArray(unreadByHost)
    ? (unreadByHost as Record<string, unknown>).local
    : null;
  return {
    pinnedIds: stringSet(state['pinned-thread-ids']),
    projectlessIds: stringSet(state['projectless-thread-ids']),
    unreadIds: stringSet(localUnread),
    workspaceHints: stringRecord(state['thread-workspace-root-hints']),
  };
}

function applyCodexSessionPresentation(
  sessions: AgentSession[],
  presentation: CodexSessionPresentation | null,
): AgentSession[] {
  if (!presentation) return sessions;
  return sessions.map(session => {
    const id = String(session.id || '').trim();
    const workspaceHint = String(presentation.workspaceHints[id] || '').trim();
    return {
      ...session,
      pinned: presentation.pinnedIds.has(id),
      projectless: presentation.projectlessIds.has(id),
      unread: presentation.unreadIds.has(id),
      ...(workspaceHint ? { workspace: workspaceHint } : {}),
    };
  });
}

const SESSION_FILE_ID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;
const AGY_BRAIN_TRANSCRIPT_ID = /[/\\]brain[/\\]([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})[/\\]\.system_generated[/\\]logs[/\\]transcript\.jsonl$/i;

function sessionIdFromHistoryFile(
  provider: AgentProvider,
  fileName: string,
  candidatePath = '',
): string {
  if (provider === 'pi') {
    const match = fileName.match(/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z_(.+)\.jsonl$/);
    const id = String(match?.[1] || '').trim();
    return isSafePiSessionId(id) ? id : '';
  }
  if (provider === 'agy') {
    return candidatePath.match(AGY_BRAIN_TRANSCRIPT_ID)?.[1] || '';
  }
  if (provider === 'dsh') {
    if (!parseDshGenerationFilename(fileName)) return '';
    const sessionDirName = path.basename(path.dirname(candidatePath));
    const decoded = decodeDshSegment(sessionDirName).trim();
    return isSafeSessionId(decoded) ? decoded : '';
  }
  if (provider === 'copilot') {
    if (fileName !== 'events.jsonl' && fileName !== 'workspace.yaml') return '';
    const sessionDirName = path.basename(path.dirname(candidatePath)).trim();
    return isSafeSessionId(sessionDirName) ? sessionDirName : '';
  }
  return fileName.match(SESSION_FILE_ID)?.[1] || '';
}

async function appendOnlySessionActivity(
  provider: AgentProvider,
  homePath: string,
  options: {
    maxDirectoryDepth?: number;
    roots?: string[];
  } = {},
): Promise<Map<string, SessionActivity>> {
  const activity = new Map<string, SessionActivity>();
  const maxDirectoryDepth = options.maxDirectoryDepth ?? historyActivityDirectoryDepth(provider);
  let visited = 0;
  const visit = async (directory: string, depth: number): Promise<void> => {
    if (depth > maxDirectoryDepth || visited >= 50_000) return;
    let entries: import('fs').Dirent[];
    try {
      entries = await fsp.readdir(directory, { withFileTypes: true });
    } catch (caught) {
      const error = caught as NodeJS.ErrnoException;
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return;
      throw caught;
    }
    for (const entry of entries) {
      if (visited >= 50_000) return;
      visited += 1;
      const candidate = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (depth < maxDirectoryDepth) await visit(candidate, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      const id = sessionIdFromHistoryFile(provider, entry.name, candidate);
      if (!id) continue;
      try {
        const stat = await fsp.stat(candidate);
        const current = activity.get(id);
        if (!current || stat.mtimeMs >= current.mtimeMs) {
          activity.set(id, { filePath: candidate, mtimeMs: stat.mtimeMs, size: stat.size });
        }
      } catch (caught) {
        const error = caught as NodeJS.ErrnoException;
        if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw caught;
      }
    }
  };
  await Promise.all((options.roots || appendOnlyHistoryRoots(provider, homePath)).map(root => visit(root, 0)));
  return activity;
}

function applySessionActivity(
  sessions: AgentSession[],
  activity: Map<string, SessionActivity>,
): AgentSession[] {
  return sessions.map(session => {
    const id = String(session.id || '').trim();
    const mtimeMs = activity.get(id)?.mtimeMs || 0;
    if (mtimeMs <= Date.parse(String(session.updatedAt || session.createdAt || ''))) return session;
    return { ...session, updatedAt: new Date(mtimeMs).toISOString() };
  }).sort(compareAgentSessions);
}

function activityChanged(
  current: SessionActivity,
  previous: SessionActivity | undefined,
): boolean {
  return Boolean(previous) && (
    current.filePath !== previous?.filePath
    || current.mtimeMs !== previous.mtimeMs
    || current.size !== previous.size
  );
}

async function applyPiSessionActivity(
  sessions: AgentSession[],
  activity: Map<string, SessionActivity>,
  previousActivity: Map<string, SessionActivity> | undefined,
  sourceIdentityChanged: () => void,
): Promise<AgentSession[]> {
  const updated = await Promise.all(sessions.map(async session => {
    const id = String(session.id || '').trim();
    const current = activity.get(id);
    if (!current) return session;
    const cachedUpdatedAt = Date.parse(String(session.updatedAt || session.createdAt || ''));
    const shouldRefresh = activityChanged(current, previousActivity?.get(id))
      || (!previousActivity && current.mtimeMs > (Number.isFinite(cachedUpdatedAt) ? cachedUpdatedAt : 0));
    if (!shouldRefresh) return session;

    const metadata = await readPiSessionMetadata(current.filePath);
    if (!metadata || metadata.id !== id) {
      sourceIdentityChanged();
      return null;
    }
    const mtimeIso = current.mtimeMs > 0 ? new Date(current.mtimeMs).toISOString() : '';
    const updatedAt = Date.parse(mtimeIso) > Date.parse(metadata.updatedAt)
      ? mtimeIso
      : (metadata.updatedAt || mtimeIso);
    return {
      ...session,
      createdAt: metadata.createdAt,
      cwd: metadata.cwd,
      projectless: !metadata.workspace,
      title: metadata.title,
      updatedAt,
      workspace: metadata.workspace,
    };
  }));
  return updated.filter((session): session is AgentSession => session !== null).sort(compareAgentSessions);
}

function sourceKey(
  provider: AgentProvider,
  home: ResolvedProviderHome,
  bindings: ProviderSessionHomeBinding[],
): string {
  const relevantBindings = inventoryProviderPolicy(provider).bindingsAffectSource === true
    ? bindings
      .filter(binding => normalizeProvider(binding.provider) === provider)
      .map(binding => ({
        homeId: binding.providerHomeId,
        homePath: binding.providerHomePath,
        sessionId: binding.providerSessionId,
      }))
      .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)))
    : [];
  return JSON.stringify({
    version: 1,
    provider,
    homeId: home.id,
    homePath: path.resolve(home.path),
    bindings: relevantBindings,
  });
}

function selectedHomes(
  provider: AgentProvider,
  configured: ProviderHome[] | undefined,
): ResolvedProviderHome[] {
  const homes = Array.isArray(configured)
    ? configured.flatMap(home => {
      const id = String(home?.id || '').trim();
      const homePath = String(home?.path || '').trim();
      return id && homePath ? [{ id, path: homePath }] : [];
    })
    : [];
  if (inventoryProviderPolicy(provider).singleHome !== true) return homes;
  const selected = homes.find(home => home.id === 'default') || homes[0];
  return selected ? [selected] : [];
}

function mergeSessions(groups: AgentSession[][]): AgentSession[] {
  const sessions = new Map<string, AgentSession>();
  for (const group of groups) {
    for (const session of group) {
      const provider = normalizeProvider(session.provider);
      const id = String(session.id || '').trim();
      if (!provider || !id) continue;
      const homeId = String(session.providerHomeId || 'default').trim() || 'default';
      sessions.set(`${provider}\0${homeId}\0${id}`, session);
    }
  }
  return [...sessions.values()].sort(compareAgentSessions).slice(0, INVENTORY_LIMIT);
}

async function providerHomeAvailable(homePath: string): Promise<boolean> {
  try {
    return (await fsp.stat(homePath)).isDirectory();
  } catch (caught) {
    const error = caught as NodeJS.ErrnoException;
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return false;
    throw caught;
  }
}

class AgentSessionInventory {
  private readonly activitySnapshots = new Map<string, Map<string, SessionActivity>>();
  private readonly cache: AuthoritativeInventoryCache<AgentSession[]>;
  private readonly listSessions: typeof listAgentSessions;
  private pendingSnapshot: Promise<AgentSessionInventorySnapshot> | null = null;
  // Signal-free callers include recovery. Their scans must survive a page closing.
  private readonly readers = new Set<AbortSignal | undefined>();
  private revision = 0;
  private requestedRevision = 0;
  private scanGeneration = 0;
  // Read-only History pages can share one scan. These rows never establish
  // authoritative Home membership or drive recovery and deletion.
  private lastList: { sessions: AgentSession[]; at: number; scanGeneration: number } | null = null;
  private completedGroups: AgentSession[][] = [];

  historyPage(waitForRefresh = false): AgentSession[] | null {
    if (waitForRefresh) {
      if (this.pendingSnapshot) return null;
      // Never satisfy an authoritative completion request with a snapshot that
      // predates the most recently started (including failed) refresh scan.
      if (!this.lastList || this.lastList.scanGeneration !== this.scanGeneration) return null;
      return Date.now() - this.lastList.at < 60_000 ? this.lastList.sessions : null;
    }
    return this.lastList && Date.now() - this.lastList.at < 60_000 ? this.lastList.sessions : null;
  }

  async recentHistory(): Promise<AgentSession[]> {
    const revision = this.revision;
    const rows = this.historyPage() ?? await canonicalSessionWorkspaces(mergeSessions(this.completedGroups));
    return revision === this.revision ? rows : [];
  }

  constructor(options: AgentSessionInventoryOptions) {
    this.listSessions = options.listSessions || listAgentSessions;
    this.cache = new AuthoritativeInventoryCache<AgentSession[]>({
      fingerprintOptions: { maxDepth: 16, maxEntries: 50_000 },
      refreshDebounceMs: 200,
      snapshotFile: options.cacheFile,
    });
  }

  invalidate(): void {
    this.revision += 1;
    this.lastList = null;
    this.completedGroups = [];
    this.cache.invalidate();
  }

  close(): Promise<void> {
    return this.cache.close();
  }

  list(
    metadata: () => AgentSessionInventoryMetadata,
  ): Promise<AgentSession[]> {
    return this.snapshot(metadata).then(snapshot => snapshot.sessions);
  }

  snapshot(
    metadata: () => AgentSessionInventoryMetadata,
    signal?: AbortSignal,
  ): Promise<AgentSessionInventorySnapshot> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    this.readers.add(signal);
    this.requestedRevision = this.revision;
    if (this.pendingSnapshot) return this.pendingSnapshot;
    const scanGeneration = ++this.scanGeneration;
    const pending = this.load(metadata, scanGeneration);
    this.pendingSnapshot = pending;
    const clearPending = () => {
      if (this.pendingSnapshot === pending) {
        this.pendingSnapshot = null;
        this.readers.clear();
        this.completedGroups = [];
      }
    };
    void pending.then(clearPending, clearPending);
    return pending;
  }

  private hasReaders(): boolean {
    for (const signal of this.readers) if (!signal?.aborted) return true;
    return false;
  }

  private async load(
    metadata: () => AgentSessionInventoryMetadata,
    scanGeneration: number,
  ): Promise<AgentSessionInventorySnapshot> {
    // A reader joining after invalidation must get a chance to scan its
    // revision, even when the previous request was on its last attempt.
    let scannedRevision = this.revision;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (attempt === 3 && this.requestedRevision <= scannedRevision) break;
      const revision = this.revision;
      scannedRevision = revision;
      const current = metadata();
      const bindings = current.providerSessionBindings || [];
      const requests = agentSessionHistoryProviders().flatMap(provider => (
        selectedHomes(provider, current.providerHomes[provider]).map(home => ({ provider, home }))
      ));
      const activeKeys = new Set<string>();
      let sourceIdentityChanged = false;
      const completed: AgentSession[][] = [];
      this.completedGroups = completed;
      const groups = await Promise.all(requests.map(({ provider, home }) => {
        const policy = inventoryProviderPolicy(provider);
        const key = sourceKey(provider, home, bindings);
        activeKeys.add(key);
        return (async () => {
          const [source, homeAvailable] = await Promise.all([
            resolveInventorySource(provider, home.path),
            providerHomeAvailable(home.path),
          ]);
          const cached = this.cache.get(key, {
            backgroundRefresh: false,
            fingerprintPaths: source.fingerprintPaths,
            fingerprintOptions: {
              appendOnlyIdentityOnly: source.appendOnlyIdentityOnly,
              appendOnlyPrefixBytes: 64 * 1024,
              appendOnlyRoots: source.appendOnlyRoots,
              appendTolerantPaths: appendTolerantHistoryPaths(provider, home.path),
              maxDepth: source.fingerprintDepth,
            },
            watchPaths: [],
            sourceMayChangeDuringLoad: policy.sourceMayChangeDuringLoad === true,
            validate: (value: unknown): value is AgentSession[] => Array.isArray(value),
            load: () => {
              // Skip per-Home retries for an abandoned revision. Drain all
              // groups before deciding whether a new reader joined below.
              if (revision !== this.revision && !this.hasReaders()) {
                throw Object.assign(new Error('Obsolete session inventory read'), {
                  code: 'INVENTORY_CHANGED_DURING_READ',
                });
              }
              return this.listSessions({
                providers: [provider],
                providerHomes: { [provider]: [home] },
                providerSessionBindings: bindings,
                limit: INVENTORY_LIMIT,
                providerLimit: INVENTORY_LIMIT,
                scanLimit: INVENTORY_LIMIT,
                ...(source.listOptions || {}),
              });
            },
          });
          if (policy.enrichWithAppendOnlyActivity !== true) {
            const sessions = await cached;
            const homeStillAvailable = homeAvailable && await providerHomeAvailable(home.path);
            return {
              authoritative: homeStillAvailable && sessions.length < INVENTORY_LIMIT,
              home,
              provider,
              sessions,
            };
          }
          const [sessions, activity] = await Promise.all([
            cached,
            appendOnlySessionActivity(provider, home.path, {
              maxDirectoryDepth: source.activityDirectoryDepth,
              roots: source.activityRoots,
            }),
          ]);
          const presented = policy.loadPresentation
            ? await policy.loadPresentation(sessions, home.path)
            : sessions;
          const result = policy.applyActivity
            ? await policy.applyActivity(
              presented,
              activity,
              this.activitySnapshots.get(key),
              () => {
                sourceIdentityChanged = true;
                this.cache.invalidate(key);
              },
            )
            : applySessionActivity(presented, activity);
          this.activitySnapshots.set(key, activity);
          const homeStillAvailable = homeAvailable && await providerHomeAvailable(home.path);
          return {
            authoritative: homeStillAvailable && result.length < INVENTORY_LIMIT,
            home,
            provider,
            sessions: result,
          };
        })().then(group => {
          if (!sourceIdentityChanged && revision === this.revision) completed.push(group.sessions);
          return group;
        }).catch((caught: unknown) => {
          // A force refresh invalidates both the Home cache and this snapshot.
          // Drain sibling reads, then discard this entire revision below. Never
          // publish a partial list or retry unrelated filesystem errors.
          if (revision !== this.revision
            && (caught as NodeJS.ErrnoException)?.code === 'INVENTORY_CHANGED_DURING_READ') {
            return { authoritative: false, home, provider, sessions: [] };
          }
          throw caught;
        });
      }));
      if (!this.hasReaders()) throw new DOMException('Session inventory read cancelled', 'AbortError');
      if (sourceIdentityChanged) continue;
      if (revision !== this.revision) continue;
      await this.cache.retain(activeKeys);
      for (const key of this.activitySnapshots.keys()) {
        if (!activeKeys.has(key)) this.activitySnapshots.delete(key);
      }
      const sessions = await canonicalSessionWorkspaces(mergeSessions(groups.map(group => group.sessions)));
      if (revision !== this.revision) continue;
      this.lastList = { sessions, at: Date.now(), scanGeneration };
      return {
        authoritativeHomes: sessions.length < INVENTORY_LIMIT
          ? groups.flatMap(group => group.authoritative ? [{
              provider: group.provider,
              homeId: group.home.id,
              homePath: group.home.path,
          }] : [])
          : [],
        sessions,
      };
    }
    throw new Error('Agent session inventory changed repeatedly while loading');
  }
}

export {
  AgentSessionInventory,
  applyCodexSessionPresentation,
  applySessionActivity,
  appendOnlySessionActivity,
  historyWatchPaths,
  readCodexSessionPresentation,
};
export type {
  AgentSessionInventorySnapshot,
  AgentSessionInventoryMetadata,
  AgentSessionInventoryOptions,
  AuthoritativeProviderHome,
};
