import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  fetchQuota, homeJson, isPercent, mostUsed, record, unavailable,
  type AccountQuota, type QuotaRequests,
} from './account-quota.cjs';
import { normalizeAccountQuota, readCodexAccountQuota } from './codex-account-quota.cjs';

function resetTime(value: unknown) {
  const ms = typeof value === 'string' ? Date.parse(value)
    : typeof value === 'number' ? value * (value < 1e12 ? 1000 : 1) : NaN;
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

function meter(label: string, windowMinutes: number, value: unknown, reset: unknown) {
  return isPercent(value) ? [{ label, windowMinutes, usedPercent: value, resetsAt: resetTime(reset) }] : [];
}

export async function claudeQuota(home: string, requests: QuotaRequests) {
  const source = 'Claude OAuth usage';
  const session = record((await homeJson(join(home, '.credentials.json')))?.claudeAiOauth);
  const token = session?.accessToken;
  if (typeof token !== 'string' || !token.trim()) {
    return unavailable(source, 'unsupported', 'No file-backed Claude subscription login in this Home.');
  }
  if (typeof session?.expiresAt === 'number' && session.expiresAt <= Date.now()) {
    return unavailable(source, 'authentication', 'Renew the Claude login in this Home.');
  }
  return requests.read(source, home, token, () => fetchQuota('claude', source, {
    Authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20',
  }, data => {
    const window = (label: string, key: string, minutes = 10080) => {
      const item = record(data[key]);
      return meter(label, minutes, item?.utilization ?? item?.used_percentage, item?.resets_at);
    };
    const main = [...window('5h', 'five_hour', 300), ...window('Weekly', 'seven_day')];
    const limits = [...main, ...window('Sonnet weekly', 'seven_day_sonnet'), ...window('Opus weekly', 'seven_day_opus'),
      ...window('Fable weekly', data.seven_day_fable ? 'seven_day_fable' : 'fable_seven_day')];
    return limits.length ? { available: true, source, sampledAt: Date.now(), limits,
      headline: mostUsed(main) ?? mostUsed(limits) }
      : unavailable(source, 'invalid-response', 'Claude returned no usable quota windows.');
  }));
}

export async function openCodeQuota(home: string, requests: QuotaRequests) {
  const source = 'OpenCode Go usage';
  // Custom config directories must never inherit the default XDG account.
  const paths = [join(home, 'opencode', 'auth.json'), join(home, 'auth.json')];
  if (resolve(home) === join(homedir(), '.opencode')) {
    paths.push(join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'opencode', 'auth.json'));
  }
  for (const file of paths) {
    const auth = await homeJson(file);
    if (!auth) continue;
    const go = record(auth['opencode-go']);
    const token = go?.key;
    if (go?.type !== 'api' || typeof token !== 'string' || !token.trim()) break;
    return requests.read(source, home, token, () => fetchQuota('go', source, {
      Authorization: `Bearer ${token}`,
    }, data => {
      const usage = record(data.usage);
      const window = (label: string, key: string, minutes: number) => {
        const item = record(usage?.[key]);
        return meter(label, minutes, item?.percent, item?.resetsAt);
      };
      const limits = [...window('5h', 'rolling', 300), ...window('Weekly', 'weekly', 10080),
        ...window('Monthly', 'monthly', 43200)];
      return limits.length ? { available: true, source, sampledAt: Date.now(), limits, headline: mostUsed(limits) }
        : unavailable(source, 'invalid-response', 'OpenCode Go returned no usable quota windows.');
    }));
  }
  return unavailable(source, 'unsupported', 'No OpenCode Go subscription key in this Home.');
}

export async function codexQuota(home: string, requests: QuotaRequests,
  readRpc?: (home: string) => Promise<AccountQuota>, signal?: AbortSignal): Promise<AccountQuota> {
  const rpc = await (readRpc ? readRpc(home) : readCodexAccountQuota(home, { signal }));
  if (signal?.aborted || rpc.available || rpc.reasonCode === 'authentication' || rpc.reasonCode === 'unsupported') return rpc;
  const auth = await homeJson(join(home, 'auth.json'));
  if (auth?.OPENAI_API_KEY || (auth?.auth_mode && auth.auth_mode !== 'chatgpt')) return rpc;
  const tokens = record(auth?.tokens);
  const token = tokens?.access_token;
  const account = tokens?.account_id;
  if (typeof token !== 'string' || !token || typeof account !== 'string' || !account) return rpc;
  const source = 'ChatGPT account usage';
  return requests.read(source, home, JSON.stringify([account, token]), () => fetchQuota('codex', source, {
    Authorization: `Bearer ${token}`, 'ChatGPT-Account-Id': account,
  }, data => {
    const limits = record(data.rate_limit);
    const window = (input: unknown) => {
      const item = record(input);
      const seconds = item?.limit_window_seconds;
      return { usedPercent: item?.used_percent, resetsAt: item?.reset_at,
        windowDurationMins: typeof seconds === 'number' ? Math.ceil(seconds / 60) : null };
    };
    return { ...normalizeAccountQuota({ rateLimitResetCredits: data.rate_limit_reset_credits, rateLimits: {
      primary: window(limits?.primary_window), secondary: window(limits?.secondary_window),
    } }, Date.now()), source };
  }));
}

type Runner = (command: string, args: string[], options: { timeoutMs: number }) => Promise<{ stdout?: string }>;

function copilotSnapshot(data: Record<string, unknown>, sampledAt: number, source: string): AccountQuota {
  const snapshots = record(data.quota_snapshots);
  const reset = data.quota_reset_date_utc ?? data.quota_reset_date;
  const resetsAt = resetTime(reset);
  if (reset != null && (!resetsAt || resetsAt <= Date.now())) {
    return unavailable(source, 'invalid-response', 'Copilot snapshot has an expired or invalid reset date.');
  }
  const bucket = (label: string, key: string) => {
    const item = record(snapshots?.[key]);
    const total = item?.entitlement;
    if (!item || item.unlimited === true || (typeof total === 'number' && total <= 0)) return [];
    const remaining = item.remaining ?? item.quota_remaining;
    const percent = item.percent_remaining ?? (typeof remaining === 'number' && typeof total === 'number'
      && total > 0 ? 100 * remaining / total : null);
    return isPercent(percent) ? meter(label, 43200, 100 - percent, reset) : [];
  };
  const credits = bucket('AI Credits', 'premium_interactions');
  const limits = [...credits, ...bucket('Chat', 'chat'), ...bucket('Completions', 'completions')];
  return limits.length ? { available: true, source, sampledAt, limits, headline: credits[0] ?? mostUsed(limits) }
    : unavailable(source, 'unsupported', 'Copilot returned no metered allowance.');
}

export async function copilotQuota(home: string, requests: QuotaRequests, run: Runner) {
  const source = 'GitHub Copilot usage';
  const config = await homeJson(join(home, 'config.json'));
  const users = config?.loggedInUsers ?? config?.logged_in_users;
  const user = record(config?.lastLoggedInUser ?? (Array.isArray(users) && users.length === 1 ? users[0] : null));
  const login = typeof user?.login === 'string' ? user.login.trim().toLowerCase() : '';
  if (!login || !/^(?:https:\/\/)?github\.com\/?$/i.test(String(user?.host ?? 'github.com'))) {
    return unavailable(source, 'unsupported', 'No unambiguous github.com login in this Copilot Home.');
  }
  const matches = (item: unknown) => typeof item === 'string' && item.toLowerCase() === login;
  return requests.read(source, home, login, async () => {
    // gh has its own active account. Never attribute that account to a different Copilot Home.
    let failure: AccountQuota;
    try {
      const result = await run('gh', ['api', '--hostname', 'github.com', '/copilot_internal/user'], { timeoutMs: 4000 });
      const data = record(JSON.parse(result.stdout || '{}'));
      if (data && matches(data.login)) return copilotSnapshot(data, Date.now(), source);
      failure = unavailable(source, 'authentication', 'The GitHub CLI login does not match this Copilot Home.');
    } catch {
      failure = unavailable(source, 'transport', 'Could not read Copilot quota through GitHub CLI.');
    }
    const files = [join(home, 'copilot-user-cache.json')];
    if (resolve(home) === join(homedir(), '.copilot')) {
      const root = process.platform === 'darwin' ? join(homedir(), 'Library', 'Caches')
        : process.platform === 'win32' ? process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
          : process.env.XDG_CACHE_HOME || join(homedir(), '.cache');
      files.push(join(root, 'copilot', 'copilot-user-cache.json'));
    }
    let newest: AccountQuota | undefined;
    for (const file of files) {
      const cache = record((await homeJson(file))?.copilotUserCache);
      for (const raw of Object.values(cache ?? {})) {
        const entry = record(raw);
        const data = record(entry?.response);
        const time = resetTime(entry?.retrievedAt);
        const api = record(data?.endpoints)?.api;
        if (!data || !matches(data.login) || !time || time > Date.now() || Date.now() - time > 900_000
          || (newest && time <= newest.sampledAt)) continue;
        if (api && !/^https:\/\/(?:[\w-]+\.)*(?:githubcopilot|github)\.com(?:\/|$)/i.test(String(api))) continue;
        newest = copilotSnapshot(data, time, 'Copilot CLI cache');
      }
    }
    return newest ?? failure;
  });
}
