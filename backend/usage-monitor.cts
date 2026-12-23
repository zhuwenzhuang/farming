const crypto = require('crypto') as typeof import('crypto');
const fs = require('fs') as typeof import('fs');
const os = require('os') as typeof import('os');
const path = require('path') as typeof import('path');
const { execFile } = require('child_process') as typeof import('child_process');
const { promisify } = require('util') as typeof import('util');
import {
  UsageHistoryClient,
  type UsageHistoryEvent,
  type UsageHistoryProvider,
  type UsageHistoryResult,
} from './usage-history-client.cjs';
import { mostUsed, QuotaIdentityChangedError, QuotaRequests, unavailable, type AccountQuota } from './account-quota.cjs';
import { claudeQuota, codexQuota, copilotQuota, openCodeQuota } from './subscription-quota.cjs';
import { agyExplicitHomeCliArgs } from './agy-conversation-store.cjs';
import { parseCliVersion, compareCliVersions } from './executable-discovery.cjs';
import {
  getProviderAdapter,
  listProviderAdapters,
  type ProviderAdapter,
  type ProviderId,
  type ProviderUsageLiveCollector,
} from './provider-adapters.cjs';

type DataRecord = Record<string, unknown>;
type ProviderHomes = Record<string, Array<string | { id?: string; path?: unknown }> | undefined>;

interface TokenBreakdown extends DataRecord {
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  unattributedTokens: number;
}

type UsageEvent = UsageHistoryEvent;

type ProviderEvents = Record<string, UsageEvent[] | undefined>;

type CCStatisticsResult = UsageHistoryResult;

interface UsageHistoryClientLike {
  collect(options: {
    now: number;
    retentionDays: number;
    roots: Record<string, string[]>;
    fresh?: boolean;
    scanBudgetMs?: number;
  }): Promise<CCStatisticsResult>;
}

interface CCStatisticsOptions {
  now?: number;
  days?: number;
  retentionDays?: number;
  fresh?: boolean;
  scanBudgetMs?: number;
  providerHomes?: ProviderHomes;
  codexHome?: string;
  claudeHome?: string;
  configDir?: string;
  usageHistoryClient?: UsageHistoryClientLike;
  ccStatisticsClient?: UsageHistoryClientLike;
}

interface CommandResult {
  stdout?: string;
  stderr?: string;
}

interface CommandOptions {
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

type CommandRunner = (
  command: string,
  args: string[],
  options?: CommandOptions,
) => Promise<CommandResult>;

interface OpenCodeCommandOptions extends CommandOptions {
  openCodeHome?: string;
  openCodeBin?: string;
  maxBuffer?: number;
}

type OpenCodeCommandRunner = (
  args: string[],
  options?: OpenCodeCommandOptions,
) => Promise<CommandResult>;

interface CollectionOptions extends CCStatisticsOptions {
  codexQuotaReader?: (home: string) => Promise<AccountQuota>;
  days?: number;
  windowMs?: number;
  historyWindowMs?: number;
  source?: string;
  openCodeHome?: string;
  qoderHome?: string;
  openCodeCommandRunner?: OpenCodeCommandRunner;
}

interface TimeOptions {
  now?: number;
}

interface TimelineOptions extends TimeOptions {
  windowMs?: number;
  bucketCount?: number;
  alignToBucket?: boolean;
}

interface ProviderUsageOptions extends TimeOptions {
  windowMs?: number;
  historyWindowMs?: number;
  source?: string;
}

interface DailyUsageOptions extends TimeOptions {
  days?: number;
}

interface UsageDayOptions {
  date?: unknown;
  agentLabels?: Map<string, string>;
}

interface OpenCodeEventOptions extends TimeOptions {
  cutoffMs?: number;
}

interface OpenCodeCollectOptions extends OpenCodeEventOptions {
  openCodeCommandRunner?: OpenCodeCommandRunner;
}

interface OpenCodeSession {
  id: string;
  openCodeHome: string;
  updatedAt: number;
}

interface OpenCodeSessionCacheEntry {
  updatedAt: number;
  events: UsageEvent[];
}

interface TokenUsageSummary {
  available: boolean;
  windowMs: number;
  source: string;
  totalTokens: number | null;
  tokensPerMinute: number | null;
  eventCount: number;
  sampledAt: number;
  partial?: boolean;
  reason?: string;
}

interface UsageProviderCoverage extends DataRecord {
  available: boolean;
  homeCount: number;
  provider: string;
  providerName: string;
  source: string;
  exportCount?: number;
  fileCount?: number;
  partial?: boolean;
  reason?: string;
  sessionCount?: number;
}

interface DailyUsagePoint extends TokenBreakdown {
  date: string;
  providers: Record<string, TokenBreakdown>;
}

interface HourUsagePoint extends TokenBreakdown {
  hour: number;
  label: string;
  agents: Record<string, TokenBreakdown>;
}

interface UsageAgent extends TokenBreakdown {
  key: string;
  provider: string;
  sessionId: string;
  label: string;
}

interface AgentManagerLike {
  systemMonitor?: SystemMonitorLike;
  getState?(): { agents?: unknown };
  getAgentUsageSnapshots?(options: { now: number; windowMs: number }): unknown;
}

interface SystemMonitorLike {
  getSystemStats(): Promise<unknown>;
}

interface UsageMonitorOptions extends CollectionOptions {
  quotaBudgetMs?: number;
  agentManager?: AgentManagerLike;
  systemMonitor?: SystemMonitorLike;
  commandRunner?: CommandRunner;
  getProviderHomes?: () => ProviderHomes;
  dailyDays?: number;
  dailyCacheMs?: number;
  liveDayCacheMs?: number;
}

interface UsageReadOptions extends TimeOptions {
  force?: boolean;
  fresh?: boolean;
  live?: boolean;
  windowMs?: number;
  historyWindowMs?: number;
}

function asRecord(value: unknown): DataRecord | null {
  return typeof value === 'object' && value !== null ? value as DataRecord : null;
}

const execFileAsync = promisify(execFile);

const USAGE_WINDOW_MS = 5 * 60 * 1000;
const USAGE_TIMELINE_WINDOW_MS = 24 * 60 * 60 * 1000;
const USAGE_TIMELINE_BUCKET_COUNT = 24;
const USAGE_LIVE_TIMELINE_WINDOW_MS = 60 * 60 * 1000;
const USAGE_LIVE_TIMELINE_BUCKET_COUNT = 60;
const USAGE_DAILY_DAYS = 52 * 7;
const USAGE_DAILY_CACHE_MS = 15_000;
const USAGE_LIVE_DAY_CACHE_MS = 5 * 1000;
const USAGE_FOREGROUND_SCAN_BUDGET_MS = 500;
const COMMAND_TIMEOUT_MS = 2500;
const OPENCODE_COMMAND_TIMEOUT_MS = 20_000;
const OPENCODE_EXPORT_CONCURRENCY = 4;
const OPENCODE_SESSION_LIMIT = 5000;
const OPENCODE_SESSION_CACHE_LIMIT = 5000;
const openCodeSessionEventCache = new Map<string, OpenCodeSessionCacheEntry>();

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : null;
}

function roundRate(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}

function normalizeEpochMs(value: unknown): number | null {
  const numberValue = numberOrNull(value);
  if (numberValue === null || numberValue <= 0) return null;
  return numberValue < 10_000_000_000 ? numberValue * 1000 : numberValue;
}

function parseTimestampMs(value: unknown): number | null {
  if (!value) return null;
  if (typeof value === 'number') return normalizeEpochMs(value);
  const parsed = Date.parse(value as string);
  return Number.isFinite(parsed) ? parsed : null;
}

function tokenUsageSummary({
  totalTokens,
  eventCount,
  source,
  windowMs,
  sampledAt,
}: {
  totalTokens: number;
  eventCount: number;
  source: string;
  windowMs: number;
  sampledAt: number;
}): TokenUsageSummary {
  const windowMinutes = Math.max(1, windowMs / 60_000);
  return {
    available: true,
    windowMs,
    source,
    totalTokens,
    tokensPerMinute: roundRate(totalTokens / windowMinutes),
    eventCount,
    sampledAt,
  };
}

function emptyTokenBreakdown(): TokenBreakdown {
  return {
    totalTokens: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    unattributedTokens: 0,
  };
}

function tokenBreakdownFromOpenCode(tokens: unknown): TokenBreakdown {
  if (!tokens || typeof tokens !== 'object') return emptyTokenBreakdown();
  const source = tokens as DataRecord;
  const cache = asRecord(source.cache);
  const inputTokens = Math.max(0, numberOrNull(source.input) ?? 0);
  const outputTokens = Math.max(0, numberOrNull(source.output) ?? 0)
    + Math.max(0, numberOrNull(source.reasoning) ?? 0);
  const cacheReadTokens = Math.max(0, numberOrNull(cache?.read) ?? 0);
  const cacheWriteTokens = Math.max(0, numberOrNull(cache?.write) ?? 0);
  const componentTotal = inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens;
  const explicitTotal = numberOrNull(source.total);
  const totalTokens = Math.max(0, explicitTotal ?? componentTotal);
  return {
    totalTokens,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    unattributedTokens: Math.max(0, totalTokens - componentTotal),
  };
}

function providerHomePaths(
  providerHomes: ProviderHomes | undefined,
  provider: string,
  fallbackPath: string,
): string[] {
  const configured = providerHomes && Array.isArray(providerHomes[provider])
    ? providerHomes[provider]
    : [];
  const candidates = configured.length > 0 ? configured : [fallbackPath];
  return Array.from(new Set(candidates.map((home): string => {
    if (typeof home === 'string') return home;
    return home && typeof home.path === 'string' ? home.path : '';
  }).filter(Boolean)));
}

function providerHomeOverride(
  options: CCStatisticsOptions & Pick<CollectionOptions, 'openCodeHome' | 'qoderHome'>,
  provider: ProviderId,
): string | undefined {
  const legacyOverrides: Partial<Record<ProviderId, string | undefined>> = {
    codex: options.codexHome,
    claude: options.claudeHome,
    opencode: options.openCodeHome,
    qoder: options.qoderHome,
  };
  return legacyOverrides[provider];
}

function usageProviderHomePaths(
  options: CCStatisticsOptions & Pick<CollectionOptions, 'openCodeHome' | 'qoderHome'>,
): Map<ProviderId, string[]> {
  return new Map(listProviderAdapters().map(adapter => [
    adapter.id,
    providerHomePaths(
      options.providerHomes,
      adapter.id,
      providerHomeOverride(options, adapter.id)
        || path.join(os.homedir(), adapter.usage.defaultHomeDirectory),
    ),
  ]));
}

function ccStatisticsRoots(options: CCStatisticsOptions = {}): Record<string, string[]> {
  const homePaths = usageProviderHomePaths(options);
  return Object.fromEntries(listProviderAdapters().flatMap(adapter => {
    const collection = adapter.usage.collection;
    if (collection.kind !== 'local-history') return [];
    const homes = homePaths.get(adapter.id) || [];
    return [[
      adapter.id,
      homes.flatMap(home => collection.rootDirectories.map(directory => (
        path.join(home, directory)
      ))),
    ]];
  }));
}

function ccStatisticsClient(options: CCStatisticsOptions = {}): UsageHistoryClientLike {
  return options.usageHistoryClient || options.ccStatisticsClient || new UsageHistoryClient({
    configDir: options.configDir || path.join(os.homedir(), '.farming'),
  });
}

function unavailableCCStatisticsResult(error: unknown, now: number): CCStatisticsResult {
  const reason = commandUnavailable(error);
  return {
    schemaVersion: 1,
    source: 'local usage history unavailable',
    sampledAt: now,
    providers: Object.fromEntries(listProviderAdapters().flatMap(adapter => (
      adapter.usage.collection.kind === 'local-history'
        ? [[adapter.id, { events: [], quotaCandidates: [], available: false, reason, fileCount: 0 }]]
        : []
    ))),
    cache: { errors: 1 },
  };
}

async function collectCCStatistics(options: CCStatisticsOptions = {}) {
  const now = options.now ?? Date.now();
  const roots = ccStatisticsRoots(options);
  try {
    const result = await ccStatisticsClient(options).collect({
      now,
      retentionDays: options.retentionDays ?? USAGE_DAILY_DAYS,
      roots,
      fresh: options.fresh,
      scanBudgetMs: options.scanBudgetMs,
    });
    return { result, roots };
  } catch (error) {
    return { result: unavailableCCStatisticsResult(error, now), roots };
  }
}

function ccStatisticsProviderEvents(
  result: CCStatisticsResult,
  provider: string,
): UsageEvent[] {
  const providers = result?.providers as Record<string, UsageHistoryProvider | undefined>;
  return (providers?.[provider]?.events || []).map(event => attributeUsageEvent(
    event,
    provider,
    String(event.sessionId || 'unattributed'),
  ));
}

function addTokenBreakdown(
  target: TokenBreakdown,
  source: DataRecord | null | undefined,
): TokenBreakdown {
  type TokenBreakdownField =
    | 'totalTokens'
    | 'inputTokens'
    | 'outputTokens'
    | 'cacheReadTokens'
    | 'cacheWriteTokens'
    | 'unattributedTokens';
  for (const field of Object.keys(emptyTokenBreakdown()) as TokenBreakdownField[]) {
    target[field] += Math.max(0, numberOrNull(source?.[field]) ?? 0);
  }
  return target;
}

function usageAgentLabel(provider: string, agentId: string): string {
  const providerName = getProviderAdapter(provider)?.displayName || provider;
  if (!agentId || agentId === 'unattributed') return providerName;
  const shortId = agentId.length > 12 ? `…${agentId.slice(-6)}` : agentId;
  return `${providerName} · ${shortId}`;
}

function attributeUsageEvent(
  event: UsageEvent,
  provider: string,
  agentId: string,
): UsageEvent {
  return {
    ...event,
    agentId,
    agentLabel: usageAgentLabel(provider, agentId),
  };
}

function buildUsageTimeline(
  providerEvents: ProviderEvents,
  options: TimelineOptions = {},
) {
  const now = options.now ?? Date.now();
  const windowMs = Math.max(60_000, options.windowMs ?? USAGE_TIMELINE_WINDOW_MS);
  const bucketCount = Math.max(1, Math.floor(options.bucketCount ?? USAGE_TIMELINE_BUCKET_COUNT));
  const bucketMs = windowMs / bucketCount;
  const endAt = options.alignToBucket
    ? Math.ceil(now / bucketMs) * bucketMs
    : now;
  const startAt = endAt - windowMs;
  const providerNames = Object.keys(providerEvents || {});
  const points = Array.from({ length: bucketCount }, (_, index) => ({
    startedAt: Math.round(startAt + index * bucketMs),
    endedAt: Math.round(startAt + (index + 1) * bucketMs),
    totalTokens: 0,
    tokensPerMinute: 0,
    providers: Object.fromEntries(providerNames.map(provider => [provider, 0])),
  }));

  for (const provider of providerNames) {
    for (const event of providerEvents[provider] || []) {
      const timestamp = parseTimestampMs(event?.timestamp);
      const totalTokens = Math.max(0, numberOrNull(event?.totalTokens) ?? 0);
      if (!timestamp || totalTokens <= 0 || timestamp < startAt || timestamp > now) continue;
      const index = Math.min(bucketCount - 1, Math.max(0, Math.floor((timestamp - startAt) / bucketMs)));
      points[index].providers[provider] += totalTokens;
      points[index].totalTokens += totalTokens;
    }
  }

  const bucketMinutes = bucketMs / 60_000;
  let totalTokens = 0;
  let peakTokensPerMinute = 0;
  let activeBucketCount = 0;
  for (const point of points) {
    point.tokensPerMinute = roundRate(point.totalTokens / bucketMinutes);
    totalTokens += point.totalTokens;
    peakTokensPerMinute = Math.max(peakTokensPerMinute, point.tokensPerMinute);
    if (point.totalTokens > 0) activeBucketCount += 1;
  }

  return {
    source: 'local provider token events',
    sampledAt: now,
    startAt,
    endAt,
    windowMs,
    bucketMs,
    bucketCount,
    totalTokens,
    averageTokensPerMinute: roundRate(totalTokens / (windowMs / 60_000)),
    peakTokensPerMinute: roundRate(peakTokensPerMinute),
    activeBucketCount,
    points,
  };
}

function providerUsageFromEvents(
  events: UsageEvent[] | null | undefined,
  options: ProviderUsageOptions = {},
) {
  const now = options.now ?? Date.now();
  const windowMs = options.windowMs ?? USAGE_WINDOW_MS;
  const historyWindowMs = options.historyWindowMs ?? USAGE_TIMELINE_WINDOW_MS;
  let totalTokens = 0;
  let eventCount = 0;
  const tokenEvents: UsageEvent[] = [];
  for (const event of Array.isArray(events) ? events : []) {
    const timestamp = parseTimestampMs(event?.timestamp);
    const eventTokens = Math.max(0, numberOrNull(event?.totalTokens) ?? 0);
    if (!timestamp || eventTokens <= 0 || timestamp > now) continue;
    if (timestamp >= now - historyWindowMs) tokenEvents.push(event);
    if (timestamp >= now - windowMs) {
      totalTokens += eventTokens;
      eventCount += 1;
    }
  }
  return {
    tokenUsage: tokenUsageSummary({
      totalTokens,
      eventCount,
      source: options.source || 'local provider token events',
      windowMs,
      sampledAt: now,
    }),
    tokenEvents,
  };
}

async function defaultCommandRunner(
  command: string,
  args: string[],
  options: CommandOptions = {},
): Promise<CommandResult> {
  const pending = execFileAsync(command, args, {
    signal: options.signal,
    timeout: options.timeoutMs ?? COMMAND_TIMEOUT_MS,
    windowsHide: true,
    env: options.env,
  });
  // Probes have no input. Print-mode CLIs can wait for piped stdin to reach EOF.
  pending.child?.stdin?.end();
  const result = await pending;

  return {
    stdout: String(result.stdout || ''),
    stderr: String(result.stderr || ''),
  };
}

function commandUnavailable(error: unknown): string {
  if (!error) return 'Unavailable';
  const details = asRecord(error);
  if (details?.code === 'ENOENT') return 'Command not found';
  const stderr = String(details?.stderr || '').trim();
  const stdout = String(details?.stdout || '').trim();
  return stderr || stdout || String(details?.message || '') || 'Unavailable';
}

async function readCodexAuthStatus(commandRunner: CommandRunner = defaultCommandRunner) {
  try {
    const result = await commandRunner('codex', ['login', 'status'], { timeoutMs: COMMAND_TIMEOUT_MS });
    const status = `${result.stdout || ''}${result.stderr || ''}`.trim().split(/\r?\n/).filter(Boolean).join(' ');
    return {
      available: true,
      status: status || 'Available',
      source: 'codex login status',
    };
  } catch (error) {
    return {
      available: false,
      status: commandUnavailable(error),
      source: 'codex login status',
    };
  }
}

async function readClaudeAuthStatus(commandRunner: CommandRunner = defaultCommandRunner) {
  try {
    const result = await commandRunner('claude', ['auth', 'status', '--json'], { timeoutMs: COMMAND_TIMEOUT_MS });
    const parsed = JSON.parse((result.stdout || result.stderr || '{}').trim() || '{}') as DataRecord;
    const loggedIn = parsed.loggedIn === true;
    const statusParts = [
      loggedIn ? 'logged in' : 'logged out',
      parsed.authMethod,
      parsed.apiProvider,
    ].filter(Boolean);

    return {
      available: true,
      status: statusParts.join(' / ') || 'Available',
      loggedIn,
      authMethod: parsed.authMethod || '',
      apiProvider: parsed.apiProvider || '',
      source: 'claude auth status --json',
    };
  } catch (error) {
    return {
      available: false,
      status: commandUnavailable(error),
      loggedIn: false,
      authMethod: '',
      apiProvider: '',
      source: 'claude auth status --json',
    };
  }
}

function localDateKey(timestamp: unknown): string {
  const date = new Date(timestamp as string | number | Date);
  if (!Number.isFinite(date.getTime())) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function buildDailyUsage(
  providerEvents: ProviderEvents,
  options: DailyUsageOptions = {},
) {
  const now = options.now ?? Date.now();
  const days = Math.max(1, Math.floor(options.days ?? USAGE_DAILY_DAYS));
  const cursor = new Date(now);
  cursor.setHours(0, 0, 0, 0);
  cursor.setDate(cursor.getDate() - days + 1);
  const points: DailyUsagePoint[] = [];
  const byDate = new Map<string, DailyUsagePoint>();
  const providerNames = Object.keys(providerEvents || {});

  for (let index = 0; index < days; index += 1) {
    const date = localDateKey(cursor.getTime());
    const point: DailyUsagePoint = {
      date,
      ...emptyTokenBreakdown(),
      providers: Object.fromEntries(providerNames.map(provider => [provider, emptyTokenBreakdown()])),
    };
    points.push(point);
    byDate.set(date, point);
    cursor.setDate(cursor.getDate() + 1);
  }

  for (const provider of providerNames) {
    for (const event of providerEvents[provider] || []) {
      const timestamp = parseTimestampMs(event?.timestamp);
      if (timestamp === null || timestamp > now) continue;
      const point = byDate.get(localDateKey(timestamp));
      if (!point) continue;
      addTokenBreakdown(point, event);
      addTokenBreakdown(point.providers[provider], event);
    }
  }

  const sumRange = (count: number): number => points
    .slice(Math.max(0, points.length - count))
    .reduce((total, point) => total + point.totalTokens, 0);
  const peak = points.reduce<DailyUsagePoint | null>((best, point) => (
    !best || point.totalTokens > best.totalTokens ? point : best
  ), null);

  return {
    source: 'local provider token events',
    sampledAt: now,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'local',
    days,
    startDate: points[0]?.date || '',
    endDate: points[points.length - 1]?.date || '',
    summary: {
      todayTokens: sumRange(1),
      sevenDayTokens: sumRange(7),
      thirtyDayTokens: sumRange(30),
      periodTokens: sumRange(days),
      peakDate: peak?.date || '',
      peakTokens: peak?.totalTokens || 0,
    },
    points,
  };
}

function buildUsageDayDetail(
  providerEvents: ProviderEvents,
  options: UsageDayOptions = {},
) {
  const date = String(options.date || '').trim();
  const parts = date.split('-').map(Number);
  const dateProbe = parts.length === 3
    ? new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0, 0)
    : null;
  if (!dateProbe || localDateKey(dateProbe.getTime()) !== date) {
    throw new RangeError('Usage day must be a valid local date in YYYY-MM-DD format.');
  }

  const providerNames = Object.keys(providerEvents || {});
  const hours: HourUsagePoint[] = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: String(hour).padStart(2, '0'),
    ...emptyTokenBreakdown(),
    agents: {},
  }));
  const providers: Record<string, TokenBreakdown> = Object.fromEntries(
    providerNames.map(provider => [provider, emptyTokenBreakdown()]),
  );
  const total = emptyTokenBreakdown();
  const agents = new Map<string, UsageAgent>();
  const agentLabels = options.agentLabels instanceof Map ? options.agentLabels : new Map();

  for (const provider of providerNames) {
    for (const event of providerEvents[provider] || []) {
      const timestamp = parseTimestampMs(event?.timestamp);
      if (timestamp === null || localDateKey(timestamp) !== date) continue;
      const hour = new Date(timestamp as number).getHours();
      if (!Number.isInteger(hour) || hour < 0 || hour > 23) continue;
      const agentId = String(event?.agentId || 'unattributed');
      const agentKey = `${provider}:${agentId}`;
      let agent = agents.get(agentKey);
      if (!agent) {
        agent = {
          key: agentKey,
          provider,
          sessionId: agentId === 'unattributed' ? '' : agentId,
          label: agentLabels.get(agentKey) || event?.agentLabel || usageAgentLabel(provider, agentId),
          ...emptyTokenBreakdown(),
        };
        agents.set(agentKey, agent);
      }
      if (!hours[hour].agents[agentKey]) hours[hour].agents[agentKey] = emptyTokenBreakdown();
      addTokenBreakdown(hours[hour], event);
      addTokenBreakdown(hours[hour].agents[agentKey], event);
      addTokenBreakdown(providers[provider], event);
      addTokenBreakdown(agent, event);
      addTokenBreakdown(total, event);
    }
  }

  return {
    source: 'local provider token events',
    date,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'local',
    total,
    hours,
    providers,
    agents: Array.from(agents.values()).sort((left, right) => (
      right.totalTokens - left.totalTokens || left.label.localeCompare(right.label)
    )),
  };
}

async function defaultOpenCodeCommandRunner(
  args: string[],
  options: OpenCodeCommandOptions = {},
): Promise<CommandResult> {
  const env = { ...process.env };
  if (options.openCodeHome) env.OPENCODE_CONFIG_DIR = options.openCodeHome;
  const result = await execFileAsync(
    options.openCodeBin || process.env.FARMING_OPENCODE_BIN || 'opencode',
    args,
    {
      env,
      timeout: options.timeoutMs ?? OPENCODE_COMMAND_TIMEOUT_MS,
      maxBuffer: options.maxBuffer ?? 64 * 1024 * 1024,
      windowsHide: true,
    },
  );
  return { stdout: String(result.stdout || ''), stderr: String(result.stderr || '') };
}

function openCodeTokenEventsFromExport(
  sessionExport: unknown,
  options: OpenCodeEventOptions = {},
): UsageEvent[] {
  const cutoffMs = options.cutoffMs ?? 0;
  const now = options.now ?? Date.now();
  const events: UsageEvent[] = [];
  const exported = asRecord(sessionExport);
  for (const messageValue of Array.isArray(exported?.messages) ? exported.messages : []) {
    const message = asRecord(messageValue);
    const info = asRecord(message?.info);
    const time = asRecord(info?.time);
    if (info?.role !== 'assistant' || !info.tokens) continue;
    const timestamp = parseTimestampMs(time?.completed ?? time?.created);
    if (!timestamp || timestamp < cutoffMs || timestamp > now) continue;
    const breakdown = tokenBreakdownFromOpenCode(info.tokens);
    if (breakdown.totalTokens > 0) events.push({ timestamp, ...breakdown });
  }
  return events;
}

function cacheOpenCodeSessionEvents(cacheKey: string, value: OpenCodeSessionCacheEntry): void {
  openCodeSessionEventCache.delete(cacheKey);
  openCodeSessionEventCache.set(cacheKey, value);
  while (openCodeSessionEventCache.size > OPENCODE_SESSION_CACHE_LIMIT) {
    const oldestKey = openCodeSessionEventCache.keys().next().value;
    if (oldestKey === undefined) break;
    openCodeSessionEventCache.delete(oldestKey);
  }
}

async function collectOpenCodeDailyEvents(
  homePaths: string[],
  options: OpenCodeCollectOptions = {},
) {
  const now = options.now ?? Date.now();
  const cutoffMs = options.cutoffMs ?? 0;
  const commandRunner = options.openCodeCommandRunner || defaultOpenCodeCommandRunner;
  const sessions: OpenCodeSession[] = [];
  const seenSessionIds = new Set<string>();
  let successfulHomes = 0;
  let successfulExports = 0;
  let partial = false;
  let reason = '';

  for (const openCodeHome of homePaths) {
    try {
      const result = await commandRunner([
        'session', 'list', '--format', 'json', '--max-count', String(OPENCODE_SESSION_LIMIT),
      ], { openCodeHome, timeoutMs: OPENCODE_COMMAND_TIMEOUT_MS });
      const listed = JSON.parse(String(result?.stdout || '[]')) as unknown;
      if (!Array.isArray(listed)) throw new Error('OpenCode session list was not an array');
      successfulHomes += 1;
      if (listed.length >= OPENCODE_SESSION_LIMIT) {
        partial = true;
        reason = reason
          || `OpenCode returned the ${OPENCODE_SESSION_LIMIT.toLocaleString('en-US')} session limit; older sessions may be omitted.`;
      }
      for (const sessionValue of listed) {
        const session = asRecord(sessionValue);
        const id = typeof session?.id === 'string' ? session.id.trim() : '';
        const updatedAt = parseTimestampMs(session?.updated ?? session?.created);
        if (!id || seenSessionIds.has(id) || (updatedAt && updatedAt < cutoffMs)) continue;
        seenSessionIds.add(id);
        sessions.push({ id, openCodeHome, updatedAt: updatedAt || 0 });
      }
    } catch (error) {
      partial = true;
      reason = reason || commandUnavailable(error);
    }
  }

  const events: UsageEvent[] = [];
  let nextSessionIndex = 0;
  const worker = async () => {
    while (nextSessionIndex < sessions.length) {
      const session = sessions[nextSessionIndex];
      nextSessionIndex += 1;
      const cacheKey = `${session.openCodeHome}:${session.id}`;
      const cached = openCodeSessionEventCache.get(cacheKey);
      if (cached?.updatedAt === session.updatedAt) {
        cacheOpenCodeSessionEvents(cacheKey, cached);
        successfulExports += 1;
        events.push(...cached.events);
        continue;
      }
      try {
        const result = await commandRunner(
          ['export', session.id, '--pure', '--sanitize'],
          { openCodeHome: session.openCodeHome, timeoutMs: OPENCODE_COMMAND_TIMEOUT_MS },
        );
        const exported = JSON.parse(String(result?.stdout || '{}')) as unknown;
        // Cache source events, not a time-filtered observation: a later read may
        // include records whose timestamp is ahead of this read's clock.
        const sessionEvents = openCodeTokenEventsFromExport(exported, { cutoffMs: 0, now: Infinity })
          .map(event => attributeUsageEvent(event, 'opencode', session.id));
        successfulExports += 1;
        cacheOpenCodeSessionEvents(
          cacheKey,
          { updatedAt: session.updatedAt, events: sessionEvents },
        );
        events.push(...sessionEvents);
      } catch (error) {
        partial = true;
        reason = reason || commandUnavailable(error);
      }
    }
  };
  await Promise.all(Array.from(
    { length: Math.min(OPENCODE_EXPORT_CONCURRENCY, sessions.length) },
    () => worker(),
  ));

  return {
    events: events.filter(event => {
      const timestamp = parseTimestampMs(event.timestamp);
      return timestamp !== null && timestamp >= cutoffMs && timestamp <= now;
    }),
    partial,
    available: !partial
      && successfulHomes === homePaths.length
      && (sessions.length === 0 || successfulExports === sessions.length),
    reason,
    sessionCount: sessions.length,
    exportCount: successfulExports,
  };
}

type UsageProviderAdapter = ProviderAdapter;
type SessionExportResult = Awaited<ReturnType<typeof collectOpenCodeDailyEvents>>;
type SessionUsageExportCollectorId = Extract<
  ProviderAdapter['usage']['collection'],
  { kind: 'session-export' }
>['collector'];

type SessionUsageExportCollector = (
    homePaths: string[],
    options: { cutoffMs: number; now: number; openCodeCommandRunner?: OpenCodeCommandRunner },
  ) => Promise<SessionExportResult>;

const SESSION_USAGE_EXPORT_COLLECTORS: Readonly<
  Record<SessionUsageExportCollectorId, SessionUsageExportCollector>
> = Object.freeze({
  'opencode-session-export': (homePaths: string[], options: OpenCodeCollectOptions) => (
      collectOpenCodeDailyEvents(homePaths, options)
  ),
});

function sessionUsageExportCollector(
  id: SessionUsageExportCollectorId,
): SessionUsageExportCollector {
  return SESSION_USAGE_EXPORT_COLLECTORS[id];
}

function providerUsageCoverage(
  adapter: UsageProviderAdapter,
  context: {
    homePaths: ReadonlyMap<ProviderId, string[]>;
    localHistory: CCStatisticsResult;
    sessionExports: ReadonlyMap<ProviderId, SessionExportResult>;
  },
): UsageProviderCoverage {
  const policy = adapter.usage;
  const homeCount = context.homePaths.get(adapter.id)?.length || 0;
  if (policy.collection.kind === 'local-history') {
    const providers = context.localHistory.providers as Record<string, UsageHistoryProvider | undefined>;
    const provider = providers[adapter.id];
    const partial = provider?.partial === true;
    return {
      provider: adapter.id,
      providerName: policy.coverageName || adapter.displayName,
      available: provider?.available === true,
      homeCount,
      fileCount: provider?.fileCount || 0,
      partial,
      source: provider?.source || context.localHistory.source || policy.source,
      ...(provider?.reason
        ? { reason: provider.reason }
        : partial
          ? { reason: `${adapter.displayName} local usage history is still syncing.` }
          : !provider
            ? { reason: `${adapter.displayName} local history parser is unavailable.` }
            : {}),
    };
  }
  if (policy.collection.kind === 'session-export') {
    const exported = context.sessionExports.get(adapter.id);
    return {
      provider: adapter.id,
      providerName: policy.coverageName || adapter.displayName,
      available: exported?.available === true,
      homeCount,
      sessionCount: exported?.sessionCount || 0,
      exportCount: exported?.exportCount || 0,
      partial: exported?.partial === true,
      source: policy.source,
      ...(exported?.reason ? { reason: exported.reason } : {}),
    };
  }
  return {
    provider: adapter.id,
    providerName: policy.coverageName || adapter.displayName,
    available: false,
    homeCount,
    source: policy.coverageSource || policy.source,
    reason: policy.tokenUnavailableReason || `${adapter.displayName} usage telemetry is unavailable.`,
  };
}

async function collectUsageHistory(options: CollectionOptions = {}) {
  const now = options.now ?? Date.now();
  const days = options.days ?? USAGE_DAILY_DAYS;
  const cutoff = new Date(now);
  cutoff.setHours(0, 0, 0, 0);
  cutoff.setDate(cutoff.getDate() - days);
  const homePaths = usageProviderHomePaths(options);
  const exportAdapters = listProviderAdapters().filter(adapter => (
    adapter.usage.collection.kind === 'session-export'
  ));
  const [ccStatistics, sessionExportEntries] = await Promise.all([
    collectCCStatistics({ ...options, now, days }),
    Promise.all(exportAdapters.map(async adapter => {
      if (adapter.usage.collection.kind !== 'session-export') {
        throw new Error(`Invalid usage export adapter: ${adapter.id}`);
      }
      const collector = sessionUsageExportCollector(adapter.usage.collection.collector);
      return [
        adapter.id,
        await collector(homePaths.get(adapter.id) || [], {
          now,
          cutoffMs: cutoff.getTime(),
          openCodeCommandRunner: options.openCodeCommandRunner,
        }),
      ] as const;
    })),
  ]);
  const sessionExports = new Map<ProviderId, SessionExportResult>(sessionExportEntries);
  const providerEvents: ProviderEvents = {};
  for (const adapter of listProviderAdapters()) {
    if (adapter.usage.collection.kind === 'local-history') {
      providerEvents[adapter.id] = ccStatisticsProviderEvents(ccStatistics.result, adapter.id);
    } else if (adapter.usage.collection.kind === 'session-export') {
      providerEvents[adapter.id] = sessionExports.get(adapter.id)?.events || [];
    }
  }
  for (const id of Object.keys(providerEvents)) {
    providerEvents[id] = providerEvents[id]?.filter(event => {
      const timestamp = parseTimestampMs(event.timestamp);
      return timestamp !== null && timestamp <= now;
    });
  }
  const coverage = listProviderAdapters().map(adapter => providerUsageCoverage(adapter, {
    homePaths,
    localHistory: ccStatistics.result,
    sessionExports,
  }));
  const coverageByProvider = new Map(coverage.map(entry => [entry.provider, entry]));
  const syncing = ccStatistics.result.cache?.scan_complete === false;
  const partial = syncing || Number(ccStatistics.result.cache?.errors) > 0 || listProviderAdapters().some(adapter => {
    const providerCoverage = coverageByProvider.get(adapter.id);
    if (adapter.usage.collection.kind === 'local-history') {
      const rawProvider = (ccStatistics.result.providers as Record<string, UsageHistoryProvider | undefined>)?.[adapter.id];
      return !rawProvider
        || providerCoverage?.partial === true
        || (providerCoverage?.available !== true && Number(providerCoverage?.fileCount) > 0);
    }
    return adapter.usage.collection.kind === 'session-export' && providerCoverage?.partial === true;
  });
  return {
    daily: {
      ...buildDailyUsage(providerEvents, { now, days }),
      partial,
      syncing,
      coverage,
      ccStatisticsCache: ccStatistics.result.cache,
    },
    providerEvents,
    coverage,
  };
}

async function collectDailyUsage(options: CollectionOptions = {}) {
  return (await collectUsageHistory(options)).daily;
}

async function collectCodexUsage(options: CollectionOptions = {}) {
  const now = options.now ?? Date.now();
  const windowMs = options.windowMs ?? USAGE_WINDOW_MS;
  const historyWindowMs = options.historyWindowMs ?? USAGE_TIMELINE_WINDOW_MS;
  const ccStatistics = await collectCCStatistics({
    ...options,
    now,
    days: options.days ?? USAGE_DAILY_DAYS,
  });
  const provider = ccStatistics.result.providers.codex;
  const providerSource = provider.source || ccStatistics.result.source;
  const events = ccStatisticsProviderEvents(ccStatistics.result, 'codex');
  const quota = { available: false, source: 'Codex account/rateLimits/read', reason: 'Session logs do not establish account quota.' };
  const usage = providerUsageFromEvents(events, {
    now,
    windowMs,
    historyWindowMs,
    source: providerSource,
  });
  if (provider.available !== true || provider.partial === true) {
    usage.tokenUsage.available = false;
    usage.tokenUsage.partial = provider.partial === true;
    usage.tokenUsage.totalTokens = null;
    usage.tokenUsage.tokensPerMinute = null;
    usage.tokenUsage.reason = provider.reason || (provider.partial === true
      ? 'Local usage history is still syncing.'
      : 'Local usage history is unavailable.');
  }

  return {
    quota,
    ...usage,
  };
}

async function collectClaudeUsage(options: CollectionOptions = {}) {
  const now = options.now ?? Date.now();
  const windowMs = options.windowMs ?? USAGE_WINDOW_MS;
  const historyWindowMs = options.historyWindowMs ?? USAGE_TIMELINE_WINDOW_MS;
  const ccStatistics = await collectCCStatistics({
    ...options,
    now,
    days: options.days ?? USAGE_DAILY_DAYS,
  });
  const provider = ccStatistics.result.providers.claude;
  const providerSource = provider.source || ccStatistics.result.source;
  const events = ccStatisticsProviderEvents(ccStatistics.result, 'claude');
  const usage = providerUsageFromEvents(events, {
    now,
    windowMs,
    historyWindowMs,
    source: providerSource,
  });
  if (provider.available !== true || provider.partial === true) {
    usage.tokenUsage.available = false;
    usage.tokenUsage.partial = provider.partial === true;
    usage.tokenUsage.totalTokens = null;
    usage.tokenUsage.tokensPerMinute = null;
    usage.tokenUsage.reason = provider.reason || (provider.partial === true
      ? 'Local usage history is still syncing.'
      : 'Local usage history is unavailable.');
  }

  return {
    quota: {
      available: false,
      source: 'claude auth status',
      reason: 'Claude Code auth/status output does not expose usage remaining.',
    },
    ...usage,
  };
}

async function agyAuthFingerprint(home: string): Promise<string> {
  const candidates = [
    'antigravity-oauth-token',
    'antigravity_state.pbtxt',
    'oauth_creds.json',
    'google_accounts.json',
  ];
  const hash = crypto.createHash('sha256').update(home);
  for (const name of candidates) {
    const file = path.join(home, name);
    let handle: Awaited<ReturnType<typeof fs.promises.open>> | null = null;
    try {
      handle = await fs.promises.open(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | fs.constants.O_NOFOLLOW);
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > 1024 * 1024) {
        hash.update(`|${name}:nonfile`);
        continue;
      }
      const buffer = Buffer.alloc(stat.size);
      const { bytesRead } = await handle.read(buffer, 0, stat.size, 0);
      hash.update(`|${name}:${bytesRead}:`).update(buffer.subarray(0, bytesRead));
    } catch {
      hash.update(`|${name}:missing`);
    } finally {
      await handle?.close().catch(() => {});
    }
  }
  return hash.digest('hex');
}

async function readAgyAccountQuota(home: string, runner: CommandRunner): Promise<AccountQuota> {
  let source = 'agy usage --json';
  const sampledAt = Date.now();
  const unavailable = (reasonCode: AccountQuota['reasonCode'], reason: string): AccountQuota => ({
    available: false, source, sampledAt, reasonCode, reason,
  });
  let stdout: string;
  try {
    const options = { timeoutMs: COMMAND_TIMEOUT_MS, env: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' } };
    const reported = await runner('agy', ['--version'], options);
    const version = parseCliVersion(reported.stdout || reported.stderr);
    // Older print-mode CLIs can bill /usage as a prompt. Never send it to an unknown version.
    if (!version || compareCliVersions(version, '1.1.11') < 0) {
      return unavailable('unsupported', 'Antigravity 1.1.11 or newer is required for quota.');
    }
    const legacy = compareCliVersions(version, '1.5.22') < 0;
    if (legacy) source = 'agy /usage';
    const args = legacy ? ['-p', '/usage', '--output-format', 'json', '--print-timeout', '10s'] : ['usage', '--json'];
    const result = await runner('agy', [...agyExplicitHomeCliArgs(home), ...args], {
      ...options, timeoutMs: 12_000,
    });
    stdout = result.stdout || '';
  } catch (error) {
    const message = commandUnavailable(error);
    if (asRecord(error)?.code === 'ENOENT') return unavailable('unsupported', 'Antigravity CLI is unavailable.');
    if (/sign in|not logged in|authentication required/i.test(message)) return unavailable('authentication', 'Sign in to this Antigravity Home to read quota.');
    if (/unknown (?:command|subcommand|flag)|not defined/i.test(message)) return unavailable('unsupported', 'This Antigravity CLI does not support quota reads.');
    if (asRecord(error)?.killed) return unavailable('timeout', 'Antigravity quota read timed out.');
    return unavailable('process', 'Antigravity could not read quota for this Home.');
  }
  let payload: DataRecord | null;
  try { payload = asRecord(JSON.parse(stdout)); } catch { payload = null; }
  const command = asRecord(payload?.command);
  const groups = asRecord(command?.data)?.groups;
  const limits: NonNullable<AccountQuota['limits']> = [];
  const gemini: typeof limits = [];
  if (payload?.status === 'SUCCESS' && command?.name === 'usage' && Array.isArray(groups)) {
    for (const group of groups) {
      if (typeof group?.name !== 'string' || !Array.isArray(group.buckets)) continue;
      for (const bucket of group.buckets) {
        if (bucket?.disabled === true) continue;
        const remaining = bucket?.remaining_fraction;
        if (typeof remaining !== 'number' || !Number.isFinite(remaining) || remaining < 0 || remaining > 1) continue;
        if (typeof bucket.window !== 'string') continue;
        const reset = Date.parse(bucket.reset_time);
        const limit = { label: [group.name, bucket.window].join(' · '), usedPercent: (1 - remaining) * 100,
          windowMinutes: bucket.window === 'weekly' ? 10080 : /^(five.hour|5h)$/i.test(bucket.window) ? 300 : null,
          resetsAt: Number.isFinite(reset) && reset > 0 ? reset : null };
        limits.push(limit);
        if (bucket.id ? /^gemini(?:-|$)/i.test(bucket.id) : /^gemini\b/i.test(group.name)) gemini.push(limit);
      }
    }
  }
  return limits.length ? { available: true, source, sampledAt, limits, headline: mostUsed(gemini) ?? mostUsed(limits) }
    : unavailable('invalid-response', 'Antigravity did not return usable quota buckets for this Home.');
}

interface LiveProviderUsageCollector {
  readAuth?(commandRunner: CommandRunner): Promise<unknown>;
  readQuota: (home: string, requests: QuotaRequests, runner: CommandRunner, signal: AbortSignal) => Promise<AccountQuota>;
}

const LIVE_PROVIDER_USAGE_COLLECTORS: Readonly<
  Record<ProviderUsageLiveCollector, LiveProviderUsageCollector>
> = Object.freeze({
  'codex-cli': Object.freeze({
    readAuth: readCodexAuthStatus,
    readQuota: (home: string, requests: QuotaRequests, _: CommandRunner, signal: AbortSignal) =>
      codexQuota(home, requests, undefined, signal),
  }),
  'claude-cli': Object.freeze({
    readAuth: readClaudeAuthStatus,
    readQuota: claudeQuota,
  }),
  'agy-cli': Object.freeze({
    readQuota: async (home: string, requests: QuotaRequests, run: CommandRunner) => {
      const beforeIdentity = await agyAuthFingerprint(home);
      return requests.read('agy-quota', home, beforeIdentity, async () => {
        const quota = await readAgyAccountQuota(home, run);
        const afterIdentity = await agyAuthFingerprint(home);
        if (afterIdentity !== beforeIdentity) {
          throw new QuotaIdentityChangedError('Antigravity credentials changed during quota check.');
        }
        return quota;
      });
    },
  }),
  'opencode-go': Object.freeze({ readQuota: openCodeQuota }),
  'copilot-cli': Object.freeze({ readQuota: copilotQuota }),
});

function liveProviderUsageCollector(
  id: ProviderUsageLiveCollector,
): LiveProviderUsageCollector {
  return LIVE_PROVIDER_USAGE_COLLECTORS[id];
}

type CollectedUsageHistory = Awaited<ReturnType<typeof collectUsageHistory>>;
type UsageDayDetail = ReturnType<typeof buildUsageDayDetail>;

interface DailyUsageCache {
  value: CollectedUsageHistory | null;
  fetchedAt: number;
  pending: Promise<CollectedUsageHistory> | null;
}

interface ProviderUsageObservation {
  auth: unknown;
  quota: { available: boolean; source: string; accounts: AccountQuota[] };
}

function providerUsageSummary(
  adapter: UsageProviderAdapter,
  context: {
    coverage: UsageProviderCoverage | undefined;
    events: UsageEvent[];
    historyWindowMs: number;
    now: number;
    observation: ProviderUsageObservation | undefined;
    windowMs: number;
  },
): DataRecord {
  const policy = adapter.usage;
  const { observation, coverage } = context;
  const complete = coverage?.available === true && coverage.partial !== true;
  const reason = coverage?.reason || (coverage?.partial
    ? 'Local usage history is still syncing.'
    : policy.tokenUnavailableReason || 'Local usage history is unavailable.');
  // Session exports establish local history coverage independently of subscription status.
  const useExportStatus = policy.collection.kind === 'session-export' && !observation?.quota.available;
  const usage = providerUsageFromEvents(context.events, {
    now: context.now, windowMs: context.windowMs, historyWindowMs: context.historyWindowMs,
    source: policy.collection.kind === 'local-history' ? undefined : policy.source,
  });
  return {
    provider: adapter.id,
    providerName: adapter.displayName,
    auth: useExportStatus || !observation ? {
      available: useExportStatus && complete,
      status: useExportStatus && !complete ? reason : policy.authStatus || 'Local sessions',
      source: policy.source,
    } : observation.auth,
    quota: observation?.quota ?? {
      available: false, source: policy.source, reason: policy.quotaUnavailableReason || reason,
    },
    tokenUsage: complete
      ? { ...usage.tokenUsage, available: true, partial: false }
      : { ...usage.tokenUsage, available: false, partial: coverage?.partial === true,
          totalTokens: null, tokensPerMinute: null, reason },
  };
}

class UsageMonitor {
  agentManager: AgentManagerLike | null;
  systemMonitor: SystemMonitorLike | null;
  commandRunner: CommandRunner;
  codexHome: string | undefined;
  claudeHome: string | undefined;
  openCodeHome: string | undefined;
  qoderHome: string | undefined;
  getProviderHomes: (() => ProviderHomes) | null;
  openCodeCommandRunner: OpenCodeCommandRunner | undefined;
  configDir: string;
  ccStatisticsClient: UsageHistoryClientLike;
  windowMs: number;
  dailyDays: number;
  dailyCacheMs: number;
  dailyCache: DailyUsageCache;
  liveDayCacheMs: number;
  foregroundScanBudgetMs: number;
  codexQuotaReader: CollectionOptions['codexQuotaReader'];
  private readonly quotaRequests = new QuotaRequests();
  private readonly quotaBudgetMs: number;
  dailyCacheKey = '';
  dailyGeneration = 0;
  dailyPendingGeneration = 0;

  constructor(options: UsageMonitorOptions = {}) {
    this.quotaBudgetMs = options.quotaBudgetMs ?? 15_000;
    this.codexQuotaReader = options.codexQuotaReader;
    this.agentManager = options.agentManager || null;
    this.systemMonitor = options.systemMonitor || this.agentManager?.systemMonitor || null;
    this.commandRunner = options.commandRunner || defaultCommandRunner;
    this.codexHome = options.codexHome;
    this.claudeHome = options.claudeHome;
    this.openCodeHome = options.openCodeHome;
    this.qoderHome = options.qoderHome;
    this.getProviderHomes = options.getProviderHomes || null;
    this.openCodeCommandRunner = options.openCodeCommandRunner;
    this.configDir = options.configDir || path.join(os.homedir(), '.farming');
    this.ccStatisticsClient = options.usageHistoryClient
      || options.ccStatisticsClient
      || new UsageHistoryClient({ configDir: this.configDir });
    this.windowMs = options.windowMs ?? USAGE_WINDOW_MS;
    this.dailyDays = options.dailyDays ?? USAGE_DAILY_DAYS;
    this.dailyCacheMs = options.dailyCacheMs ?? USAGE_DAILY_CACHE_MS;
    this.dailyCache = { value: null, fetchedAt: 0, pending: null };
    this.liveDayCacheMs = options.liveDayCacheMs ?? USAGE_LIVE_DAY_CACHE_MS;
    this.foregroundScanBudgetMs = options.scanBudgetMs ?? USAGE_FOREGROUND_SCAN_BUDGET_MS;
  }

  invalidateDailyCache(): void {
    this.quotaRequests.invalidate();
    this.dailyGeneration += 1;
    this.dailyCache.fetchedAt = 0;
    this.dailyCache.value = null;
  }

  usageAgentLabels(): Map<string, string> {
    const labels = new Map<string, string>();
    const agents = this.agentManager?.getState?.().agents;
    if (!Array.isArray(agents)) return labels;
    for (const agentValue of agents) {
      const agent = asRecord(agentValue);
      const provider = String(agent?.providerSessionProvider || '').trim();
      const sessionId = String(agent?.providerSessionId || '').trim();
      if (!provider || !sessionId) continue;
      const label = String(
        agent?.customTitle
        || agent?.task
        || agent?.sessionTitle
        || agent?.providerSessionTitle
        || '',
      ).trim();
      if (label) labels.set(`${provider}:${sessionId}`, label);
    }
    return labels;
  }

  buildUsageDay(providerEvents: ProviderEvents, date: unknown): UsageDayDetail {
    return buildUsageDayDetail(providerEvents, {
      date,
      agentLabels: this.usageAgentLabels(),
    });
  }

  getDailyUsage(options: UsageReadOptions = {}): Promise<CollectedUsageHistory> {
    const now = options.now ?? Date.now();
    const providerHomes = this.getProviderHomes ? this.getProviderHomes() : undefined;
    const key = JSON.stringify([localDateKey(now), providerHomes]);
    if (
      !options.force
      && key === this.dailyCacheKey
      && this.dailyCache.value
      && this.dailyCache.value.daily.syncing !== true
      && this.dailyCache.value.daily.partial !== true
      && now - this.dailyCache.fetchedAt <= this.dailyCacheMs
    ) {
      return Promise.resolve(this.dailyCache.value);
    }
    if (this.dailyCache.pending) {
      if (key === this.dailyCacheKey && this.dailyPendingGeneration === this.dailyGeneration && !options.force) return this.dailyCache.pending;
      const pending = this.dailyCache.pending;
      return pending.then(() => this.getDailyUsage({ ...options, force: false }));
    }
    const generation = this.dailyGeneration;
    this.dailyPendingGeneration = generation;
    if (key !== this.dailyCacheKey) this.dailyCache.value = null;
    this.dailyCacheKey = key;
    this.dailyCache.pending = collectUsageHistory({
      codexHome: this.codexHome,
      claudeHome: this.claudeHome,
      openCodeHome: this.openCodeHome,
      qoderHome: this.qoderHome,
      providerHomes,
      openCodeCommandRunner: this.openCodeCommandRunner,
      configDir: this.configDir,
      ccStatisticsClient: this.ccStatisticsClient,
      scanBudgetMs: this.foregroundScanBudgetMs,
      now,
      fresh: options.force === true,
      days: this.dailyDays,
    }).then(value => {
      if (generation === this.dailyGeneration && key === this.dailyCacheKey) {
        this.dailyCache.value = value;
        this.dailyCache.fetchedAt = now;
      }
      return value;
    }).finally(() => {
      this.dailyCache.pending = null;
    });
    return this.dailyCache.pending;
  }

  async getUsageDay(date: unknown, options: UsageReadOptions = {}) {
    const now = options.now ?? Date.now();
    const history = await this.getDailyUsage({ now,
      force: options.fresh === true || (options.live === true && now - this.dailyCache.fetchedAt >= this.liveDayCacheMs),
    });
    const detail = this.buildUsageDay(history.providerEvents, date);
    return { ...detail, sampledAt: history.daily.sampledAt, partial: history.daily.partial,
      syncing: history.daily.syncing, available: history.coverage.some(entry => entry.available),
      reason: history.daily.partial ? 'Some provider history is unavailable; totals may be incomplete.' : undefined };
  }

  async getUsageSummary(options: UsageReadOptions = {}) {
    if (options.fresh || options.force) this.quotaRequests.invalidate();
    const now = options.now ?? Date.now();
    const windowMs = options.windowMs ?? this.windowMs;
    const historyWindowMs = options.historyWindowMs ?? USAGE_TIMELINE_WINDOW_MS;

    const providerHomes = this.getProviderHomes ? this.getProviderHomes() : undefined;
    const liveAdapters = listProviderAdapters().filter(adapter => adapter.usage.liveCollector);
    const [observationEntries, history, systemStats] = await Promise.all([
      Promise.all(liveAdapters.map(async adapter => {
        const collector = liveProviderUsageCollector(adapter.usage.liveCollector!);
        const homes = providerHomePaths(providerHomes, adapter.id,
          providerHomeOverride(this, adapter.id) || path.join(os.homedir(), adapter.usage.defaultHomeDirectory));
        const accounts: Array<AccountQuota & { homeId: string; homeLabel: string }> = [];
        const authResults: DataRecord[] = [];
        // Two independent slots per provider. A blocked Home must not hold the next fast Home
        // behind a whole batch, or consume the client's 20-second summary deadline.
        const controller = new AbortController();
        const { signal } = controller;
        let timer: NodeJS.Timeout | undefined;
        const deadline = new Promise<AccountQuota>(resolve => {
          timer = setTimeout(() => {
            resolve(unavailable('Account quota', 'timeout', 'Account quota refresh deadline reached.'));
            controller.abort();
          }, this.quotaBudgetMs);
        });
        const authDeadline = deadline.then(() => undefined);
        const queue = homes.values();
        const worker = async () => {
          for (const home of queue) {
            const configured = providerHomes?.[adapter.id]?.find(item => typeof item !== 'string' && item.path === home);
            const homeId = typeof configured === 'object' ? configured.id || path.basename(home) : path.basename(home);
            const scopedRunner: CommandRunner = (command, args, opts) => this.commandRunner(command, args, {
              ...opts, signal, env: { ...process.env, ...opts?.env, [adapter.homeEnvKey]: home },
            });
            // Keep shared cached quota probes decoupled from this caller's summary deadline
            // so a tight summary budget does not abort and cache-poison a slow Home for later reads.
            const quotaRunner: CommandRunner = (command, args, opts) => this.commandRunner(command, args, {
              ...opts, env: { ...process.env, ...opts?.env, [adapter.homeEnvKey]: home },
            });
            const reader = adapter.usage.liveCollector === 'codex-cli' && this.codexQuotaReader
              ? this.codexQuotaReader : collector.readQuota;
            const [auth, quota] = await Promise.all([
              signal.aborted ? undefined : Promise.race([authDeadline, collector.readAuth?.(scopedRunner)]),
              signal.aborted ? deadline : Promise.race([deadline,
                reader(home, this.quotaRequests, quotaRunner, signal).catch(() =>
                  unavailable('Account quota', 'transport', 'Account quota could not be read.')),
              ]),
            ]);
            authResults.push(asRecord(auth) || {
              available: quota.available || quota.reasonCode === 'authentication', loggedIn: quota.available,
              status: quota.available ? 'Logged in' : quota.reasonCode === 'authentication' ? 'Login required' : 'Account status unavailable',
              source: quota.source,
            });
            const headline = quota.headline ?? mostUsed([quota.primary, quota.secondary]);
            accounts.push({ ...quota, headline, homeId, homeLabel: homeId });
          }
        };
        try { await Promise.all([worker(), worker()]); }
        finally { clearTimeout(timer); }
        accounts.sort((a, b) => a.homeId.localeCompare(b.homeId));
        return [adapter.id, {
          auth: authResults.length === 1 ? authResults[0] : { available: authResults.some(auth => auth.available),
            status: `${authResults.filter(auth => auth.loggedIn === true || (auth.loggedIn == null && /^logged in\b/i.test(String(auth.status)))).length}/${homes.length} Homes logged in`, source: 'Agent Home authentication' },
          quota: { available: accounts.some(account => account.available), source: 'Agent Home account quota', accounts },
        }] as const;
      })),
      this.getDailyUsage({ now, force: options.fresh === true }),
      this.systemMonitor?.getSystemStats ? this.systemMonitor.getSystemStats().catch(() => null) : Promise.resolve(null),
    ]);

    const timeline = buildUsageTimeline(history.providerEvents, {
      now,
      windowMs: historyWindowMs,
      alignToBucket: true,
    });
    const liveTimeline = buildUsageTimeline(history.providerEvents, {
      now,
      windowMs: USAGE_LIVE_TIMELINE_WINDOW_MS,
      bucketCount: USAGE_LIVE_TIMELINE_BUCKET_COUNT,
      alignToBucket: true,
    });
    const observations = new Map<string, ProviderUsageObservation>(observationEntries);
    const coverageByProvider = new Map(
      history.coverage.map(entry => [entry.provider, entry]),
    );
    const providers = listProviderAdapters().map(adapter => providerUsageSummary(adapter, {
      coverage: coverageByProvider.get(adapter.id),
      events: history.providerEvents[adapter.id] || [],
      historyWindowMs,
      now,
      observation: observations.get(adapter.id),
      windowMs,
    }));

    return {
      sampledAt: now,
      windowMs,
      timeline,
      liveTimeline,
      daily: history.daily,
      providers,
      agentUsage: this.agentManager?.getAgentUsageSnapshots
        ? this.agentManager.getAgentUsageSnapshots({ now, windowMs })
        : null,
      systemStats,
    };
  }
}

export {
  USAGE_WINDOW_MS,
  USAGE_TIMELINE_WINDOW_MS,
  USAGE_TIMELINE_BUCKET_COUNT,
  USAGE_LIVE_TIMELINE_WINDOW_MS,
  USAGE_LIVE_TIMELINE_BUCKET_COUNT,
  USAGE_DAILY_DAYS,
  USAGE_DAILY_CACHE_MS,
  USAGE_LIVE_DAY_CACHE_MS,
  USAGE_FOREGROUND_SCAN_BUDGET_MS,
  UsageMonitor,
  buildUsageTimeline,
  buildDailyUsage,
  buildUsageDayDetail,
  collectDailyUsage,
  collectClaudeUsage,
  collectCodexUsage,
  collectOpenCodeDailyEvents,
  openCodeTokenEventsFromExport,
  readClaudeAuthStatus,
  readCodexAuthStatus,
};
