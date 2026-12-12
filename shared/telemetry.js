// Generated from TypeScript. Do not edit.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TELEMETRY_EVENT_NAMES = exports.TELEMETRY_CONSENT_REASONS = exports.TELEMETRY_FEATURES = exports.TELEMETRY_DAYS_SINCE_FIRST_LAUNCH_BUCKETS = exports.TELEMETRY_ACTIVE_TRIGGER_ACTIONS = exports.TELEMETRY_PROVIDER_COUNT_BUCKETS = exports.TELEMETRY_ERROR_CATEGORIES = exports.TELEMETRY_DURATION_BUCKETS = exports.TELEMETRY_TURN_OUTCOMES = exports.TELEMETRY_LAUNCH_KINDS = exports.TELEMETRY_AGENT_MODES = exports.TELEMETRY_PROVIDERS = exports.TELEMETRY_ACCESS_SCOPES = exports.TELEMETRY_SURFACES = exports.TELEMETRY_UI_LOCALES = exports.TELEMETRY_OS_ARCHES = exports.TELEMETRY_OS_PLATFORMS = exports.TELEMETRY_INSTALL_METHODS = exports.TELEMETRY_DOCS_URL_ZH = exports.TELEMETRY_DOCS_URL_EN = exports.DEFAULT_TELEMETRY_HOST = exports.TELEMETRY_SCHEMA_VERSION = void 0;
exports.isValidAppVersion = isValidAppVersion;
exports.normalizeTelemetryInstallMethod = normalizeTelemetryInstallMethod;
exports.normalizeTelemetryOsPlatform = normalizeTelemetryOsPlatform;
exports.normalizeTelemetryOsArch = normalizeTelemetryOsArch;
exports.normalizeTelemetryUiLocale = normalizeTelemetryUiLocale;
exports.normalizeTelemetryProvider = normalizeTelemetryProvider;
exports.normalizeTelemetryAgentMode = normalizeTelemetryAgentMode;
exports.classifyTelemetryErrorCategory = classifyTelemetryErrorCategory;
exports.bucketProviderCount = bucketProviderCount;
exports.bucketDurationMs = bucketDurationMs;
exports.bucketDaysSinceFirstLaunch = bucketDaysSinceFirstLaunch;
exports.validateTelemetryCommonProps = validateTelemetryCommonProps;
exports.validateTelemetryEventProps = validateTelemetryEventProps;
exports.validateClientTelemetryReport = validateClientTelemetryReport;
exports.TELEMETRY_SCHEMA_VERSION = 1;
exports.DEFAULT_TELEMETRY_HOST = 'https://eu.i.posthog.com';
exports.TELEMETRY_DOCS_URL_EN = 'https://zhuwenzhuang.github.io/farming/en/help/privacy';
exports.TELEMETRY_DOCS_URL_ZH = 'https://zhuwenzhuang.github.io/farming/cn/help/privacy';
exports.TELEMETRY_INSTALL_METHODS = [
    'npm',
    'dir_bundle',
    'standalone_cli',
    'desktop',
    'unknown',
];
exports.TELEMETRY_OS_PLATFORMS = ['darwin', 'linux', 'win32', 'other'];
exports.TELEMETRY_OS_ARCHES = ['arm64', 'x64', 'other'];
exports.TELEMETRY_UI_LOCALES = ['zh', 'en'];
exports.TELEMETRY_SURFACES = [
    'code_web',
    'code_mobile_web',
    'desktop_app',
    'crt',
];
exports.TELEMETRY_ACCESS_SCOPES = ['local', 'remote'];
exports.TELEMETRY_PROVIDERS = [
    'codex',
    'claude',
    'pi',
    'opencode',
    'qoder',
    'qwen',
    'antigravity',
    'shell',
    'other',
];
exports.TELEMETRY_AGENT_MODES = ['acp_chat', 'terminal'];
exports.TELEMETRY_LAUNCH_KINDS = ['new', 'resume'];
exports.TELEMETRY_TURN_OUTCOMES = ['completed', 'failed', 'cancelled'];
exports.TELEMETRY_DURATION_BUCKETS = [
    'lt_10s',
    '10s_1m',
    '1m_5m',
    '5m_plus',
];
exports.TELEMETRY_ERROR_CATEGORIES = [
    'cli_not_found',
    'auth_missing',
    'acp_handshake',
    'spawn_failed',
    'timeout',
    'unknown',
];
exports.TELEMETRY_PROVIDER_COUNT_BUCKETS = ['0', '1', '2_3', '4_plus'];
exports.TELEMETRY_ACTIVE_TRIGGER_ACTIONS = [
    'agent_prompt',
    'agent_start',
    'terminal_input',
    'review',
    'workspace_nav',
];
exports.TELEMETRY_DAYS_SINCE_FIRST_LAUNCH_BUCKETS = [
    'd0',
    'd1_3',
    'd4_7',
    'd8_30',
    'd30_plus',
];
exports.TELEMETRY_FEATURES = [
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
];
exports.TELEMETRY_CONSENT_REASONS = [
    'no_build_key',
    'ci_or_test',
    'env_override',
    'user_opt_out',
    'user_opt_in',
    'default_enabled',
];
exports.TELEMETRY_EVENT_NAMES = [
    'daemon_started',
    'client_connected',
    'agent_started',
    'agent_turn_completed',
    'agent_start_failed',
    'daily_active',
    'feature_used',
];
const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]{1,32})?$/;
const INSTALL_METHOD_SET = new Set(exports.TELEMETRY_INSTALL_METHODS);
const OS_PLATFORM_SET = new Set(exports.TELEMETRY_OS_PLATFORMS);
const OS_ARCH_SET = new Set(exports.TELEMETRY_OS_ARCHES);
const UI_LOCALE_SET = new Set(exports.TELEMETRY_UI_LOCALES);
const SURFACE_SET = new Set(exports.TELEMETRY_SURFACES);
const ACCESS_SCOPE_SET = new Set(exports.TELEMETRY_ACCESS_SCOPES);
const PROVIDER_SET = new Set(exports.TELEMETRY_PROVIDERS);
const AGENT_MODE_SET = new Set(exports.TELEMETRY_AGENT_MODES);
const LAUNCH_KIND_SET = new Set(exports.TELEMETRY_LAUNCH_KINDS);
const TURN_OUTCOME_SET = new Set(exports.TELEMETRY_TURN_OUTCOMES);
const DURATION_BUCKET_SET = new Set(exports.TELEMETRY_DURATION_BUCKETS);
const ERROR_CATEGORY_SET = new Set(exports.TELEMETRY_ERROR_CATEGORIES);
const PROVIDER_COUNT_BUCKET_SET = new Set(exports.TELEMETRY_PROVIDER_COUNT_BUCKETS);
const ACTIVE_TRIGGER_ACTION_SET = new Set(exports.TELEMETRY_ACTIVE_TRIGGER_ACTIONS);
const DAYS_BUCKET_SET = new Set(exports.TELEMETRY_DAYS_SINCE_FIRST_LAUNCH_BUCKETS);
const FEATURE_SET = new Set(exports.TELEMETRY_FEATURES);
const EVENT_NAME_SET = new Set(exports.TELEMETRY_EVENT_NAMES);
function isPlainRecord(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function hasExactKeys(record, allowedKeys) {
    const keys = Object.keys(record);
    if (keys.length !== allowedKeys.length)
        return false;
    for (const key of allowedKeys) {
        if (!Object.prototype.hasOwnProperty.call(record, key))
            return false;
    }
    return true;
}
function isEnumValue(value, set) {
    return typeof value === 'string' && set.has(value);
}
function isValidAppVersion(value) {
    return typeof value === 'string' && SEMVER_PATTERN.test(value);
}
function normalizeTelemetryInstallMethod(value) {
    return isEnumValue(value, INSTALL_METHOD_SET) ? value : 'unknown';
}
function normalizeTelemetryOsPlatform(value) {
    return isEnumValue(value, OS_PLATFORM_SET) ? value : 'other';
}
function normalizeTelemetryOsArch(value) {
    return isEnumValue(value, OS_ARCH_SET) ? value : 'other';
}
function normalizeTelemetryUiLocale(value) {
    return value === 'zh' ? 'zh' : 'en';
}
function normalizeTelemetryProvider(value) {
    if (typeof value !== 'string')
        return 'other';
    const normalized = value.trim().toLowerCase();
    if (!normalized)
        return 'other';
    if (normalized === 'codex' || normalized.startsWith('codex-'))
        return 'codex';
    if (normalized === 'claude' || normalized === 'claude-code' || normalized.startsWith('claude'))
        return 'claude';
    if (normalized === 'pi' || normalized === 'pi-acp')
        return 'pi';
    if (normalized === 'opencode' || normalized.startsWith('opencode'))
        return 'opencode';
    if (normalized === 'qoder' || normalized.startsWith('qoder'))
        return 'qoder';
    if (normalized === 'qwen' || normalized === 'qwen-code' || normalized.startsWith('qwen'))
        return 'qwen';
    if (normalized === 'antigravity' || normalized === 'agy' || normalized.startsWith('antigravity'))
        return 'antigravity';
    if (normalized === 'shell'
        || normalized === 'bash'
        || normalized === 'zsh'
        || normalized === 'sh'
        || normalized === 'fish'
        || normalized === 'powershell'
        || normalized === 'pwsh') {
        return 'shell';
    }
    return isEnumValue(normalized, PROVIDER_SET) ? normalized : 'other';
}
function normalizeTelemetryAgentMode(value) {
    if (typeof value !== 'string')
        return 'terminal';
    const normalized = value.trim().toLowerCase();
    if (normalized === 'acp' || normalized === 'chat' || normalized === 'acp_chat') {
        return 'acp_chat';
    }
    return 'terminal';
}
function classifyTelemetryErrorCategory(rawError) {
    const code = rawError && typeof rawError === 'object' && 'code' in rawError
        ? String(rawError.code || '').toLowerCase()
        : '';
    const text = (rawError instanceof Error
        ? `${code} ${rawError.message}`
        : typeof rawError === 'string'
            ? rawError
            : `${code} ${String(rawError || '')}`).toLowerCase();
    if (code === 'enoent'
        || text.includes('enoent')
        || text.includes('not found')
        || text.includes('command not found')
        || text.includes('executable') && text.includes('missing')) {
        return 'cli_not_found';
    }
    if (text.includes('unauth')
        || text.includes('401')
        || text.includes('403')
        || text.includes('login')
        || text.includes('sign in')
        || text.includes('api key')
        || text.includes('credential')
        || text.includes('token expired')) {
        return 'auth_missing';
    }
    if (text.includes('timeout') || text.includes('timed out') || code === 'etimedout') {
        return 'timeout';
    }
    if (text.includes('acp') || text.includes('handshake') || text.includes('initialize') || text.includes('json-rpc')) {
        return 'acp_handshake';
    }
    if (text.includes('spawn') || text.includes('pty') || code === 'eacces' || text.includes('eacces')) {
        return 'spawn_failed';
    }
    return 'unknown';
}
function bucketProviderCount(count) {
    if (!Number.isFinite(count) || count <= 0)
        return '0';
    if (count === 1)
        return '1';
    if (count <= 3)
        return '2_3';
    return '4_plus';
}
function bucketDurationMs(durationMs) {
    if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 10_000) {
        return 'lt_10s';
    }
    if (durationMs < 60_000)
        return '10s_1m';
    if (durationMs < 5 * 60_000)
        return '1m_5m';
    return '5m_plus';
}
function bucketDaysSinceFirstLaunch(days) {
    if (!Number.isFinite(days) || days <= 0)
        return 'd0';
    if (days <= 3)
        return 'd1_3';
    if (days <= 7)
        return 'd4_7';
    if (days <= 30)
        return 'd8_30';
    return 'd30_plus';
}
function validateTelemetryCommonProps(raw) {
    if (!isPlainRecord(raw))
        return { ok: false, reason: 'common props must be an object' };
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
    ];
    if (!hasExactKeys(raw, allowedKeys)) {
        return { ok: false, reason: 'common props keys mismatch' };
    }
    if (raw.$geoip_disable !== true)
        return { ok: false, reason: '$geoip_disable must be true' };
    if (raw.$process_person_profile !== false)
        return { ok: false, reason: '$process_person_profile must be false' };
    if (raw.schema_version !== exports.TELEMETRY_SCHEMA_VERSION)
        return { ok: false, reason: 'invalid schema_version' };
    if (!isValidAppVersion(raw.app_version))
        return { ok: false, reason: 'invalid app_version' };
    if (!isEnumValue(raw.install_method, INSTALL_METHOD_SET)) {
        return { ok: false, reason: 'invalid install_method' };
    }
    if (!isEnumValue(raw.os_platform, OS_PLATFORM_SET)) {
        return { ok: false, reason: 'invalid os_platform' };
    }
    if (!isEnumValue(raw.os_arch, OS_ARCH_SET)) {
        return { ok: false, reason: 'invalid os_arch' };
    }
    if (typeof raw.node_major !== 'number'
        || !Number.isInteger(raw.node_major)
        || raw.node_major < 0
        || raw.node_major > 999) {
        return { ok: false, reason: 'invalid node_major' };
    }
    if (!isEnumValue(raw.ui_locale, UI_LOCALE_SET)) {
        return { ok: false, reason: 'invalid ui_locale' };
    }
    return {
        ok: true,
        value: {
            $geoip_disable: true,
            $process_person_profile: false,
            schema_version: exports.TELEMETRY_SCHEMA_VERSION,
            app_version: raw.app_version,
            install_method: raw.install_method,
            os_platform: raw.os_platform,
            os_arch: raw.os_arch,
            node_major: raw.node_major,
            ui_locale: raw.ui_locale,
        },
    };
}
function validateTelemetryEventProps(event, rawProps) {
    if (!isEnumValue(event, EVENT_NAME_SET)) {
        return { ok: false, reason: `unknown telemetry event: ${String(event)}` };
    }
    if (!isPlainRecord(rawProps)) {
        return { ok: false, reason: 'event props must be an object' };
    }
    switch (event) {
        case 'daemon_started': {
            const keys = ['is_first_launch', 'has_projects', 'configured_provider_count_bucket', 'is_desktop_managed'];
            if (!hasExactKeys(rawProps, keys))
                return { ok: false, reason: 'invalid daemon_started keys' };
            if (typeof rawProps.is_first_launch !== 'boolean'
                || typeof rawProps.has_projects !== 'boolean'
                || !isEnumValue(rawProps.configured_provider_count_bucket, PROVIDER_COUNT_BUCKET_SET)
                || typeof rawProps.is_desktop_managed !== 'boolean') {
                return { ok: false, reason: 'invalid daemon_started values' };
            }
            return {
                ok: true,
                value: {
                    event: event,
                    props: {
                        is_first_launch: rawProps.is_first_launch,
                        has_projects: rawProps.has_projects,
                        configured_provider_count_bucket: rawProps.configured_provider_count_bucket,
                        is_desktop_managed: rawProps.is_desktop_managed,
                    },
                },
            };
        }
        case 'client_connected': {
            const keys = ['surface', 'access_scope'];
            if (!hasExactKeys(rawProps, keys))
                return { ok: false, reason: 'invalid client_connected keys' };
            if (!isEnumValue(rawProps.surface, SURFACE_SET)
                || !isEnumValue(rawProps.access_scope, ACCESS_SCOPE_SET)) {
                return { ok: false, reason: 'invalid client_connected values' };
            }
            return {
                ok: true,
                value: {
                    event: event,
                    props: {
                        surface: rawProps.surface,
                        access_scope: rawProps.access_scope,
                    },
                },
            };
        }
        case 'agent_started': {
            const keys = ['provider', 'mode', 'launch_kind', 'is_first_agent'];
            if (!hasExactKeys(rawProps, keys))
                return { ok: false, reason: 'invalid agent_started keys' };
            if (!isEnumValue(rawProps.provider, PROVIDER_SET)
                || !isEnumValue(rawProps.mode, AGENT_MODE_SET)
                || !isEnumValue(rawProps.launch_kind, LAUNCH_KIND_SET)
                || typeof rawProps.is_first_agent !== 'boolean') {
                return { ok: false, reason: 'invalid agent_started values' };
            }
            return {
                ok: true,
                value: {
                    event: event,
                    props: {
                        provider: rawProps.provider,
                        mode: rawProps.mode,
                        launch_kind: rawProps.launch_kind,
                        is_first_agent: rawProps.is_first_agent,
                    },
                },
            };
        }
        case 'agent_turn_completed': {
            const keys = ['provider', 'mode', 'outcome', 'duration_bucket'];
            if (!hasExactKeys(rawProps, keys))
                return { ok: false, reason: 'invalid agent_turn_completed keys' };
            if (!isEnumValue(rawProps.provider, PROVIDER_SET)
                || !isEnumValue(rawProps.mode, AGENT_MODE_SET)
                || !isEnumValue(rawProps.outcome, TURN_OUTCOME_SET)
                || !isEnumValue(rawProps.duration_bucket, DURATION_BUCKET_SET)) {
                return { ok: false, reason: 'invalid agent_turn_completed values' };
            }
            return {
                ok: true,
                value: {
                    event: event,
                    props: {
                        provider: rawProps.provider,
                        mode: rawProps.mode,
                        outcome: rawProps.outcome,
                        duration_bucket: rawProps.duration_bucket,
                    },
                },
            };
        }
        case 'agent_start_failed': {
            const keys = ['provider', 'mode', 'error_category'];
            if (!hasExactKeys(rawProps, keys))
                return { ok: false, reason: 'invalid agent_start_failed keys' };
            if (!isEnumValue(rawProps.provider, PROVIDER_SET)
                || !isEnumValue(rawProps.mode, AGENT_MODE_SET)
                || !isEnumValue(rawProps.error_category, ERROR_CATEGORY_SET)) {
                return { ok: false, reason: 'invalid agent_start_failed values' };
            }
            return {
                ok: true,
                value: {
                    event: event,
                    props: {
                        provider: rawProps.provider,
                        mode: rawProps.mode,
                        error_category: rawProps.error_category,
                    },
                },
            };
        }
        case 'daily_active': {
            const keys = [
                'trigger_surface',
                'access_scope',
                'trigger_action',
                'days_since_first_launch_bucket',
            ];
            if (!hasExactKeys(rawProps, keys))
                return { ok: false, reason: 'invalid daily_active keys' };
            if (!isEnumValue(rawProps.trigger_surface, SURFACE_SET)
                || !isEnumValue(rawProps.access_scope, ACCESS_SCOPE_SET)
                || !isEnumValue(rawProps.trigger_action, ACTIVE_TRIGGER_ACTION_SET)
                || !isEnumValue(rawProps.days_since_first_launch_bucket, DAYS_BUCKET_SET)) {
                return { ok: false, reason: 'invalid daily_active values' };
            }
            return {
                ok: true,
                value: {
                    event: event,
                    props: {
                        trigger_surface: rawProps.trigger_surface,
                        access_scope: rawProps.access_scope,
                        trigger_action: rawProps.trigger_action,
                        days_since_first_launch_bucket: rawProps.days_since_first_launch_bucket,
                    },
                },
            };
        }
        case 'feature_used': {
            const keys = ['feature'];
            if (!hasExactKeys(rawProps, keys))
                return { ok: false, reason: 'invalid feature_used keys' };
            if (!isEnumValue(rawProps.feature, FEATURE_SET)) {
                return { ok: false, reason: 'invalid feature_used values' };
            }
            return {
                ok: true,
                value: {
                    event: event,
                    props: {
                        feature: rawProps.feature,
                    },
                },
            };
        }
    }
}
function validateClientTelemetryReport(raw) {
    if (!isPlainRecord(raw))
        return { ok: false, reason: 'payload must be an object' };
    const kind = raw.kind;
    if (kind === 'client_connected') {
        if (!hasExactKeys(raw, ['kind', 'surface']) || !isEnumValue(raw.surface, SURFACE_SET)) {
            return { ok: false, reason: 'invalid client_connected report' };
        }
        return { ok: true, value: { kind: 'client_connected', surface: raw.surface } };
    }
    if (kind === 'workspace_nav') {
        if (!hasExactKeys(raw, ['kind', 'surface']) || !isEnumValue(raw.surface, SURFACE_SET)) {
            return { ok: false, reason: 'invalid workspace_nav report' };
        }
        return { ok: true, value: { kind: 'workspace_nav', surface: raw.surface } };
    }
    if (kind === 'feature_used') {
        const keys = Object.keys(raw);
        const surface = raw.surface === undefined
            ? undefined
            : (isEnumValue(raw.surface, SURFACE_SET) ? raw.surface : null);
        if (keys.some(key => key !== 'kind' && key !== 'feature' && key !== 'surface')
            || !isEnumValue(raw.feature, FEATURE_SET)
            || surface === null) {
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
