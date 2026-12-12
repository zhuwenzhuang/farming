import {
  DEFAULT_TELEMETRY_HOST,
  normalizeTelemetryInstallMethod,
  type TelemetryInstallMethod,
} from '../shared/telemetry.js';

declare const __FARMING_TELEMETRY_WRITE_KEY__: string | null | undefined;
declare const __FARMING_TELEMETRY_HOST__: string | null | undefined;
declare const __FARMING_TELEMETRY_INSTALL_METHOD__: string | null | undefined;

export interface BuildTelemetryConfig {
  writeKey: string | null;
  host: string;
  installMethod: TelemetryInstallMethod;
}

function normalizeHost(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_TELEMETRY_HOST;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^/\s]+/i.test(trimmed)) return DEFAULT_TELEMETRY_HOST;
  return trimmed;
}

function normalizeWriteKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function readBuildTelemetryConfig(): BuildTelemetryConfig {
  const injectedKey = typeof __FARMING_TELEMETRY_WRITE_KEY__ !== 'undefined'
    ? __FARMING_TELEMETRY_WRITE_KEY__
    : null;
  const injectedHost = typeof __FARMING_TELEMETRY_HOST__ !== 'undefined'
    ? __FARMING_TELEMETRY_HOST__
    : DEFAULT_TELEMETRY_HOST;
  const injectedMethod = typeof __FARMING_TELEMETRY_INSTALL_METHOD__ !== 'undefined'
    ? __FARMING_TELEMETRY_INSTALL_METHOD__
    : 'unknown';

  return {
    writeKey: normalizeWriteKey(injectedKey),
    host: normalizeHost(injectedHost),
    installMethod: normalizeTelemetryInstallMethod(injectedMethod),
  };
}
