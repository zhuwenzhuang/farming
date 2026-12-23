import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { constants } from 'node:fs';

export interface QuotaWindow {
  label?: string;
  usedPercent: number;
  windowMinutes: number | null;
  resetsAt: number | null;
}
type TimedWindow = QuotaWindow & { windowMinutes: number };
export interface AccountQuota {
  available: boolean;
  source: string;
  sampledAt: number;
  reason?: string;
  reasonCode?: 'authentication' | 'unsupported' | 'timeout' | 'transport' | 'invalid-response' | 'process' | 'rejected';
  retryAt?: number;
  resetCreditsAvailable?: number;
  resetCreditsExpireAt?: number;
  resetOffer?: string;
  accountId?: string;
  planType?: string;
  limitId?: string;
  limits?: (QuotaWindow & { label: string })[];
  primary?: TimedWindow | null;
  secondary?: TimedWindow | null;
  headline?: QuotaWindow;
}

export function mostUsed(windows: (QuotaWindow | null | undefined)[]) {
  return windows.reduce<QuotaWindow | undefined>((best, item) =>
    item && (!best || item.usedPercent > best.usedPercent) ? item : best, undefined);
}

export function unavailable(source: string, reasonCode: NonNullable<AccountQuota['reasonCode']>, reason: string): AccountQuota {
  return { available: false, source, sampledAt: Date.now(), reasonCode, reason };
}

export function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

export function isPercent(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && value <= 100;
}

const MAX_BYTES = 1024 * 1024;

// Only regular Home files. Never include file contents or filesystem errors in a summary.
export async function homeJson(file: string) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW).catch(() => null);
  if (!handle) return;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_BYTES) return;
    const buffer = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await handle.read(buffer);
    if (bytesRead === stat.size) return record(JSON.parse(buffer.toString('utf8', 0, bytesRead)));
  } catch { return; }
  finally { await handle.close(); }
}

interface Entry {
  result: Promise<AccountQuota>;
  expires: number;
  retryAt: number;
}

export class QuotaIdentityChangedError extends Error {
  constructor(message = 'Account credentials changed during quota check.') {
    super(message);
    this.name = 'QuotaIdentityChangedError';
  }
}

// Shared only within one monitor. No raw credentials or response bodies in cache keys or values.
export class QuotaRequests {
  private entries = new Map<string, Entry>();

  invalidate() {
    for (const [key, entry] of this.entries) {
      if (entry.retryAt <= Date.now()) this.entries.delete(key);
    }
  }

  read(source: string, home: string, identity: string, load: () => Promise<AccountQuota>) {
    const now = Date.now();
    const key = JSON.stringify([source, home, createHash('sha256').update(identity).digest('hex')]);
    for (const [id, entry] of this.entries) {
      if (entry.expires <= now) this.entries.delete(id);
    }
    const existing = this.entries.get(key);
    if (existing) return existing.result;
    const entry: Entry = { expires: Infinity, retryAt: 0, result: Promise.resolve().then(load).then(value => {
      const resets = [value.primary, value.secondary, ...(value.limits ?? [])]
        .flatMap(window => window?.resetsAt ? [window.resetsAt] : []);
      entry.retryAt = value.retryAt ?? 0;
      entry.expires = entry.retryAt || Math.min(value.sampledAt + (value.available ? 120_000 : 30_000), ...resets);
      return value;
    }, error => {
      entry.expires = 0;
      if (this.entries.get(key) === entry) this.entries.delete(key);
      if (error instanceof QuotaIdentityChangedError) {
        return unavailable(source, 'authentication', error.message);
      }
      if (error instanceof DOMException && error.name === 'AbortError') {
        return unavailable(source, 'timeout', 'Account quota refresh deadline reached.');
      }
      return unavailable(source, 'transport', 'Account quota could not be read.');
    }) };
    this.entries.set(key, entry);
    return entry.result;
  }
}

const endpoints = {
  claude: 'https://api.anthropic.com/api/oauth/usage',
  codex: 'https://chatgpt.com/backend-api/wham/usage',
  go: 'https://opencode.ai/zen/go/v1/usage',
} as const;

export async function fetchQuota(
  provider: keyof typeof endpoints, source: string, headers: Record<string, string>,
  parse: (payload: Record<string, unknown>) => AccountQuota,
): Promise<AccountQuota> {
  const signal = AbortSignal.timeout(5_000);
  const invalid = () => unavailable(source, 'invalid-response', 'Invalid account quota response.');
  try {
    const response = await fetch(endpoints[provider], { headers, redirect: 'error', signal });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 429) {
        const retry = response.headers.get('retry-after') || '';
        const now = Date.now();
        const after = /^\d+$/.test(retry) ? now + Number(retry) * 1000 : Date.parse(retry);
        return { ...unavailable(source, 'rejected', 'Quota requests are rate limited. Try again later.'),
          retryAt: Number.isFinite(after) && after > now ? after : now + 300_000 };
      }
      return response.status === 401 || response.status === 403
        ? unavailable(source, 'authentication', 'Check this Home’s subscription login and permissions.')
        : unavailable(source, 'rejected', `Quota request failed (HTTP ${response.status}).`);
    }
    if (!response.body) return invalid();
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) {
        await reader.cancel();
        return invalid();
      }
      chunks.push(value);
    }
    const payload = record(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    return payload ? parse(payload) : invalid();
  } catch (error) {
    if (signal.aborted) return unavailable(source, 'timeout', 'Account quota request timed out.');
    if (error instanceof SyntaxError) return invalid();
    return unavailable(source, 'transport', 'Account quota endpoint could not be reached.');
  }
}
