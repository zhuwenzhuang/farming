import type { TelemetryBatchPayload } from '../shared/telemetry.js';

export type TelemetryTransportOutcome =
  | 'ok'
  | 'bad_request'
  | 'unauthorized'
  | 'retryable_error';

export type TelemetryFetchFn = (
  input: string,
  init: {
    method: 'POST';
    headers: Record<string, string>;
    body: string;
    credentials: 'omit';
    signal: AbortSignal;
  },
) => Promise<{ ok: boolean; status: number }>;

export const TELEMETRY_HTTP_TIMEOUT_MS = 3_000;

export async function postTelemetryBatch(options: {
  host: string;
  payload: TelemetryBatchPayload;
  timeoutMs?: number;
  fetchFn?: TelemetryFetchFn;
}): Promise<TelemetryTransportOutcome> {
  const fetchImpl = options.fetchFn || (globalThis.fetch as unknown as TelemetryFetchFn | undefined);
  if (typeof fetchImpl !== 'function') {
    return 'retryable_error';
  }
  const normalizedHost = options.host.replace(/\/+$/, '');
  const endpoint = `${normalizedHost}/batch/`;
  const timeoutMs = typeof options.timeoutMs === 'number' && options.timeoutMs > 0
    ? options.timeoutMs
    : TELEMETRY_HTTP_TIMEOUT_MS;

  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(options.payload),
      credentials: 'omit',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.ok) return 'ok';
    if (response.status === 401 || response.status === 403) return 'unauthorized';
    if (response.status === 400 || response.status === 413 || response.status === 422) {
      return 'bad_request';
    }
    return 'retryable_error';
  } catch {
    return 'retryable_error';
  }
}
