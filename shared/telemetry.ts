import { SESSION_ISSUES } from './session-resume.js';

export const TELEMETRY_SCHEMA_VERSION = 2 as const;
export const DEFAULT_TELEMETRY_HOST = 'https://eu.i.posthog.com';
export const TELEMETRY_DOCS_URL_EN = 'https://zhuwenzhuang.github.io/farming/en/help/privacy';
export const TELEMETRY_DOCS_URL_ZH = 'https://zhuwenzhuang.github.io/farming/cn/help/privacy';

export const TELEMETRY_INSTALL_METHODS = [
  'npm',
  'dir_bundle',
  'standalone_cli',
  'desktop',
  'unknown',
] as const;
export type TelemetryInstallMethod = (typeof TELEMETRY_INSTALL_METHODS)[number];

export const TELEMETRY_OS_PLATFORMS = ['darwin', 'linux', 'win32', 'other'] as const;
export type TelemetryOsPlatform = (typeof TELEMETRY_OS_PLATFORMS)[number];

export const TELEMETRY_OS_ARCHES = ['arm64', 'x64', 'other'] as const;
export type TelemetryOsArch = (typeof TELEMETRY_OS_ARCHES)[number];

export const TELEMETRY_UI_LOCALES = ['zh', 'en'] as const;
export type TelemetryUiLocale = (typeof TELEMETRY_UI_LOCALES)[number];

export const TELEMETRY_SURFACES = [
  'code_web',
  'code_mobile_web',
  'desktop_app',
  'crt',
] as const;
export type TelemetrySurface = (typeof TELEMETRY_SURFACES)[number];

export const TELEMETRY_ACCESS_SCOPES = ['local', 'remote'] as const;
export type TelemetryAccessScope = (typeof TELEMETRY_ACCESS_SCOPES)[number];

export const TELEMETRY_PROVIDERS = [
  'codex',
  'claude',
  'pi',
  'opencode',
  'qoder',
  'qwen',
  'antigravity',
  'dsh',
  'copilot',
  'shell',
  'other',
] as const;
export type TelemetryProvider = (typeof TELEMETRY_PROVIDERS)[number];

export const TELEMETRY_AGENT_MODES = ['acp_chat', 'terminal'] as const;
export type TelemetryAgentMode = (typeof TELEMETRY_AGENT_MODES)[number];

export const TELEMETRY_LAUNCH_KINDS = ['new', 'resume'] as const;
export type TelemetryLaunchKind = (typeof TELEMETRY_LAUNCH_KINDS)[number];

export const TELEMETRY_TURN_OUTCOMES = ['completed', 'failed', 'cancelled'] as const;
export type TelemetryTurnOutcome = (typeof TELEMETRY_TURN_OUTCOMES)[number];

export const TELEMETRY_DURATION_BUCKETS = [
  'lt_10s',
  '10s_1m',
  '1m_5m',
  '5m_plus',
] as const;
export type TelemetryDurationBucket = (typeof TELEMETRY_DURATION_BUCKETS)[number];

export const TELEMETRY_ERROR_CATEGORIES = [
  'cli_not_found',
  'auth_missing',
  'acp_handshake',
  'executable_invalid',
  'session_failed',
  ...SESSION_ISSUES,
  'protocol_mismatch',
  'process_exited',
  'config_invalid',
  'spawn_failed',
  'timeout',
  'unknown',
] as const;
export type TelemetryErrorCategory = (typeof TELEMETRY_ERROR_CATEGORIES)[number];

const START_ERROR_CODES = [
  'ENOENT', 'EACCES', 'ETIMEDOUT', 'ECONNRESET', 'EPIPE', '-32000', '-32002', '-32600', '-32601', '-32602', '-32603',
  'ACP_RUNTIME_HOST_PROTOCOL_MISMATCH', 'ACP_RUNTIME_HOST_REQUEST_TIMEOUT', 'unknown',
] as const;
type TelemetryStartCode = (typeof START_ERROR_CODES)[number];
const START_CODE_SET = new Set<string>(START_ERROR_CODES);
export function normalizeTelemetryStartCode(value: unknown): TelemetryStartCode {
  const code = typeof value === 'string' || typeof value === 'number' ? String(value).toUpperCase() : '';
  return isEnumValue<TelemetryStartCode>(code, START_CODE_SET) ? code : 'unknown';
}

const START_STAGES = [
  'preflight', 'host', 'spawn', 'initialize', 'session_new', 'session_load',
  'session_resume', 'session_fork', 'configure', 'unknown',
] as const;
export type TelemetryStartStage = (typeof START_STAGES)[number];
const START_STAGE_SET = new Set<string>(START_STAGES);
export function isStartStage(value: unknown): value is TelemetryStartStage {
  return isEnumValue<TelemetryStartStage>(value, START_STAGE_SET);
}

const KANBAN_VIEWS = ['board_opened', 'card_viewed'] as const;
export type KanbanView = (typeof KANBAN_VIEWS)[number];
const KANBAN_MUTATIONS = ['created', 'claimed', 'moved', 'stage_changed', 'completed', 'closed', 'reopened'] as const;
export type KanbanMutationEvent = (typeof KANBAN_MUTATIONS)[number];
const KANBAN_VIEW_SET = new Set<string>(KANBAN_VIEWS);
const KANBAN_MUTATION_SET = new Set<string>(KANBAN_MUTATIONS);

export const TELEMETRY_PROVIDER_COUNT_BUCKETS = ['0', '1', '2_3', '4_plus'] as const;
export type TelemetryProviderCountBucket = (typeof TELEMETRY_PROVIDER_COUNT_BUCKETS)[number];

export const TELEMETRY_ACTIVE_TRIGGER_ACTIONS = [
  'agent_prompt',
  'agent_start',
  'terminal_input',
  'review',
  'workspace_nav',
] as const;
export type TelemetryActiveTriggerAction = (typeof TELEMETRY_ACTIVE_TRIGGER_ACTIONS)[number];

export const TELEMETRY_DAYS_SINCE_FIRST_LAUNCH_BUCKETS = [
  'd0',
  'd1_3',
  'd4_7',
  'd8_30',
  'd30_plus',
] as const;
export type TelemetryDaysSinceFirstLaunchBucket = (typeof TELEMETRY_DAYS_SINCE_FIRST_LAUNCH_BUCKETS)[number];

export const TELEMETRY_FEATURES = [
  'review',
  'review_comment',
  'kanban',
  'browser_resource',
  'computer_resource',
  'files_viewer',
  'session_history',
  'chat_terminal_switch',
  'a2a',
  'harness',
] as const;
export type TelemetryFeature = (typeof TELEMETRY_FEATURES)[number];

export const TELEMETRY_CONSENT_REASONS = [
  'no_build_key',
  'ci_or_test',
  'env_override',
  'user_opt_out',
  'user_opt_in',
  'default_enabled',
] as const;
export type TelemetryConsentReason = (typeof TELEMETRY_CONSENT_REASONS)[number];

export const TELEMETRY_EVENT_NAMES = [
  'daemon_started',
  'client_connected',
  'agent_started',
  'agent_turn_completed',
  'agent_start_failed',
  'agent_start_recovered',
  'kanban_action',
  'daily_active',
  'feature_used',
] as const;
export type TelemetryEventName = (typeof TELEMETRY_EVENT_NAMES)[number];

export interface TelemetryCommonProps {
  $geoip_disable: true;
  $process_person_profile: false;
  schema_version: typeof TELEMETRY_SCHEMA_VERSION;
  app_version: string;
  install_method: TelemetryInstallMethod;
  os_platform: TelemetryOsPlatform;
  os_arch: TelemetryOsArch;
  node_major: number;
  ui_locale: TelemetryUiLocale;
}

export interface TelemetryEventPropsMap {
  daemon_started: {
    is_first_launch: boolean;
    has_projects: boolean;
    configured_provider_count_bucket: TelemetryProviderCountBucket;
    is_desktop_managed: boolean;
  };
  client_connected: {
    surface: TelemetrySurface;
    access_scope: TelemetryAccessScope;
  };
  agent_started: {
    provider: TelemetryProvider;
    mode: TelemetryAgentMode;
    launch_kind: TelemetryLaunchKind;
    is_first_agent: boolean;
  };
  agent_turn_completed: {
    provider: TelemetryProvider;
    mode: TelemetryAgentMode;
    outcome: TelemetryTurnOutcome;
    duration_bucket: TelemetryDurationBucket;
  };
  agent_start_failed: {
    provider: TelemetryProvider;
    mode: TelemetryAgentMode;
    launch_kind: TelemetryLaunchKind;
    failure_stage: TelemetryStartStage;
    error_category: TelemetryErrorCategory;
    error_code: TelemetryStartCode;
  };
  agent_start_recovered: TelemetryEventPropsMap['agent_start_failed'] & { duration_bucket: TelemetryDurationBucket };
  kanban_action: {
    action: KanbanView | KanbanMutationEvent;
    source: 'web' | 'api';
  };
  daily_active: {
    trigger_surface: TelemetrySurface;
    access_scope: TelemetryAccessScope;
    trigger_action: TelemetryActiveTriggerAction;
    days_since_first_launch_bucket: TelemetryDaysSinceFirstLaunchBucket;
  };
  feature_used: {
    feature: TelemetryFeature;
  };
}

export interface TelemetryWireEvent<N extends TelemetryEventName = TelemetryEventName> {
  event: N;
  distinct_id: string;
  uuid: string;
  timestamp: string;
  properties: TelemetryCommonProps & TelemetryEventPropsMap[N];
}

export type AnyTelemetryWireEvent = {
  [K in TelemetryEventName]: TelemetryWireEvent<K>;
}[TelemetryEventName];

export interface TelemetryBatchPayload {
  api_key: string;
  batch: AnyTelemetryWireEvent[];
}

export interface TelemetryStatusSnapshot {
  enabled: boolean;
  preference: boolean;
  reason: TelemetryConsentReason;
  overriddenByEnv: boolean;
  hasBuildKey: boolean;
  endpointRegion: 'eu' | 'custom' | 'none';
  docsUrl: string;
}

export type TelemetryClientReport =
  | { kind: 'kanban_view'; action: KanbanView }
  | {
    kind: 'client_connected';
    surface: TelemetrySurface;
  }
  | {
    kind: 'workspace_nav';
    surface: TelemetrySurface;
  }
  | {
    kind: 'feature_used';
    feature: TelemetryFeature;
    surface?: TelemetrySurface;
  };

export type TelemetryValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: string };

const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]{1,32})?$/;

const INSTALL_METHOD_SET = new Set<string>(TELEMETRY_INSTALL_METHODS);
const OS_PLATFORM_SET = new Set<string>(TELEMETRY_OS_PLATFORMS);
const OS_ARCH_SET = new Set<string>(TELEMETRY_OS_ARCHES);
const UI_LOCALE_SET = new Set<string>(TELEMETRY_UI_LOCALES);
const SURFACE_SET = new Set<string>(TELEMETRY_SURFACES);
const ACCESS_SCOPE_SET = new Set<string>(TELEMETRY_ACCESS_SCOPES);
const PROVIDER_SET = new Set<string>(TELEMETRY_PROVIDERS);
const AGENT_MODE_SET = new Set<string>(TELEMETRY_AGENT_MODES);
const LAUNCH_KIND_SET = new Set<string>(TELEMETRY_LAUNCH_KINDS);
const TURN_OUTCOME_SET = new Set<string>(TELEMETRY_TURN_OUTCOMES);
const DURATION_BUCKET_SET = new Set<string>(TELEMETRY_DURATION_BUCKETS);
const ERROR_CATEGORY_SET = new Set<string>(TELEMETRY_ERROR_CATEGORIES);
const PROVIDER_COUNT_BUCKET_SET = new Set<string>(TELEMETRY_PROVIDER_COUNT_BUCKETS);
const ACTIVE_TRIGGER_ACTION_SET = new Set<string>(TELEMETRY_ACTIVE_TRIGGER_ACTIONS);
const DAYS_BUCKET_SET = new Set<string>(TELEMETRY_DAYS_SINCE_FIRST_LAUNCH_BUCKETS);
const FEATURE_SET = new Set<string>(TELEMETRY_FEATURES);
const EVENT_NAME_SET = new Set<string>(TELEMETRY_EVENT_NAMES);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function hasExactKeys(record: Record<string, unknown>, allowedKeys: readonly string[]): boolean {
  const keys = Object.keys(record);
  if (keys.length !== allowedKeys.length) return false;
  for (const key of allowedKeys) {
    if (!Object.prototype.hasOwnProperty.call(record, key)) return false;
  }
  return true;
}

function isEnumValue<T extends string>(value: unknown, set: ReadonlySet<string>): value is T {
  return typeof value === 'string' && set.has(value);
}

export function isValidAppVersion(value: unknown): value is string {
  return typeof value === 'string' && SEMVER_PATTERN.test(value);
}

export function normalizeTelemetryInstallMethod(value: unknown): TelemetryInstallMethod {
  return isEnumValue<TelemetryInstallMethod>(value, INSTALL_METHOD_SET) ? value : 'unknown';
}

export function normalizeTelemetryOsPlatform(value: unknown): TelemetryOsPlatform {
  return isEnumValue<TelemetryOsPlatform>(value, OS_PLATFORM_SET) ? value : 'other';
}

export function normalizeTelemetryOsArch(value: unknown): TelemetryOsArch {
  return isEnumValue<TelemetryOsArch>(value, OS_ARCH_SET) ? value : 'other';
}

export function normalizeTelemetryUiLocale(value: unknown): TelemetryUiLocale {
  return value === 'zh' ? 'zh' : 'en';
}

export function normalizeTelemetryProvider(value: unknown): TelemetryProvider {
  if (typeof value !== 'string') return 'other';
  const normalized = value.trim().toLowerCase().split(/\s+/, 1)[0] || '';
  if (!normalized) return 'other';
  if (normalized === 'codex' || normalized.startsWith('codex-')) return 'codex';
  if (normalized === 'claude' || normalized === 'claude-code' || normalized.startsWith('claude')) return 'claude';
  if (normalized === 'pi' || normalized === 'pi-acp') return 'pi';
  if (normalized === 'opencode' || normalized.startsWith('opencode')) return 'opencode';
  if (normalized === 'qoder' || normalized.startsWith('qoder')) return 'qoder';
  if (normalized === 'qwen' || normalized === 'qwen-code' || normalized.startsWith('qwen')) return 'qwen';
  if (normalized === 'antigravity' || normalized === 'agy' || normalized.startsWith('antigravity')) return 'antigravity';
  if (normalized === 'dsh' || normalized === 'deepseek' || normalized === 'deepseek-harness' || normalized.startsWith('deepseek-')) return 'dsh';
  if (normalized === 'copilot' || normalized === 'github-copilot' || normalized === 'github-copilot-cli') return 'copilot';
  if (
    normalized === 'shell'
    || normalized === 'bash'
    || normalized === 'zsh'
    || normalized === 'sh'
    || normalized === 'fish'
    || normalized === 'powershell'
    || normalized === 'pwsh'
  ) {
    return 'shell';
  }
  return isEnumValue<TelemetryProvider>(normalized, PROVIDER_SET) ? normalized : 'other';
}

export function normalizeTelemetryAgentMode(value: unknown): TelemetryAgentMode {
  if (typeof value !== 'string') return 'terminal';
  const normalized = value.trim().toLowerCase();
  if (normalized === 'acp' || normalized === 'chat' || normalized === 'acp_chat') {
    return 'acp_chat';
  }
  return 'terminal';
}

export function classifyTelemetryErrorCategory(
  rawError: unknown, stage: TelemetryStartStage = 'unknown', startupCode?: TelemetryStartCode,
): TelemetryErrorCategory {
  const code = startupCode ?? normalizeTelemetryStartCode(
    rawError && typeof rawError === 'object' && 'code' in rawError ? rawError.code : undefined);
  const message = rawError instanceof Error ? rawError.message : String(rawError || '');
  const text = `${code} ${message}`.toLowerCase();

  if (/protocol version mismatch|host_protocol_mismatch/.test(text)) return 'protocol_mismatch';
  if (/not executable|executable must be an absolute path|eacces|permission denied/.test(text)) return 'executable_invalid';
  if (/\benoent\b|(?:command|cli|executable) not found|executable.*(?:missing|none is available)/.test(text)) return 'cli_not_found';
  if (
    text.includes('unauth')
    || code === '-32000'
    || /\b(?:401|403)\b/.test(text)
    || text.includes('authenticat')
    || text.includes('login')
    || text.includes('sign in')
    || text.includes('api key')
    || text.includes('credential')
    || text.includes('token expired')
  ) {
    return 'auth_missing';
  }
  if (text.includes('timeout') || text.includes('timed out') || code === 'ETIMEDOUT') {
    return 'timeout';
  }
  if (/process (?:\d+ )?(?:closed|exited)|unexpected eof|broken pipe|\bepipe\b/.test(text)) return 'process_exited';
  if (stage === 'configure' || /adapter .*unavailable/.test(text)) return 'config_invalid';
  if (stage === 'spawn' || /\b(?:spawn|pty)\b/.test(text)) return 'spawn_failed';
  if (stage.startsWith('session_') || /session\/(?:new|load|resume|fork)\b/.test(text)) return 'session_failed';
  if (stage === 'initialize' || /\b(?:handshake|initialize)\b/.test(text)) return 'acp_handshake';
  return 'unknown';
}

export function bucketProviderCount(count: number): TelemetryProviderCountBucket {
  if (!Number.isFinite(count) || count <= 0) return '0';
  if (count === 1) return '1';
  if (count <= 3) return '2_3';
  return '4_plus';
}

export function bucketDurationMs(durationMs: number | null | undefined): TelemetryDurationBucket {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 10_000) {
    return 'lt_10s';
  }
  if (durationMs < 60_000) return '10s_1m';
  if (durationMs < 5 * 60_000) return '1m_5m';
  return '5m_plus';
}

export function bucketDaysSinceFirstLaunch(days: number): TelemetryDaysSinceFirstLaunchBucket {
  if (!Number.isFinite(days) || days <= 0) return 'd0';
  if (days <= 3) return 'd1_3';
  if (days <= 7) return 'd4_7';
  if (days <= 30) return 'd8_30';
  return 'd30_plus';
}

export function validateTelemetryCommonProps(raw: unknown): TelemetryValidationResult<TelemetryCommonProps> {
  if (!isPlainRecord(raw)) return { ok: false, reason: 'common props must be an object' };
  const allowedKeys = [
    '$geoip_disable',
    '$process_person_profile',
    'schema_version',
    'app_version',
    'install_method',
    'os_platform',
    'os_arch',
    'node_major',
    'ui_locale',
  ] as const;
  if (!hasExactKeys(raw, allowedKeys)) {
    return { ok: false, reason: 'common props keys mismatch' };
  }
  if (raw.$geoip_disable !== true) return { ok: false, reason: '$geoip_disable must be true' };
  if (raw.$process_person_profile !== false) return { ok: false, reason: '$process_person_profile must be false' };
  if (raw.schema_version !== TELEMETRY_SCHEMA_VERSION) return { ok: false, reason: 'invalid schema_version' };
  if (!isValidAppVersion(raw.app_version)) return { ok: false, reason: 'invalid app_version' };
  if (!isEnumValue<TelemetryInstallMethod>(raw.install_method, INSTALL_METHOD_SET)) {
    return { ok: false, reason: 'invalid install_method' };
  }
  if (!isEnumValue<TelemetryOsPlatform>(raw.os_platform, OS_PLATFORM_SET)) {
    return { ok: false, reason: 'invalid os_platform' };
  }
  if (!isEnumValue<TelemetryOsArch>(raw.os_arch, OS_ARCH_SET)) {
    return { ok: false, reason: 'invalid os_arch' };
  }
  if (
    typeof raw.node_major !== 'number'
    || !Number.isInteger(raw.node_major)
    || raw.node_major < 0
    || raw.node_major > 999
  ) {
    return { ok: false, reason: 'invalid node_major' };
  }
  if (!isEnumValue<TelemetryUiLocale>(raw.ui_locale, UI_LOCALE_SET)) {
    return { ok: false, reason: 'invalid ui_locale' };
  }
  return {
    ok: true,
    value: {
      $geoip_disable: true,
      $process_person_profile: false,
      schema_version: TELEMETRY_SCHEMA_VERSION,
      app_version: raw.app_version,
      install_method: raw.install_method,
      os_platform: raw.os_platform,
      os_arch: raw.os_arch,
      node_major: raw.node_major,
      ui_locale: raw.ui_locale,
    },
  };
}

export function validateTelemetryEventProps<N extends TelemetryEventName>(
  event: unknown,
  rawProps: unknown,
): TelemetryValidationResult<{ event: N; props: TelemetryEventPropsMap[N] }> {
  if (!isEnumValue<TelemetryEventName>(event, EVENT_NAME_SET)) {
    return { ok: false, reason: `unknown telemetry event: ${String(event)}` };
  }
  if (!isPlainRecord(rawProps)) {
    return { ok: false, reason: 'event props must be an object' };
  }

  switch (event) {
    case 'daemon_started': {
      const keys = ['is_first_launch', 'has_projects', 'configured_provider_count_bucket', 'is_desktop_managed'] as const;
      if (!hasExactKeys(rawProps, keys)) return { ok: false, reason: 'invalid daemon_started keys' };
      if (
        typeof rawProps.is_first_launch !== 'boolean'
        || typeof rawProps.has_projects !== 'boolean'
        || !isEnumValue<TelemetryProviderCountBucket>(rawProps.configured_provider_count_bucket, PROVIDER_COUNT_BUCKET_SET)
        || typeof rawProps.is_desktop_managed !== 'boolean'
      ) {
        return { ok: false, reason: 'invalid daemon_started values' };
      }
      return {
        ok: true,
        value: {
          event: event as N,
          props: {
            is_first_launch: rawProps.is_first_launch,
            has_projects: rawProps.has_projects,
            configured_provider_count_bucket: rawProps.configured_provider_count_bucket,
            is_desktop_managed: rawProps.is_desktop_managed,
          } as TelemetryEventPropsMap[N],
        },
      };
    }

    case 'client_connected': {
      const keys = ['surface', 'access_scope'] as const;
      if (!hasExactKeys(rawProps, keys)) return { ok: false, reason: 'invalid client_connected keys' };
      if (
        !isEnumValue<TelemetrySurface>(rawProps.surface, SURFACE_SET)
        || !isEnumValue<TelemetryAccessScope>(rawProps.access_scope, ACCESS_SCOPE_SET)
      ) {
        return { ok: false, reason: 'invalid client_connected values' };
      }
      return {
        ok: true,
        value: {
          event: event as N,
          props: {
            surface: rawProps.surface,
            access_scope: rawProps.access_scope,
          } as TelemetryEventPropsMap[N],
        },
      };
    }

    case 'agent_started': {
      const keys = ['provider', 'mode', 'launch_kind', 'is_first_agent'] as const;
      if (!hasExactKeys(rawProps, keys)) return { ok: false, reason: 'invalid agent_started keys' };
      if (
        !isEnumValue<TelemetryProvider>(rawProps.provider, PROVIDER_SET)
        || !isEnumValue<TelemetryAgentMode>(rawProps.mode, AGENT_MODE_SET)
        || !isEnumValue<TelemetryLaunchKind>(rawProps.launch_kind, LAUNCH_KIND_SET)
        || typeof rawProps.is_first_agent !== 'boolean'
      ) {
        return { ok: false, reason: 'invalid agent_started values' };
      }
      return {
        ok: true,
        value: {
          event: event as N,
          props: {
            provider: rawProps.provider,
            mode: rawProps.mode,
            launch_kind: rawProps.launch_kind,
            is_first_agent: rawProps.is_first_agent,
          } as TelemetryEventPropsMap[N],
        },
      };
    }

    case 'agent_turn_completed': {
      const keys = ['provider', 'mode', 'outcome', 'duration_bucket'] as const;
      if (!hasExactKeys(rawProps, keys)) return { ok: false, reason: 'invalid agent_turn_completed keys' };
      if (
        !isEnumValue<TelemetryProvider>(rawProps.provider, PROVIDER_SET)
        || !isEnumValue<TelemetryAgentMode>(rawProps.mode, AGENT_MODE_SET)
        || !isEnumValue<TelemetryTurnOutcome>(rawProps.outcome, TURN_OUTCOME_SET)
        || !isEnumValue<TelemetryDurationBucket>(rawProps.duration_bucket, DURATION_BUCKET_SET)
      ) {
        return { ok: false, reason: 'invalid agent_turn_completed values' };
      }
      return {
        ok: true,
        value: {
          event: event as N,
          props: {
            provider: rawProps.provider,
            mode: rawProps.mode,
            outcome: rawProps.outcome,
            duration_bucket: rawProps.duration_bucket,
          } as TelemetryEventPropsMap[N],
        },
      };
    }

    case 'kanban_action': {
      const { action, source } = rawProps;
      if (!hasExactKeys(rawProps, ['action', 'source'])
        || (source !== 'web' && source !== 'api')
        || !(isEnumValue<KanbanMutationEvent>(action, KANBAN_MUTATION_SET)
          || (source === 'web' && isEnumValue<KanbanView>(action, KANBAN_VIEW_SET)))) {
        return { ok: false, reason: 'invalid kanban_action' };
      }
      return { ok: true, value: { event: event as N, props: { action, source } as TelemetryEventPropsMap[N] } };
    }

    case 'agent_start_recovered':
    case 'agent_start_failed': {
      const keys = ['provider', 'mode', 'launch_kind', 'failure_stage', 'error_category', 'error_code'];
      if (event === 'agent_start_recovered') {
        keys.push('duration_bucket');
        if (rawProps.mode !== 'acp_chat' || !isEnumValue<TelemetryDurationBucket>(rawProps.duration_bucket, DURATION_BUCKET_SET)) {
          return { ok: false, reason: 'invalid agent_start_recovered' };
        }
      }
      if (!hasExactKeys(rawProps, keys)) return { ok: false, reason: 'invalid agent_start_failed keys' };
      if (
        !isEnumValue<TelemetryProvider>(rawProps.provider, PROVIDER_SET)
        || !isEnumValue<TelemetryAgentMode>(rawProps.mode, AGENT_MODE_SET)
        || !isEnumValue<TelemetryLaunchKind>(rawProps.launch_kind, LAUNCH_KIND_SET)
        || !isStartStage(rawProps.failure_stage)
        || !isEnumValue<TelemetryErrorCategory>(rawProps.error_category, ERROR_CATEGORY_SET)
        || !isEnumValue<TelemetryStartCode>(rawProps.error_code, START_CODE_SET)
      ) {
        return { ok: false, reason: 'invalid agent_start_failed values' };
      }
      return {
        ok: true,
        value: {
          event: event as N,
          props: {
            provider: rawProps.provider,
            mode: rawProps.mode,
            error_category: rawProps.error_category,
            error_code: rawProps.error_code,
            launch_kind: rawProps.launch_kind,
            failure_stage: rawProps.failure_stage,
            ...(event === 'agent_start_recovered' ? { duration_bucket: rawProps.duration_bucket } : {}),
          } as TelemetryEventPropsMap[N],
        },
      };
    }

    case 'daily_active': {
      const keys = [
        'trigger_surface',
        'access_scope',
        'trigger_action',
        'days_since_first_launch_bucket',
      ] as const;
      if (!hasExactKeys(rawProps, keys)) return { ok: false, reason: 'invalid daily_active keys' };
      if (
        !isEnumValue<TelemetrySurface>(rawProps.trigger_surface, SURFACE_SET)
        || !isEnumValue<TelemetryAccessScope>(rawProps.access_scope, ACCESS_SCOPE_SET)
        || !isEnumValue<TelemetryActiveTriggerAction>(rawProps.trigger_action, ACTIVE_TRIGGER_ACTION_SET)
        || !isEnumValue<TelemetryDaysSinceFirstLaunchBucket>(rawProps.days_since_first_launch_bucket, DAYS_BUCKET_SET)
      ) {
        return { ok: false, reason: 'invalid daily_active values' };
      }
      return {
        ok: true,
        value: {
          event: event as N,
          props: {
            trigger_surface: rawProps.trigger_surface,
            access_scope: rawProps.access_scope,
            trigger_action: rawProps.trigger_action,
            days_since_first_launch_bucket: rawProps.days_since_first_launch_bucket,
          } as TelemetryEventPropsMap[N],
        },
      };
    }

    case 'feature_used': {
      const keys = ['feature'] as const;
      if (!hasExactKeys(rawProps, keys)) return { ok: false, reason: 'invalid feature_used keys' };
      if (!isEnumValue<TelemetryFeature>(rawProps.feature, FEATURE_SET)) {
        return { ok: false, reason: 'invalid feature_used values' };
      }
      return {
        ok: true,
        value: {
          event: event as N,
          props: {
            feature: rawProps.feature,
          } as TelemetryEventPropsMap[N],
        },
      };
    }
  }
}

export function validateClientTelemetryReport(raw: unknown): TelemetryValidationResult<TelemetryClientReport> {
  if (!isPlainRecord(raw)) return { ok: false, reason: 'payload must be an object' };
  const kind = raw.kind;
  if (kind === 'kanban_view') {
    if (!hasExactKeys(raw, ['kind', 'action']) || !isEnumValue<KanbanView>(raw.action, KANBAN_VIEW_SET)) {
      return { ok: false, reason: 'invalid kanban_view report' };
    }
    return { ok: true, value: { kind, action: raw.action } };
  }
  if (kind === 'client_connected') {
    if (!hasExactKeys(raw, ['kind', 'surface']) || !isEnumValue<TelemetrySurface>(raw.surface, SURFACE_SET)) {
      return { ok: false, reason: 'invalid client_connected report' };
    }
    return { ok: true, value: { kind: 'client_connected', surface: raw.surface } };
  }
  if (kind === 'workspace_nav') {
    if (!hasExactKeys(raw, ['kind', 'surface']) || !isEnumValue<TelemetrySurface>(raw.surface, SURFACE_SET)) {
      return { ok: false, reason: 'invalid workspace_nav report' };
    }
    return { ok: true, value: { kind: 'workspace_nav', surface: raw.surface } };
  }
  if (kind === 'feature_used') {
    const keys = Object.keys(raw);
    const surface = raw.surface === undefined
      ? undefined
      : (isEnumValue<TelemetrySurface>(raw.surface, SURFACE_SET) ? raw.surface : null);
    if (
      keys.some(key => key !== 'kind' && key !== 'feature' && key !== 'surface')
      || !isEnumValue<TelemetryFeature>(raw.feature, FEATURE_SET)
      || surface === null
    ) {
      return { ok: false, reason: 'invalid feature_used report' };
    }
    return {
      ok: true,
      value: {
        kind: 'feature_used',
        feature: raw.feature,
        ...(surface !== undefined ? { surface } : {}),
      },
    };
  }
  return { ok: false, reason: 'unsupported client telemetry report kind' };
}
