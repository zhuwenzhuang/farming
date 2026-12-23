import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { homeJson } from './account-quota.cjs';
import { resolveTerminalExecutableAsync } from './executable-discovery.cjs';
import { getEnvValueCaseInsensitive, terminateWindowsProcessTree, wrapWindowsBatchCommand } from './windows-command.cjs';

import type { AccountQuota } from './account-quota.cjs';
export type { AccountQuota } from './account-quota.cjs';

type RecordValue = Record<string, unknown>;
const SOURCE = 'Codex account/rateLimits/read';
function record(value: unknown): RecordValue | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : null;
}
function windowLimit(value: unknown): AccountQuota['primary'] {
  const input = record(value);
  if (!input || typeof input.usedPercent !== 'number' || !Number.isFinite(input.usedPercent)
    || input.usedPercent < 0 || input.usedPercent > 100
    || typeof input.windowDurationMins !== 'number' || !Number.isFinite(input.windowDurationMins)
    || input.windowDurationMins <= 0) return null;
  return { usedPercent: input.usedPercent, windowMinutes: input.windowDurationMins,
    resetsAt: typeof input.resetsAt === 'number' && Number.isFinite(input.resetsAt) && input.resetsAt > 0 ? input.resetsAt * 1000 : null };
}
function resetSummary(value: unknown, sampledAt: number) {
  const summary = record(value);
  const count = summary?.availableCount ?? summary?.available_count;
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) return {};
  const dates: number[] = [];
  function addDate(raw: unknown) {
    const number = typeof raw === 'string' && raw.trim() ? Number(raw) : raw;
    const date = typeof number === 'number' && Number.isFinite(number)
      ? number * (number < 1e12 ? 1000 : 1)
      : typeof raw === 'string' ? Date.parse(raw) : NaN;
    if (date > sampledAt && date <= 8.64e15) dates.push(date);
  }
  addDate(summary?.nextExpiresAt ?? summary?.next_expires_at);
  if (Array.isArray(summary?.credits)) for (const item of summary.credits) {
    const credit = record(item);
    if (typeof credit?.status === 'string' && credit.status.toLowerCase() === 'available') addDate(credit.expiresAt ?? credit.expires_at);
  }
  return { resetCreditsAvailable: count, ...(count && dates.length ? { resetCreditsExpireAt: Math.min(...dates) } : {}) };
}

export function normalizeAccountQuota(value: unknown, sampledAt: number, accountId?: string): AccountQuota {
  const response = record(value);
  const buckets = record(response?.rateLimitsByLimitId);
  const limits = record(buckets ? buckets.codex : response?.rateLimits);
  const primary = windowLimit(limits?.primary); const secondary = windowLimit(limits?.secondary);
  if (!limits || (limits.limitId && limits.limitId !== 'codex') || (!primary && !secondary)) {
    return { available: false, source: SOURCE, sampledAt, reasonCode: 'invalid-response', reason: 'Codex did not return a usable account quota window.' };
  }
  return { available: true, source: SOURCE, sampledAt, accountId, limitId: 'codex',
    ...resetSummary(response?.rateLimitResetCredits, sampledAt),
    planType: typeof limits.planType === 'string' ? limits.planType : '', primary, secondary };
}

interface Options {
  executable?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv; signal?: AbortSignal;
}
type Outcome = 'reset' | 'nothingToReset' | 'noCredit' | 'alreadyRedeemed' | 'stale' | 'unknown' | 'unsupported';
interface Offer { key: string; account: string; snapshot: string; expires: number }
const offers = new Map<string, Offer>();
const pendingAccounts = new Set<string>();

function checkResetOffer(home: string, login: string | undefined, response: unknown, quota: AccountQuota, offer?: Offer) {
  const rpcId = record(response)?.accountId;
  const account = typeof rpcId === 'string' && rpcId.trim() ? rpcId : login;
  if (!account || (login && login !== account) || !quota.resetCreditsAvailable) {
    if (!offer) offers.delete(home);
    return false;
  }
  const now = quota.sampledAt;
  const snapshot = JSON.stringify([rpcId, login, quota.resetCreditsAvailable, quota.resetCreditsExpireAt,
    quota.primary?.resetsAt, quota.secondary?.resetsAt]);
  if (offer) return offer.account === account && offer.snapshot === snapshot && offer.expires > now;

  for (const [path, other] of offers) if (other.expires <= now) offers.delete(path);
  if (!pendingAccounts.has(account)) {
    const old = offers.get(home);
    const key = old?.account === account && old.snapshot === snapshot ? old.key : randomUUID();
    offers.set(home, { account, key, snapshot, expires: Math.min(now + 180_000, quota.resetCreditsExpireAt ?? Infinity) });
    quota.resetOffer = key;
  }
  return false;
}

async function fileAccount(home: string) {
  const auth = await homeJson(join(home, 'auth.json'));
  if (auth?.OPENAI_API_KEY || (auth?.auth_mode && auth.auth_mode !== 'chatgpt')) return;
  const id = record(auth?.tokens)?.account_id;
  return typeof id === 'string' && id.trim() ? id : undefined;
}

export async function readCodexAccountQuota(home: string, options: Options = {}): Promise<AccountQuota> {
  return runSession(home, options);
}

// Only a previously issued Home-bound offer can enter the mutation path.
export async function resetCodexQuota(home: string, key: string, options: Options = {}): Promise<Outcome> {
  const offer = offers.get(home);
  if (!offer || key !== offer.key || offer.expires <= Date.now() || pendingAccounts.has(offer.account)) return 'stale';
  pendingAccounts.add(offer.account);
  for (const [path, other] of offers) if (other.account === offer.account) offers.delete(path);
  try {
    const response = await runSession(home, options, offer);
    return response.outcome ?? 'unknown';
  } finally {
    pendingAccounts.delete(offer.account);
  }
}

// Recheck the account and credits inside the same bounded app-server session used to consume.
async function runSession(home: string, options: Options, offer?: Offer): Promise<AccountQuota & { outcome?: Outcome }> {
  const login = await fileAccount(home);
  const env: NodeJS.ProcessEnv = { ...process.env, ...options.env, CODEX_HOME: home };
  const executable = options.executable
    || (await resolveTerminalExecutableAsync('codex', getEnvValueCaseInsensitive(env, 'PATH'))).path
    || 'codex';
  const timeout = (): AccountQuota => ({ available: false, sampledAt: Date.now(), source: SOURCE,
    reasonCode: 'timeout', reason: 'Account quota read timed out. Check this server’s network access to the ChatGPT account API and its proxy settings.' });
  if (options.signal?.aborted) return timeout();
  return new Promise(resolve => {
    const unavailable = (reasonCode: AccountQuota['reasonCode'], reason: string): AccountQuota => ({ available: false, source: SOURCE, sampledAt: Date.now(), reasonCode, reason });
    let result: (AccountQuota & { outcome?: Outcome }) | null = null;
    let pending = ''; let bytes = 0; let expectedId = 1;
    const invocation = wrapWindowsBatchCommand(executable, ['--no-daemon', 'app-server'], { env });
    const child = spawn(invocation.command, invocation.args, {
      env,
      windowsHide: true,
      ...(invocation.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const finish = (value: AccountQuota & { outcome?: Outcome }) => {
      if (result) return;
      result = value;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
      try {
        if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
        else if (child.pid && process.platform === 'win32') terminateWindowsProcessTree(child.pid);
        else child.kill('SIGKILL');
      } catch { /* The process may already have exited. */ }
    };
    const abort = () => finish(timeout());
    const timer = setTimeout(abort, options.timeoutMs ?? 8_000);
    options.signal?.addEventListener('abort', abort, { once: true });
    const send = (message: RecordValue) => { if (!result) child.stdin.write(`${JSON.stringify(message)}\n`); };
    child.stdin.on('error', () => finish(unavailable('transport', 'Account quota transport failed.')));
    child.on('error', () => finish(unavailable('process', 'Codex account reader could not start.')));
    child.on('close', () => {
      if (!result) finish(unavailable('process', 'Codex account reader exited without a result.'));
      resolve(result!);
    });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (result) return;
      bytes += Buffer.byteLength(chunk);
      if (bytes > 1024 * 1024) { finish(unavailable('invalid-response', 'Account quota response exceeded its size limit.')); return; }
      pending += chunk;
      let newline: number;
      while (!result && (newline = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, newline); pending = pending.slice(newline + 1);
        let message: RecordValue | null;
        try { message = record(JSON.parse(line)); } catch { finish(unavailable('invalid-response', 'Invalid account quota response.')); return; }
        if (!message || message.id !== expectedId) continue;
        if (message.error) {
          const error = record(message.error);
          if (expectedId === 3 && error?.code === -32601) {
            finish({ ...unavailable('unsupported', 'Unsupported Codex version.'), outcome: 'unsupported' });
            return;
          }
          const authentication = /authentication required|chatgpt.*required|not authenticated|not logged in/i.test(String(error?.message || ''));
          finish(unavailable(authentication ? 'authentication' : 'rejected', authentication
            ? 'This Home needs a ChatGPT account login to read subscription quota. An API key login does not provide that quota.'
            : `Codex rejected the account quota request${typeof error?.code === 'number' ? ` (code ${error.code})` : ''}.`));
          return;
        }
        if (expectedId === 1) {
          expectedId = 2;
          send({ method: 'initialized' });
          // account/read describes the inference provider and can hide a saved
          // ChatGPT login when a custom provider is selected. The quota endpoint
          // authenticates the Home's account itself, independently of that route.
          send({ id: 2, method: 'account/rateLimits/read' });
        } else if (expectedId === 2) {
          const quota = normalizeAccountQuota(message.result, Date.now());
          const confirmed = checkResetOffer(home, login, message.result, quota, offer);
          if (!offer || !confirmed) {
            finish(offer ? { ...quota, outcome: 'stale' } : quota);
            return;
          }
          expectedId = 3;
          send({ id: 3, method: 'account/rateLimitResetCredit/consume', params: { idempotencyKey: offer.key } });
        } else {
          const outcome = record(message.result)?.outcome;
          finish({ available: true, source: SOURCE, sampledAt: Date.now(),
            outcome: outcome === 'reset' || outcome === 'alreadyRedeemed' || outcome === 'noCredit'
              || outcome === 'nothingToReset' ? outcome : 'unknown' });
        }
      }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'farming_usage', version: '1.0.0' } } });
  });
}
