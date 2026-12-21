import { runDiscoveryCommand } from './discovery-command.cjs';
import { runtimeExecutableInvocation } from './runtime-executable-invocation.cjs';
import { getEnvKeyCaseInsensitive, getEnvValueCaseInsensitive, setEnvValueCaseInsensitive } from './windows-command.cjs';
const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const SHELL_ENV_BEGIN = '__FARMING_AGENT_ENV_BEGIN__';
const SHELL_ENV_END = '__FARMING_AGENT_ENV_END__';
const DEFAULT_SHELL_ENV_TIMEOUT_MS = 2500;

interface ResolveUserShellEnvOptions {
  args?: string[];
  command?: string;
  cwd?: string;
  nodePath?: string;
  processEnv?: NodeJS.ProcessEnv;
  shell?: string;
  timeoutMs?: unknown;
}

interface BuildInteractiveAgentBaseEnvOptions {
  processEnv?: NodeJS.ProcessEnv;
  shellEnv?: NodeJS.ProcessEnv | null;
}

interface NormalizeInteractiveTerminalEnvOptions {
  stripNodeOptions?: boolean;
  stripRuntimeShims?: boolean;
}

interface AgentShellEnvResolveOptions {
  force?: boolean;
  maxAgeMs?: number;
}

interface AgentShellEnvResolverOptions {
  cacheMs?: unknown;
  now?: () => number;
  provider: (shell: string) => NodeJS.ProcessEnv | null;
  asyncProvider?: (shell: string) => Promise<NodeJS.ProcessEnv | null>;
}

interface AgentShellEnvCacheEntry {
  env: NodeJS.ProcessEnv | null;
  resolvedAt: number;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isCatPager(value: unknown): boolean {
  const text = String(value || '').trim();
  if (!text) return false;
  return /^(?:\/[^\s]+\/)?cat(?:\s|$)/.test(text);
}

function scrubNonInteractivePagerEnv(env?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const next = env || {};
  if (next.FARMING_PRESERVE_AGENT_CAT_PAGER === '1') {
    return next;
  }

  if (isCatPager(next.PAGER)) delete next.PAGER;
  if (isCatPager(next.GIT_PAGER)) delete next.GIT_PAGER;
  return next;
}

function shellQuote(value: unknown): string {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

function normalizeTimeoutMs(value: unknown, fallback = DEFAULT_SHELL_ENV_TIMEOUT_MS): number {
  const parsed = Math.floor(Number(value));
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(250, Math.min(parsed, 15000));
}

function normalizeCacheMs(value: unknown): number {
  const parsed = Math.floor(Number(value));
  if (!Number.isFinite(parsed)) return 5 * 60 * 1000;
  return Math.max(0, Math.min(parsed, 60 * 60 * 1000));
}

function defaultShell(processEnv: NodeJS.ProcessEnv = process.env): string {
  if (process.platform === 'win32') return '';
  if (processEnv.SHELL) return processEnv.SHELL;
  if (fsExists('/bin/bash')) return '/bin/bash';
  return '/bin/sh';
}

function isWindowsNativeShell(shell: string): boolean {
  const name = path.basename(String(shell || '').replace(/\\/g, '/')).toLowerCase();
  return name === 'cmd' || name === 'cmd.exe'
    || name === 'powershell' || name === 'powershell.exe'
    || name === 'pwsh' || name === 'pwsh.exe';
}

function fsExists(filePath: string): boolean {
  try {
    return fs.existsSync(filePath);
  } catch {
    return false;
  }
}

function shellEnvArgs(shell: string, command: string): string[] {
  const name = path.basename(String(shell || '')).toLowerCase();
  if (name === 'bash' || name === 'zsh' || name === 'fish' || name === 'ksh') {
    return ['-lic', command];
  }
  if (process.platform === 'win32' && (name === 'cmd.exe' || name === 'cmd')) {
    return ['/d', '/s', '/c', command];
  }
  return ['-lc', command];
}

function buildShellEnvCommand(
  nodePath = process.env.FARMING_NODE_BIN || process.execPath,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const script = 'process.stdout.write(JSON.stringify(process.env))';
  const invocation = runtimeExecutableInvocation(nodePath, ['-e', script], env);
  return [
    `printf '\\n${SHELL_ENV_BEGIN}\\n'`,
    [invocation.command, ...invocation.args].map(shellQuote).join(' '),
    `printf '\\n${SHELL_ENV_END}\\n'`,
  ].join('; ');
}

function parseShellEnvOutput(output: unknown): NodeJS.ProcessEnv | null {
  const text = Buffer.isBuffer(output) ? output.toString('utf8') : String(output || '');
  const start = text.indexOf(SHELL_ENV_BEGIN);
  const end = text.lastIndexOf(SHELL_ENV_END);
  if (start < 0 || end <= start) return null;

  const jsonText = text.slice(start + SHELL_ENV_BEGIN.length, end).trim();
  if (!jsonText) return null;

  try {
    const parsed: unknown = JSON.parse(jsonText);
    if (!isObject(parsed)) return null;
    const env: NodeJS.ProcessEnv = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') env[key] = value;
    }
    return env;
  } catch {
    return null;
  }
}

function resolveUserShellEnvSync(
  options: ResolveUserShellEnvOptions = {},
): NodeJS.ProcessEnv | null {
  const processEnv = options.processEnv || process.env;
  if (String(processEnv.FARMING_AGENT_SHELL_ENV || '').toLowerCase() === '0' ||
      String(processEnv.FARMING_AGENT_SHELL_ENV || '').toLowerCase() === 'false') {
    return null;
  }

  const shell = options.shell || defaultShell(processEnv);
  if (!shell) return null;
  if (process.platform === 'win32' && !options.args && isWindowsNativeShell(shell)) {
    return null;
  }

  const command = options.command || buildShellEnvCommand(options.nodePath || processEnv.FARMING_NODE_BIN || process.execPath, processEnv);
  const args = options.args || shellEnvArgs(shell, command);
  const timeout = normalizeTimeoutMs(options.timeoutMs ?? processEnv.FARMING_AGENT_SHELL_ENV_TIMEOUT_MS);
  const env = {
    ...processEnv,
    FARMING_COLLECT_AGENT_SHELL_ENV: '1',
  };

  const result = spawnSync(shell, args, {
    cwd: options.cwd || processEnv.HOME || os.homedir(),
    env,
    input: '',
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
    timeout,
    windowsHide: true,
  });

  if (result.error || result.signal === 'SIGTERM' || result.status === 124) {
    return null;
  }

  return parseShellEnvOutput(result.stdout);
}

/** Async counterpart for request inventory reads; uses the same shell protocol. */
function resolveUserShellEnv(options: ResolveUserShellEnvOptions = {}): Promise<NodeJS.ProcessEnv | null> {
  const processEnv = options.processEnv || process.env;
  if (['0', 'false'].includes(String(processEnv.FARMING_AGENT_SHELL_ENV || '').toLowerCase())) return Promise.resolve(null);
  const shell = options.shell || defaultShell(processEnv);
  if (!shell) return Promise.resolve(null);
  if (process.platform === 'win32' && !options.args && isWindowsNativeShell(shell)) {
    return Promise.resolve(null);
  }
  const command = options.command || buildShellEnvCommand(options.nodePath || processEnv.FARMING_NODE_BIN || process.execPath, processEnv);
  return runDiscoveryCommand(shell, options.args || shellEnvArgs(shell, command), {
    cwd: options.cwd || processEnv.HOME || os.homedir(),
    env: { ...processEnv, FARMING_COLLECT_AGENT_SHELL_ENV: '1' },
    timeoutMs: normalizeTimeoutMs(options.timeoutMs ?? processEnv.FARMING_AGENT_SHELL_ENV_TIMEOUT_MS),
  }).then(output => parseShellEnvOutput(output));
}

const PROCESS_ENV_EXACT_KEYS = new Set([
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'ALL_PROXY',
  'all_proxy',
  'CLAUDE_CONFIG_DIR',
  'CODEX_HOME',
  'OPENCODE_CONFIG_DIR',
  'QODER_CONFIG_DIR',
  'QWEN_HOME',
  'AGY_HOME',
  'DSH_HOME',
  'COPILOT_HOME',
  'COPILOT_GITHUB_TOKEN',
  'CURL_CA_BUNDLE',
  'DASHSCOPE_API_KEY',
  'DEEPSEEK_API_KEY',
  'EDITOR',
  'FARMING_ANONYMIZE_SHELL_PROMPT',
  'FARMING_PRESERVE_AGENT_CAT_PAGER',
  'FARMING_SHELL_CONTROLLED_PROMPT',
  'GEMINI_API_KEY',
  'GH_TOKEN',
  'GIT_ASKPASS',
  'GITHUB_TOKEN',
  'GITLAB_TOKEN',
  'GPG_TTY',
  'HTTPS_PROXY',
  'https_proxy',
  'HTTP_PROXY',
  'http_proxy',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'NO_PROXY',
  'no_proxy',
  'NODE_EXTRA_CA_CERTS',
  'OPENAI_API_KEY',
  'OPENAI_BASE_URL',
  'OPENAI_MODEL',
  'REQUESTS_CA_BUNDLE',
  'SHELL',
  'SSH_AGENT_PID',
  'SSH_AUTH_SOCK',
  'SSL_CERT_DIR',
  'SSL_CERT_FILE',
  'VISUAL',
]);

const PROCESS_ENV_PREFIXES = [
  'ANTHROPIC_',
  'AWS_',
  'AZURE_OPENAI_',
  'CLAUDE_CODE_',
  'COPILOT_',
  'DASHSCOPE_',
  'DEEPSEEK_',
  'DSH_',
  'GEMINI_',
  'GITHUB_',
  'GITLAB_',
  'GOOGLE_API_',
  'GOOGLE_CLOUD_',
  'LANGCHAIN_',
  'LC_',
  'NPM_CONFIG_',
  'OPENAI_',
  'PIP_',
  'QWEN_',
  'UV_',
  'npm_config_',
];

function shouldOverlayProcessEnv(key: string): boolean {
  return PROCESS_ENV_EXACT_KEYS.has(key) || PROCESS_ENV_PREFIXES.some(prefix => key.startsWith(prefix));
}

function buildInteractiveAgentBaseEnv(
  options: BuildInteractiveAgentBaseEnvOptions = {},
): NodeJS.ProcessEnv {
  const processEnv = options.processEnv || process.env;
  const shellEnv = options.shellEnv && typeof options.shellEnv === 'object' ? options.shellEnv : null;
  const env = shellEnv ? { ...shellEnv } : { ...processEnv };

  for (const [key, value] of Object.entries(processEnv)) {
    if (typeof value !== 'string') continue;
    if (!shouldOverlayProcessEnv(key)) continue;
    const existingKey = process.platform === 'win32' ? getEnvKeyCaseInsensitive(env, key) : (key in env ? key : undefined);
    if (existingKey && env[existingKey] !== '') continue;
    env[existingKey || key] = value;
  }

  if (!env.HOME) env.HOME = processEnv.HOME || os.homedir();
  if (!env.USER && processEnv.USER) env.USER = processEnv.USER;
  if (!env.LOGNAME && processEnv.LOGNAME) env.LOGNAME = processEnv.LOGNAME;
  if (process.platform === 'win32') {
    const processPath = getEnvValueCaseInsensitive(processEnv, 'PATH');
    if (!getEnvValueCaseInsensitive(env, 'PATH') && processPath) {
      setEnvValueCaseInsensitive(env, 'PATH', processPath);
    }
    for (const winKey of ['SystemRoot', 'COMSPEC', 'PATHEXT', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP']) {
      if (!getEnvValueCaseInsensitive(env, winKey)) {
        const value = getEnvValueCaseInsensitive(processEnv, winKey);
        if (value) setEnvValueCaseInsensitive(env, winKey, value);
      }
    }
  } else if (!env.PATH && processEnv.PATH) {
    env.PATH = processEnv.PATH;
  }

  return env;
}

function normalizeInteractiveTerminalEnv(
  env: NodeJS.ProcessEnv | undefined,
  options: NormalizeInteractiveTerminalEnvOptions = {},
): NodeJS.ProcessEnv {
  const next = env || {};

  if (options.stripRuntimeShims !== false) {
    delete next.LD_LIBRARY_PATH;
  }
  if (options.stripNodeOptions !== false) {
    delete next.NODE_OPTIONS;
  }

  delete next.NO_COLOR;
  scrubNonInteractivePagerEnv(next);

  if (!next.TERM || String(next.TERM).toLowerCase() === 'dumb') {
    next.TERM = 'xterm-256color';
  }
  next.COLORTERM = 'truecolor';
  next.CLICOLOR = next.CLICOLOR || '1';
  next.TERM_PROGRAM = 'farming';
  next.TERM_PROGRAM_VERSION = process.env.npm_package_version || '';
  return next;
}

class AgentShellEnvResolver {
  readonly #cache = new Map<string, AgentShellEnvCacheEntry>();
  readonly #cacheMs: number;
  readonly #now: () => number;
  readonly #provider: AgentShellEnvResolverOptions['provider'];
  readonly #asyncProvider: AgentShellEnvResolverOptions['asyncProvider'];
  readonly #pending = new Map<string, Promise<NodeJS.ProcessEnv | null>>();

  constructor({ cacheMs, now = Date.now, provider, asyncProvider }: AgentShellEnvResolverOptions) {
    this.#cacheMs = normalizeCacheMs(cacheMs);
    this.#now = now;
    this.#provider = provider;
    this.#asyncProvider = asyncProvider;
  }

  resolve(shell: string = '', options: AgentShellEnvResolveOptions = {}): NodeJS.ProcessEnv | null {
    const now = this.#now();
    const cacheKey = String(shell || '').trim() || '__default__';
    const cached = this.#cache.get(cacheKey);
    const hasMaxAgeOverride = typeof options.maxAgeMs === 'number' && Number.isFinite(options.maxAgeMs);
    const maxAgeMs = hasMaxAgeOverride ? Math.max(0, options.maxAgeMs!) : this.#cacheMs;
    if (
      options.force !== true
      && cached
      && ((!hasMaxAgeOverride && maxAgeMs === 0) || now - cached.resolvedAt < maxAgeMs)
    ) {
      return cached.env;
    }

    let shellEnv = null;
    try {
      shellEnv = this.#provider(shell) || null;
    } catch (caughtError: unknown) {
      const error = caughtError as { message?: unknown };
      console.warn('Failed to resolve user shell environment for agent:', error && (error.message || error));
    }
    this.#cache.set(cacheKey, { env: shellEnv, resolvedAt: now });
    return shellEnv;
  }

  resolveAsync(shell: string = '', options: AgentShellEnvResolveOptions = {}): Promise<NodeJS.ProcessEnv | null> {
    const cacheKey = String(shell || '').trim() || '__default__';
    const cached = this.#cache.get(cacheKey);
    const hasMaxAgeOverride = typeof options.maxAgeMs === 'number' && Number.isFinite(options.maxAgeMs);
    const maxAgeMs = hasMaxAgeOverride ? Math.max(0, options.maxAgeMs!) : this.#cacheMs;
    if (options.force !== true && cached
      && ((!hasMaxAgeOverride && maxAgeMs === 0) || this.#now() - cached.resolvedAt < maxAgeMs)) {
      return Promise.resolve(cached.env);
    }
    let pending = this.#pending.get(cacheKey);
    if (!pending) {
      pending = Promise.resolve().then(() => this.#asyncProvider ? this.#asyncProvider(shell) : this.#provider(shell))
        .then(env => {
          const value = env || null;
          if (this.#pending.get(cacheKey) === pending && this.#cache.get(cacheKey) === cached) {
            this.#cache.set(cacheKey, { env: value, resolvedAt: this.#now() });
          }
          return value;
        }).finally(() => { if (this.#pending.get(cacheKey) === pending) this.#pending.delete(cacheKey); });
      this.#pending.set(cacheKey, pending);
    }
    return pending;
  }

  dispose(): void {
    this.#cache.clear();
    this.#pending.clear();
  }
}

export {
  AgentShellEnvResolver,
  SHELL_ENV_BEGIN,
  SHELL_ENV_END,
  buildInteractiveAgentBaseEnv,
  buildShellEnvCommand,
  isCatPager,
  normalizeInteractiveTerminalEnv,
  parseShellEnvOutput,
  resolveUserShellEnvSync,
  resolveUserShellEnv,
  scrubNonInteractivePagerEnv,
  shellEnvArgs,
  type AgentShellEnvResolveOptions,
  type AgentShellEnvResolverOptions,
};
