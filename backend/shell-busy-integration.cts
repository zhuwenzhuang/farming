const fs = require('fs') as typeof import('fs');
const os = require('os') as typeof import('os');
const path = require('path') as typeof import('path');
import { normalizeExecutableBasename } from './windows-command.cjs';

type ShellEnvironment = Record<string, string | undefined>;

interface ShellBusyIntegration {
  shellName?: string;
  tempDir: string;
}

interface ShellBusyIntegrationOptions extends Record<string, unknown> {
  command: string;
  args?: readonly string[];
  category?: string;
  env?: ShellEnvironment;
}

interface AppliedShellBusyIntegrationOptions extends Record<string, unknown> {
  command: string;
  args: string[];
  category?: string;
  env: ShellEnvironment;
  shellBusyIntegration?: ShellBusyIntegration;
}

interface ShellIntegrationFileOptions {
  controlledPrompt?: boolean;
}

interface PendingMarkerSplit {
  data: string;
  pending: string;
}

interface ParsedShellBusyMarkers {
  data: string;
  markerSeen: boolean;
  statusMarkerSeen: boolean;
  busyMarkerSeen: boolean;
  terminalBusy: boolean | null;
  changed: boolean;
  shellEvent: string;
  shellCommand: string;
  commandTextSeen: boolean;
  cwd: string;
  lastExitCode: number | null;
  exitCodeSeen: boolean;
  pending: string;
}

const OSC_PREFIX = '\x1b]133;FarmingShellBusy=';
const STATUS_OSC_PREFIX = '\x1b]133;FarmingShellStatus=';
const CWD_OSC_PREFIX = '\x1b]7;file://';
const SHELL_COMMAND_MAX_CHARS = 2048;
const MARKERS = {
  busy: `${OSC_PREFIX}busy\x07`,
  idle: `${OSC_PREFIX}idle\x07`,
};
const SHELL_INTEGRATION_PATTERN = /\x1b\](?:(?:133;FarmingShellStatus=(start|finish)((?:;[A-Za-z][A-Za-z0-9_-]*=[^\x07\x1b;]*)*))|(?:7;file:\/\/([^\x07\x1b]*))|(?:133;FarmingShellBusy=(busy|idle)))(?:\x07|\x1b\\)/g;

function shellNameForCommand(command: unknown): string {
  return normalizeExecutableBasename(String(command || '').trim());
}

function shellBusyIntegrationDisabled(env: ShellEnvironment = {}): boolean {
  return env.FARMING_SHELL_BUSY_INTEGRATION === '0';
}

function shSingleQuote(value: unknown): string {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'farming-shell-busy-'));
}

function cleanupShellBusyIntegration(
  integration: unknown,
): void {
  if (
    !integration
    || typeof integration !== 'object'
    || !('tempDir' in integration)
    || typeof integration.tempDir !== 'string'
    || !integration.tempDir
  ) return;
  fs.rmSync(integration.tempDir, { recursive: true, force: true });
}

function defaultBashArgs(args: readonly string[]): boolean {
  return args.length === 0 || (
    args.length === 3 &&
    args[0] === '--noprofile' &&
    args[1] === '--norc' &&
    args[2] === '-i'
  );
}

function bashLoginArgs(args: readonly string[]): boolean {
  return args.length === 1 && (args[0] === '-l' || args[0] === '--login');
}

function defaultZshArgs(args: readonly string[]): boolean {
  return args.length === 0 || (
    args.length === 2 &&
    args[0] === '-f' &&
    args[1] === '-i'
  );
}

function zshLoginArgs(args: readonly string[]): boolean {
  return args.length === 1 && (args[0] === '-l' || args[0] === '--login');
}

function writeBashRc(tempDir: string, options: ShellIntegrationFileOptions = {}): string {
  const rcPath = path.join(tempDir, 'bashrc');
  const controlledPrompt = options.controlledPrompt === true;
  const userStartupSource = [
    'if [ "${FARMING_SHELL_INJECTION:-}" = "1" ]; then',
    '  if [ -n "${FARMING_SHELL_LOGIN:-}" ]; then',
    '    if [ -r /etc/profile ]; then',
    '      . /etc/profile',
    '    fi',
    '    if [ -r "$HOME/.bash_profile" ]; then',
    '      . "$HOME/.bash_profile"',
    '    elif [ -r "$HOME/.bash_login" ]; then',
    '      . "$HOME/.bash_login"',
    '    elif [ -r "$HOME/.profile" ]; then',
    '      . "$HOME/.profile"',
    '    fi',
    '    unset FARMING_SHELL_LOGIN',
    '  elif [ -r "$HOME/.bashrc" ]; then',
    '    . "$HOME/.bashrc"',
    '  fi',
    '  unset FARMING_SHELL_INJECTION',
    'fi',
  ].join('\n');
  fs.writeFileSync(rcPath, [
    '# Farming temporary shell busy integration. Safe to delete.',
    `__farming_shell_busy=${shSingleQuote(MARKERS.busy)}`,
    `__farming_shell_idle=${shSingleQuote(MARKERS.idle)}`,
    'FARMING_SHELL_INTEGRATION=1',
    'export FARMING_SHELL_INTEGRATION',
    controlledPrompt
      ? '# Controlled prompt mode skips user shell startup files.'
      : userStartupSource,
    '__farming_restore_exit_code() { return "$1"; }',
    '__farming_urlencode() {',
    '  local __farming_input="${1:-}"',
    `  if [ "\${#__farming_input}" -gt ${SHELL_COMMAND_MAX_CHARS} ]; then __farming_input="\${__farming_input:0:${SHELL_COMMAND_MAX_CHARS}}"; fi`,
    '  local __farming_out=""',
    '  local __farming_i __farming_char __farming_code __farming_hex',
    '  local LC_ALL=C',
    '  for ((__farming_i = 0; __farming_i < ${#__farming_input}; __farming_i++)); do',
    '    __farming_char="${__farming_input:__farming_i:1}"',
    '    case "$__farming_char" in',
    '      [a-zA-Z0-9._~/-]) __farming_out+="$__farming_char" ;;',
    '      *)',
    '        printf -v __farming_code "%d" "\'$__farming_char"',
    '        printf -v __farming_hex "%%%02X" "$((__farming_code & 255))"',
    '        __farming_out+="$__farming_hex"',
    '        ;;',
    '    esac',
    '  done',
    '  printf "%s" "$__farming_out"',
    '}',
    '__farming_shell_start_marker() {',
    '  printf "\\033]133;FarmingShellStatus=start;cmd=%s\\007" "$(__farming_urlencode "${1:-}")"',
    '}',
    '__farming_get_trap() {',
    '  local -a __farming_terms',
    '  eval "__farming_terms=( $(trap -p "${1:-DEBUG}") )"',
    '  printf "%s" "${__farming_terms[2]:-}"',
    '}',
    'if [ -n "${PROMPT_COMMAND+x}" ]; then',
    '  __farming_original_prompt_command=("${PROMPT_COMMAND[@]}")',
    'else',
    '  __farming_original_prompt_command=()',
    'fi',
    '__farming_original_debug_trap="$(__farming_get_trap DEBUG)"',
    '__farming_shell_debug() {',
    '  local __farming_previous_status=$?',
    '  if [ "${__farming_in_prompt:-0}" = "1" ]; then return "$__farming_previous_status"; fi',
    '  case "${BASH_COMMAND:-}" in',
    '    __farming_shell_prompt*|__farming_shell_debug*|__farming_restore_exit_code*|__farming_urlencode*|__farming_shell_start_marker*|__farming_get_trap*|PROMPT_COMMAND=__farming_shell_prompt|printf\\ *FarmingShell*) return "$__farming_previous_status" ;;',
    '  esac',
    '  __farming_shell_start_marker "${BASH_COMMAND:-}"',
    '  printf "%s" "$__farming_shell_busy"',
    '  if [ -n "${__farming_original_debug_trap:-}" ]; then',
    '    eval "$__farming_original_debug_trap"',
    '  fi',
    '  return "$__farming_previous_status"',
    '}',
    '__farming_shell_prompt() {',
    '  local __farming_status=$?',
    '  __farming_in_prompt=1',
    '  local __farming_cmd',
    '  for __farming_cmd in "${__farming_original_prompt_command[@]}"; do',
    '    __farming_restore_exit_code "$__farming_status"',
    '    eval "${__farming_cmd:-}"',
    '  done',
    '  __farming_restore_exit_code "$__farming_status"',
    '  printf "\\033]133;FarmingShellStatus=finish;exit=%s\\007" "$__farming_status"',
    '  printf "\\033]7;file://%s%s\\007" "${HOSTNAME:-localhost}" "$PWD"',
    '  printf "%s" "$__farming_shell_idle"',
    '  __farming_in_prompt=0',
    '  return "$__farming_status"',
    '}',
    'trap \'__farming_shell_debug\' DEBUG',
    'PROMPT_COMMAND=__farming_shell_prompt',
    '',
  ].join('\n'));
  return rcPath;
}

function writeZshFiles(tempDir: string, options: ShellIntegrationFileOptions = {}): void {
  const controlledPrompt = options.controlledPrompt === true;
  fs.writeFileSync(path.join(tempDir, '.zshenv'), [
    '# Farming temporary shell busy integration. Safe to delete.',
    controlledPrompt
      ? '# Controlled prompt mode skips user shell startup files.'
      : [
        'if [[ -f "${USER_ZDOTDIR:-$HOME}/.zshenv" ]]; then',
        '  __farming_zdotdir="$ZDOTDIR"',
        '  ZDOTDIR="${USER_ZDOTDIR:-$HOME}"',
        '  if [[ "${USER_ZDOTDIR:-$HOME}" != "$__farming_zdotdir" ]]; then',
        '    . "${USER_ZDOTDIR:-$HOME}/.zshenv"',
        '  fi',
        '  USER_ZDOTDIR="$ZDOTDIR"',
        '  ZDOTDIR="$__farming_zdotdir"',
        '  unset __farming_zdotdir',
        'fi',
      ].join('\n'),
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(tempDir, '.zprofile'), [
    '# Farming temporary shell busy integration. Safe to delete.',
    controlledPrompt
      ? '# Controlled prompt mode skips user shell startup files.'
      : [
        'if [[ $options[norcs] = off && -o login && -f "${USER_ZDOTDIR:-$HOME}/.zprofile" ]]; then',
        '  __farming_zdotdir="$ZDOTDIR"',
        '  ZDOTDIR="${USER_ZDOTDIR:-$HOME}"',
        '  . "${USER_ZDOTDIR:-$HOME}/.zprofile"',
        '  ZDOTDIR="$__farming_zdotdir"',
        '  unset __farming_zdotdir',
        'fi',
      ].join('\n'),
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(tempDir, '.zlogin'), [
    '# Farming temporary shell busy integration. Safe to delete.',
    controlledPrompt
      ? '# Controlled prompt mode skips user shell startup files.'
      : [
        'if [[ $options[norcs] = off && -o login && -f "${USER_ZDOTDIR:-$HOME}/.zlogin" ]]; then',
        '  ZDOTDIR="${USER_ZDOTDIR:-$HOME}"',
        '  . "${USER_ZDOTDIR:-$HOME}/.zlogin"',
        'fi',
      ].join('\n'),
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(tempDir, '.zshrc'), [
    '# Farming temporary shell busy integration. Safe to delete.',
    `__farming_shell_busy=${shSingleQuote(MARKERS.busy)}`,
    `__farming_shell_idle=${shSingleQuote(MARKERS.idle)}`,
    'if [ -n "${FARMING_SHELL_INTEGRATION:-}" ]; then',
    '  ZDOTDIR="${USER_ZDOTDIR:-$HOME}"',
    '  builtin return',
    'fi',
    'FARMING_SHELL_INTEGRATION=1',
    'export FARMING_SHELL_INTEGRATION',
    controlledPrompt
      ? '# Controlled prompt mode skips user shell startup files.'
      : [
        'if [[ "${FARMING_SHELL_INJECTION:-}" = "1" && $options[norcs] = off && -r "${USER_ZDOTDIR:-$HOME}/.zshrc" ]]; then',
        '  HISTFILE="${USER_ZDOTDIR:-$HOME}/.zsh_history"',
        '  __farming_saved_zdotdir="$ZDOTDIR"',
        '  ZDOTDIR="${USER_ZDOTDIR:-$HOME}"',
        '  . "${USER_ZDOTDIR:-$HOME}/.zshrc"',
        '  ZDOTDIR="$__farming_saved_zdotdir"',
        '  unset __farming_saved_zdotdir',
        'fi',
        'unset FARMING_SHELL_INJECTION',
    ].join('\n'),
    'autoload -Uz add-zsh-hook',
    '__farming_urlencode() {',
    '  emulate -L zsh',
    '  local __farming_input="${1:-}"',
    `  if (( \${#__farming_input} > ${SHELL_COMMAND_MAX_CHARS} )); then __farming_input="\${__farming_input[1,${SHELL_COMMAND_MAX_CHARS}]}"; fi`,
    '  local __farming_out=""',
    '  local __farming_i __farming_char __farming_code __farming_hex',
    '  local LC_ALL=C',
    '  for (( __farming_i = 1; __farming_i <= ${#__farming_input}; __farming_i++ )); do',
    '    __farming_char="${__farming_input[__farming_i]}"',
    '    case "$__farming_char" in',
    '      [a-zA-Z0-9._~/-]) __farming_out+="$__farming_char" ;;',
    '      *)',
    '        printf -v __farming_code "%d" "\'$__farming_char"',
    '        printf -v __farming_hex "%%%02X" "$(( __farming_code & 255 ))"',
    '        __farming_out+="$__farming_hex"',
    '        ;;',
    '    esac',
    '  done',
    '  print -rn -- "$__farming_out"',
    '}',
    '__farming_shell_start_marker() {',
    '  printf "\\033]133;FarmingShellStatus=start;cmd=%s\\007" "$(__farming_urlencode "${1:-}")"',
    '}',
    '__farming_shell_preexec() { __farming_shell_start_marker "${1:-}"; printf "%s" "$__farming_shell_busy" }',
    '__farming_shell_precmd() {',
    '  local __farming_status=$?',
    '  printf "\\033]133;FarmingShellStatus=finish;exit=%s\\007" "$__farming_status"',
    '  printf "\\033]7;file://%s%s\\007" "${HOST:-localhost}" "$PWD"',
    '  printf "%s" "$__farming_shell_idle"',
    '  return "$__farming_status"',
    '}',
    'if (( $+functions[add-zsh-hook] )); then',
    '  add-zsh-hook preexec __farming_shell_preexec',
    '  add-zsh-hook precmd __farming_shell_precmd',
    'else',
    '  preexec_functions+=(__farming_shell_preexec)',
    '  precmd_functions+=(__farming_shell_precmd)',
    'fi',
    controlledPrompt
      ? ''
      : 'if [[ $options[login] = off && "${USER_ZDOTDIR:-$HOME}" != "$ZDOTDIR" ]]; then ZDOTDIR="${USER_ZDOTDIR:-$HOME}"; fi',
    '',
  ].join('\n'));
}

function defaultPowerShellArgs(args: readonly string[]): boolean {
  return args.length === 0 || (
    args.length === 1 && args[0].toLowerCase() === '-nologo'
  );
}

function writePowerShellInitScript(tempDir: string, options: ShellIntegrationFileOptions = {}): string {
  const scriptPath = path.join(tempDir, 'farming-shell-init.ps1');
  const controlledPrompt = options.controlledPrompt === true;
  fs.writeFileSync(scriptPath, [
    '# Farming temporary PowerShell busy/status integration. Safe to delete.',
    '$env:FARMING_SHELL_INTEGRATION = "1"',
    controlledPrompt
      ? '$script:__farmingOriginalPrompt = $null'
      : '$script:__farmingOriginalPrompt = $function:prompt',
    'function global:prompt {',
    '  $__farmingOk = $?',
    '  $__farmingExit = if ($__farmingOk) { 0 } elseif ($null -ne $global:LASTEXITCODE -and $global:LASTEXITCODE -ne 0) { [int]$global:LASTEXITCODE } else { 1 }',
    '  $__farmingEsc = [char]27',
    '  $__farmingBel = [char]7',
    '  $__farmingHost = if ($env:COMPUTERNAME) { $env:COMPUTERNAME } else { "localhost" }',
    '  $__farmingCwd = ""',
    '  try {',
    '    $__farmingProviderPath = $ExecutionContext.SessionState.Path.CurrentFileSystemLocation.ProviderPath',
    '    if ($__farmingProviderPath) { $__farmingCwd = "/" + ($__farmingProviderPath -replace "\\\\", "/") }',
    '  } catch {}',
    '  [Console]::Write("${__farmingEsc}]133;FarmingShellStatus=finish;exit=${__farmingExit}${__farmingBel}")',
    '  if ($__farmingCwd) {',
    '    [Console]::Write("${__farmingEsc}]7;file://${__farmingHost}${__farmingCwd}${__farmingBel}")',
    '  }',
    '  [Console]::Write("${__farmingEsc}]133;FarmingShellBusy=idle${__farmingBel}")',
    controlledPrompt
      ? '  return "PS $($ExecutionContext.SessionState.Path.CurrentLocation)> "'
      : '  if ($null -ne $script:__farmingOriginalPrompt) { return & $script:__farmingOriginalPrompt } else { return "PS $($ExecutionContext.SessionState.Path.CurrentLocation)> " }',
    '}',
    '',
  ].join('\r\n'));
  return scriptPath;
}

function applyShellBusyIntegration<T extends ShellBusyIntegrationOptions>(
  options: T,
): Omit<T, 'args' | 'env'> & AppliedShellBusyIntegrationOptions {
  const normalized: Omit<T, 'args' | 'env'> & AppliedShellBusyIntegrationOptions = {
    ...options,
    args: [...(options.args || [])],
    env: { ...(options.env || {}) },
  };

  if (normalized.category !== 'other' || shellBusyIntegrationDisabled(normalized.env)) {
    return normalized;
  }

  const shellName = shellNameForCommand(normalized.command);
  const isPowerShell = shellName === 'pwsh' || shellName === 'powershell';
  if (shellName !== 'bash' && shellName !== 'zsh' && !isPowerShell) {
    return normalized;
  }

  const isBashLogin = shellName === 'bash' && bashLoginArgs(normalized.args);
  const isZshLogin = shellName === 'zsh' && zshLoginArgs(normalized.args);
  if (shellName === 'bash' && !defaultBashArgs(normalized.args) && !isBashLogin) {
    return normalized;
  }
  if (shellName === 'zsh' && !defaultZshArgs(normalized.args) && !isZshLogin) {
    return normalized;
  }
  if (isPowerShell && !defaultPowerShellArgs(normalized.args)) {
    return normalized;
  }

  const tempDir = createTempDir();
  try {
    const controlledPrompt = normalized.env.FARMING_SHELL_CONTROLLED_PROMPT === '1'
      || normalized.env.FARMING_ANONYMIZE_SHELL_PROMPT === '1';
    if (shellName === 'bash') {
      normalized.env.FARMING_SHELL_INJECTION = '1';
      if (isBashLogin) {
        normalized.env.FARMING_SHELL_LOGIN = '1';
      }
      const rcPath = writeBashRc(tempDir, { controlledPrompt });
      normalized.args = ['--rcfile', process.platform === 'win32' ? rcPath.replace(/\\/g, '/') : rcPath, '-i'];
    } else if (isPowerShell) {
      const initScriptPath = writePowerShellInitScript(tempDir, { controlledPrompt });
      normalized.args = [
        '-NoLogo',
        '-NoExit',
        '-ExecutionPolicy',
        'Bypass',
        ...(controlledPrompt ? ['-NoProfile'] : []),
        '-File',
        initScriptPath,
      ];
    } else {
      writeZshFiles(tempDir, { controlledPrompt });
      normalized.args = isZshLogin ? ['-il'] : ['-i'];
      normalized.env.USER_ZDOTDIR = normalized.env.ZDOTDIR || normalized.env.HOME || os.homedir();
      normalized.env.ZDOTDIR = tempDir;
      if (!controlledPrompt) normalized.env.FARMING_SHELL_INJECTION = '1';
    }
    normalized.shellBusyIntegration = {
      shellName,
      tempDir,
    };
    return normalized;
  } catch (error) {
    cleanupShellBusyIntegration({ tempDir });
    throw error;
  }
}

function splitPendingMarker(text: string): PendingMarkerSplit {
  const lastOscIndex = String(text || '').lastIndexOf('\x1b]');
  if (lastOscIndex >= 0) {
    const suffix = text.slice(lastOscIndex);
    const knownPrefixes = [OSC_PREFIX, STATUS_OSC_PREFIX, CWD_OSC_PREFIX];
    const isFarmingMarker = suffix.startsWith(OSC_PREFIX)
      || suffix.startsWith(STATUS_OSC_PREFIX)
      || suffix.startsWith(CWD_OSC_PREFIX)
      || knownPrefixes.some(prefix => suffix.length < prefix.length && prefix.startsWith(suffix));
    const isTerminated = suffix.includes('\x07') || suffix.includes('\x1b\\');
    if (isFarmingMarker && !isTerminated) {
      return {
        data: text.slice(0, lastOscIndex),
        pending: suffix,
      };
    }
  }
  return { data: text, pending: '' };
}

function cwdFromOsc7(value: unknown): string {
  const raw = String(value || '');
  const slashIndex = raw.indexOf('/');
  if (slashIndex < 0) return '';
  const pathPart = raw.slice(slashIndex);
  let decoded = pathPart;
  try {
    decoded = decodeURIComponent(pathPart);
  } catch {
    decoded = pathPart;
  }
  if (/^\/[A-Za-z]:\//.test(decoded)) {
    return decoded.slice(1);
  }
  return decoded;
}

function parseShellStatusParams(value: unknown): Record<string, string> {
  const params: Record<string, string> = {};
  for (const part of String(value || '').split(';')) {
    if (!part) continue;
    const equalsIndex = part.indexOf('=');
    if (equalsIndex <= 0) continue;
    params[part.slice(0, equalsIndex)] = part.slice(equalsIndex + 1);
  }
  return params;
}

function decodeShellStatusValue(value: unknown): string {
  try {
    return decodeURIComponent(String(value || ''));
  } catch {
    return String(value || '');
  }
}

function normalizeShellCommand(command: unknown): string {
  const normalized = String(command || '')
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return normalized.length > SHELL_COMMAND_MAX_CHARS
    ? normalized.slice(0, SHELL_COMMAND_MAX_CHARS)
    : normalized;
}

function parseShellBusyMarkers(
  data: unknown,
  previousBusy: boolean | null = null,
  pending = '',
  preserveCwd = false,
): ParsedShellBusyMarkers {
  let markerSeen = false;
  let statusMarkerSeen = false;
  let busyMarkerSeen = false;
  let exitCodeSeen = false;
  let commandTextSeen = false;
  let terminalBusy = previousBusy;
  let shellEvent = '';
  let shellCommand = '';
  let cwd = '';
  let lastExitCode: number | null = null;
  const combined = `${pending || ''}${String(data || '')}`;
  const split = splitPendingMarker(combined);
  const cleanData = split.data.replace(SHELL_INTEGRATION_PATTERN, (_match, statusEvent, statusParams, cwdValue, busyState) => {
    markerSeen = true;

    if (statusEvent) {
      statusMarkerSeen = true;
      shellEvent = statusEvent;
      const params = parseShellStatusParams(statusParams);
      if (statusEvent === 'start') {
        terminalBusy = true;
        exitCodeSeen = true;
        lastExitCode = null;
        if (Object.prototype.hasOwnProperty.call(params, 'cmd')) {
          commandTextSeen = true;
          shellCommand = normalizeShellCommand(decodeShellStatusValue(params.cmd));
        }
      } else if (statusEvent === 'finish') {
        terminalBusy = false;
        exitCodeSeen = true;
        const exitCode = params.exit;
        const parsedExitCode = typeof exitCode === 'string' && exitCode.length > 0
          ? Number(exitCode)
          : null;
        lastExitCode = Number.isFinite(parsedExitCode) ? parsedExitCode : null;
      }
      return '';
    }

    if (cwdValue) {
      cwd = cwdFromOsc7(cwdValue);
      return preserveCwd && cwd ? _match : '';
    }

    if (busyState) {
      busyMarkerSeen = true;
      if (!statusMarkerSeen) {
        terminalBusy = busyState === 'busy';
        shellEvent = busyState === 'busy' ? 'start' : 'finish';
      }
    }
    return '';
  });

  return {
    data: cleanData,
    markerSeen,
    statusMarkerSeen,
    busyMarkerSeen,
    terminalBusy,
    changed: markerSeen && terminalBusy !== previousBusy,
    shellEvent,
    shellCommand,
    commandTextSeen,
    cwd,
    lastExitCode,
    exitCodeSeen,
    pending: split.pending,
  };
}

export {
  MARKERS,
  applyShellBusyIntegration,
  cleanupShellBusyIntegration,
  normalizeShellCommand,
  parseShellBusyMarkers,
  shellNameForCommand,
};
export type {
  AppliedShellBusyIntegrationOptions,
  ParsedShellBusyMarkers,
  ShellBusyIntegration,
  ShellBusyIntegrationOptions,
  ShellEnvironment,
};
