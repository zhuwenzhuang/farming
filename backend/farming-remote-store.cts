'use strict';

import fsp from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJsonAsync } from './atomic-json-store.cjs';

const SAFE_REMOTE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export interface FarmingRemoteEntry {
  url: string;
  token?: string;
  tokenEnv?: string;
  addedAt: number;
  updatedAt: number;
}

export interface FarmingRemotesFile {
  version: 1;
  defaultRemote: string;
  remotes: Record<string, FarmingRemoteEntry>;
}

export interface ResolvedFarmingRemote {
  name: string;
  baseUrl: string;
  token: string;
}

export function isValidRemoteName(name: string): boolean {
  return SAFE_REMOTE_NAME_RE.test(name);
}

export function remotesFilePath(configDir: string): string {
  return path.join(configDir, 'remotes.json');
}

/**
 * Parse a Farming server URL (including a pasted `farming url` with `?token=...`),
 * stripping `token` from the stored base URL and returning it separately.
 */
export function parseRemoteUrlAndToken(
  rawUrl: string,
  explicitToken?: string,
): { baseUrl: string; token: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) throw new Error('Remote URL is required.');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid remote URL: ${trimmed}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Remote URL must use http:// or https://: ${trimmed}`);
  }
  const urlToken = parsed.searchParams.get('token') || '';
  const token = String(explicitToken || urlToken || '').trim();
  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  const baseUrl = `${parsed.origin}${normalizedPath}`;
  return { baseUrl, token };
}

export async function loadRemotes(configDir: string): Promise<FarmingRemotesFile> {
  try {
    const raw = await fsp.readFile(remotesFilePath(configDir), 'utf8');
    const parsed = JSON.parse(raw) as Partial<FarmingRemotesFile>;
    if (parsed && parsed.version === 1 && parsed.remotes && typeof parsed.remotes === 'object') {
      return {
        version: 1,
        defaultRemote: typeof parsed.defaultRemote === 'string' ? parsed.defaultRemote : '',
        remotes: parsed.remotes,
      };
    }
  } catch {
    // Missing or unreadable file starts empty.
  }
  return { version: 1, defaultRemote: '', remotes: {} };
}

export async function saveRemotes(configDir: string, data: FarmingRemotesFile): Promise<void> {
  await fsp.mkdir(configDir, { recursive: true, mode: 0o700 });
  await atomicWriteJsonAsync(remotesFilePath(configDir), data, { mode: 0o600 });
}

export async function addRemote(
  configDir: string,
  name: string,
  rawUrl: string,
  options: { token?: string; tokenEnv?: string; setDefault?: boolean } = {},
): Promise<{ name: string; baseUrl: string; isDefault: boolean; hasToken: boolean; tokenEnv?: string }> {
  const trimmedName = String(name || '').trim();
  if (!isValidRemoteName(trimmedName)) {
    throw new Error(`Invalid remote name "${trimmedName}". Use letters, digits, ".", "_", or "-".`);
  }
  const { baseUrl, token } = parseRemoteUrlAndToken(rawUrl, options.token);
  const tokenEnv = String(options.tokenEnv || '').trim();
  const data = await loadRemotes(configDir);
  const now = Date.now();
  const existing = data.remotes[trimmedName];
  data.remotes[trimmedName] = {
    url: baseUrl,
    ...(tokenEnv ? { tokenEnv } : token ? { token } : {}),
    addedAt: existing?.addedAt || now,
    updatedAt: now,
  };
  const remoteCount = Object.keys(data.remotes).length;
  if (options.setDefault || !data.defaultRemote || remoteCount === 1) {
    data.defaultRemote = trimmedName;
  }
  await saveRemotes(configDir, data);
  return {
    name: trimmedName,
    baseUrl,
    isDefault: data.defaultRemote === trimmedName,
    hasToken: Boolean(token || tokenEnv),
    ...(tokenEnv ? { tokenEnv } : {}),
  };
}

export async function setDefaultRemote(configDir: string, name: string): Promise<void> {
  const trimmedName = String(name || '').trim();
  const data = await loadRemotes(configDir);
  if (!data.remotes[trimmedName]) {
    throw new Error(`Remote "${trimmedName}" does not exist.`);
  }
  data.defaultRemote = trimmedName;
  await saveRemotes(configDir, data);
}

export async function removeRemote(configDir: string, name: string): Promise<void> {
  const trimmedName = String(name || '').trim();
  const data = await loadRemotes(configDir);
  if (!data.remotes[trimmedName]) {
    throw new Error(`Remote "${trimmedName}" does not exist.`);
  }
  delete data.remotes[trimmedName];
  if (data.defaultRemote === trimmedName) {
    data.defaultRemote = Object.keys(data.remotes)[0] || '';
  }
  await saveRemotes(configDir, data);
}

export async function resolveRemote(
  configDir: string,
  target?: string,
  explicitToken?: string,
): Promise<ResolvedFarmingRemote> {
  const trimmed = String(target || '').trim();
  if (trimmed && /^https?:\/\//i.test(trimmed)) {
    const { baseUrl, token } = parseRemoteUrlAndToken(trimmed, explicitToken);
    return { name: baseUrl, baseUrl, token };
  }
  const data = await loadRemotes(configDir);
  const name = trimmed || data.defaultRemote;
  if (!name) {
    throw new Error('No remote configured. Add one with `farming remote add <name> <url>`.');
  }
  const entry = data.remotes[name];
  if (!entry) {
    throw new Error(`Unknown remote "${name}". Run \`farming remote list\` to see configured remotes.`);
  }
  let token = String(explicitToken || '').trim();
  if (!token && entry.tokenEnv) {
    token = String(process.env[entry.tokenEnv] || '').trim();
    if (!token) {
      throw new Error(`Remote "${name}" expects token in environment variable $${entry.tokenEnv}, which is unset.`);
    }
  }
  if (!token && entry.token) {
    token = entry.token;
  }
  return { name, baseUrl: entry.url, token };
}
