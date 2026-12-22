import crypto from 'node:crypto';
import { isSessionIssue } from '../shared/session-resume.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseCommand } from './cli-agents.cjs';
import { providerArgsContinueSession, providerForProgram } from './provider-adapters.cjs';
import {
  DEFAULT_TELEMETRY_HOST,
  TELEMETRY_DOCS_URL_EN,
  TELEMETRY_DOCS_URL_ZH,
  TELEMETRY_SCHEMA_VERSION,
  bucketDaysSinceFirstLaunch,
  bucketDurationMs,
  bucketProviderCount,
  classifyTelemetryErrorCategory,
  isStartStage,
  isValidAppVersion,
  normalizeTelemetryAgentMode,
  normalizeTelemetryInstallMethod,
  normalizeTelemetryOsArch,
  normalizeTelemetryOsPlatform,
  normalizeTelemetryProvider,
  normalizeTelemetryStartCode,
  normalizeTelemetryUiLocale,
  validateTelemetryCommonProps,
  validateTelemetryEventProps,
  type AnyTelemetryWireEvent,
  type TelemetryAccessScope,
  type TelemetryActiveTriggerAction,
  type TelemetryCommonProps,
  type TelemetryConsentReason,
  type TelemetryEventName,
  type TelemetryEventPropsMap,
  type TelemetryFeature,
  type TelemetryInstallMethod,
  type TelemetryLaunchKind,
  type TelemetryStatusSnapshot,
  type TelemetrySurface,
  type TelemetryTurnOutcome,
  type TelemetryUiLocale,
  type TelemetryWireEvent,
} from '../shared/telemetry.js';
import { atomicWriteJson } from './atomic-json-store.cjs';
import * as storageLayout from './storage-layout.cjs';
import { readBuildTelemetryConfig, type BuildTelemetryConfig } from './telemetry-build-config.cjs';
import {
  TELEMETRY_HTTP_TIMEOUT_MS,
  postTelemetryBatch,
  type TelemetryFetchFn,
} from './telemetry-transport.cjs';

const MAX_QUEUE_SIZE = 100;
const RECOVERY_WINDOW_MS = 30 * 60_000;
const MAX_PENDING_FAILURES = 100;
type StartFailure = TelemetryEventPropsMap['agent_start_failed'];
const FLUSH_AT = 5;
const FLUSH_INTERVAL_MS = 15_000;
const PER_EVENT_BUCKET_CAPACITY = 10;
const PER_EVENT_WINDOW_MS = 60_000;
const DAILY_TOTAL_CAP = 200;
const BACKOFF_SCHEDULE_MS = [30_000, 120_000, 600_000, 3_600_000] as const;

const CI_ENV_KEYS = [
  'CI',
  'GITHUB_ACTIONS',
  'GITLAB_CI',
  'CIRCLECI',
  'BUILDKITE',
  'JENKINS_URL',
  'FARMING_PLAYWRIGHT_AUTH',
] as const;

interface PersistedTelemetryState {
  version: 1;
  installId: string;
  firstLaunchDate: string | null;
  firstAgentDate: string | null;
  lastActiveDay: string | null;
  dailyClientConnectedDays: Record<string, string>;
  dailyFeatureDays: Record<string, string>;
  noticeShown: boolean;
}

interface TelemetrySettingsLike {
  language?: unknown;
  telemetryEnabled?: unknown;
}

export interface TelemetryConsentResolution {
  enabled: boolean;
  preference: boolean;
  reason: TelemetryConsentReason;
  overriddenByEnv: boolean;
  hasBuildKey: boolean;
  writeKey: string | null;
  host: string;
  endpointRegion: 'eu' | 'custom' | 'none';
}

export interface TelemetryServiceOptions {
  allowInTest?: boolean;
  appVersion: string;
  buildConfig?: BuildTelemetryConfig;
  configDir: string;
  env?: NodeJS.ProcessEnv;
  fetchFn?: TelemetryFetchFn;
  flushIntervalMs?: number;
  getSettings: () => TelemetrySettingsLike;
  httpTimeoutMs?: number;
  now?: () => number;
  platform?: NodeJS.Platform;
  arch?: string;
  nodeMajor?: number;
  isPkg?: boolean;
  debugLogger?: (message: string) => void;
}

interface EventTokenBucket {
  tokens: number;
  lastRefill: number;
}

type RuntimeState = 'disabled' | 'active' | 'backing_off';

function isTruthyFlag(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const normalized = value.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

function isNonEmptyEnv(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidHttpUrl(value: unknown): value is string {
  return typeof value === 'string' && /^https?:\/\/[^/\s]+/i.test(value.trim());
}

function localCalendarDay(timestampMs: number): string {
  const date = new Date(timestampMs);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function calendarDaysBetween(earlierIsoDay: string | null, laterIsoDay: string): number {
  if (!earlierIsoDay) return 0;
  const parse = (day: string): number => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
    if (!match) return Number.NaN;
    return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  };
  const start = parse(earlierIsoDay);
  const end = parse(laterIsoDay);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return Math.floor((end - start) / 86_400_000);
}

function endpointRegionForHost(host: string, hasKey: boolean): 'eu' | 'custom' | 'none' {
  if (!hasKey) return 'none';
  try {
    const parsed = new URL(host);
    if (parsed.hostname.toLowerCase() === 'eu.i.posthog.com') return 'eu';
  } catch {
    // Fall through to custom.
  }
  return 'custom';
}

function isLoopbackHttpUrl(value: string | null): boolean {
  if (!value) return false;
  try {
    const host = new URL(value).hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1';
  } catch {
    return false;
  }
}

export function resolveTelemetryConsent(options: {
  allowInTest?: boolean;
  buildConfig: BuildTelemetryConfig;
  env: NodeJS.ProcessEnv;
  settings: TelemetrySettingsLike;
}): TelemetryConsentResolution {
  const { allowInTest = false, buildConfig, env, settings } = options;

  const envHost = isValidHttpUrl(env.FARMING_TELEMETRY_HOST)
    ? env.FARMING_TELEMETRY_HOST.trim().replace(/\/+$/, '')
    : null;
  const envKey = isNonEmptyEnv(env.FARMING_TELEMETRY_WRITE_KEY)
    ? String(env.FARMING_TELEMETRY_WRITE_KEY).trim()
    : null;

  // Explicit operator override requires both host and write key so private
  // deployments never accidentally send events to the public endpoint.
  const hasExplicitOverride = Boolean(envHost && envKey);
  const allowLoopbackTestOverride = allowInTest
    || (isTruthyFlag(env.FARMING_TELEMETRY_ALLOW_IN_TEST) && hasExplicitOverride && isLoopbackHttpUrl(envHost));
  const writeKey = hasExplicitOverride ? envKey : buildConfig.writeKey;
  const host = hasExplicitOverride && envHost ? envHost : (buildConfig.host || DEFAULT_TELEMETRY_HOST);
  const hasBuildKey = Boolean(writeKey);
  const endpointRegion = endpointRegionForHost(host, hasBuildKey);
  const persistedPreference = settings.telemetryEnabled !== false;

  if (!writeKey) {
    return {
      enabled: false,
      preference: persistedPreference,
      reason: 'no_build_key',
      overriddenByEnv: false,
      hasBuildKey: false,
      writeKey: null,
      host,
      endpointRegion: 'none',
    };
  }

  if (!allowLoopbackTestOverride) {
    const inCi = CI_ENV_KEYS.some(key => isNonEmptyEnv(env[key]));
    const inNodeTest = env.NODE_ENV === 'test';
    if (inCi || inNodeTest) {
      return {
        enabled: false,
        preference: persistedPreference,
        reason: 'ci_or_test',
        overriddenByEnv: true,
        hasBuildKey: true,
        writeKey,
        host,
        endpointRegion,
      };
    }
  }

  if (isTruthyFlag(env.DO_NOT_TRACK) || isTruthyFlag(env.FARMING_TELEMETRY_DISABLED)) {
    return {
      enabled: false,
      preference: persistedPreference,
      reason: 'env_override',
      overriddenByEnv: true,
      hasBuildKey: true,
      writeKey,
      host,
      endpointRegion,
    };
  }

  if (settings.telemetryEnabled === false) {
    return {
      enabled: false,
      preference: false,
      reason: 'user_opt_out',
      overriddenByEnv: false,
      hasBuildKey: true,
      writeKey,
      host,
      endpointRegion,
    };
  }

  if (settings.telemetryEnabled === true) {
    return {
      enabled: true,
      preference: true,
      reason: 'user_opt_in',
      overriddenByEnv: false,
      hasBuildKey: true,
      writeKey,
      host,
      endpointRegion,
    };
  }

  return {
    enabled: true,
    preference: true,
    reason: 'default_enabled',
    overriddenByEnv: false,
    hasBuildKey: true,
    writeKey,
    host,
    endpointRegion,
  };
}

function defaultPersistedState(installId: string): PersistedTelemetryState {
  return {
    version: 1,
    installId,
    firstLaunchDate: null,
    firstAgentDate: null,
    lastActiveDay: null,
    dailyClientConnectedDays: {},
    dailyFeatureDays: {},
    noticeShown: false,
  };
}

function sanitizeDayRecord(value: unknown, maxKeys: number): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const entries = Object.entries(value as Record<string, unknown>)
    .filter((entry): entry is [string, string] => (
      typeof entry[0] === 'string'
      && typeof entry[1] === 'string'
      && /^\d{4}-\d{2}-\d{2}$/.test(entry[1])
    ))
    .slice(-maxKeys);
  return Object.fromEntries(entries);
}

export class TelemetryService {
  private readonly allowInTest: boolean;
  private readonly appVersion: string;
  private readonly buildConfig: BuildTelemetryConfig;
  private readonly configDir: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly fetchFn?: TelemetryFetchFn;
  private readonly flushIntervalMs: number;
  private readonly getSettings: () => TelemetrySettingsLike;
  private readonly httpTimeoutMs: number;
  private readonly now: () => number;
  private readonly osPlatform: NodeJS.Platform;
  private readonly osArch: string;
  private readonly nodeMajor: number;
  private readonly isPkg: boolean;
  private readonly debugLogger: (message: string) => void;

  private state: RuntimeState = 'disabled';
  private rejectedForProcess = false;
  private persisted: PersistedTelemetryState | null = null;
  private queue: AnyTelemetryWireEvent[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private backoffTimer: ReturnType<typeof setTimeout> | null = null;
  private backoffIndex = 0;
  private inFlightFlush: Promise<void> | null = null;
  private readonly eventBuckets = new Map<string, EventTokenBucket>();
  private readonly startFailures = new Map<string, { at: number; props: StartFailure }>();
  private dailyCountDay = '';
  private dailyCount = 0;

  constructor(options: TelemetryServiceOptions) {
    this.allowInTest = options.allowInTest === true;
    this.appVersion = isValidAppVersion(options.appVersion) ? options.appVersion : '0.0.0';
    this.buildConfig = options.buildConfig || readBuildTelemetryConfig();
    this.configDir = options.configDir;
    this.env = options.env || process.env;
    this.fetchFn = options.fetchFn;
    this.flushIntervalMs = typeof options.flushIntervalMs === 'number' && options.flushIntervalMs > 0
      ? options.flushIntervalMs
      : FLUSH_INTERVAL_MS;
    this.getSettings = options.getSettings;
    this.httpTimeoutMs = typeof options.httpTimeoutMs === 'number' && options.httpTimeoutMs > 0
      ? options.httpTimeoutMs
      : TELEMETRY_HTTP_TIMEOUT_MS;
    this.now = options.now || Date.now;
    this.osPlatform = options.platform || process.platform;
    this.osArch = options.arch || os.arch();
    this.nodeMajor = typeof options.nodeMajor === 'number' && Number.isInteger(options.nodeMajor)
      ? options.nodeMajor
      : Number.parseInt(process.versions.node.split('.')[0] || '0', 10) || 0;
    this.isPkg = options.isPkg ?? Boolean((process as NodeJS.Process & { pkg?: unknown }).pkg);
    this.debugLogger = options.debugLogger || (message => console.log(message));
    this.syncConsent();
  }

  private getStateFilePath(): string {
    return storageLayout.telemetryStateFile(this.configDir);
  }

  private loadPersistedState(createIfMissing: boolean): PersistedTelemetryState | null {
    if (this.persisted) return this.persisted;
    const filePath = this.getStateFilePath();
    try {
      if (fs.existsSync(filePath)) {
        const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>;
        const installId = typeof raw.installId === 'string' && raw.installId.trim().length >= 8
          ? raw.installId.trim()
          : crypto.randomUUID();
        this.persisted = {
          version: 1,
          installId,
          firstLaunchDate: typeof raw.firstLaunchDate === 'string' ? raw.firstLaunchDate : null,
          firstAgentDate: typeof raw.firstAgentDate === 'string' ? raw.firstAgentDate : null,
          lastActiveDay: typeof raw.lastActiveDay === 'string' ? raw.lastActiveDay : null,
          dailyClientConnectedDays: sanitizeDayRecord(raw.dailyClientConnectedDays, 16),
          dailyFeatureDays: sanitizeDayRecord(raw.dailyFeatureDays, 32),
          noticeShown: raw.noticeShown === true,
        };
        return this.persisted;
      }
    } catch {
      // Corrupt or unreadable state file falls back to a fresh anonymous state.
    }
    if (!createIfMissing) return null;
    this.persisted = defaultPersistedState(crypto.randomUUID());
    this.savePersistedState();
    return this.persisted;
  }

  private savePersistedState(): void {
    if (!this.persisted) return;
    try {
      atomicWriteJson(this.getStateFilePath(), this.persisted);
    } catch {
      // Persistence errors must never interrupt Farming runtime paths.
    }
  }

  private resolveConsent(): TelemetryConsentResolution {
    const base = resolveTelemetryConsent({
      allowInTest: this.allowInTest,
      buildConfig: this.buildConfig,
      env: this.env,
      settings: this.getSettings(),
    });
    if (this.rejectedForProcess && base.enabled) {
      return {
        ...base,
        enabled: false,
      };
    }
    return base;
  }

  private resolveInstallMethod(): TelemetryInstallMethod {
    if (this.buildConfig.installMethod !== 'unknown') {
      return normalizeTelemetryInstallMethod(this.buildConfig.installMethod);
    }
    if (isTruthyFlag(this.env.FARMING_DESKTOP_MANAGED)) return 'desktop';
    if (this.isPkg) return 'standalone_cli';
    if (isTruthyFlag(this.env.FARMING_PACKAGED_RUNTIME)) return 'dir_bundle';
    return 'unknown';
  }

  private resolveLocale(): TelemetryUiLocale {
    return normalizeTelemetryUiLocale(this.getSettings().language);
  }

  private buildCommonProps(): TelemetryCommonProps {
    return {
      $geoip_disable: true,
      $process_person_profile: false,
      schema_version: TELEMETRY_SCHEMA_VERSION,
      app_version: this.appVersion,
      install_method: this.resolveInstallMethod(),
      os_platform: normalizeTelemetryOsPlatform(this.osPlatform),
      os_arch: normalizeTelemetryOsArch(this.osArch),
      node_major: this.nodeMajor,
      ui_locale: this.resolveLocale(),
    };
  }

  private isDebugEnabled(): boolean {
    return isTruthyFlag(this.env.FARMING_TELEMETRY_DEBUG);
  }

  private clearTimers(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.backoffTimer) {
      clearTimeout(this.backoffTimer);
      this.backoffTimer = null;
    }
  }

  syncConsent(): TelemetryConsentResolution {
    const consent = this.resolveConsent();
    if (!consent.enabled) {
      this.state = 'disabled';
      this.startFailures.clear();
      this.queue = [];
      this.backoffIndex = 0;
      this.clearTimers();
      return consent;
    }
    if (this.state === 'disabled') {
      this.state = 'active';
    }
    return consent;
  }

  getStatus(): TelemetryStatusSnapshot {
    const consent = this.syncConsent();
    const locale = this.resolveLocale();
    return {
      enabled: consent.enabled,
      preference: consent.preference,
      reason: consent.reason,
      overriddenByEnv: consent.overriddenByEnv,
      hasBuildKey: consent.hasBuildKey,
      endpointRegion: consent.endpointRegion,
      docsUrl: locale === 'zh' ? TELEMETRY_DOCS_URL_ZH : TELEMETRY_DOCS_URL_EN,
    };
  }

  consumeFirstLaunchNotice(): { shouldPrint: boolean; lines: string[] } {
    const consent = this.syncConsent();
    if (!consent.enabled) return { shouldPrint: false, lines: [] };
    const persisted = this.loadPersistedState(true);
    if (!persisted || persisted.noticeShown) {
      return { shouldPrint: false, lines: [] };
    }
    persisted.noticeShown = true;
    this.savePersistedState();
    const locale = this.resolveLocale();
    if (locale === 'zh') {
      return {
        shouldPrint: true,
        lines: [
          '  Farming 非常重视用户隐私：当前已开启纯匿名体验统计（托管于欧盟区，绝不收集代码、提示词、路径、IP 或账号信息）。',
          `  可随时在「设置 → 隐私」关闭，或设置 FARMING_TELEMETRY_DISABLED=1。详情：${TELEMETRY_DOCS_URL_ZH}`,
        ],
      };
    }
    return {
      shouldPrint: true,
      lines: [
        '  Farming cares about user privacy: anonymous usage telemetry is enabled (EU-hosted; never collects code, prompts, paths, IPs, or identities).',
        `  Disable anytime in Settings -> Privacy or set FARMING_TELEMETRY_DISABLED=1. Details: ${TELEMETRY_DOCS_URL_EN}`,
      ],
    };
  }

  private consumeRateBudget(event: TelemetryEventName): boolean {
    const now = this.now();
    const today = localCalendarDay(now);
    if (this.dailyCountDay !== today) {
      this.dailyCountDay = today;
      this.dailyCount = 0;
    }
    if (this.dailyCount >= DAILY_TOTAL_CAP) return false;

    let bucket = this.eventBuckets.get(event);
    if (!bucket) {
      bucket = { tokens: PER_EVENT_BUCKET_CAPACITY, lastRefill: now };
      this.eventBuckets.set(event, bucket);
    } else {
      const elapsed = now - bucket.lastRefill;
      if (elapsed > 0) {
        bucket.tokens = Math.min(
          PER_EVENT_BUCKET_CAPACITY,
          bucket.tokens + (elapsed / PER_EVENT_WINDOW_MS) * PER_EVENT_BUCKET_CAPACITY,
        );
        bucket.lastRefill = now;
      }
    }
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    this.dailyCount += 1;
    return true;
  }

  capture<N extends TelemetryEventName>(
    event: N,
    rawProps: TelemetryEventPropsMap[N],
    options?: { immediateFlush?: boolean },
  ): boolean {
    const consent = this.syncConsent();
    const commonCheck = validateTelemetryCommonProps(this.buildCommonProps());
    if (!commonCheck.ok) return false;
    const eventCheck = validateTelemetryEventProps<N>(event, rawProps);
    if (!eventCheck.ok) return false;

    const debugEnabled = this.isDebugEnabled();
    if (!consent.enabled && !debugEnabled) {
      return false;
    }

    const persisted = this.loadPersistedState(consent.enabled);
    const wireEvent: TelemetryWireEvent<N> = {
      event: eventCheck.value.event,
      distinct_id: persisted?.installId || 'telemetry-disabled-preview',
      uuid: crypto.randomUUID(),
      timestamp: new Date(this.now()).toISOString(),
      properties: {
        ...commonCheck.value,
        ...eventCheck.value.props,
      },
    };

    if (debugEnabled) {
      this.debugLogger(`[telemetry:debug] ${consent.enabled ? 'enqueue' : `preview(${consent.reason})`} ${JSON.stringify(wireEvent)}`);
    }

    if (!consent.enabled) return false;
    if (!this.consumeRateBudget(eventCheck.value.event)) return false;

    if (this.queue.length >= MAX_QUEUE_SIZE) {
      this.queue.shift();
    }
    this.queue.push(wireEvent as AnyTelemetryWireEvent);

    if (this.state === 'active') {
      if (options?.immediateFlush || this.queue.length >= FLUSH_AT) {
        void this.flush();
      } else if (!this.flushTimer) {
        this.flushTimer = setTimeout(() => {
          this.flushTimer = null;
          void this.flush();
        }, this.flushIntervalMs);
        this.flushTimer.unref?.();
      }
    }
    return true;
  }

  async flush(): Promise<void> {
    while (true) {
      if (this.inFlightFlush) {
        await this.inFlightFlush;
        continue;
      }
      const consent = this.syncConsent();
      if (!consent.enabled || !consent.writeKey || this.queue.length === 0 || this.state !== 'active') {
        return;
      }
      await this.flushOnce(consent.host, consent.writeKey);
    }
  }

  private flushOnce(host: string, writeKey: string): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }

    const batch = this.queue.splice(0, this.queue.length);

    const run = async () => {
      const outcome = await postTelemetryBatch({
        host,
        payload: { api_key: writeKey, batch },
        timeoutMs: this.httpTimeoutMs,
        fetchFn: this.fetchFn,
      });

      if (this.state === 'disabled') {
        this.queue = [];
        return;
      }

      if (outcome === 'ok') {
        this.backoffIndex = 0;
        this.state = 'active';
        if (this.queue.length >= FLUSH_AT) {
          setImmediate(() => {
            void this.flush();
          });
        } else if (this.queue.length > 0 && !this.flushTimer) {
          this.flushTimer = setTimeout(() => {
            this.flushTimer = null;
            void this.flush();
          }, this.flushIntervalMs);
          this.flushTimer.unref?.();
        }
        return;
      }

      if (outcome === 'bad_request') {
        // Drop malformed batch to prevent poison-pill retry loops.
        return;
      }

      if (outcome === 'unauthorized') {
        this.rejectedForProcess = true;
        this.state = 'disabled';
        this.queue = [];
        this.clearTimers();
        return;
      }

      // Retryable network/timeout/5xx: re-prepend within bounded capacity and enter backoff.
      const combined = [...batch, ...this.queue];
      this.queue = combined.length > MAX_QUEUE_SIZE
        ? combined.slice(combined.length - MAX_QUEUE_SIZE)
        : combined;
      const delayMs = BACKOFF_SCHEDULE_MS[Math.min(this.backoffIndex, BACKOFF_SCHEDULE_MS.length - 1)]!;
      this.backoffIndex = Math.min(this.backoffIndex + 1, BACKOFF_SCHEDULE_MS.length - 1);
      this.state = 'backing_off';
      if (!this.backoffTimer) {
        this.backoffTimer = setTimeout(() => {
          this.backoffTimer = null;
          if (this.state === 'backing_off') {
            this.state = 'active';
            void this.flush();
          }
        }, delayMs);
        this.backoffTimer.unref?.();
      }
    };

    const promise = run().finally(() => {
      if (this.inFlightFlush === promise) {
        this.inFlightFlush = null;
      }
    });
    this.inFlightFlush = promise;
    return promise;
  }

  recordDaemonStarted(input: {
    hasProjects: boolean;
    configuredProviderCount: number;
    isDesktopManaged: boolean;
  }): boolean {
    const consent = this.syncConsent();
    const today = localCalendarDay(this.now());
    const persisted = this.loadPersistedState(consent.enabled);
    const isFirstLaunch = persisted ? persisted.firstLaunchDate === null : false;
    if (persisted && isFirstLaunch) {
      persisted.firstLaunchDate = today;
      this.savePersistedState();
    }
    return this.capture(
      'daemon_started',
      {
        is_first_launch: isFirstLaunch,
        has_projects: Boolean(input.hasProjects),
        configured_provider_count_bucket: bucketProviderCount(input.configuredProviderCount),
        is_desktop_managed: Boolean(input.isDesktopManaged),
      },
      { immediateFlush: true },
    );
  }

  recordClientConnected(input: {
    surface: TelemetrySurface;
    accessScope: TelemetryAccessScope;
  }): boolean {
    const consent = this.syncConsent();
    const today = localCalendarDay(this.now());
    const dedupKey = `${input.surface}:${input.accessScope}`;
    const persisted = this.loadPersistedState(consent.enabled);
    if (persisted) {
      if (persisted.dailyClientConnectedDays[dedupKey] === today) return false;
      persisted.dailyClientConnectedDays[dedupKey] = today;
      persisted.dailyClientConnectedDays = sanitizeDayRecord(persisted.dailyClientConnectedDays, 16);
      this.savePersistedState();
    }
    return this.capture('client_connected', {
      surface: input.surface,
      access_scope: input.accessScope,
    });
  }

  recordHumanInteraction(input: {
    surface: TelemetrySurface;
    accessScope: TelemetryAccessScope;
    triggerAction: TelemetryActiveTriggerAction;
  }): boolean {
    const consent = this.syncConsent();
    const today = localCalendarDay(this.now());
    const persisted = this.loadPersistedState(consent.enabled);
    if (persisted) {
      if (persisted.lastActiveDay === today) return false;
      if (!persisted.firstLaunchDate) {
        persisted.firstLaunchDate = today;
      }
      persisted.lastActiveDay = today;
      this.savePersistedState();
    }
    const days = calendarDaysBetween(persisted?.firstLaunchDate ?? null, today);
    return this.capture('daily_active', {
      trigger_surface: input.surface,
      access_scope: input.accessScope,
      trigger_action: input.triggerAction,
      days_since_first_launch_bucket: bucketDaysSinceFirstLaunch(days),
    });
  }

  recordAgentStarted(input: {
    provider: unknown;
    mode: unknown;
    launchKind: TelemetryLaunchKind;
    surface?: TelemetrySurface;
    accessScope?: TelemetryAccessScope;
  }): boolean {
    const consent = this.syncConsent();
    const today = localCalendarDay(this.now());
    const persisted = this.loadPersistedState(consent.enabled);
    const isFirstAgent = persisted ? persisted.firstAgentDate === null : false;
    if (persisted && isFirstAgent) {
      persisted.firstAgentDate = today;
      this.savePersistedState();
    }
    const sent = this.capture(
      'agent_started',
      {
        provider: normalizeTelemetryProvider(input.provider),
        mode: normalizeTelemetryAgentMode(input.mode),
        launch_kind: input.launchKind,
        is_first_agent: isFirstAgent,
      },
      { immediateFlush: isFirstAgent },
    );
    if (input.surface && input.accessScope) {
      this.recordHumanInteraction({
        surface: input.surface,
        accessScope: input.accessScope,
        triggerAction: 'agent_start',
      });
    }
    return sent;
  }

  recordAgentTurnCompleted(input: {
    provider: unknown;
    mode: unknown;
    outcome: TelemetryTurnOutcome;
    durationMs?: number | null;
  }): boolean {
    return this.capture('agent_turn_completed', {
      provider: normalizeTelemetryProvider(input.provider),
      mode: normalizeTelemetryAgentMode(input.mode),
      outcome: input.outcome,
      duration_bucket: bucketDurationMs(input.durationMs),
    });
  }

  beginAgentStart(input: {
    command: string;
    workspace: string | null;
    home: string;
    mode: unknown;
    resume: boolean;
  }) {
    const enabled = this.syncConsent().enabled;
    if (!enabled && !this.isDebugEnabled()) return () => false;
    const parts = parseCommand(input.command);
    const index = parts.findIndex(token => token !== 'env' && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(token));
    const program = path.basename(parts[index] || '');
    const adapter = providerForProgram(program);
    const provider = normalizeTelemetryProvider(adapter || program);
    const mode = normalizeTelemetryAgentMode(input.mode);
    const launchKind = input.resume || providerArgsContinueSession(adapter, parts.slice(index + 1)) ? 'resume' : 'new';
    // Keep exact launch scope local. Never key recovery on provider alone.
    const key = enabled && mode === 'acp_chat' && provider !== 'other'
      ? crypto.createHash('sha256').update(JSON.stringify([
        provider, launchKind, input.command, input.workspace, input.home,
      ])).digest('hex') : '';
    const prior = this.startFailures.get(key);
    let settled = false;
    return (result: { error?: string | null; stage?: unknown; code?: unknown; sessionIssue?: unknown; provider?: unknown; mode?: unknown }) => {
      if (settled) return false;
      settled = true;
      const now = this.now();
      const previous = this.startFailures.get(key);
      const inWindow = previous && now >= previous.at && now - previous.at <= RECOVERY_WINDOW_MS;
      if (previous && !inWindow) this.startFailures.delete(key);
      if (result.error) {
        const stage = isStartStage(result.stage) ? result.stage : 'preflight';
        const code = normalizeTelemetryStartCode(result.code);
        const props: StartFailure = {
          provider, mode, launch_kind: launchKind, failure_stage: stage,
          error_category: isSessionIssue(result.sessionIssue) ? result.sessionIssue
            : classifyTelemetryErrorCategory(result.error, stage, code),
          error_code: code,
        };
        const sent = this.capture('agent_start_failed', props);
        if (sent && key && !inWindow) {
          if (this.startFailures.size >= MAX_PENDING_FAILURES) {
            const oldest = this.startFailures.keys().next().value;
            if (oldest !== undefined) this.startFailures.delete(oldest);
          }
          this.startFailures.set(key, { at: now, props });
        }
        return sent;
      }
      const actualProvider = normalizeTelemetryProvider(result.provider || provider);
      const actualMode = normalizeTelemetryAgentMode(result.mode || mode);
      const sent = this.recordAgentStarted({ provider: actualProvider, mode: actualMode, launchKind });
      if (inWindow && previous === prior && this.startFailures.get(key) === prior
        && actualProvider === provider && actualMode === mode) {
        this.startFailures.delete(key);
        this.capture('agent_start_recovered', { ...previous.props, duration_bucket: bucketDurationMs(now - previous.at) });
      }
      return sent;
    };
  }

  recordKanbanAction(action: TelemetryEventPropsMap['kanban_action']['action'], source: 'web' | 'api'): void {
    this.capture('kanban_action', { action, source });
    this.recordFeatureUsed({ feature: 'kanban' });
  }

  recordFeatureUsed(input: {
    feature: TelemetryFeature;
    surface?: TelemetrySurface;
    accessScope?: TelemetryAccessScope;
    triggerAction?: TelemetryActiveTriggerAction;
  }): boolean {
    const consent = this.syncConsent();
    const today = localCalendarDay(this.now());
    const persisted = this.loadPersistedState(consent.enabled);
    let sent = false;
    if (!persisted || persisted.dailyFeatureDays[input.feature] !== today) {
      if (persisted) {
        persisted.dailyFeatureDays[input.feature] = today;
        persisted.dailyFeatureDays = sanitizeDayRecord(persisted.dailyFeatureDays, 32);
        this.savePersistedState();
      }
      sent = this.capture('feature_used', { feature: input.feature });
    }
    if (input.surface && input.accessScope && input.triggerAction) {
      this.recordHumanInteraction({
        surface: input.surface,
        accessScope: input.accessScope,
        triggerAction: input.triggerAction,
      });
    }
    return sent;
  }

  getQueuedCountForTest(): number {
    return this.queue.length;
  }

  getRuntimeStateForTest(): RuntimeState {
    return this.state;
  }
}
