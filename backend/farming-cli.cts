import { randomUUID } from 'node:crypto';
import { parseArgs as parseFlags } from 'node:util';
import { kanbanUsage, runKanbanCli } from './kanban-cli.cjs';
import { harnessUsage, runHarnessCli } from './harness-cli.cjs';
import { parseCommunicationCommand, parseCommunicationAdminCommand, runCommunicationCommand, type CommunicationCommand, type CommunicationAdminCommand } from './agent-communication-cli.cjs';
import type { IncomingHttpHeaders, IncomingMessage, OutgoingHttpHeaders } from 'node:http';

const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
import { renderMainAgentSkills } from './main-agent-skills.cjs';
import { bearerAuthorizationHeader } from './auth.cjs';
import * as storageLayout from './storage-layout.cjs';
import {
  AGENT_TASK_PROGRESS_MAX_MESSAGE_LENGTH,
  normalizeDelegationIcon,
  normalizeTaskProgressMessage,
} from '../shared/agent-state-wire.js';

interface AuthOptions {
  authDisabled?: boolean;
  token?: string;
  tokenFile?: string;
}

interface RequestOptions extends AuthOptions {
  baseUrl?: string;
  body?: unknown;
  headers?: OutgoingHttpHeaders;
  method?: string;
  timeoutMs?: number;
}

interface HttpRequestOptions {
  body?: string;
  headers?: OutgoingHttpHeaders;
  method?: string;
  timeoutMs?: number;
}

interface HttpResponse {
  statusCode: number;
  headers: IncomingHttpHeaders;
  body: string;
}

interface BrowserCapabilityStatus {
  available?: boolean;
  enabled?: boolean;
  message?: string;
  browser?: {
    kind?: string;
  };
}

interface ComputerCapabilityStatus {
  available?: boolean;
  enabled?: boolean;
  dockerAvailable?: boolean;
  imageReady?: boolean;
  driverVersion?: string;
  error?: string;
}

interface Capability {
  id: string;
  state: string;
  summary: string;
  commands: Record<string, string>;
}

interface CapabilityReport {
  runtime: string;
  agentId: string;
  projectWorkspace: string;
  capabilities: Capability[];
}

interface AgentSummary {
  id: string;
  command: string;
  status: string;
  cwd: string;
  isMain?: boolean;
  parentAgentId?: string;
  task?: string;
}

interface CliIo {
  stdout: {
    write(chunk: string): unknown;
  };
}

type ParsedArgs =
  | { command: 'children'; args: string[] }
  | { command: 'parent'; args: string[] }
  | { command: 'kanban'; args: string[] }
  | { command: 'harness'; args: string[] }
  | { command: 'message'; options: CommunicationCommand }
  | { command: 'message-admin'; options: CommunicationAdminCommand }
  | { command: 'help' | 'skills' }
  | { command: 'capabilities'; options: { json: boolean } }
  | { command: 'list'; options: { json: boolean; parent: string } }
  | {
      command: 'spawn';
      options: {
        workspace: string;
        task: string;
        parent: string;
        json: boolean;
        dangerouslySkipPermissions?: boolean;
        ephemeralProject: boolean;
        childCommand: string;
        independent: boolean;
        requestId: string;
        title: string;
        icon?: string;
      };
    }
  | { command: 'output'; options: { agentId: string; tail: number; json: boolean } }
  | { command: 'mark-read' | 'archive'; options: { agentId: string; through?: number } }
  | { command: 'send'; options: { agentId: string; input: string } }
  | { command: 'title'; options: { title: string } }
  | { command: 'progress'; options: { clear: true } | { clear: false; percent: number; message?: string } }
  | { command: 'kill'; options: { agentId: string; removeProject: boolean } }
  | { command: 'project-remove'; options: { workspace: string; json: boolean } };

const CONTROL_COMMANDS = new Set([
  'message',
  'skills',
  'kanban',
  'harness',
  'capabilities',
  'list',
  'spawn',
  'children',
  'parent',
  'output',
  'mark-read',
  'archive',
  'send',
  'title',
  'progress',
  'kill',
  'project',
]);

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function usage(): string {
  return `Usage:
  ${kanbanUsage}
  ${harnessUsage}
  farming skills
  farming capabilities [--json]
  farming list [--json] [--parent <agentId>]
  farming spawn [--workspace <path>] [--task <text>] [--parent <agentId>] [--id <requestId>] [--title <title>] [--icon <provider|auto|emoji>] [--independent] [--ephemeral-project] [--json] [-- <command...>]
  farming children [list|wait] [--json]  (end the Chat turn to wait without polling)
  farming children accept <agentId> --revision <n> --through <attentionSeq>
  farming children send <agentId> --revision <n> -- <text...>
  farming children stop <agentId> --revision <n>
  farming parent report -- <text...>  (one-way progress update to your direct parent)
  farming output <agentId> [--tail <chars>] [--json]
  farming mark-read <agentId> [--through <attentionSeq>]
  farming archive <agentId> [--through <attentionSeq>]
  farming send <agentId> <text...>  (raw Terminal input)
  farming message send <agentId> --id <requestId> [--context <contextId>] [--reply-to <taskId>] -- <text...>
  farming message get <agentId> <taskId>
  farming message watch <agentId> <taskId>  (wait up to 60 seconds)
  farming message list <agentId> [--page <cursor>]
  farming message subscribe <agentId> <taskId>  (status/result events, up to 60 seconds)
  farming message cancel <agentId> <taskId>  (original running request only)
  farming message card <agentId>
  (External grants require Plugins → Farming → External Agent access · A2A enabled.)
  farming message grant <peerId> --name <name> --target <agentId> [--hours <1-720>]
  farming message grants
  farming message revoke <grantId>
  farming title <concise-title...>
  farming progress <0..100> [message...]
  farming progress clear
  farming kill <agentId> [--remove-project]
  farming project remove <workspace> [--json]

Examples:
  farming spawn --workspace /repo --task "Inspect this module for bugs" -- claude
  farming skills
  farming capabilities
  farming title "Fix ACP session titles"
  farming progress 45 "等待动效样片"
  farming progress clear
  farming list --parent "$FARMING_AGENT_ID"
  farming output agent-123 --tail 2000
  farming send agent-123 "Please run the focused tests"`;
}

function readTokenFile(filePath: string): string {
  try {
    return fs.readFileSync(filePath, 'utf8').trim();
  } catch {
    return '';
  }
}

function isAuthDisabled(options: AuthOptions = {}): boolean {
  if (options.authDisabled === true) return true;
  return ['1', 'true', 'yes', 'on'].includes(String(process.env.FARMING_DISABLE_AUTH || '').toLowerCase());
}

function getToken(options: AuthOptions = {}): string {
  if (isAuthDisabled(options)) return '';
  if (options.token) return options.token;
  if (process.env.FARMING_TOKEN) return process.env.FARMING_TOKEN;

  const tokenFile = options.tokenFile
    || process.env.FARMING_TOKEN_FILE
    || storageLayout.sessionTokenFile(storageLayout.farmingConfigDir());
  return readTokenFile(tokenFile);
}

function normalizeBaseUrl(value?: string): string {
  const raw = value || process.env.FARMING_CONTROL_URL || `http://127.0.0.1:${process.env.PORT || 3000}${process.env.FARMING_BASE_PATH || ''}`;
  return raw.replace(/\/+$/, '');
}

function splitOptionValue(args: string[], index: number, name: string): string {
  const value = args[index + 1];
  if (!value || value.startsWith('--')) {
    throw new Error(`${name} requires a value`);
  }
  return value;
}

function parseArgs(argv: string[]): ParsedArgs {
  const [command, ...rest] = argv;

  if (!command || command === 'help' || command === '--help' || command === '-h') {
    return { command: 'help' };
  }

  if (CONTROL_COMMANDS.has(command)) {
    const separatorIndex = rest.indexOf('--');
    const optionArgs = separatorIndex === -1 ? rest : rest.slice(0, separatorIndex);
    if (optionArgs.includes('--help') || optionArgs.includes('-h')) {
      return { command: 'help' };
    }
  }

  if (command === 'children') return { command, args: rest };
  if (command === 'parent') return { command, args: rest };
  if (command === 'kanban') return { command, args: rest };
  if (command === 'harness') return { command, args: rest };
  if (command === 'message') {
    if (['grant', 'grants', 'revoke'].includes(rest[0])) return { command: 'message-admin', options: parseCommunicationAdminCommand(rest) };
    return { command, options: parseCommunicationCommand(rest) };
  }

  if (command === 'skills') {
    if (rest.length > 0) {
      throw new Error('skills does not accept arguments');
    }
    return { command };
  }

  if (command === 'capabilities') {
    if (rest.some(arg => arg !== '--json')) {
      throw new Error('capabilities accepts only --json');
    }
    return { command, options: { json: rest.includes('--json') } };
  }

  if (command === 'list') {
    const options = { json: false, parent: '' };
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === '--json') options.json = true;
      else if (rest[i] === '--parent') {
        options.parent = splitOptionValue(rest, i, '--parent');
        i++;
      } else {
        throw new Error(`Unknown option: ${rest[i]}`);
      }
    }
    return { command, options };
  }

  if (command === 'spawn') {
    const options: {
      workspace: string;
      task: string;
      parent: string;
      json: boolean;
      dangerouslySkipPermissions?: boolean;
      ephemeralProject: boolean;
      childCommand: string;
      independent: boolean;
      requestId: string;
      title: string;
      icon?: string;
    } = {
      workspace: '',
      task: '',
      parent: process.env.FARMING_AGENT_ID || '',
      json: false,
      dangerouslySkipPermissions: undefined,
      ephemeralProject: false,
      childCommand: '',
      independent: false,
      requestId: '',
      title: '',
      icon: undefined,
    };
    const childParts = [];
    let passthrough = false;

    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i];
      if (passthrough) {
        childParts.push(arg);
      } else if (arg === '--') {
        passthrough = true;
      } else if (arg === '--workspace' || arg === '-w') {
        options.workspace = splitOptionValue(rest, i, arg);
        i++;
      } else if (arg === '--task' || arg === '-t') {
        options.task = splitOptionValue(rest, i, arg);
        i++;
      } else if (arg === '--parent') {
        options.parent = splitOptionValue(rest, i, '--parent');
        i++;
      } else if (arg === '--json') {
        options.json = true;
      } else if (arg === '--independent') {
        options.independent = true;
      } else if (arg === '--id' || arg === '--title') {
        options[arg === '--id' ? 'requestId' : 'title'] = splitOptionValue(rest, i, arg);
        i++;
      } else if (arg === '--icon' || arg.startsWith('--icon=')) {
        const rawIcon = arg === '--icon' ? splitOptionValue(rest, i, arg) : arg.slice('--icon='.length);
        if (arg === '--icon') i++;
        if (normalizeDelegationIcon(rawIcon) === null) {
          throw new Error('Invalid --icon value. Use "provider", "auto", or a single emoji.');
        }
        options.icon = rawIcon.trim();
      } else if (arg === '--ephemeral-project') {
        options.ephemeralProject = true;
      } else if (arg === '--dangerously-skip-permissions') {
        options.dangerouslySkipPermissions = true;
      } else {
        childParts.push(arg);
      }
    }

    if (options.independent) {
      if (rest.slice(0, rest.indexOf('--') === -1 ? rest.length : rest.indexOf('--')).includes('--parent')) {
        throw new Error('Use either --parent or --independent');
      }
      options.parent = '';
    }
    if (!childParts.length && options.task && managedSpawn(options)) return { command, options };
    // The server re-parses the command string with a shell-like tokenizer,
    // so arguments that carry whitespace or quotes must be single-quoted to
    // preserve their boundaries across the CLI → API → parseCommand round trip.
    if (!(childParts[0] || '').trim()) {
      throw new Error('spawn requires a non-empty executable');
    }
    options.childCommand = childParts.map(part => (
      part === '' || /[\s"'\\]/.test(part) ? `'${part.replace(/'/g, "'\\''")}'` : part
    )).join(' ').trim();
    if (!options.childCommand) {
      throw new Error('spawn requires a child command');
    }
    return { command, options };
  }

  if (command === 'output') {
    const agentId = rest[0] || '';
    if (!agentId) throw new Error('output requires an agent id');
    const options = { agentId, tail: 4000, json: false };
    for (let i = 1; i < rest.length; i++) {
      if (rest[i] === '--json') options.json = true;
      else if (rest[i] === '--tail') {
        options.tail = Number(splitOptionValue(rest, i, '--tail'));
        i++;
      } else {
        throw new Error(`Unknown option: ${rest[i]}`);
      }
    }
    return { command, options };
  }

  if (command === 'mark-read' || command === 'archive') {
    const [agentId, flag, sequence] = rest;
    if (!agentId || agentId.startsWith('-')) throw new Error(`${command} requires an agent id`);
    if (rest.length === 1) return { command, options: { agentId } };
    if (rest.length !== 3 || flag !== '--through' || !/^\d+$/.test(sequence) || !Number.isSafeInteger(Number(sequence))) {
      throw new Error('Expected --through <attentionSeq>');
    }
    return { command, options: { agentId, through: Number(sequence) } };
  }

  if (command === 'send') {
    const agentId = rest[0] || '';
    if (!agentId) throw new Error('send requires an agent id');
    const text = rest.slice(1).join(' ');
    if (!text) throw new Error('send requires input text');
    return {
      command,
      options: {
        agentId,
        input: (text.endsWith('\r') || text.endsWith('\n')) ? text : `${text}\r`,
      },
    };
  }

  if (command === 'title') {
    const title = rest.join(' ').replace(/\s+/g, ' ').trim();
    if (!title) throw new Error('title requires a concise title');
    return { command, options: { title } };
  }

  if (command === 'progress') {
    const [first, ...tail] = rest;
    if (!first) throw new Error('progress requires a percentage (0..100) or "clear"');
    if (first === 'clear') {
      if (tail.length) throw new Error('progress clear does not accept additional arguments');
      return { command, options: { clear: true } };
    }
    if (first.startsWith('-')) throw new Error(`Unknown option: ${first}`);
    if (!/^\d+$/.test(first) || Number(first) > 100) {
      throw new Error('progress requires an integer percentage between 0 and 100');
    }
    const percent = Number(first);
    const flag = tail.find(arg => /^-(?:-|[A-Za-z])/.test(arg));
    if (flag && tail[0] !== '--') throw new Error(`Unknown option: ${flag}`);
    const message = normalizeTaskProgressMessage((tail[0] === '--' ? tail.slice(1) : tail).join(' '));
    if (message === null) {
      throw new Error(`Progress message must be a single line without control characters, at most ${AGENT_TASK_PROGRESS_MAX_MESSAGE_LENGTH} characters`);
    }
    return { command, options: { clear: false, percent, ...(message ? { message } : {}) } };
  }

  if (command === 'kill') {
    let agentId = '';
    let removeProject = false;
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i];
      if (arg === '--remove-project') {
        removeProject = true;
      } else if (arg.startsWith('--')) {
        throw new Error(`Unknown option: ${arg}`);
      } else if (!agentId) {
        agentId = arg;
      } else {
        throw new Error(`Unknown option: ${arg}`);
      }
    }
    if (!agentId) throw new Error('kill requires an agent id');
    return { command, options: { agentId, removeProject } };
  }

  if (command === 'project') {
    const [subcommand, ...subRest] = rest;
    if (subcommand !== 'remove') {
      throw new Error(`Unknown project subcommand: ${subcommand || '(missing)'}`);
    }
    let workspace = '';
    let json = false;
    for (let i = 0; i < subRest.length; i++) {
      const arg = subRest[i];
      if (arg === '--json') {
        json = true;
      } else if (arg.startsWith('--')) {
        throw new Error(`Unknown option: ${arg}`);
      } else if (!workspace) {
        workspace = arg;
      } else {
        throw new Error(`Unknown option: ${arg}`);
      }
    }
    if (!workspace) throw new Error('project remove requires a workspace path');
    return { command: 'project-remove', options: { workspace, json } };
  }

  throw new Error(`Unknown command: ${command}`);
}

async function request<T = unknown>(pathname: string, options: RequestOptions = {}): Promise<T> {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const token = getToken(options);
  if (!token && !isAuthDisabled(options)) {
    throw new Error('Farming token not found. Start this command from a Farming agent session or set FARMING_TOKEN_FILE.');
  }

  const headers: OutgoingHttpHeaders = {
    ...(options.headers || {}),
  };
  if (token) {
    headers.Authorization = token.startsWith('ada_') || token.startsWith('Bearer ')
      ? (token.startsWith('Bearer ') ? token : `Bearer ${token}`)
      : bearerAuthorizationHeader(token);
  }

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await httpRequest(`${baseUrl}${pathname}`, {
    method: options.method || 'GET',
    headers,
    body: options.body === undefined ? '' : JSON.stringify(options.body),
    timeoutMs: options.timeoutMs,
  });

  const contentType = response.headers['content-type'] || '';
  const payload: unknown = contentType.includes('application/json')
    ? JSON.parse(response.body || 'null')
    : response.body;

  if (response.statusCode < 200 || response.statusCode >= 300) {
    const message = isObject(payload) ? payload.error : payload;
    throw new Error(typeof message === 'string' && message ? message : `HTTP ${response.statusCode}`);
  }

  return payload as T;
}

function httpRequest(urlValue: string, options: HttpRequestOptions = {}): Promise<HttpResponse> {
  return new Promise<HttpResponse>((resolve, reject) => {
    const url = new URL(urlValue);
    const body = options.body || '';
    const headers: OutgoingHttpHeaders = {
      ...(options.headers || {}),
    };
    if (body && headers['Content-Length'] === undefined && headers['content-length'] === undefined) {
      headers['Content-Length'] = Buffer.byteLength(body);
    }

    const client = url.protocol === 'https:' ? https : http;
    const req = client.request({
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port,
      path: `${url.pathname}${url.search}`,
      method: options.method || 'GET',
      headers,
      timeout: options.timeoutMs || 30000,
    }, (res: IncomingMessage) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: string | Buffer | Uint8Array) => chunks.push(Buffer.from(chunk)));
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode || 0,
          headers: res.headers || {},
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });

    req.on('timeout', () => {
      req.destroy(new Error(`Request timed out: ${urlValue}`));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function formatAgent(agent: AgentSummary): string {
  const marker = agent.isMain ? '*' : '-';
  const task = agent.task ? ` | task: ${agent.task}` : '';
  const parent = agent.parentAgentId ? ` | parent: ${agent.parentAgentId}` : '';
  return `${marker} ${agent.id} | ${agent.command} | ${agent.status} | ${agent.cwd}${parent}${task}`;
}

function farmingCapabilities(
  browser?: BrowserCapabilityStatus,
  computer?: ComputerCapabilityStatus,
): CapabilityReport {
  const state = browser?.available === true
    ? 'available'
    : (browser?.enabled === true ? 'unavailable' : 'disabled');
  return {
    runtime: 'farming',
    agentId: process.env.FARMING_AGENT_ID || '',
    projectWorkspace: process.env.FARMING_PROJECT_WORKSPACE || '',
    capabilities: [{
      id: 'browser',
      state,
      summary: state === 'available'
        ? 'Default browser path for web tasks. `farming browser open [url]` reuses this Agent’s default Browser Session and creates it only when absent.'
        : (browser?.message || 'Browser integration is unavailable in Farming.'),
      commands: state === 'available'
        ? {
            list: 'farming browser list',
            open: 'farming browser open',
            workflow: 'farming browser help workflow',
            describe: 'farming browser describe <command> --json',
          }
        : {},
    }, {
      id: 'computer',
      state: computer?.available === true
        ? 'available'
        : (computer?.enabled === true ? 'unavailable' : 'disabled'),
      summary: computer?.available === true
        ? `An isolated, user-visible Linux desktop is available through Cua Driver ${computer.driverVersion || ''}.`
        : (
            computer?.error
            || (!computer?.dockerAvailable
              ? 'Docker is unavailable for isolated Computer resources.'
              : !computer?.imageReady
                ? 'The pinned Computer runtime has not been prepared.'
                : 'Computer integration is disabled.')
          ),
      commands: computer?.available === true
        ? {
            list: 'farming computer list',
            open: 'farming computer open',
            workflow: 'farming computer help workflow',
            describe: 'farming computer describe <tool> --json',
          }
        : {},
    }],
  };
}

function formatCapabilities(report: CapabilityReport): string {
  const lines = ['Farming runtime capabilities:'];
  for (const capability of report.capabilities) {
    lines.push(`- ${capability.id}: ${capability.state} — ${capability.summary}`);
    for (const [label, command] of Object.entries(capability.commands || {})) {
      lines.push(`  ${label}: ${command}`);
    }
  }
  return lines.join('\n');
}

function managedSpawn(options: { task: string; independent: boolean; ephemeralProject: boolean }) {
  return Boolean(options.task && !options.independent && !options.ephemeralProject
    && process.env.FARMING_AGENT_RUNTIME === 'chat' && process.env.FARMING_AGENT_ID);
}

async function delegationCommand(body: Record<string, unknown>) {
  const token = process.env.FARMING_COMMUNICATION_TOKEN;
  const agentId = process.env.FARMING_AGENT_ID;
  if (!token || !agentId) throw new Error('Run this command inside a Farming Chat Agent');
  return request<Record<string, unknown>>('/api/control/children', {
    method: 'POST', headers: { 'X-Farming-Agent-Token': token },
    body: body.action === 'report' ? { ...body, agentId } : { parentAgentId: agentId, ...body },
  });
}

function childAction(args: string[]) {
  const { values, positionals: [action = 'list', agentId, ...rest] } = parseFlags({
    args, allowPositionals: true,
    options: { revision: { type: 'string' }, through: { type: 'string' }, json: { type: 'boolean' } },
  });
  if ((action === 'list' || action === 'wait') && !agentId && !values.revision && !values.through) {
    return { action: 'list' };
  }
  const revision = Number(values.revision);
  if (!agentId || !Number.isSafeInteger(revision) || revision < 1) throw new Error('Expected a child ID and --revision from farming children');
  if (action === 'accept' && !rest.length && /^\d+$/.test(values.through || '')) {
    return { action, agentId, revision, through: Number(values.through) };
  }
  if (action === 'send' && rest.length && !values.through) return { action, agentId, revision, task: rest.join(' ') };
  if (action === 'stop' && !rest.length && !values.through) return { action, agentId, revision };
  throw new Error('Check farming children --help for the accepted arguments');
}

function parentAction(args: string[]) {
  const { positionals: [action = '', ...rest] } = parseFlags({
    args, allowPositionals: true,
    options: { json: { type: 'boolean' } },
  });
  if (action !== 'report') {
    throw new Error('Check farming parent --help for the accepted arguments');
  }
  const text = rest.join(' ').trim();
  if (!text) {
    throw new Error('Expected report text: farming parent report -- <text...>');
  }
  return { action: 'report', text };
}

async function run(argv: string[] = process.argv.slice(2), io: CliIo = process): Promise<number> {
  const parsed = parseArgs(argv);

  if (parsed.command === 'kanban') {
    const result = await runKanbanCli(parsed.args, request);
    io.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return 0;
  }
  if (parsed.command === 'harness') {
    const result = await runHarnessCli(parsed.args, request);
    io.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return 0;
  }
  if (parsed.command === 'message-admin') {
    const options = parsed.options;
    const endpoint = '/api/communication/grants';
    const result = options.operation === 'grants' ? await request(endpoint)
      : options.operation === 'revoke' ? await request(`${endpoint}/${encodeURIComponent(options.grantId)}`, { method: 'DELETE' })
      : await request(endpoint, { method: 'POST', body: { peerId: options.peerId, name: options.name, targets: options.targets, expiresAt: Date.now() + options.hours * 3600000 } });
    io.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  }

  if (parsed.command === 'message') return runCommunicationCommand(parsed.options, { baseUrl: normalizeBaseUrl(), token: process.env.FARMING_COMMUNICATION_TOKEN || '', write: text => io.stdout.write(text) });

  if (parsed.command === 'help') {
    io.stdout.write(`${usage()}\n`);
    return 0;
  }

  if (parsed.command === 'skills') {
    io.stdout.write(`${renderMainAgentSkills()}\n`);
    return 0;
  }

  if (parsed.command === 'capabilities') {
    const [browser, computer] = await Promise.all([
      request<BrowserCapabilityStatus>('/api/browsers/capability'),
      request<ComputerCapabilityStatus>('/api/computers/capability'),
    ]);
    const report = farmingCapabilities(browser, computer);
    io.stdout.write(parsed.options.json
      ? `${JSON.stringify(report, null, 2)}\n`
      : `${formatCapabilities(report)}\n`);
    return 0;
  }

  if (parsed.command === 'list') {
    const query = parsed.options.parent ? `?parent=${encodeURIComponent(parsed.options.parent)}` : '';
    const state = await request<{ agents: AgentSummary[] }>(`/api/control/agents${query}`);
    if (parsed.options.json) {
      io.stdout.write(`${JSON.stringify(state, null, 2)}\n`);
    } else {
      state.agents.forEach((agent) => io.stdout.write(`${formatAgent(agent)}\n`));
    }
    return 0;
  }

  if (parsed.command === 'children') {
    const result = await delegationCommand(childAction(parsed.args));
    if (parsed.args[0] === 'wait' && result.waiting) result.instruction = 'End this turn. Farming will deliver child updates automatically.';
    io.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return 0;
  }

  if (parsed.command === 'parent') {
    const result = await delegationCommand(parentAction(parsed.args));
    io.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return 0;
  }

  if (parsed.command === 'spawn') {
    if (managedSpawn(parsed.options)) {
      const { parent, workspace, childCommand: command, task, dangerouslySkipPermissions, title, icon } = parsed.options;
      const requestId = parsed.options.requestId || randomUUID();
      const result = await delegationCommand({
        action: 'spawn', parentAgentId: parent, requestId, command, task,
        ...(dangerouslySkipPermissions !== undefined ? { dangerouslySkipPermissions } : {}),
        ...(icon !== undefined ? { icon } : {}),
        title: title || undefined, workspace: workspace || undefined,
      }).catch(error => { throw new Error(errorMessage(error) + ' (delegation ID ' + requestId + ')'); });
      io.stdout.write(JSON.stringify(result, null, 2) + '\n');
      return 0;
    }
    if (parsed.options.icon !== undefined) {
      throw new Error('--icon is only supported for delegated Chat children');
    }
    const result = await request<{ agentId: string }>('/api/control/agents', {
      method: 'POST',
      body: {
        command: parsed.options.childCommand,
        customTitle: parsed.options.title || undefined,
        requestId: parsed.options.requestId || undefined,
        workspace: parsed.options.workspace || undefined,
        task: parsed.options.task || undefined,
        initialInput: parsed.options.task || undefined,
        parentAgentId: parsed.options.parent || undefined,
        ...(parsed.options.dangerouslySkipPermissions !== undefined
          ? { dangerouslySkipPermissions: parsed.options.dangerouslySkipPermissions }
          : {}),
        ...(parsed.options.ephemeralProject ? { ephemeralProject: true } : {}),
      },
    });

    if (parsed.options.json) {
      io.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      io.stdout.write(`Started ${result.agentId}\n`);
    }
    return 0;
  }

  if (parsed.command === 'output') {
    const path = `/api/control/agents/${encodeURIComponent(parsed.options.agentId)}/output?tail=${parsed.options.tail}`;
    if (parsed.options.json) {
      io.stdout.write(`${JSON.stringify(await request(path + '&json=1'))}\n`);
      return 0;
    }
    const output = await request<string>(path);
    io.stdout.write(output);
    if (!String(output).endsWith('\n')) io.stdout.write('\n');
    return 0;
  }

  if (parsed.command === 'mark-read' || parsed.command === 'archive') {
    const { agentId, through } = parsed.options;
    const parentAgentId = process.env.FARMING_AGENT_ID || undefined;
    await request(`/api/control/agents/${encodeURIComponent(agentId)}/${parsed.command}`, {
      method: 'POST', body: { parentAgentId, through },
    });
    io.stdout.write(`${parsed.command === 'archive' ? 'Archived' : 'Marked read'} ${agentId}\n`);
    return 0;
  }

  if (parsed.command === 'send') {
    await request(`/api/control/agents/${encodeURIComponent(parsed.options.agentId)}/input`, {
      method: 'POST',
      body: { input: parsed.options.input },
    });
    io.stdout.write('Sent\n');
    return 0;
  }

  if (parsed.command === 'title') {
    const agentId = String(process.env.FARMING_AGENT_ID || '').trim();
    if (!agentId) {
      throw new Error('title is available only inside the current Farming Agent runtime');
    }
    const result = await request<{ adaptiveTitle?: string }>(
      `/api/control/agents/${encodeURIComponent(agentId)}/title`,
      {
        method: 'POST',
        body: { title: parsed.options.title },
      },
    );
    io.stdout.write(`Title updated: ${result.adaptiveTitle || parsed.options.title}\n`);
    return 0;
  }

  if (parsed.command === 'progress') {
    const token = String(process.env.FARMING_COMMUNICATION_TOKEN || '').trim();
    const agentId = String(process.env.FARMING_AGENT_ID || '').trim();
    if (!token || !agentId) {
      throw new Error('progress is available only inside the current Farming Agent session');
    }
    const progressEpoch = String(process.env.FARMING_PROGRESS_EPOCH || '').trim();
    const body = 'percent' in parsed.options
      ? { percent: parsed.options.percent, message: parsed.options.message }
      : { clear: true };
    const result = await request<{ taskProgress?: { percent: number; message?: string } | null }>(
      '/api/control/progress',
      {
        method: 'POST',
        headers: {
          'X-Farming-Agent-Token': token,
          'X-Farming-Agent-Id': agentId,
          ...(progressEpoch ? { 'X-Farming-Progress-Epoch': progressEpoch } : {}),
        },
        body,
      },
    );
    if (parsed.options.clear || !result?.taskProgress) {
      io.stdout.write('Progress cleared\n');
    } else {
      const suffix = result.taskProgress.message ? ` ${result.taskProgress.message}` : '';
      io.stdout.write(`Progress updated: ${result.taskProgress.percent}%${suffix}\n`);
    }
    return 0;
  }

  if (parsed.command === 'kill') {
    const query = parsed.options.removeProject ? '?removeProject=1' : '';
    const result = await request<{ accepted?: boolean; projectRemoved?: boolean; projectCleanup?: string }>(
      `/api/control/agents/${encodeURIComponent(parsed.options.agentId)}${query}`,
      { method: 'DELETE' },
    );
    if (parsed.options.removeProject) {
      const suffix = result?.projectCleanup === 'pending' || result?.accepted
        ? ' (project removal pending)'
        : result?.projectRemoved || result?.projectCleanup === 'removed'
          ? ' (project removed)'
          : ' (project retained)';
      io.stdout.write(`Killed${suffix}\n`);
    } else {
      io.stdout.write('Killed\n');
    }
    return 0;
  }

  if (parsed.command === 'project-remove') {
    const baseUrl = normalizeBaseUrl();
    const parsedUrl = new URL(baseUrl);
    const isLocalHost = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(parsedUrl.hostname.toLowerCase());
    let targetWorkspace = parsed.options.workspace.trim();
    if (!path.isAbsolute(targetWorkspace) && !targetWorkspace.startsWith('~')) {
      if (!isLocalHost) {
        throw new Error('project remove requires an absolute workspace path when targeting a remote Farming server');
      }
      targetWorkspace = path.resolve(process.cwd(), targetWorkspace);
    }
    const candidates = new Set<string>([targetWorkspace, path.resolve(targetWorkspace)]);
    if (isLocalHost) {
      try {
        candidates.add(fs.realpathSync(path.resolve(targetWorkspace)));
      } catch {
        // Missing local directory can still be removed by exact stored path.
      }
    }
    const agentsResponse = await request<{ agents?: Array<{ id?: string; archived?: boolean; projectWorkspace?: string; cwd?: string }> }>(
      '/api/control/agents',
    );
    const activeConflict = (agentsResponse?.agents || []).find(agent => {
      if (agent.archived === true) return false;
      const ws = String(agent.projectWorkspace || agent.cwd || '').trim();
      return Boolean(ws && (candidates.has(ws) || candidates.has(path.resolve(ws))));
    });
    if (activeConflict) {
      throw new Error(
        `Project ${targetWorkspace} still has active Agent ${activeConflict.id || '(unknown)'}; kill or archive its Agents first`,
      );
    }
    const result = await request<{ workspace?: string; removed?: boolean }>('/api/projects/remove', {
      method: 'POST',
      body: { workspace: targetWorkspace, requireIdle: true },
    });
    if (parsed.options.json) {
      io.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else if (result?.removed === false) {
      io.stdout.write(`Project not mounted: ${result.workspace || targetWorkspace}\n`);
    } else {
      io.stdout.write(`Removed project ${result.workspace || targetWorkspace}\n`);
    }
    return 0;
  }

  return 1;
}

export {
  formatAgent,
  farmingCapabilities,
  formatCapabilities,
  getToken,
  httpRequest,
  isAuthDisabled,
  normalizeBaseUrl,
  parseArgs,
  request,
  run,
  usage,
};

if (require.main === module) {
  run().catch((error: unknown) => {
    console.error(errorMessage(error));
    process.exit(1);
  });
}
