import { Readable, Writable } from 'node:stream';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { runtimeExecutableInvocation } from '../../runtime-executable-invocation.cjs';
import {
  agent,
  type AgentContext,
  type InitializeResponse,
  RequestError,
  PROTOCOL_VERSION,
  ndJsonStream,
  type CreateElicitationResponse,
  type PromptRequest,
  type PromptResponse,
  type SessionConfigOption,
  type SessionUpdate,
  type SetSessionConfigOptionRequest,
  type SetSessionConfigOptionResponse,
  type ToolCallContent,
  type ToolCallStatus,
} from '@agentclientprotocol/sdk/unstable';

function providerToolStatus(status: ToolCallStatus | 'cancelled'): ToolCallStatus {
  // Farming intentionally accepts the historical provider extension even
  // though the current ACP schema has no cancelled ToolCallStatus literal.
  return status as ToolCallStatus;
}

function nodeInvocation(args: string[], env = process.env) {
  return runtimeExecutableInvocation(env.FARMING_NODE_BIN || process.execPath, args, env);
}

function runFarmingCli(env: NodeJS.ProcessEnv, ...args: string[]) {
  const invocation = nodeInvocation([fileURLToPath(new URL('../../farming-cli.cjs', import.meta.url)), ...args], env);
  return new Promise<string>((resolve, reject) => {
    execFile(invocation.command, invocation.args, { env, timeout: 15000, maxBuffer: 128 * 1024 },
      (error, stdout, stderr) => error ? reject(new Error(stderr || error.message)) : resolve(stdout));
  });
}

if (process.env.FARMING_TEST_ACP_DESCENDANT_PID_FILE) {
  const invocation = nodeInvocation(['-e', 'setInterval(() => {}, 1000)']);
  const descendant = spawn(invocation.command, invocation.args, {
    stdio: 'ignore',
  });
  fs.writeFileSync(process.env.FARMING_TEST_ACP_DESCENDANT_PID_FILE, String(descendant.pid));
  descendant.unref();
}

function writeCapabilityEnvironment(environment: NodeJS.ProcessEnv) {
  if (!process.env.FARMING_TEST_ACP_CAPABILITY_ENV_FILE) return;
  try {
    fs.writeFileSync(process.env.FARMING_TEST_ACP_CAPABILITY_ENV_FILE, JSON.stringify({
      agentId: environment.FARMING_AGENT_ID || '',
      workspace: environment.FARMING_PROJECT_WORKSPACE || '',
    }), { flag: 'wx', mode: 0o600 });
  } catch (error: unknown) {
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'EEXIST') {
      throw error;
    }
  }
}

if (process.env.FARMING_AGENT_ID) writeCapabilityEnvironment(process.env);

if (process.argv.includes('--fake-terminal-login')) {
  process.stdin.setEncoding('utf8');
  process.stdout.write('fake-login> ');
  await new Promise<void>(resolve => process.stdin.once('data', value => {
    process.stdout.write(`signed-in:${String(value).trim()}`);
    resolve();
  }));
  process.exit(0);
}

let client!: AgentContext;
const agyMediaFixture = path.basename(process.cwd()) === 'agy-native-media';
const nativeSteeringTransport = process.env.FARMING_TEST_NATIVE_STEERING
  || (path.basename(process.cwd()).startsWith('acp-native-steer-agy') ? 'concurrent-prompt'
    : path.basename(process.cwd()).startsWith('acp-native-steer-qwen') ? 'pull' : '');
const nativeSteerTurns = new Map<string, { resolve: (response: PromptResponse) => void; timer?: ReturnType<typeof setTimeout> }>();
function deterministicE2eSessionId(agentId: string | undefined): string {
  const hex = crypto.createHash('sha256').update(String(agentId || 'missing-agent-id')).digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `7${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

function codexVisualizationDirectory(codexHome: string, threadId: string) {
  const match = threadId.match(/^([0-9a-f]{8})-([0-9a-f]{4})-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  if (!match) throw new Error('Fake inline visualization requires a UUIDv7 session id');
  const createdAt = new Date(Number.parseInt(`${match[1]}${match[2]}`, 16));
  return path.join(
    codexHome,
    'visualizations',
    String(createdAt.getUTCFullYear()).padStart(4, '0'),
    String(createdAt.getUTCMonth() + 1).padStart(2, '0'),
    String(createdAt.getUTCDate()).padStart(2, '0'),
    threadId,
  );
}

const sessionIdArgument = process.argv.indexOf('--test-session-id');
const initialSessionId = (sessionIdArgument >= 0 ? process.argv[sessionIdArgument + 1] : '') || (process.env.FARMING_E2E_FAKE_EXECUTABLES === '1'
  ? deterministicE2eSessionId(process.env.FARMING_AGENT_ID)
  : 'acp-new-session');
let sessionId = initialSessionId;
interface SessionConfigState {
  refreshedModelId: string;
  model: string;
  effort: string;
  fast: boolean;
}
const sessionConfigStates = new Map<string, SessionConfigState>();
const sessionPermissionModes = new Map<string, {
  currentModeId: string;
  availableModes: Array<{ id: string; name: string }>;
  configOption: boolean;
}>();
const omitFastOption = process.env.FARMING_TEST_ACP_OMIT_FAST === '1';
const cancelledSessions = new Map<string, () => void>();
const sessionEnvironments = new Map<string, NodeJS.ProcessEnv>();
const imageAttachmentAnswerSequences = new Map<string, number>();
const localImageLinkAnswerSequences = new Map<string, number>();

function farmingSessionEnvironment(params): NodeJS.ProcessEnv {
  const environment = params?._meta?.farming?.env;
  if (!environment || typeof environment !== 'object' || Array.isArray(environment)) return {};
  return Object.fromEntries(
    Object.entries(environment).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
}

function bindSessionEnvironment(id: string, params) {
  const environment = farmingSessionEnvironment(params);
  if (Object.keys(environment).length === 0) return;
  sessionEnvironments.set(id, environment);
  writeCapabilityEnvironment(environment);
}

interface ActiveSteerTurn {
  sessionId: string;
  turnId: string;
  expected: number;
  delayAcceptanceMs: number;
  received: number;
  release: () => void;
  echoUserMessage: boolean;
  acceptedAsCommentary: boolean;
}

let activeSteerTurn: ActiveSteerTurn | null = null;
let liveProgressSequence = 0;
let peerIntegrationSequence = 0;

function sessionScenarioMarker(sessionId, scenario) {
  const configDir = String(
    sessionEnvironments.get(String(sessionId || ''))?.FARMING_CONFIG_DIR
    || process.env.FARMING_CONFIG_DIR
    || '',
  ).trim();
  if (!configDir || !sessionId || !scenario) return '';
  const key = crypto.createHash('sha256').update(String(sessionId)).digest('hex');
  return path.join(configDir, 'fake-acp-session-state', `${key}.${scenario}`);
}

function markSessionScenario(sessionId, scenario) {
  const marker = sessionScenarioMarker(sessionId, scenario);
  if (!marker) return;
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, '1', { mode: 0o600 });
}

function hasSessionScenario(sessionId, scenario) {
  const marker = sessionScenarioMarker(sessionId, scenario);
  return Boolean(marker && fs.existsSync(marker));
}

interface CompletedPermissionTurn {
  prompt: string;
  reply: string;
  userMessageId: string;
  answerMessageId: string;
}

function permissionHistoryEnabled() {
  return fs.existsSync(path.join(process.cwd(), '.fake-acp-permission-history'));
}

function completedPermissionTurn(value: unknown): value is CompletedPermissionTurn {
  return Boolean(value && typeof value === 'object'
    && 'prompt' in value && typeof value.prompt === 'string'
    && 'reply' in value && typeof value.reply === 'string'
    && 'userMessageId' in value && typeof value.userMessageId === 'string'
    && 'answerMessageId' in value && typeof value.answerMessageId === 'string');
}

async function readPermissionHistory(id: string): Promise<CompletedPermissionTurn[]> {
  const marker = sessionScenarioMarker(id, 'permission-history.json');
  if (!marker) throw new Error('Permission history fixture requires a Config directory and Session identity');
  let contents: string;
  try { contents = await fs.promises.readFile(marker, 'utf8'); }
  catch (error: unknown) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return [];
    throw error;
  }
  const history: unknown = JSON.parse(contents);
  if (!history || typeof history !== 'object' || !('version' in history) || history.version !== 1
    || !('sessionId' in history) || history.sessionId !== id || !('turns' in history)
    || !Array.isArray(history.turns) || !history.turns.every(completedPermissionTurn)) {
    throw new Error('Permission history fixture does not match its exact Session');
  }
  return history.turns;
}

async function writePermissionHistory(id: string, turns: CompletedPermissionTurn[]) {
  const marker = sessionScenarioMarker(id, 'permission-history.json');
  if (!marker) throw new Error('Permission history fixture requires a Config directory and Session identity');
  const staging = `${marker}.${process.pid}.tmp`;
  await fs.promises.mkdir(path.dirname(marker), { recursive: true });
  try {
    await fs.promises.writeFile(staging, JSON.stringify({ version: 1, sessionId: id, turns }), { flag: 'wx', mode: 0o600 });
    await fs.promises.rename(staging, marker);
  } finally { await fs.promises.rm(staging, { force: true }); }
}

function sessionConfigState(id: string): SessionConfigState {
  const key = String(id || sessionId);
  let state = sessionConfigStates.get(key);
  if (!state) {
    state = {
      refreshedModelId: '',
      model: process.env.FARMING_TEST_ACP_MODEL_DEFAULT || 'gpt-5.5',
      effort: process.env.FARMING_TEST_ACP_REASONING_DEFAULT || 'high',
      fast: process.env.FARMING_TEST_ACP_FAST_DEFAULT === '1',
    };
    sessionConfigStates.set(key, state);
  }
  return state;
}

function usesModelMatrix() {
  return process.env.FARMING_TEST_ACP_MODEL_MATRIX === '1'
    || fs.existsSync(path.join(process.cwd(), '.fake-acp-model-matrix'));
}

function loadPermissionFixture(sessionId: string) {
  const permissionFixture = path.join(process.cwd(), '.fake-acp-permission-modes');
  if (fs.existsSync(permissionFixture)) {
    const contents = fs.readFileSync(permissionFixture, 'utf8').trim();
    sessionPermissionModes.set(sessionId, contents ? { ...JSON.parse(contents), configOption: true } : {
      currentModeId: 'agent', configOption: false,
      availableModes: [
        { id: 'read-only', name: 'Read only' }, { id: 'agent', name: 'Workspace' },
        { id: 'agent-full-access', name: 'Full access' },
      ],
    });
  }
}

function sessionConfigOptions(id: string): SessionConfigOption[] {
  const state = sessionConfigState(id);
  const modelMatrix = usesModelMatrix();
  const omittedModelFile = path.join(process.cwd(), '.fake-acp-omit-model');
  const omittedModel = fs.existsSync(omittedModelFile)
    ? fs.readFileSync(omittedModelFile, 'utf8').trim()
    : process.env.FARMING_TEST_ACP_OMIT_MODEL;
  const options: SessionConfigOption[] = [
    {
      id: 'model',
      name: 'Model',
      category: 'model',
      type: 'select',
      currentValue: state.model,
      options: (modelMatrix
        ? ['gpt-6-astra', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna', 'gpt-5.5', 'gpt-5.2',
          ...(fs.existsSync(path.join(process.cwd(), '.fake-acp-persistent')) ? ['gpt-6.3-astra'] : [])]
        : ['gpt-5.5', 'gpt-5.6-luna'])
        .filter(value => value !== omittedModel)
        .map(value => ({ value, name: value })),
    },
    {
      id: 'reasoning',
      name: 'Reasoning',
      category: 'thought_level',
      type: 'select',
      currentValue: state.effort,
      options: (modelMatrix
        ? ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', ...(state.model === 'gpt-6.3-astra' ? ['persistent'] : [])]
        : ['high', 'ultra']).map(value => ({ value, name: value })),
    },
  ];
  const permission = sessionPermissionModes.get(id);
  if (permission?.configOption) options.push({
    id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: permission.currentModeId,
    options: permission.availableModes.map(mode => ({ value: mode.id, name: mode.name })),
  });
  if (!omitFastOption) {
    options.push(state.model === 'gpt-6.3-astra'
      ? { id: 'fast-mode', name: 'Service tier', type: 'select', currentValue: state.fast ? 'priority' : 'default',
        options: [{ value: 'default', name: 'Standard' }, { value: 'priority', name: 'Fast' }] }
      : { id: 'fast-mode', name: 'Fast mode', type: 'boolean', currentValue: state.fast });
  }
  return options;
}

function acceptedConfirmation(response: CreateElicitationResponse): boolean {
  return response.action === 'accept'
    && typeof response.content === 'object'
    && response.content !== null
    && 'confirmed' in response.content
    && response.content.confirmed === true;
}

function validateRequestedSessionScope(params) {
  const requestsDocsRoot = params.additionalDirectories?.some(directory => path.basename(directory) === 'docs');
  if (!requestsDocsRoot) return;
  const docsServer = params.mcpServers?.find(server => server.name === 'docs');
  if (!docsServer || docsServer.command !== '/bin/docs-mcp') {
    throw new Error('Farming did not preserve the requested ACP additional directory and MCP server');
  }
}

const goalProfile = process.env.FARMING_TEST_ACP_GOAL_PROFILE || path.basename(process.cwd());
const goalActions = goalProfile === 'goal-native' ? ['set', 'pause', 'resume', 'clear']
  : goalProfile === 'goal-restart' ? ['set', 'clear'] : [];
const objectives = new Map<string, string>();
const qwenGoals = new Map<string, {
  goalId: string; revision: number; objective: string; status: string; turnCount: number; turnBudget: number;
  activeTimeMs: number; activeTimeBudgetMs: number;
}>();
const qwenProfile = goalProfile.startsWith('goal-qwen-');
const qoderProfile = goalProfile === 'goal-qoder';

class FakeAgent {
  authenticated = false;
  stoppableTasks = new Map<string, string>();
  async initialize(params): Promise<InitializeResponse> {
    if (
      params.clientCapabilities?.fs?.readTextFile !== true
      || params.clientCapabilities?.fs?.writeTextFile !== true
      || params.clientCapabilities?.terminal !== true
      || params.clientCapabilities?.auth?.terminal !== true
      || params.clientCapabilities?._meta?.terminal_output !== true
      || !params.clientCapabilities?._meta?.jetbrains?.air?.capabilities?.includes('nativeSubagentSessions')
      || !params.clientCapabilities?.elicitation?.form
      || !params.clientCapabilities?.elicitation?.url
      || !params.clientCapabilities?.session?.notices
      || params.clientCapabilities?.plan != null
    ) {
      throw new Error('Farming did not advertise the expected ACP client capabilities');
    }
    return {
      protocolVersion: PROTOCOL_VERSION,
      _meta: {
        ...(nativeSteeringTransport || goalProfile === 'goal-no-steer' ? {} : { steering: { supported: true } }),
        ...(goalActions.length ? { jetbrains: { air: { version: 1, goal: {
          version: 1, controlMethod: '_session/goal', actions: goalActions,
        } } } } : {}),
      },
      agentCapabilities: {
        auth: { logout: {} },
        loadSession: true,
        promptCapabilities: { image: true, audio: true, embeddedContext: true },
        sessionCapabilities: { list: {}, resume: {}, fork: {}, delete: {}, close: {} },
        _meta: {
          ...(nativeSteeringTransport || goalProfile === 'goal-no-steer' ? {} : { codex: { steer: { method: '_codex/session/steer', version: 1 } } }),
          sessionArchive: { method: '_session/archive', version: 1 },
        },
      },
      authMethods: path.basename(process.cwd()).startsWith('acp-login-required-options') ? [
        { id: 'api-key', name: 'API Key' },
        { id: 'chat-gpt', name: 'ChatGPT' },
        { id: 'chat-gpt-device-code', name: 'ChatGPT (device code)' },
      ] : [{
        id: 'fake-login',
        name: 'Sign in to fake Agent',
        description: 'Exercises the ACP agent-managed authentication flow.',
      }, {
        id: 'fake-terminal-login',
        name: 'Sign in from terminal',
        description: 'Exercises client terminal authentication.',
        type: 'terminal',
        args: ['--fake-terminal-login'],
      }],
      agentInfo: { name: qwenProfile ? 'qwen-code' : qoderProfile ? 'qoder-cli'
        : nativeSteeringTransport === 'concurrent-prompt' || agyMediaFixture || goalProfile === 'goal-command'
          ? 'Antigravity ACP Server' : 'Farming fake ACP Agent', version: agyMediaFixture ? '1.5.27' : '1.5.5' },
    };
  }

  async newSession(params) {
    if (path.basename(params.cwd).startsWith("acp-login-required") && !this.authenticated) {
      throw RequestError.authRequired();
    }
    validateRequestedSessionScope(params);
    if (path.basename(params.cwd) === 'acp-archive-create-identity-race') {
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    const environment = farmingSessionEnvironment(params);
    if (process.env.FARMING_E2E_FAKE_EXECUTABLES === '1' && environment.FARMING_AGENT_ID) {
      sessionId = deterministicE2eSessionId(environment.FARMING_AGENT_ID);
    }
    bindSessionEnvironment(sessionId, params);
    loadPermissionFixture(sessionId);
    if (goalProfile === 'goal-command' || qwenProfile || qoderProfile) {
      const advertise = () => client.notify('session/update', { sessionId, update: {
        sessionUpdate: 'available_commands_update', availableCommands: [{
          name: 'goal', description: 'Run until the specified goal is completely finished.',
          ...(qwenProfile ? { _meta: { source: 'builtin-command', isSkill: false } } : {}),
          ...(qoderProfile ? { input: { hint: '<objective> [--turns <number>] | status | clear | pause | resume' } } : {}),
        }],
      } });
      if (goalProfile === 'goal-qwen-hook') setTimeout(() => void advertise(), 80);
      else await advertise();
    }
    return {
      sessionId,
      configOptions: sessionConfigOptions(sessionId),
      ...(sessionPermissionModes.has(sessionId) ? { modes: sessionPermissionModes.get(sessionId) } : {}),
    };
  }

  async loadSession(params) {
    validateRequestedSessionScope(params);
    if (fs.existsSync(path.join(params.cwd, '.fake-acp-active-writer'))) {
      throw RequestError.invalidRequest({ reason: 'thread_active_writer', threadId: params.sessionId });
    }
    sessionId = params.sessionId;
    bindSessionEnvironment(sessionId, params);
    if (process.env.FARMING_TEST_ACP_LOAD_NOTICE === '1') {
      await client.notify('session/update', { sessionId, update: {
        sessionUpdate: 'notice', severity: 'info', title: 'Current advisory after load',
      } });
    }
    const failOnceFile = process.env.FARMING_TEST_ACP_FAIL_LOAD_ONCE_FILE;
    if (failOnceFile && !fs.existsSync(failOnceFile)) {
      fs.writeFileSync(failOnceFile, sessionId);
      throw new Error('Fake transient session/load failure');
    }
    if (permissionHistoryEnabled()) {
      const turns = await readPermissionHistory(sessionId);
      if (turns.length) {
        for (const turn of turns) {
          await client.notify('session/update', { sessionId, update: {
            sessionUpdate: 'user_message_chunk', messageId: turn.userMessageId,
            content: { type: 'text', text: turn.prompt },
          } });
          await client.notify('session/update', { sessionId, update: {
            sessionUpdate: 'agent_message_chunk', messageId: turn.answerMessageId,
            content: { type: 'text', text: turn.reply },
          } });
        }
        return { configOptions: sessionConfigOptions(sessionId) };
      }
    }
    if (sessionId === initialSessionId || hasSessionScenario(sessionId, 'rich-timeline')) {
      const replay = [
        ['user_message_chunk', 'history-rich-user', 'rich timeline'],
        ['agent_message_chunk', 'history-rich-progress', 'I found the display boundary and am checking the typed ACP content.'],
        ['agent_message_chunk', 'history-rich-answer', 'Rich ACP timeline complete.'],
        ['user_message_chunk', 'history-subagent-user', 'subagent preview'],
        ['agent_message_chunk', 'history-subagent-answer', 'Subagent inspection complete.'],
      ] as const;
      for (const [sessionUpdate, messageId, text] of replay) {
        await client.notify('session/update', {
          sessionId,
          update: {
            sessionUpdate,
            messageId,
            content: { type: 'text', text },
          },
        });
      }
      return { configOptions: sessionConfigOptions(sessionId) };
    }
    if (sessionId === 'delayed-history-session') {
      await client.notify('session/update', {
        sessionId,
        update: {
          sessionUpdate: 'user_message_chunk',
          messageId: 'delayed-history-user',
          content: { type: 'text', text: 'delayed historical question' },
        },
      });
      setTimeout(() => {
        void client.notify('session/update', {
          sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            messageId: 'delayed-history-answer',
            content: { type: 'text', text: 'delayed historical answer' },
          },
        });
      }, 120);
      return { configOptions: sessionConfigOptions(sessionId) };
    }
    await client.notify('session/update', {
      sessionId,
      update: {
        sessionUpdate: 'user_message_chunk',
        messageId: 'history-user',
        content: { type: 'text', text: 'historical question' },
      },
    });
    await client.notify('session/update', {
      sessionId,
      update: {
        sessionUpdate: 'agent_message_chunk',
        messageId: 'history-answer',
        content: { type: 'text', text: 'historical answer' },
      },
    });
    loadPermissionFixture(sessionId);
    return {
      configOptions: sessionConfigOptions(sessionId),
      ...(sessionPermissionModes.has(sessionId) ? { modes: sessionPermissionModes.get(sessionId) } : {}),
    };
  }

  async resumeSession(params) {
    validateRequestedSessionScope(params);
    sessionId = params.sessionId;
    bindSessionEnvironment(sessionId, params);
    return { configOptions: sessionConfigOptions(sessionId) };
  }

  async listSessions() {
    const sessions = [{ sessionId, cwd: process.cwd(), title: 'Fake history', updatedAt: '2020-01-01T00:00:00.000Z' }];
    if (sessionId !== 'existing-session') {
      sessions.push({
        sessionId: 'existing-session',
        cwd: process.cwd(),
        title: 'Existing fake history',
        updatedAt: '2020-01-01T00:00:00.000Z',
      });
    }
    return {
      sessions,
    };
  }

  async unstable_forkSession() {
    await client.notify('session/update', {
      sessionId: 'acp-fork-session',
      update: {
        sessionUpdate: 'available_commands_update',
        availableCommands: [],
      },
    });
    return { sessionId: 'acp-fork-session' };
  }

  async deleteSession() {
    return {};
  }

  async closeSession() {
    return {};
  }

  async setSessionMode() {
    return {};
  }

  async setSessionConfigOption(
    params: SetSessionConfigOptionRequest,
  ): Promise<SetSessionConfigOptionResponse> {
    const state = sessionConfigState(params.sessionId);
    if (process.env.FARMING_TEST_ACP_REJECT_CONFIG_ID === params.configId) {
      throw new Error(`Fake provider rejected config option ${params.configId}`);
    }
    if (params.configId === 'mode') {
      const permission = sessionPermissionModes.get(params.sessionId);
      if (!permission?.availableModes.some(mode => mode.id === params.value)) throw new Error('Unsupported mode');
      permission.currentModeId = String(params.value);
      return { configOptions: sessionConfigOptions(params.sessionId) };
    }
    if (params.configId === 'model') {
      if (typeof params.value !== 'string') {
        throw new Error('Model config requires a string value');
      }
      state.model = params.value;
      if (state.model === 'gpt-5.6-luna' && state.effort === 'ultra') state.effort = 'max';
      const refreshedMatch = state.refreshedModelId.match(/^(.+)\[([^\]]+)]$/);
      const refreshed = refreshedMatch?.[1] === params.value;
      if (refreshed && refreshedMatch) state.effort = refreshedMatch[2];
      if (usesModelMatrix()) {
        return { configOptions: sessionConfigOptions(params.sessionId) };
      }
      const configOptions: SessionConfigOption[] = [
          { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: state.model, options: [{ value: state.model, name: state.model }] },
          { id: 'reasoning', name: 'Reasoning', category: 'thought_level', type: 'select', currentValue: state.effort, options: [{ value: state.effort, name: state.effort }] },
      ];
      if (refreshed && !omitFastOption) {
        configOptions.push({
          id: 'fast-mode',
          name: 'Fast',
          type: 'boolean',
          currentValue: false,
        });
      }
      return { configOptions };
    }
    if (params.configId === 'reasoning') {
      if (typeof params.value !== 'string') {
        throw new Error('Reasoning config requires a string value');
      }
      state.effort = params.value;
      if (usesModelMatrix()) {
        return { configOptions: sessionConfigOptions(params.sessionId) };
      }
      const configOptions: SessionConfigOption[] = [
          { id: 'model', name: 'Model', type: 'select', currentValue: state.model, options: [{ value: state.model, name: state.model }] },
          { id: 'reasoning', name: 'Reasoning', type: 'select', currentValue: state.effort, options: [{ value: state.effort, name: state.effort }] },
      ];
      return { configOptions };
    }
    if (params.configId === 'fast-mode') {
      if (state.model === 'gpt-6.3-astra') {
        if (params.value !== 'priority' && params.value !== 'default') throw new Error('Invalid service tier');
        state.fast = params.value === 'priority';
        return { configOptions: sessionConfigOptions(params.sessionId) };
      }
      if (typeof params.value !== 'boolean') {
        throw new Error('Fast config requires a boolean value');
      }
      state.fast = params.value;
      return { configOptions: sessionConfigOptions(params.sessionId) };
    }
    return {
      configOptions: [{
        id: params.configId,
        name: params.configId,
        type: 'boolean',
        currentValue: Boolean(params.value),
      }],
    };
  }

  async extMethod(method, params) {
    if (method === '_session/archive') {
      if (typeof params.sessionId !== 'string' || !params.sessionId) throw new Error('Session archive requires a Session id');
      return { archived: true };
    }
    if (method === '_session/steering' || method === '_codex/session/steer') {
      const steerTurn = activeSteerTurn;
      if (!steerTurn || steerTurn.sessionId !== params.sessionId) {
        const error = Object.assign(new Error('No active Codex turn to steer'), {
          data: { details: 'no active turn to steer' },
        });
        throw error;
      }
      const promptText = params.prompt?.map(block => block.type === 'text' ? block.text : '').join('') || '';
      if (steerTurn.delayAcceptanceMs > 0) {
        await new Promise(resolve => setTimeout(resolve, steerTurn.delayAcceptanceMs));
      }
      if (steerTurn.echoUserMessage !== false) {
        for (const content of params.prompt || []) {
          await client.notify('session/update', {
            sessionId: params.sessionId,
            update: {
              sessionUpdate: 'user_message_chunk',
              messageId: params.clientMessageId,
              content,
              _meta: { codex: { steer: true, turnId: steerTurn.turnId } },
            },
          });
        }
      }
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: `steer-accepted-answer-${steerTurn.received + 1}`,
          content: { type: 'text', text: `Steer accepted: ${promptText}` },
          ...(steerTurn.acceptedAsCommentary ? { _meta: { codex: { phase: 'commentary' } } } : {}),
        },
      });
      steerTurn.received += 1;
      const turnId = steerTurn.turnId;
      if (steerTurn.received >= steerTurn.expected) {
        const turn = steerTurn;
        activeSteerTurn = null;
        turn.release();
      }
      return { turnId };
    }
    if (method !== 'session/set_model') throw new Error(`Unsupported extension method: ${method}`);
    const state = sessionConfigState(params.sessionId);
    state.refreshedModelId = params.modelId;
    const match = state.refreshedModelId.match(/^(.+)\[([^\]]+)]$/);
    if (match) {
      state.model = match[1];
      state.effort = match[2];
    }
    return {};
  }

  async authenticate(methodId: string, requestId: string | number | null) {
    if (methodId === 'chat-gpt-device-code') {
      if (requestId === null) throw RequestError.invalidParams('Device login requires a request id');
      const elicitationId = crypto.randomUUID();
      const answer = await client.request('elicitation/create', {
        mode: 'url', requestId, elicitationId, url: 'https://example.invalid/verify', message: 'Use code TEST-ONLY',
      });
      if (answer.action !== 'accept') throw new Error('Login cancelled');
      await client.notify('elicitation/complete', { elicitationId });
    }
    this.authenticated = true;
    return {};
  }

  async logout() {
    return {};
  }

  async prompt(params: PromptRequest): Promise<PromptResponse> {
    const agyTaskStop = process.env.FARMING_TEST_AGY_TASK_STOP;
    if (agyTaskStop) {
      const detached = agyTaskStop === 'detached';
      const text = params.prompt.filter(block => block.type === 'text').map(block => block.text).join('\n');
      const update = (value: Record<string, unknown>) => client.notify('session/update', { sessionId: params.sessionId, update: value });
      if (text === 'Start identical Antigravity commands') {
        for (const number of [1, 2, 3]) {
          await update({ sessionUpdate: 'tool_call', kind: 'execute', title: 'Run check', toolCallId: `agy-check-${number}`,
            status: 'in_progress', rawInput: { CommandLine: 'make check', WaitMsBeforeAsync: 1, ...(detached ? { IsDaemon: true } : {}) } });
        }
        return { stopReason: 'end_turn' };
      }
      if (text.includes('manage_task')) {
        const targets = [1, 2, 3].filter(number => text.includes(`"${params.sessionId}/task-${number}"`));
        const [number] = targets;
        if (targets.length !== 1 || (number === 3 && !detached) || !text.includes('"kill"') || text.includes('make check')) {
          throw new Error('Stop must request a kill for one exact native task ID');
        }
        fs.appendFileSync(path.join(process.cwd(), '.agy-stop-requests'), `${number}\n`);
        await update({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text } });
        await update({ sessionUpdate: 'tool_call', kind: 'other', title: 'manage_task', toolCallId: `agy-kill-${number}`,
          status: 'in_progress', rawInput: { Action: 'kill', TaskId: `${params.sessionId}/task-${number}` } });
        if (number === 1 || number === 3) {
          await update({ sessionUpdate: 'tool_call_update', toolCallId: `agy-check-${number}`, status: 'failed' });
        }
        if (number !== 3) {
          await update({ sessionUpdate: 'tool_call_update', toolCallId: `agy-kill-${number}`, status: number === 1 || detached ? 'completed' : 'failed' });
        }
        await update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Task stopped.' } });
        await update({ sessionUpdate: 'usage_update', used: 42, size: 1000 });
        return { stopReason: 'end_turn' };
      }
    }
    if (params.prompt.some(block => block.type === 'text' && block.text === 'Verify native background wake')) {
      const update = (value: Record<string, unknown>) => client.notify('session/update', { sessionId: params.sessionId, update: value });
      const task = { sessionId: params.sessionId, turnId: 'wake-1', taskId: 'job-1', kind: 'shell', startedAt: Date.now(), source: 'background_notification' };
      const qwen = process.env.FARMING_TEST_QWEN_BACKGROUND;
      const legacy = qwen === 'metadata';
      const codex = process.env.FARMING_TEST_CODEX_BACKGROUND === '1';
      const nativeTurn = (status: string, sequence: number) => update({ sessionUpdate: 'session_info_update',
        _meta: { farmingTurn: { version: 1, turnId: task.turnId, status, sequence } } });
      if (!qwen) {
        this.stoppableTasks.set(params.sessionId, 'watcher');
        await update({ sessionUpdate: 'tool_call', kind: 'execute', toolCallId: 'native-compile', title: 'Compile', status: 'in_progress', rawInput: { command: 'make verify' } });
        await update({ sessionUpdate: 'async_task_spawned', asyncTaskId: task.taskId, name: 'Compile', taskType: 'shell', canStop: true,
          showInTranscript: false, ...(codex ? { toolCallId: 'native-compile' } : {}) });
        if (!codex) await update({ sessionUpdate: 'async_task_progress', asyncTaskId: task.taskId, toolCallId: 'native-compile' });
        await update({ sessionUpdate: 'async_task_spawned', asyncTaskId: 'watcher', name: 'File watcher', taskType: 'shell', canStop: true });
      }
      const watcher = fs.watch(process.cwd(), async (_event, filename) => {
        if (filename === '.start-native-wake' && fs.existsSync('.start-native-wake')) {
          if (legacy) {
            await update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Build result' },
              _meta: { source: 'background_notification', qwenDiscreteMessage: true, backgroundTask: { taskId: task.taskId, kind: 'shell', status: 'completed' } } });
          } else if (qwen) {
            const accepted = await client.request<{ accepted: boolean }>('_qwencode/start_turn', task);
            if (!accepted.accepted) throw new Error('Background wake rejected');
          } else {
            await update({ sessionUpdate: 'async_task_state_update', asyncTaskId: task.taskId, state: 'completed' });
            if (codex) await nativeTurn('started', 1);
            else await update({ sessionUpdate: 'async_task_spawned', asyncTaskId: task.turnId, name: 'Follow-up', taskType: 'turn' });
          }
        } else if (filename === '.probe-wake-ownership' && qwen && fs.existsSync('.probe-wake-ownership')) {
          if (!legacy) {
            const start = (turnId: string) => client.request<{ accepted: boolean }>('_qwencode/start_turn', { ...task, turnId });
            if (!(await start(task.turnId)).accepted || (await start('second-wake')).accepted) throw new Error('Incorrect wake admission');
          }
          // An extension end from a different wire generation cannot finish this turn.
          await client.notify('_qwencode/end_turn', legacy
            ? { ...task, reason: 'end_turn' }
            : { sessionId: task.sessionId, reason: 'end_turn', source: task.source });
          await client.notify('_qwencode/end_turn', { ...task, turnId: 'stale-wake', reason: 'cancelled' });
          await update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Wake ownership checked.' } });
        } else if (filename === '.end-native-wake' && fs.existsSync('.end-native-wake')) {
          watcher.close();
          await update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Native result delivered.' } });
          if (legacy) await client.notify('_qwencode/end_turn', { sessionId: task.sessionId, source: task.source, reason: 'end_turn' });
          else if (qwen) await client.notify('_qwencode/end_turn', { ...task, reason: 'end_turn' });
          else if (codex) await nativeTurn('completed', 2);
          else await update({ sessionUpdate: 'async_task_state_update', asyncTaskId: task.turnId, state: 'completed' });
        }
      });
      return { stopReason: 'end_turn' };
    }
    if (params.prompt.some(block => block.type === 'text' && block.text === 'Hold silent steer during background wait')) {
      const releaseFile = path.join(process.cwd(), '.release-background-steer');
      await new Promise<void>(resolve => {
        const poll = setInterval(() => {
          if (fs.existsSync(releaseFile)) { clearInterval(poll); resolve(); }
        }, 10);
        poll.unref();
      });
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Handled silent steer during background wait.' },
      } });
      return { stopReason: 'end_turn' };
    }
    if (params.prompt.some(block => block.type === 'text' && block.text === 'Keep the existing build running')) {
      await client.notify('session/update', { sessionId: params.sessionId, update: { sessionUpdate: 'user_message_chunk', content: params.prompt[0] } });
      return { stopReason: 'end_turn' };
    }
    if (params.prompt.some(block => block.type === 'text' && block.text === 'Finish the previous daemon during this turn')) {
      for (const status of ['completed', 'in_progress']) {
        await client.notify('session/update', { sessionId: params.sessionId, update: {
          sessionUpdate: 'tool_call_update', toolCallId: 'dev-server', status,
        } });
      }
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Second request complete.' },
      } });
      return { stopReason: 'end_turn' };
    }
    if (params.prompt.some(block => block.type === 'text' && block.text === 'Run checkout watchers')) {
      for (const name of ['compiler', 'formatter']) {
        const terminal = await client.createTerminal({ sessionId: params.sessionId, command: process.execPath,
          args: ['-e', 'setInterval(() => {}, 60000)'], cwd: process.cwd() });
        await client.notify('session/update', { sessionId: params.sessionId, update: {
          sessionUpdate: 'tool_call', toolCallId: name, kind: 'execute', title: name, status: 'in_progress',
          content: [{ type: 'terminal', terminalId: terminal.id }],
        } });
        void terminal.waitForExit().then(async () => {
          await client.notify('session/update', { sessionId: params.sessionId, update: {
            sessionUpdate: 'tool_call_update', toolCallId: name, status: 'failed',
          } });
          await terminal.release();
        }).catch(() => {});
      }
      return { stopReason: 'end_turn' };
    }
    if (params.prompt.some(block => block.type === 'text' && block.text === 'Verify background command lifecycle')) {
      const update = (value: Record<string, unknown>) => client.notify('session/update', { sessionId: params.sessionId, update: value });
      await update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Build and tests started.' } });
      for (const name of ['build', 'tests', 'dev-server']) {
        await update({ sessionUpdate: 'tool_call', kind: 'execute', title: name, toolCallId: name, status: 'in_progress',
          rawInput: { command: name, background: name === 'dev-server', IsDaemon: name === 'dev-server' } });
      }
      const holdReply = fs.existsSync('.hold-background-reply');
      let commandsEnded = false;
      const watcher = fs.watch(process.cwd(), async (_event, filename) => {
        if (filename === '.finish-background-checks' && !commandsEnded && fs.existsSync('.finish-background-checks')) {
          commandsEnded = true;
          for (const toolCallId of ['build', 'tests']) {
            await update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'completed' });
          }
          if (holdReply) return;
        } else if (filename !== '.hold-background-reply' || !commandsEnded || fs.existsSync('.hold-background-reply')) return;
        watcher.close();
        await update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Build and tests passed.' } });
        await update({ sessionUpdate: 'usage_update', used: 42, size: 1000 });
      });
      cancelledSessions.set(params.sessionId, () => {
        watcher.close();
        const stopped = process.env.FARMING_TEST_DETACHED_SURVIVES_CANCEL === '1' ? ['build', 'tests'] : ['build', 'tests', 'dev-server'];
        for (const toolCallId of stopped) void update({ sessionUpdate: 'tool_call_update', toolCallId, status: 'failed' });
        cancelledSessions.delete(params.sessionId);
      });
      return { stopReason: 'end_turn' };
    }
    if (params.prompt.some(block => block.type === 'text' && block.text === 'Verify scheduled wake lifecycle')) {
      const update = (value: Record<string, unknown>) => client.notify('session/update', { sessionId: params.sessionId, update: value });
      await update({
        sessionUpdate: 'tool_call',
        kind: 'other',
        title: 'schedule',
        toolCallId: 'sched-wake-1',
        status: 'in_progress',
        rawInput: { DurationSeconds: 180, Prompt: 'Check pipeline batch 3', TimerCondition: 'never' },
      });
      await update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Scheduled next pipeline check in 3 minutes.' } });
      let wakeFired = false;
      let wakeFinished = false;
      const watcher = fs.watch(process.cwd(), async (_event, filename) => {
        if (filename === '.fire-scheduled-wake' && !wakeFired && fs.existsSync('.fire-scheduled-wake')) {
          wakeFired = true;
          await update({ sessionUpdate: 'tool_call_update', toolCallId: 'sched-wake-1', status: 'completed' });
          await update({
            sessionUpdate: 'tool_call',
            kind: 'execute',
            title: 'Check pipeline batch 3',
            toolCallId: 'wake-check-1',
            status: 'in_progress',
            rawInput: { CommandLine: 'check-pipeline --batch 3' },
          });
        } else if (filename === '.finish-scheduled-wake' && wakeFired && !wakeFinished && fs.existsSync('.finish-scheduled-wake')) {
          wakeFinished = true;
          watcher.close();
          cancelledSessions.delete(params.sessionId);
          await update({ sessionUpdate: 'tool_call_update', toolCallId: 'wake-check-1', status: 'completed' });
          await update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Batch 3 completed cleanly.' } });
          await update({ sessionUpdate: 'usage_update', used: 64, size: 1000 });
        }
      });
      cancelledSessions.set(params.sessionId, () => {
        watcher.close();
        if (!wakeFired) void update({ sessionUpdate: 'tool_call_update', toolCallId: 'sched-wake-1', status: 'failed' });
        if (wakeFired && !wakeFinished) void update({ sessionUpdate: 'tool_call_update', toolCallId: 'wake-check-1', status: 'failed' });
        cancelledSessions.delete(params.sessionId);
      });
      return { stopReason: 'end_turn' };
    }
    if (params.prompt.length === 1 && params.prompt[0].type === 'text'
      && params.prompt[0].text === 'Inspect delayed prompt echo') {
      const update = (value: Record<string, unknown>) => client.notify('session/update', { sessionId: params.sessionId, update: value });
      await update({ sessionUpdate: 'tool_call', toolCallId: `scheduled-${crypto.randomUUID()}`, title: 'Scheduled work', status: 'completed' });
      await update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Checking the pending scheduled work.' } });
      await update({ sessionUpdate: 'user_message_chunk', content: params.prompt[0] });
      await update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Delayed prompt echo verified.' } });
      return { stopReason: 'end_turn' };
    }
    if (nativeSteeringTransport) {
      const text = params.prompt.filter(block => block.type === 'text').map(block => block.text).join('\n');
      const previous = nativeSteerTurns.get(params.sessionId);
      if (previous && nativeSteeringTransport === 'pull') throw new Error('Concurrent prompt interrupts Qwen; use the drain extension');
      if (previous && text === 'reject native steer') throw RequestError.invalidParams(undefined, 'Native steer rejected before handover');
      if (previous && text === 'fail native steer before handover') {
        nativeSteerTurns.delete(params.sessionId);
        cancelledSessions.delete(params.sessionId);
        setTimeout(() => previous.resolve({ stopReason: 'end_turn' }), 10);
        throw RequestError.internalError(undefined, 'Native steer failed before handover');
      }
      if (previous && text === 'fail native handover without echo') {
        nativeSteerTurns.delete(params.sessionId);
        cancelledSessions.delete(params.sessionId);
        previous.resolve({ stopReason: 'end_turn' });
        throw RequestError.internalError(undefined, 'Native handover failed before echo');
      }
      if (previous && text === 'cancel native steer after original ended') {
        nativeSteerTurns.delete(params.sessionId);
        cancelledSessions.delete(params.sessionId);
        setTimeout(() => previous.resolve({ stopReason: 'end_turn' }), 10);
        return { stopReason: 'cancelled' };
      }
      if (previous && text === 'hold native steer without echo') {
        return new Promise(done => {
          const cancelOriginal = cancelledSessions.get(params.sessionId);
          cancelledSessions.set(params.sessionId, () => {
            cancelOriginal?.();
            done({ stopReason: 'cancelled' });
          });
        });
      }
      let resolve!: (response: PromptResponse) => void;
      const completion = new Promise<PromptResponse>(done => { resolve = done; });
      const turn = { resolve, timer: undefined as ReturnType<typeof setTimeout> | undefined };
      const delayHandover = Boolean(previous && text === 'delay native steer echo');
      if (delayHandover) {
        fs.appendFileSync(path.join(process.cwd(), 'delayed-steer-received'), 'received\n');
        const cancelOriginal = cancelledSessions.get(params.sessionId);
        let cancelledWhileWaiting = false;
        cancelledSessions.set(params.sessionId, () => {
          cancelledWhileWaiting = true;
          cancelOriginal?.();
          resolve({ stopReason: 'cancelled' });
        });
        while (!fs.existsSync(path.join(process.cwd(), 'release-steer-echo')) && !cancelledWhileWaiting) {
          await new Promise(done => setTimeout(done, 5));
        }
        if (cancelledWhileWaiting) return completion;
      }
      if (previous) previous.resolve({ stopReason: 'end_turn' });
      nativeSteerTurns.set(params.sessionId, turn);
      const stop = (stopReason: PromptResponse['stopReason']) => {
        if (turn.timer) clearTimeout(turn.timer);
        nativeSteerTurns.delete(params.sessionId);
        cancelledSessions.delete(params.sessionId);
        turn.resolve({ stopReason });
      };
      cancelledSessions.set(params.sessionId, () => stop('cancelled'));
      if (previous && text.startsWith('delayed echo chain ')) {
        const delayedContent = params.prompt.slice();
        void (async () => {
          const gate = path.join(process.cwd(), 'release-chain-echo');
          const deadline = Date.now() + 5000;
          while (!fs.existsSync(gate) && Date.now() < deadline) {
            await new Promise(done => setTimeout(done, 5));
          }
          if (!fs.existsSync(gate)) return;
          if (text === 'delayed echo chain 2') {
            await new Promise(done => setTimeout(done, 25));
          }
          for (const content of delayedContent) {
            await client.notify('session/update', { sessionId: params.sessionId, update: { sessionUpdate: 'user_message_chunk', content } });
          }
          if (text === 'delayed echo chain 2') {
            await client.notify('session/update', { sessionId: params.sessionId, update: {
              sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Delayed chain complete.' },
            } });
            stop('end_turn');
          }
        })();
        return completion;
      }
      const suppressEcho = previous && (text.startsWith('silent native steer') || text === 'finish silent native turn');
      if (!suppressEcho) {
        for (const content of params.prompt) {
          if (text.startsWith('sparse native echo') && content.type !== 'text') continue;
          await client.notify('session/update', { sessionId: params.sessionId, update: { sessionUpdate: 'user_message_chunk', content } });
          if (content.type === 'text' && content.text === 'pause after first echo') {
            const gate = path.join(process.cwd(), 'continue-echo');
            const deadline = Date.now() + 5000;
            while (!fs.existsSync(gate)) {
              if (Date.now() >= deadline) throw new Error('Native echo fixture gate did not open');
              await new Promise(done => setTimeout(done, 5));
            }
          }
        }
      }
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: previous ? `Native steer accepted: ${text}` : 'Native turn running.' },
      } });
      if (text === 'finish native turn' || text === 'finish silent native turn') stop('end_turn');
      if (nativeSteeringTransport === 'pull') {
        if (process.env.FARMING_TEST_NATIVE_STEERING_DRAIN_ONCE) {
          const verifyRejected = async (method: string, params: Record<string, unknown>, code: number) => {
            try { await client.request(method, params); }
            catch (error) { if (error instanceof RequestError && error.code === code) return; throw error; }
            throw new Error(`Unexpected success for ${method}`);
          };
          await verifyRejected('craft/unknown', {}, -32601);
          await verifyRejected('craft/drainMidTurnQueue', { sessionId: 'another-session' }, -32602);
        }
        const drain = async () => {
          if (nativeSteerTurns.get(params.sessionId) !== turn) return;
          const response = await client.request<{ items: Array<{ displayText: string }> }>('craft/drainMidTurnQueue', { sessionId: params.sessionId });
          for (const item of response.items) {
            await client.notify('session/update', { sessionId: params.sessionId, update: {
              sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `Native steer accepted: ${item.displayText}` },
            } });
            if (item.displayText === 'finish native turn') stop('end_turn');
          }
          if (nativeSteerTurns.get(params.sessionId) === turn && !process.env.FARMING_TEST_NATIVE_STEERING_DRAIN_ONCE) {
            turn.timer = setTimeout(() => { void drain(); }, 25);
          }
        };
        await drain();
      }
      return completion;
    }
    const promptText = params.prompt?.map(block => block.type === 'text' ? block.text : '').join('') || '';
    if (promptText === '检查项目配置，看看有没有遗漏。') {
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'notice', severity: 'warning', title: '暂时无法连接文档服务',
        description: '本次检查将仅使用项目文件，不包含在线文档。',
      } });
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '已检查项目配置，发现示例环境文件中缺少日志级别设置。可以补上 LOG_LEVEL=info，方便本地排查问题。' },
      } });
      return { stopReason: 'end_turn' };
    }
    if (promptText === 'Inspect session notices') {
      for (const severity of ['info', 'warning', 'error', '_custom']) {
        await client.notify('session/update', { sessionId: params.sessionId, update: {
          sessionUpdate: 'notice', severity, title: `Session advisory: ${severity}`,
          description: '**Plain text**, not Markdown.\n<em>Work continues.</em>',
          _meta: { source: 'test' },
        } });
      }
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Work completed with advisories.' },
      } });
      return { stopReason: 'end_turn' };
    }
    if (promptText === 'Inspect repeated native replies') {
      // Recorded native shape: answer, background-completion thought, answer.
      // No message IDs or snapshot metadata authorize deleting either reply.
      for (const [sessionUpdate, text] of [
        ['agent_thought_chunk', 'Native verification complete.'],
        ['agent_message_chunk', 'Native verification complete.'],
        ['agent_thought_chunk', 'The background command finished.'],
        ['agent_message_chunk', 'Native verification complete.'],
      ]) await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate, content: { type: 'text', text },
      } });
      return { stopReason: 'end_turn' };
    }
    if (promptText === 'native status integration') {
      const update = (value: Record<string, unknown>) => client.notify('session/update', { sessionId: params.sessionId, update: value });
      await update({ sessionUpdate: 'session_info_update', _meta: { 'opencode/retry': { attempt: 1, error: { message: 'Rate limit exceeded' } } } });
      await update({ sessionUpdate: 'tool_call', toolCallId: 'native-command', title: 'Native command output', kind: 'execute', status: 'in_progress',
        content: [{ type: 'terminal', terminalId: 'native-terminal' }], _meta: { terminal_info: { terminal_id: 'native-terminal' } } });
      await update({ sessionUpdate: 'tool_call_update', toolCallId: 'native-command', _meta: { terminal_output: { terminal_id: 'native-terminal', data: 'first line\n' } } });
      await update({ sessionUpdate: 'tool_call_update', toolCallId: 'native-command', _meta: { terminal_output_delta: { terminal_id: 'native-terminal', data: 'second line\n' } } });
      await update({ sessionUpdate: 'compaction_summary_chunk', compactionId: 'native-compact', content: { type: 'text', text: 'Preserved context' } });
      await update({ sessionUpdate: 'compaction_update', compactionId: 'native-compact', status: 'completed' });
      await update({ sessionUpdate: 'session_info_update', _meta: { 'opencode/retry': null } });
      await update({ sessionUpdate: 'tool_call_update', toolCallId: 'native-command', status: 'completed', _meta: { terminal_exit: { terminal_id: 'native-terminal', exit_code: 0 } } });
      await update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Native status integration complete.' } });
      return { stopReason: 'end_turn' };
    }
    const imageCount = params.prompt?.filter(block => block.type === 'image').length || 0;
    if (promptText === '/goal Verify native command echo') {
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'user_message_chunk', content: { type: 'text', text: promptText.slice(5) },
      } });
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Native goal accepted once.' },
      } });
      return { stopReason: 'end_turn' };
    }
    if (promptText === 'inspect attachment echo') {
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Inspecting attachments.' },
      } });
      const content = params.prompt.map(block => block.type === 'image'
        ? { type: block.type, data: block.data, mimeType: block.mimeType } : block);
      const messageId = crypto.randomUUID();
      for (let replay = 0; replay < 2; replay += 1) await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'session_message', messageId, content, _meta: { farming: { messageRole: 'user' } },
      } });
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Attachment inspection complete.' },
      } });
      return { stopReason: 'end_turn' };
    }
    const reportTaskProgress = promptText === 'farming delegate sample with progress';
    if (reportTaskProgress || promptText === 'farming delegate sample' || promptText === 'farming delegate icons'
      || promptText.startsWith('Farming reports completed or blocked child work.')
      || promptText.startsWith('Farming observed no new reply or tool progress')) {
      const environment = { ...process.env, ...sessionEnvironments.get(params.sessionId) };
      const cli = (...args: string[]) => runFarmingCli(environment, ...args);
      let response: string;
      if (reportTaskProgress || promptText === 'farming delegate sample') {
        await Promise.all(['Typography', 'Motion'].map(title => cli('spawn', '--id', 'test-' + title, '--title', title,
          '--task', 'farming peer integration: ' + title + ' peer-delay=3000', '--json')));
        if (reportTaskProgress) await cli('progress', '45', '等待动效样片');
        response = 'I split the typography and motion tests between two workers.';
      } else if (promptText === 'farming delegate icons') {
        await Promise.all([
          cli('spawn', '--id', 'icon-provider', '--title', 'Provider Audit', '--icon', 'provider',
            '--task', 'farming peer integration: Provider Audit peer-delay=3000', '--json'),
          cli('spawn', '--id', 'icon-emoji', '--title', 'Emoji Review', '--icon', '👩🏽‍💻',
            '--task', 'farming peer integration: Emoji Review report-progress peer-delay=3000', '--json'),
          cli('spawn', '--id', 'icon-auto', '--title', 'Default Slot', '--icon', 'auto',
            '--task', 'farming peer integration: Default Slot peer-delay=3000', '--json'),
        ]);
        response = 'Spawned provider, emoji, and default delegated workers.';
      } else if (promptText.startsWith('Farming observed')) {
        const work = JSON.parse(await cli('children', '--json'));
        const quiet = work.children.filter((job: { status: string; quietForMs: number; agentId: string }) =>
          job.status === 'running' && job.quietForMs >= 600_000 && promptText.includes(job.agentId));
        response = 'Checked quiet workers: ' + quiet.length;
      } else {
        const work = JSON.parse(await cli('children', '--json'));
        for (const job of work.children) {
          if (job.status === 'review' && job.result?.includes(job.title)) {
            await cli('children', 'accept', job.agentId, '--revision', String(job.revision), '--through', String(job.through));
          }
        }
        const latest = JSON.parse(await cli('children', '--json'));
        response = latest.children.every((child: {status: string}) => child.status === 'accepted')
          ? 'Both studies passed review.' : 'The other study is still in progress.';
      }
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: response },
      } });
      return { stopReason: 'end_turn' };
    }
    const peerTarget = /^farming peer send ([A-Za-z0-9._:-]{1,160})$/.exec(promptText);
    if (peerTarget) {
      const environment = { ...process.env, ...sessionEnvironments.get(params.sessionId) };
      const output = await runFarmingCli(environment, 'message', 'send', peerTarget[1], '--id', crypto.randomUUID(), '--',
        'Please review the input validation and return your conclusion.');
      const task = JSON.parse(output);
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `Sent the review request. Task: ${String(task.id)}` },
      } });
      return { stopReason: 'end_turn' };
    }
    if (promptText.endsWith('Please review the input validation and return your conclusion.')) {
      const messageId = `peer-appearance-${++peerIntegrationSequence}`;
      for (const content of params.prompt || []) await client.notify('session/update', { sessionId: params.sessionId,
        update: { sessionUpdate: 'user_message_chunk', messageId, content } });
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'The input validation is consistent with the API contract. Required fields and invalid values are handled explicitly.' },
      } });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('farming peer integration')) {
      const sequence = ++peerIntegrationSequence;
      const request = params.prompt?.filter(block => block.type === 'text').at(-1);
      const envelope = params.prompt?.find(block => block.type === 'text');
      const environment = sessionEnvironments.get(params.sessionId) || process.env;
      for (const content of params.prompt || []) await client.notify('session/update', { sessionId: params.sessionId,
        update: { sessionUpdate: 'user_message_chunk', messageId: `peer-integration-input-${sequence}`, content } });
      if (promptText.includes('peer-cancel')) {
        await new Promise<void>(resolve => cancelledSessions.set(params.sessionId, resolve));
        cancelledSessions.delete(params.sessionId);
        return { stopReason: 'cancelled' };
      }
      if (promptText.includes('peer-failure')) return { stopReason: 'max_tokens' };
      if (promptText.includes('report-progress')) {
        await runFarmingCli({ ...process.env, ...environment }, 'parent', 'report', '--', 'Progress from emoji worker');
      }
      if (promptText.includes('peer-delay=3000')) {
        const hold = path.join(environment.FARMING_PROJECT_WORKSPACE || process.cwd(), '.fake-hold-delegation');
        if (!fs.existsSync(hold)) await new Promise(resolve => setTimeout(resolve, 3000));
        const deadline = Date.now() + 30000;
        while (fs.existsSync(hold) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
      }
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', messageId: `peer-integration-reply-${sequence}`,
        content: { type: 'text', text: JSON.stringify({
          request: request?.type === 'text' ? request.text : '',
          envelope: envelope?.type === 'text' ? envelope.text : '',
          agentId: environment.FARMING_AGENT_ID,
          hasCommunicationToken: Boolean(environment.FARMING_COMMUNICATION_TOKEN),
          result: 'Full result '.repeat(100),
        }) },
      } });
      return { stopReason: 'end_turn' };
    }

    if (promptText.startsWith('Read the source conversation identified below')) {
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: '这是界面演示响应：交接提示已送达。新 Agent 应先阅读原会话，说明理解，再等待你的指示。' },
      } });
      return { stopReason: 'end_turn' };
    }
    if (promptText === 'receiver input without sender') {
      for (const messageId of ['received-one', 'received-one', 'received-two']) {
        await client.notify('session/update', { sessionId: params.sessionId, update: {
          sessionUpdate: 'session_message', messageId,
          content: [{ type: 'text', text: 'Coordination received while working.' }],
          _meta: { farming: { messageRole: 'user' } },
        } });
      }
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'I received the coordination and continued.' },
      } });
      return { stopReason: 'end_turn' };
    }
    if (promptText === 'peer incoming appearance') {
      const source = { version: 1, direction: 'incoming', senderAddress: 'peer-storage', senderName: 'Cleanroom HDFS TPCDS 单机验收与多机接线', timestamp: '2026-01-01T10:30:00Z' };
      for (const update of [
        { sessionUpdate: 'session_message', messageId: 'peer-receive-1', content: [{ type: 'text', text: '我负责 HDFS 生命周期和存储适配。共享传输配置保持不变。' }], _meta: { peerMessage: source } },
        { sessionUpdate: 'session_message', messageId: 'peer-receive-1', content: [{ type: 'text', text: '我负责 HDFS 生命周期和存储适配。共享传输配置保持不变。' }], _meta: { peerMessage: { ...source, senderName: '已改名的新任务' } } },
        { sessionUpdate: 'session_message', messageId: 'peer-receive-1b', content: [{ type: 'text', text: '补充：两台机器共用同一份存储配置。\n\n**说明**见 [setup.md](./docs/setup.md) 与 [setup.sh](./docs/setup.sh)。' }], _meta: { peerMessage: { ...source, timestamp: '2026-01-01T10:31:00Z' } } },
        { sessionUpdate: 'agent_message_chunk', messageId: 'peer-reply', content: { type: 'text', text: '收到，我继续负责 Worker 和控制面。' } },
        { sessionUpdate: 'session_message', messageId: 'peer-receive-1c', content: [{ type: 'text', text: '验收结果会单独同步给你。' }], _meta: { peerMessage: { ...source, timestamp: '2026-01-01T10:33:00Z' } } },
        { sessionUpdate: 'session_message', messageId: 'peer-receive-2', content: [{ type: 'text', text: '' }], _meta: { peerMessage: { ...source, senderName: 'Cleanroom 多机 Worker 与构建窗口协调', senderAddress: 'peer-worker', timestamp: '2026-01-01T10:34:00Z', bodyUnavailable: 'encrypted' } } },
      ] satisfies SessionUpdate[]) await client.notify('session/update', { sessionId: params.sessionId, update });
      return { stopReason: 'end_turn' };
    }
    if (promptText === 'config recovery probe') {
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: `Using model ${sessionConfigState(params.sessionId).model}` },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('prompt suggestion')) {
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'prompt-suggestion-answer',
          content: { type: 'text', text: 'Prompt suggestion answer complete.' },
        },
      });
      await client.notify('qwen/notify/session/prompt-suggestion', {
        v: 1,
        sessionId: params.sessionId,
        suggestion: 'Run the focused regression tests',
        promptId: `${params.sessionId}########1`,
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('host sigkill no replay')) {
      const marker = sessionScenarioMarker(params.sessionId, 'host-sigkill-prompt-count');
      if (marker) {
        const previous = fs.existsSync(marker)
          ? Number.parseInt(fs.readFileSync(marker, 'utf8').trim(), 10) || 0
          : 0;
        fs.mkdirSync(path.dirname(marker), { recursive: true });
        fs.writeFileSync(marker, String(previous + 1), { mode: 0o600 });
      }
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'host-sigkill-active-turn',
          content: { type: 'text', text: 'Host SIGKILL active Turn started.' },
        },
      });
      await new Promise(resolve => setTimeout(resolve, 30_000));
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('inline visualization')) {
      const codexHome = String(process.env.CODEX_HOME || '').trim();
      if (!codexHome) throw new Error('Fake inline visualization requires CODEX_HOME');
      const directory = promptText.includes('workspace inline visualization')
        ? path.join(process.cwd(), '.tmp', 'mobile-composer-design')
        : codexVisualizationDirectory(codexHome, params.sessionId);
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(path.join(directory, 'local.css'), '.local-proof{border-bottom:3px solid var(--viz-series-1)}');
      fs.writeFileSync(path.join(directory, 'data.json'), JSON.stringify({ label: 'Local JSON loaded' }));
      fs.writeFileSync(path.join(directory, 'helper.js'), 'export const suffix = "module loaded";');
      fs.writeFileSync(path.join(directory, 'chart.js'), 'import {suffix} from "./helper.js"; const response = await fetch("./data.json"); const data = await response.json(); document.getElementById("local-proof").textContent=data.label+" / "+suffix;');
      fs.writeFileSync(path.join(directory, 'farming-inline.html'), [
        '<link rel="stylesheet" href="local.css"><div id="viz-test">',
        '<h2>Farming visualization ready</h2><p id="view-status">Job count view active</p>',
        '<p id="local-proof" class="local-proof"></p><button class="btn" id="view-toggle" type="button" aria-pressed="false">Show CU view</button>',
        '<div id="chart-area" style="height:480px;background:var(--viz-series-1);margin-top:12px"></div>',
        '<button class="btn" id="resize">Resize chart</button><i data-lucide="chart-column"></i>',
        '</div><script>document.body.dataset.visualizationReady="true";document.body.dataset.view="jobs";document.getElementById("view-toggle").addEventListener("click",event=>{document.body.dataset.view="cu";document.getElementById("view-status").textContent="CU consumption view active";event.currentTarget.setAttribute("aria-pressed","true")}); document.getElementById("resize").onclick=()=>{const area=document.getElementById("chart-area");area.style.height=area.style.height==="480px"?"700px":"480px"};</script>',
        '<script type="module" src="chart.js"></script>',
      ].join(''));
      if (promptText.includes('complete document')) {
        const entry = path.join(directory, 'farming-inline.html');
        const fragment = fs.readFileSync(entry, 'utf8');
        fs.writeFileSync(entry, '<!doctype html><html><head><style>body{margin:0;font:17px Georgia,serif;color:#345678}h2{font-size:22px}</style></head><body>' + fragment + '</body></html>');
      }
      const visualizationReference = `visualize${JSON.stringify({
        path: path.join(directory, 'farming-inline.html'),
        ...(promptText.includes('wide') ? { mode: 'wide' } : {}),
      })}`;
      const referenceSplit = visualizationReference.indexOf('inline.html');
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'inline-visualization-answer',
          content: {
            type: 'text',
            text: `Inline visualization result\n\n${visualizationReference.slice(0, referenceSplit)}`,
          },
          _meta: { codex: { phase: 'final_answer' } },
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'inline-visualization-answer',
          content: { type: 'text', text: visualizationReference.slice(referenceSplit) },
          _meta: { codex: { phase: 'final_answer' } },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('disconnect adapter once')) {
      if (!hasSessionScenario(params.sessionId, 'adapter-disconnect-once')) {
        markSessionScenario(params.sessionId, 'adapter-disconnect-once');
        process.exit(23);
      }
      fs.writeFileSync(path.join(process.cwd(), '.adapter-disconnect-replayed'), '1');
    }
    if (promptText.includes('new explicit request after reconnect')) {
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'adapter-reconnect-answer',
          content: { type: 'text', text: 'ACP reconnect reply' },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (qoderProfile && promptText.startsWith('/goal ')) {
      const project = fs.realpathSync.native(process.cwd()).replace(/[^A-Za-z0-9-]/g, '-');
      const folder = path.join(process.env.QODER_CONFIG_DIR || process.cwd(), 'projects', project, 'goals');
      const file = path.join(folder, params.sessionId + '.json');
      const previous = fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8'));
      const arg = promptText.slice(6);
      let text = 'Command /goal requires interactive UI and is not available in ACP.';
      fs.mkdirSync(folder, { recursive: true });
      if (arg === 'clear') {
        fs.rmSync(file, { force: true });
        text = 'Goal cleared.';
      } else if (arg === 'pause' || arg === 'resume') {
        if (!previous) throw RequestError.invalidParams('Missing Qoder goal');
        fs.writeFileSync(file, JSON.stringify({ ...previous, status: arg === 'pause' ? 'paused' : 'active' }));
        if (arg === 'pause') text = 'Goal paused: ' + previous.objective;
      } else {
        const objective = arg.replace(/ --turns \d+$/, '');
        fs.writeFileSync(file, JSON.stringify({ id: 'goal-' + Date.now(), objective, status: 'active',
          turnsUsed: 0, maxTurns: Number(arg.match(/ --turns (\d+)$/)?.[1] || 100), createdAt: Date.now() }));
        if (objective === 'Run within the Qoder command') {
          await new Promise<void>(resolve => {
            const timeout = setTimeout(resolve, 5000);
            cancelledSessions.set(params.sessionId, () => { clearTimeout(timeout); resolve(); });
          });
          cancelledSessions.delete(params.sessionId);
          return { stopReason: 'cancelled' };
        }
      }
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text },
      } });
      return { stopReason: 'end_turn' };
    }
    if (goalProfile === 'goal-qwen-hook' && promptText.startsWith('/goal ')) {
      const condition = promptText.slice(6);
      objectives.set(params.sessionId, condition);
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '' },
        _meta: { goalStatus: { kind: 'set', condition, setAt: Date.now() } },
      } });
      if (condition === 'Hold legacy goal') {
        await new Promise<void>(resolve => cancelledSessions.set(params.sessionId, resolve));
        cancelledSessions.delete(params.sessionId);
        throw RequestError.internalError({ details: 'Request was aborted.' });
      }
      return { stopReason: 'end_turn' };
    }
    if (/^(Work toward this goal|Continue with this updated working goal) and report clearly/.test(promptText)
      || promptText.startsWith('Goal mode: Treat the following as the working goal')
      || (qoderProfile && promptText.startsWith('Work toward the active session goal'))
      || (goalProfile === 'goal-command' && promptText.startsWith('/goal '))) {
      if (promptText.includes('Hold this goal')) {
        await new Promise<void>(resolve => {
          activeSteerTurn = { sessionId: params.sessionId, turnId: 'goal-turn', expected: Infinity, delayAcceptanceMs: 0,
            received: 0, release: resolve, echoUserMessage: true, acceptedAsCommentary: false };
          cancelledSessions.set(params.sessionId, resolve);
        });
        activeSteerTurn = null;
        cancelledSessions.delete(params.sessionId);
        return { stopReason: 'cancelled' };
      }
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Goal attempt finished.' },
      } });
      return { stopReason: 'end_turn' };
    }
    if (promptText === 'goal cancellation fixture') {
      let release: () => void = () => {};
      const cancellation = new Promise<void>(resolve => { release = resolve; });
      cancelledSessions.set(params.sessionId, release);
      const deadline = setTimeout(release, 60_000);
      try {
        await client.notify('session/update', { sessionId: params.sessionId, update: {
          sessionUpdate: 'session_info_update', _meta: { goal: {
            objective: 'Verify service recovery and stability', status: 'active', tokenBudget: 5000, tokensUsed: 120,
          } },
        } });
        await client.notify('session/update', { sessionId: params.sessionId, update: {
          sessionUpdate: 'plan', entries: [{ content: 'Check service recovery', status: 'in_progress', priority: 'medium' }],
        } });
        await client.notify('session/update', { sessionId: params.sessionId, update: {
          sessionUpdate: 'tool_call', toolCallId: 'goal-running-command', title: 'Check service recovery', kind: 'execute', status: 'in_progress',
        } });
        await cancellation;
        return { stopReason: 'cancelled' };
      } finally {
        clearTimeout(deadline);
        cancelledSessions.delete(params.sessionId);
      }
    }
    if (promptText.startsWith('goal status fixture ')) {
      const [, , , status, createdAt = '1'] = promptText.split(' ');
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'session_info_update', _meta: { goal: {
          objective: 'Verify service recovery and stability', status, createdAt: Number(createdAt),
          tokenBudget: 5000, tokensUsed: 420, timeUsedSeconds: 12,
        } },
      } });
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `Goal status is ${status}.` },
      } });
      return { stopReason: 'end_turn' };
    }
    if (promptText === 'clear goal fixture') {
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'session_info_update', _meta: { goal: null },
      } });
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Follow-up received; goal cleared.' },
      } });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('clean exit during turn')) process.exit(0);
    if (promptText.includes('cancel then provider error')) {
      await new Promise<void>(resolve => cancelledSessions.set(params.sessionId, resolve));
      cancelledSessions.delete(params.sessionId);
      throw new Error('Provider request aborted after user cancellation');
    }
    if (promptText.includes('mobile interrupt')) {
      let releaseCancellation: () => void = () => {};
      const cancellation = new Promise<void>(resolve => {
        releaseCancellation = resolve;
      });
      cancelledSessions.set(params.sessionId, releaseCancellation);
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'mobile-interrupt-waiting',
          content: { type: 'text', text: 'Mobile interrupt waiting.' },
        },
      });
      await cancellation;
      cancelledSessions.delete(params.sessionId);
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'mobile-interrupt-stopped',
          content: { type: 'text', text: 'Mobile interrupt stopped.' },
        },
      });
      return { stopReason: 'cancelled' };
    }
    if (promptText.startsWith('local image resource ')) {
      const imagePath = promptText.slice('local image resource '.length).split('\n')[0].trim();
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: `local-image-resource-${imagePath}`,
          title: `View Image ${imagePath}`,
          kind: 'read',
          status: 'completed',
          content: [{ type: 'content', content: { type: 'resource_link', name: imagePath, uri: imagePath } }],
          locations: [{ path: imagePath }],
          rawInput: { path: imagePath },
        },
      });
      if (!promptText.includes('hold for steer')) return { stopReason: 'end_turn' };
    }
    if (promptText.includes('hold for steer') || promptText.includes('hold for two steers')) {
      if (promptText.includes('with mobile plan')) {
        await client.notify('session/update', {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: 'plan',
            entries: Array.from({ length: 12 }, (_, index) => ({
              content: `步骤 ${index + 1}：检查手机标题、计划与输入区的布局边界`,
              priority: 'medium',
              status: index === 0 ? 'completed' : index === 1 ? 'in_progress' : 'pending',
            })),
          },
        });
      }
      let releaseSteerTurn;
      const steerTurnReleased = new Promise<void>(resolve => { releaseSteerTurn = resolve; });
      activeSteerTurn = {
        sessionId: params.sessionId,
        turnId: 'fake-active-turn',
        expected: promptText.includes('two steers') ? 2 : 1,
        delayAcceptanceMs: promptText.includes('steers delayed') ? 300 : 0,
        received: 0,
        release: releaseSteerTurn,
        echoUserMessage: !promptText.includes('without user echo'),
        acceptedAsCommentary: promptText.includes('post-steer commentary'),
      };
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_thought_chunk',
          messageId: 'steer-planning-thought',
          content: { type: 'text', text: '**Planning secure session inspection**\n\nChecking the active turn before steering.' },
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'steer-ready',
          content: { type: 'text', text: 'Waiting for steering.' },
        },
      });
      await steerTurnReleased;
      if (promptText.includes('reused thought identity')) {
        await client.notify('session/update', {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: 'agent_thought_chunk',
            messageId: 'steer-planning-thought',
            content: { type: 'text', text: '**Continuing implementation after steering**' },
          },
        });
        await client.notify('session/update', {
          sessionId: params.sessionId,
          update: { sessionUpdate: 'agent_message_chunk', messageId: 'steer-finished', content: { type: 'text', text: 'Implementation continued successfully.' } },
        });
      }
      if (promptText.includes('post-steer commentary')) {
        await new Promise(resolve => setTimeout(resolve, 4_000));
      }
      return { stopReason: 'end_turn' };
    }
    if (promptText === 'progress arrival motion') {
      const gate = path.join(process.cwd(), '.progress-arrival-stage');
      let cancelled = false;
      cancelledSessions.set(params.sessionId, () => { cancelled = true; });
      try {
        for (let stage = 1; stage <= 9; stage += 1) {
          const deadline = Date.now() + 60_000;
          while (!cancelled && Number(await fs.promises.readFile(gate, 'utf8').catch(() => '0')) < stage) {
            if (Date.now() >= deadline) throw new Error('Progress arrival fixture stage timed out');
            await new Promise(resolve => setTimeout(resolve, 40));
          }
          if (cancelled) return { stopReason: 'cancelled' };
          await client.notify('session/update', {
            sessionId: params.sessionId,
            update: {
              sessionUpdate: 'agent_message_chunk',
              messageId: `arrival-${stage === 2 ? 1 : stage}`,
              content: { type: 'text', text: stage === 1
                ? 'Arrival one.\n\n' + Array.from({ length: 16 }, (_, i) => `Review paragraph ${i + 1}: checking the implementation and its behavior.`).join('\n\n')
                : stage === 2 ? '\n\nStreaming extension.' : `Arrival stage ${stage}.` },
              _meta: { codex: { phase: stage === 9 ? 'final_answer' : 'commentary' } },
            },
          });
        }
        return { stopReason: 'end_turn' };
      } finally {
        cancelledSessions.delete(params.sessionId);
      }
    }
    if (promptText === 'streaming table links') {
      const gate = path.join(process.cwd(), '.table-link-stage');
      let cancelled = false;
      cancelledSessions.set(params.sessionId, () => { cancelled = true; });
      const chunks = [
        '| Table | Generate | Load | Validate |\n| --- | ---: | ---: | ---: |\n| store_sales | [438.85 s](https://example.com/one) | 712.35 s | 50.24 s |\n| customer_address | 16.52 s | [34.44 s](https://example.com/logview?query=',
        'x'.repeat(240),
        ') | 9.36 s |',
      ];
      try {
        for (let stage = 0; stage < chunks.length; stage++) {
          if (stage) {
            const deadline = Date.now() + 60_000;
            while (!cancelled && (!fs.existsSync(gate) || Number(fs.readFileSync(gate, 'utf8')) < stage)) {
              if (Date.now() >= deadline) throw new Error('Table link fixture timed out');
              await new Promise(resolve => setTimeout(resolve, 40));
            }
          }
          if (cancelled) return { stopReason: 'cancelled' };
          await client.notify('session/update', { sessionId: params.sessionId, update: {
            sessionUpdate: 'agent_message_chunk', messageId: 'table-links',
            content: { type: 'text', text: chunks[stage]! }, _meta: { codex: { phase: 'final_answer' } },
          } });
          fs.writeFileSync(gate + '.ack', String(stage));
        }
        return { stopReason: 'end_turn' };
      } finally { cancelledSessions.delete(params.sessionId); }
    }
    if (promptText === 'streaming code copy') {
      const gate = path.join(process.cwd(), '.code-copy-finish');
      let cancelled = false;
      cancelledSessions.set(params.sessionId, () => { cancelled = true; });
      const send = async (text: string) => client.notify('session/update', {
        sessionId: params.sessionId,
        update: { sessionUpdate: 'agent_message_chunk', messageId: 'code-copy-stream',
          content: { type: 'text', text }, _meta: { codex: { phase: 'final_answer' } } },
      });
      try {
        await send('```json\n{\n  "ready": false');
        const deadline = Date.now() + 30_000;
        while (!cancelled && !fs.existsSync(gate)) {
          if (Date.now() >= deadline) throw new Error('Code copy fixture stage timed out');
          await new Promise(resolve => setTimeout(resolve, 40));
        }
        if (cancelled) return { stopReason: 'cancelled' };
        await send(',\n  "complete": true\n}\n```');
        return { stopReason: 'end_turn' };
      } finally {
        cancelledSessions.delete(params.sessionId);
      }
    }
    if (promptText === 'streaming rich content') {
      const gate = path.join(process.cwd(), '.rich-content-stage');
      let cancelled = false;
      cancelledSessions.set(params.sessionId, () => { cancelled = true; });
      const send = async (text: string) => client.notify('session/update', {
        sessionId: params.sessionId,
        update: { sessionUpdate: 'agent_message_chunk', messageId: 'rich-content-final',
          content: { type: 'text', text }, _meta: { codex: { phase: 'final_answer' } } },
      });
      const waitForStage = async (stage: number) => {
        const deadline = Date.now() + 90_000;
        while (!cancelled) {
          const value = await fs.promises.readFile(gate, 'utf8').catch(() => '0');
          if (Number(value) >= stage) return;
          if (Date.now() >= deadline) throw new Error('Rich content fixture stage timed out');
          await new Promise(resolve => setTimeout(resolve, 40));
        }
      };
      try {
        await send('## Query execution\n\nThe query and index service cooperate through a shared data pipe.\n\n```mermaid\nflowchart LR\n Q["Query');
        await waitForStage(1);
        if (cancelled) return { stopReason: 'cancelled' };
        await send(' tasks"] --> P["Query pipe"]\n I["Index shards"] --> P\n P --> R["Result processing"]\n R --> O["Output"]\n```\n\n### Estimated work\n\n$$\n\\frac{a');
        await waitForStage(2);
        if (cancelled) return { stopReason: 'cancelled' };
        await send('}{b}\n$$\n\n| Stage | Status |\n| --- | --- |\n| Query | Complete |\n| Index | Complete |\n\n```ts\nconst result = await query();\n```\n\n```mermaid\nthis is not a diagram');
        await waitForStage(3);
        return { stopReason: cancelled ? 'cancelled' : 'end_turn' };
      } finally {
        cancelledSessions.delete(params.sessionId);
      }
    }
    if (promptText.includes('phase-aware mermaid')) {
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'phase-aware-commentary',
          content: { type: 'text', text: 'Checking the final-answer phase.' },
          _meta: { codex: { phase: 'commentary' } },
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'phase-aware-final',
          content: {
            type: 'text',
            text: 'Phase-aware rich answer.\n\n```mermaid\nsequenceDiagram\n    participant G as Git\n    participant R as Repository\n    G->>R: Register .git/worktrees/&lt;id&gt;\n```',
          },
          _meta: { codex: { phase: 'final_answer' } },
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_thought_chunk',
          messageId: 'phase-aware-trailing-thought',
          content: { type: 'text', text: 'Trailing replay thought.' },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('image attachment')) {
      const answerSequence = (imageAttachmentAnswerSequences.get(params.sessionId) || 0) + 1;
      imageAttachmentAnswerSequences.set(params.sessionId, answerSequence);
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: `image-attachment-answer-${answerSequence}`,
          content: { type: 'text', text: `Received ${imageCount} image.` },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.startsWith('markdown image response\n')) {
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'markdown-image-answer',
          content: { type: 'text', text: promptText.slice('markdown image response\n'.length) },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.startsWith('local image link ')) {
      const imagePath = promptText.slice('local image link '.length).trim();
      const answerSequence = (localImageLinkAnswerSequences.get(params.sessionId) || 0) + 1;
      localImageLinkAnswerSequences.set(params.sessionId, answerSequence);
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: `local-image-link-answer-${answerSequence}`,
          content: { type: 'text', text: `Screenshot:\n\n- [screenshot.png](${imagePath})` },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('live collaboration demo')) {
      const activity = async (id, threadId, agentPath, activityKind = 'interacted') => client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: id,
          title: `Interact with subagent ${agentPath}`,
          kind: 'other',
          status: 'completed',
          rawInput: { agentThreadId: threadId, agentPath, activityKind },
          _meta: {
            codex: {
              subagent: { threadId, path: agentPath, activity: activityKind },
            },
          },
        },
      });
      await activity('live-review-started', 'thread-live-review', 'Live reviewer', 'started');
      await activity('live-tests-started', 'thread-live-tests', 'Test runner', 'started');
      await activity('live-docs-started', 'thread-live-docs', 'Documentation', 'started');
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'session_info_update',
          _meta: {
            codex: {
              subagents: {
                version: 1,
                rootThreadId: params.sessionId,
                revision: 1,
                kind: 'snapshot',
                agents: [
                  { threadId: 'thread-live-review', parentThreadId: null, status: 'running' },
                  { threadId: 'thread-live-tests', parentThreadId: null, status: 'running' },
                  { threadId: 'thread-live-docs', parentThreadId: null, status: 'running' },
                ],
              },
            },
          },
        },
      });
      for (let index = 1; index <= 10; index += 1) {
        await new Promise(resolve => setTimeout(resolve, 900));
        await activity(`live-review-updated-${index}`, 'thread-live-review', 'Live reviewer');
        if (index === 3 || index === 7) {
          await activity(`live-tests-updated-${index}`, 'thread-live-tests', 'Test runner');
        }
      }
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'live-review-finished',
          title: 'Wait for Live reviewer',
          kind: 'other',
          status: 'completed',
          rawInput: {
            senderThreadId: params.sessionId,
            receiverThreadIds: ['thread-live-review'],
            agentsStates: {
              'thread-live-review': { status: 'completed', message: 'Live review completed.' },
            },
          },
          _meta: {
            codex: {
              collaboration: {
                tool: 'wait',
                senderThreadId: params.sessionId,
                receiverThreadIds: ['thread-live-review'],
              },
            },
          },
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'session_info_update',
          _meta: {
            codex: {
              subagents: {
                version: 1,
                rootThreadId: params.sessionId,
                revision: 2,
                kind: 'delta',
                agents: [
                  { threadId: 'thread-live-review', parentThreadId: null, status: 'completed' },
                ],
              },
            },
          },
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'live-collaboration-answer',
          content: { type: 'text', text: 'Live collaboration demo complete.' },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('native peer communication')) {
      const peerSessionId = promptText.match(/peer-session=([a-zA-Z0-9_-]+)/)?.[1] || 'session-storage-peer';
      const extended = promptText.includes('extended');
      if (extended) await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'user_message_chunk', messageId: 'peer-unattributed',
        content: { type: 'text', text: '我负责存储适配，你继续处理控制面。来源未由 Provider 提供。' },
        _meta: { codex: { steer: true } },
      } });
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'tool_call', toolCallId: 'peer-discovery', kind: 'execute',
        title: '"$FARMING_CLI_BIN_DIR/farming" list --json', status: 'completed',
        rawInput: { command: '"$FARMING_CLI_BIN_DIR/farming" list --json' },
        content: [{ type: 'content', content: { type: 'text', text: '{"agents":[]}' } }],
      } });
      if (promptText.includes('lookup only')) {
        await client.notify('session/update', { sessionId: params.sessionId, update: {
          sessionUpdate: 'agent_message_chunk', messageId: 'lookup-answer',
          content: { type: 'text', text: 'Agent list query complete.' },
        } });
        return { stopReason: 'end_turn' };
      }
      const streamingFeed = promptText.includes('streaming feed');
      const statuses = streamingFeed ? Array<ToolCallStatus>(10).fill('completed')
        : promptText.includes('single pending') ? ['pending'] as const
        : promptText.includes('single') ? ['completed'] as const
        : extended
        ? ['completed', 'completed', 'failed', 'completed', 'in_progress'] as const
        : ['completed', 'completed', 'failed'] as const;
      for (const [index, status] of statuses.entries()) {
        if (streamingFeed && (index === 1 || index === 9)) {
          const gate = path.join(process.cwd(), `.release-peer-send-${index}`);
          const deadline = Date.now() + 30_000;
          while (!fs.existsSync(gate) && Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 50));
          }
        }
        await client.notify('session/update', { sessionId: params.sessionId, update: {
          sessionUpdate: 'tool_call', toolCallId: `peer-send-${index}`, title: 'sendInput', kind: 'other', status,
          rawInput: { senderThreadId: params.sessionId, receiverThreadIds: [peerSessionId],
            prompt: index === 2 ? 'Failed coordination message.'
              : index === 3 ? `完整验收记录\n\n${'保持共享传输配置不变，核对存储与控制面边界。\n'.repeat(260)}\n\nFULL_MESSAGE_END`
              : index === 4 ? 'Waiting for the send result.'
              : extended ? '保持 **共享传输配置** 不变。\n\n我负责 `storage`，你继续处理控制面。\n\n```sh\nfarming list --json\n```\n\n验收后同步结果。'
              : 'Keep **shared transport** unchanged. I will own `storage`.',
            agentsStates: { [peerSessionId]: { status: 'running' } } },
        } });
      }
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', messageId: 'peer-answer',
        content: { type: 'text', text: 'Peer communication example complete.' },
      } });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('codex collaboration')) {
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'collab-parent-inspect',
          title: 'Inspect parent coordinator',
          kind: 'read',
          status: 'completed',
          rawInput: { scope: 'parent' },
          content: [{ type: 'content', content: { type: 'text', text: 'Parent coordination state is ready.' } }],
        },
      });
      const activity = async (id, threadId, agentPath, activityKind = 'interacted') => client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: id,
          title: `Interact with subagent ${agentPath}`,
          kind: 'other',
          status: 'completed',
          rawInput: { agentThreadId: threadId, agentPath, activityKind },
          _meta: {
            codex: {
              subagent: { threadId, path: agentPath, activity: activityKind },
            },
          },
        },
      });
      await activity('collab-review-updated', 'thread-review-refresh', 'Review refresh');
      await activity('collab-review-interrupted', 'thread-review-refresh', 'Review refresh', 'interrupted');
      await activity('collab-browser-started', 'thread-browser-guards', 'Browser guards', 'started');
      await activity(
        'collab-browser-provider-unknown',
        'thread-browser-guards',
        'Browser guards',
        'provider_future_action',
      );
      for (let index = 1; index <= 18; index += 1) {
        if (index === 2 && promptText.includes('streaming evidence')) {
          const gate = path.join(process.cwd(), '.release-evidence')
          const deadline = Date.now() + 30_000
          while (!fs.existsSync(gate) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50))
        }
        await activity(`collab-browser-updated-${index}`, 'thread-browser-guards', 'Browser guards');
      }
      for (let index = 1; index <= 2; index += 1) {
        await client.notify('session/update', {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: `collab-browser-failed-${index}`,
            title: 'Wait for Browser guards',
            kind: 'other',
            status: 'failed',
            rawInput: {
              senderThreadId: params.sessionId,
              receiverThreadIds: ['thread-browser-guards'],
              agentsStates: {
                'thread-browser-guards': { status: 'errored', message: 'Browser guard retry required.' },
              },
            },
            _meta: {
              codex: {
                collaboration: {
                  tool: 'wait',
                  senderThreadId: params.sessionId,
                  receiverThreadIds: ['thread-browser-guards'],
                },
              },
            },
          },
        });
      }
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'collab-browser-finished',
          title: 'Wait for Browser guards',
          kind: 'other',
          status: 'completed',
          rawInput: {
            senderThreadId: params.sessionId,
            receiverThreadIds: ['thread-browser-guards'],
            agentsStates: {
              'thread-browser-guards': { status: 'completed', message: 'Browser guard verification passed.' },
            },
          },
          _meta: {
            codex: {
              collaboration: {
                tool: 'wait',
                senderThreadId: params.sessionId,
                receiverThreadIds: ['thread-browser-guards'],
              },
            },
          },
        },
      });
      await activity('collab-crt-updated', 'thread-crt-races', 'Crt races');
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'session_info_update',
          _meta: {
            codex: {
              subagents: {
                version: 1,
                rootThreadId: params.sessionId,
                revision: 7,
                kind: 'snapshot',
                agents: [
                  {
                    threadId: 'thread-review-refresh',
                    parentThreadId: null,
                    name: 'Goodall',
                    status: 'completed',
                  },
                  {
                    threadId: 'thread-browser-guards',
                    parentThreadId: null,
                    name: 'Feynman',
                    status: 'completed',
                  },
                  {
                    threadId: 'thread-crt-races',
                    parentThreadId: 'thread-review-refresh',
                    name: 'Carver',
                    status: 'interrupted',
                  },
                ],
              },
            },
          },
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'codex-collaboration-answer',
          content: { type: 'text', text: 'Codex collaboration example complete.' },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('same prefix collaboration')) {
      const agents = [
        ['01a06578-0ef2-7380-adf7-b10aab1b995a', 'Audit mobile responsive behavior'],
        ['01a06578-3408-7312-a7ec-692779aef497', 'Review release notes'],
        ['01a06578-645e-7ab1-8d44-5cdf556c0c7d', 'Inspect CI failures'],
      ];
      for (const [threadId, prompt] of agents) {
        await client.notify('session/update', {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: `same-prefix-${threadId.slice(-6)}`,
            title: 'Agent spawnAgent',
            kind: 'other',
            status: 'completed',
            rawInput: {
              prompt,
              receiverThreadIds: [threadId],
              agentsStates: { [threadId]: { status: 'pendingInit' } },
            },
            _meta: {
              codex: {
                collaboration: {
                  tool: 'spawnAgent',
                  receiverThreadIds: [threadId],
                },
              },
            },
          },
        });
      }
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'same-prefix-collaboration-answer',
          content: { type: 'text', text: 'Same-prefix collaboration example complete.' },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('collaboration follow up')) {
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'cross-turn-child-started',
          title: 'Start subagent Cross turn child',
          kind: 'other',
          status: 'completed',
          rawInput: {
            agentThreadId: 'thread-cross-turn-child',
            agentPath: 'Cross turn child',
            activityKind: 'started',
          },
          _meta: {
            codex: {
              subagent: {
                threadId: 'thread-cross-turn-child',
                path: 'Cross turn child',
                activity: 'started',
              },
            },
          },
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'session_info_update',
          _meta: {
            codex: {
              subagents: {
                version: 1,
                rootThreadId: params.sessionId,
                revision: 8,
                kind: 'snapshot',
                agents: [
                  {
                    threadId: 'thread-review-refresh',
                    parentThreadId: null,
                    name: 'Goodall',
                    status: 'completed',
                  },
                  {
                    threadId: 'thread-browser-guards',
                    parentThreadId: null,
                    name: 'Feynman',
                    status: 'completed',
                  },
                  {
                    threadId: 'thread-crt-races',
                    parentThreadId: 'thread-review-refresh',
                    name: 'Carver',
                    status: 'interrupted',
                  },
                  {
                    threadId: 'thread-cross-turn-child',
                    parentThreadId: 'thread-review-refresh',
                    name: 'Hubble',
                    status: 'completed',
                  },
                ],
              },
            },
          },
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'cross-turn-collaboration-answer',
          content: { type: 'text', text: 'Cross-turn collaboration update complete.' },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('applied edit')) {
      const files = promptText.includes('deep path')
        ? Array.from({ length: 6 }, (_, index) => `src/features/very-long-feature-name/decision-many-${index + 1}.txt`)
        : promptText.includes('many')
        ? Array.from({ length: 6 }, (_, index) => `decision-many-${index + 1}.txt`)
        : promptText.includes('conflict')
        ? ['decision-conflict.txt']
        : ['decision-keep.txt', 'decision-revert.txt'];
      const content: ToolCallContent[] = files.map(file => {
        const target = path.join(process.cwd(), file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        const oldText = fs.readFileSync(target, 'utf8');
        const newText = `after ${file}\n`;
        fs.writeFileSync(target, newText);
        return { type: 'diff', path: target, oldText, newText };
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: promptText.includes('conflict') ? 'decision-conflict-tool' : 'decision-tool',
          title: 'Apply reviewed edits',
          kind: 'edit',
          status: 'completed',
          content,
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: promptText.includes('conflict') ? 'decision-conflict-answer' : 'decision-answer',
          content: { type: 'text', text: 'Applied edit complete.' },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('markdown typography')) {
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'markdown-typography-answer',
          content: {
            type: 'text',
            text: [
              'Typography baseline.',
              '',
              '## Readability heading',
              '',
              '```js',
              "const primary = 'code content'",
              'return primary',
              '```',
              '',
              '| Column | Value |',
              '| --- | --- |',
              '| Readability | Primary |',
              '',
              '> Quoted reading content.',
              '',
              'Inline `metadata` stays compact.',
              '',
              '[Safe docs](https://example.com) [unsafe](javascript:window.__crtMarkdownUnsafe=true)',
              '',
              '<script>window.__crtMarkdownUnsafe = true</script>',
            ].join('\n'),
          },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('crt math mermaid')) {
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'crt-math-mermaid-answer',
          content: {
            type: 'text',
            text: [
              'Formula and diagram baseline.',
              '',
              'Inline math $E = mc^2$ remains in the sentence.',
              '',
              '$$',
              String.raw`\int_0^1 x^2\,dx = \frac{1}{3}`,
              '$$',
              '',
              '```mermaid',
              'flowchart LR',
              '  plan[Plan] --> build[Build]',
              '```',
            ].join('\n'),
          },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('crt invalid mermaid')) {
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'crt-invalid-mermaid-answer',
          content: {
            type: 'text',
            text: [
              'Invalid diagram baseline.',
              '',
              '```mermaid',
              'this is not a diagram',
              '```',
            ].join('\n'),
          },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('particle bursts')) {
      const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: { sessionUpdate: 'usage_update', used: 53_000, size: 200_000, cost: { amount: 0.045, currency: 'USD' } },
      });
      await wait(140);
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'breakout-progress-1',
          content: {
            type: 'text',
            text: 'I will add a radial particle emitter on brick collision and render floating 2x–4x combo popups in index.html.',
          },
        },
      });
      await wait(240);
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'breakout-read-game',
          title: 'Read src/game.ts',
          kind: 'read',
          status: 'in_progress',
          locations: [{ path: path.join(process.cwd(), 'src/game.ts'), line: 1 }],
        },
      });
      await wait(320);
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'breakout-read-game',
          status: 'completed',
        },
      });
      await wait(180);
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'breakout-edit-particles',
          title: 'Edit src/particles.ts',
          kind: 'edit',
          status: 'in_progress',
        },
      });
      await wait(360);
      const particlesV2 = [
        'export function onBrickHit(x: number, y: number, color: string, combo: number) {',
        '  spawnParticleBurst(x, y, color, 16);',
        '  spawnShockwave(x, y, color);',
        '  spawnComboPopup(x, y, `+${combo * 100} · ${combo}x COMBO!`);',
        '}',
        '',
      ].join('\n');
      fs.writeFileSync(path.join(process.cwd(), 'src', 'particles.ts'), particlesV2);
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'breakout-edit-particles',
          status: 'completed',
          content: [{
            type: 'diff',
            path: path.join(process.cwd(), 'src/particles.ts'),
            oldText: 'export function onBrickHit() {\n  // Plain brick hit\n}\n',
            newText: particlesV2,
          }],
        },
      });
      await wait(180);
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'breakout-edit-html',
          title: 'Edit index.html',
          kind: 'edit',
          status: 'in_progress',
        },
      });
      await wait(360);
      const v2Path = [
        path.join(process.cwd(), '..', '.index-v2.html'),
        path.join(process.cwd(), '.index-v2.html'),
      ].find(candidate => fs.existsSync(candidate));
      if (v2Path) {
        fs.copyFileSync(v2Path, path.join(process.cwd(), 'index.html'));
      }
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'breakout-edit-html',
          status: 'completed',
          content: [{
            type: 'diff',
            path: path.join(process.cwd(), 'index.html'),
            oldText: '<div class="hud-combo">COMBO ×1</div>\n',
            newText: '<div class="hud-combo active">COMBO ×3 🔥</div>\n',
          }],
        },
      });
      const answerChunks = [
        '### Particle bursts & combo popups added\n\n',
        'Every brick hit now spawns a radial particle burst and increments the active combo multiplier.\n\n',
        '- **Particle emitter:** 16 glowing shards burst outward with gravity on impact.\n- **Combo popups:** Consecutive hits trigger **2x–4x COMBO!** floating score badges.\n',
      ];
      for (const chunk of answerChunks) {
        await wait(200);
        await client.notify('session/update', {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            messageId: 'breakout-final-answer',
            content: { type: 'text', text: chunk },
          },
        });
      }
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('rich timeline')) {
      const releaseStory = promptText.includes('release readiness story');
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: { sessionUpdate: 'usage_update', used: 53_000, size: 200_000, cost: { amount: 0.045, currency: 'USD' } },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'available_commands_update',
          availableCommands: [{ name: 'review', description: 'Review the current changes', input: { hint: 'optional focus' } }],
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'plan',
          entries: releaseStory ? [
            { content: 'Trace the authoritative checkpoint state', priority: 'high', status: 'completed' },
            { content: 'Exercise reconnect and gap recovery', priority: 'high', status: 'in_progress' },
            { content: 'Verify release gates and residual risk', priority: 'medium', status: 'pending' },
          ] : [
            { content: 'Inspect the source', priority: 'high', status: 'completed' },
            { content: 'Apply the change', priority: 'medium', status: 'in_progress' },
            { content: 'Verify the result', priority: 'medium', status: 'pending' },
          ],
        },
      });
      await new Promise(resolve => setTimeout(
        resolve,
        promptText.includes('inspect active plan') ? 5_000 : 500,
      ));
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'rich-progress-1',
          content: {
            type: 'text',
            text: releaseStory
              ? 'The PTY host owns the exact screen state. I am checking reconnect, hidden-page resume, and cross-skin continuity against that boundary.'
              : 'I found the display boundary and am checking the typed ACP content.',
          },
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_thought_chunk',
          messageId: 'rich-thought-1',
          content: {
            type: 'text',
            text: releaseStory
              ? 'A reconnect is safe only when one exact checkpoint is installed before contiguous later transitions resume.'
              : 'The ordered stream must stay reversible.\nReviewing tool ordering and evidence boundaries.',
          },
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'rich-read-tool',
          title: releaseStory ? 'Inspect terminal recovery protocol' : 'Read ACP display fixtures',
          kind: 'read',
          status: 'completed',
          locations: [{ path: path.join(process.cwd(), releaseStory ? 'docs/products/code/terminal-state-protocol.md' : 'README.md'), line: 1 }],
          rawInput: { path: releaseStory ? 'docs/products/code/terminal-state-protocol.md' : 'README.md' },
          content: [
            { type: 'content', content: { type: 'text', text: 'Typed tool result' } },
            { type: 'content', content: { type: 'resource_link', name: 'ACP reference', uri: 'https://agentclientprotocol.com/', mimeType: 'text/html' } },
            { type: 'content', content: { type: 'resource', resource: { uri: 'file:///tmp/acp-note.txt', mimeType: 'text/plain', text: 'Embedded ACP note' } } },
            { type: 'content', content: { type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=' } },
            { type: 'content', content: { type: 'audio', mimeType: 'audio/wav', data: 'UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=' } },
          ],
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'rich-edit-tool',
          title: releaseStory ? 'Update recovery invariant test' : 'Edit display fixture',
          kind: 'edit',
          status: 'completed',
          content: [{
            type: 'diff',
            path: path.join(process.cwd(), releaseStory ? 'tests/e2e/terminal-cross-skin-recovery.spec.ts' : 'display-fixture.txt'),
            oldText: releaseStory ? 'expect(view.outputSeq).toBe(3)\n' : 'before\n',
            newText: releaseStory ? 'expect(view.outputSeq).toBe(checkpoint.outputSeq + 1)\n' : 'after\n',
          }],
        },
      });
      const terminal = await client.createTerminal({
        sessionId: params.sessionId,
        command: process.execPath,
        args: ['-e', "process.stdout.write('rich-terminal-output')"],
        cwd: process.cwd(),
      });
      await terminal.waitForExit();
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'rich-terminal-tool',
          title: releaseStory ? 'Run cross-skin verification' : 'Run verification command',
          kind: 'execute',
          status: 'completed',
          content: [{ type: 'terminal', terminalId: terminal.id }],
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'rich-answer',
          content: {
            type: 'text',
            text: releaseStory
              ? [
                  '### Release decision · Ready',
                  '',
                  'Release readiness is confirmed.',
                  '',
                  '| Gate | Evidence | Result |',
                  '| --- | --- | --- |',
                  '| Source + backend | 182 checks | Passed |',
                  '| Cross-skin recovery | 12 scenarios | Passed |',
                  '| Terminal input | p95 59 ms / 250 ms | Passed |',
                  '| Release artifacts | 6 bundles verified | Passed |',
                  '',
                  '**What is now proven**',
                  '',
                  '- Code and CRT restore one exact checkpoint before live output resumes.',
                  '- Gap, epoch change, and hidden-page recovery converge on the authoritative PTY state.',
                  '',
                  '**Residual risk:** none in the supported WebGL path.',
                ].join('\n')
              : 'Rich ACP timeline complete.',
          },
        },
      });
      markSessionScenario(params.sessionId, 'rich-timeline');
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('live progress')) {
      const liveProgressId = ++liveProgressSequence;
      const toolCallId = `live-command-${liveProgressId}`;
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId,
          title: 'PORT=4187 FARMING_PLAYWRIGHT_PORT=4187 FARMING_BASE_PATH=/farming node ./scripts/run-long-command.js --verify-mobile-composer-focus',
          kind: 'execute',
          status: 'in_progress',
          rawInput: { command: 'PORT=4187 FARMING_PLAYWRIGHT_PORT=4187 FARMING_BASE_PATH=/farming node ./scripts/run-long-command.js --verify-mobile-composer-focus' },
        },
      });
      for (const [index, text] of ['Inspecting files', 'Editing display data', 'Running checks'].entries()) {
        await client.notify('session/update', {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            messageId: `live-${liveProgressId}-progress-${index}`,
            content: { type: 'text', text },
          },
        });
        // Keep the turn active long enough for browser tests to exercise the
        // real queued-follow-up controls. The first visible update gets a
        // larger window so a busy CI browser cannot observe only the settled
        // transcript after missing every transient state.
        await new Promise(resolve => setTimeout(resolve, index === 0 ? 3_000 : 500));
      }
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId,
          status: 'completed',
          rawOutput: { stdout: 'checks passed\n', stderr: '', exitCode: 0 },
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: `live-${liveProgressId}-answer`,
          content: { type: 'text', text: 'Live progress complete.' },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('grouped streaming tools')) {
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'grouped-stream-tool-1',
          title: 'Inspect grouped stream',
          kind: 'read',
          status: 'completed',
          rawInput: { path: 'grouped-stream.txt' },
          rawOutput: { text: 'first action complete' },
        },
      });
      await new Promise(resolve => setTimeout(resolve, 2_000));
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'grouped-stream-tool-2',
          title: 'Verify grouped stream',
          kind: 'execute',
          status: 'in_progress',
          rawInput: { command: 'verify-grouped-stream' },
        },
      });
      await new Promise(resolve => setTimeout(resolve, 3_000));
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'grouped-stream-tool-2',
          status: 'completed',
          rawOutput: { stdout: 'grouped stream verified\n', stderr: '', exitCode: 0 },
        },
      });
      await new Promise(resolve => setTimeout(resolve, 250));
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'grouped-stream-answer',
          content: { type: 'text', text: 'Grouped streaming tools complete.' },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('dense multi-step progress')) {
      for (let index = 1; index <= 24; index += 1) {
        await client.notify('session/update', {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: 'agent_thought_chunk',
            messageId: `dense-thought-${index}`,
            content: {
              type: 'text',
              text: `Reasoning checkpoint ${index}\nChecking verification evidence ${index}.`,
            },
          },
        });
        await client.notify('session/update', {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: `dense-tool-${index}`,
            title: `Run verification step ${index}`,
            kind: 'execute',
            status: index === 24 ? 'in_progress' : index <= 4 ? 'failed' : 'completed',
            rawInput: { command: `verify-step-${index}` },
            ...(index === 24
              ? {}
              : index <= 4
                ? { rawOutput: { stdout: '', stderr: `step ${index} failed\n`, exitCode: 2 } }
                : { rawOutput: { stdout: `step ${index} passed\n`, stderr: '', exitCode: 0 } }),
          },
        });
        if (index === 8 || index === 16) {
          await client.notify('session/update', {
            sessionId: params.sessionId,
            update: {
              sessionUpdate: 'agent_message_chunk',
              messageId: `dense-progress-${index}`,
              content: {
                type: 'text',
                text: index === 8
                  ? 'The first verification phase passed.'
                  : [
                      'The second verification phase passed; final checks are running.',
                      '',
                      'The compatibility matrix is still being checked.',
                      '',
                      'The browser projection remains stable.',
                      '',
                      'The remaining assertions are bounded.',
                      '',
                      'The final result will follow after verification. [Details](https://example.invalid/progress)',
                    ].join('\n'),
              },
            },
          });
          await new Promise(resolve => setTimeout(resolve, 1_200));
        }
      }
      await new Promise(resolve => setTimeout(resolve, 5_000));
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'dense-tool-24',
          status: 'completed',
          rawOutput: { stdout: 'step 24 passed\n', stderr: '', exitCode: 0 },
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'dense-progress-answer',
          content: { type: 'text', text: 'Dense multi-step progress complete.' },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('streaming thought')) {
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: { sessionUpdate: 'agent_thought_chunk', messageId: 'streaming-thought-1', content: { type: 'text', text: '**Comparing the likely causes**\n\n' } },
      });
      await new Promise(resolve => setTimeout(resolve, 700));
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_thought_chunk',
          messageId: 'streaming-thought-1',
          content: { type: 'text', text: '**Detailing filter support in analyzers**\n\nChecking the strongest one.' },
        },
      });
      await new Promise(resolve => setTimeout(resolve, 700));
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: { sessionUpdate: 'agent_message_chunk', messageId: 'streaming-thought-answer', content: { type: 'text', text: 'Streaming thought complete.' } },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('live commentary stream')) {
      for (let index = 1; index <= 18; index += 1) {
        await client.notify('session/update', {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            messageId: `live-commentary-${index}`,
            content: { type: 'text', text: `Live commentary ${index}: checking the current implementation.` },
            _meta: { codex: { phase: 'commentary' } },
          },
        });
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      await new Promise(resolve => setTimeout(resolve, 600));
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'live-commentary-answer',
          content: { type: 'text', text: 'Live commentary stream complete.' },
          _meta: { codex: { phase: 'final_answer' } },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('answer snapshot only')) {
      const answer = Array.from(
        { length: 10 },
        (_, index) => `Visible segment ${String(index + 1).padStart(2, '0')} stays continuous and preserves the exact final transcript.`,
      ).join(' ');
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'progressive-answer-stream',
          content: { type: 'text', text: answer },
          _meta: { codex: { phase: 'final_answer' } },
        },
      });
      await new Promise(resolve => setTimeout(resolve, 2_500));
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('progressive answer stream')) {
      const segments = Array.from(
        { length: 10 },
        (_, index) => `Visible segment ${String(index + 1).padStart(2, '0')} stays continuous and preserves the exact final transcript.`,
      );
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'progressive-answer-stream',
          content: { type: 'text', text: segments.slice(0, 2).join(' ') },
          _meta: { codex: { phase: 'final_answer' } },
        },
      });
      await new Promise(resolve => setTimeout(resolve, 800));
      for (const segment of segments.slice(2)) {
        await client.notify('session/update', {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            messageId: 'progressive-answer-stream',
            content: { type: 'text', text: ` ${segment}` },
            _meta: { codex: { phase: 'final_answer' } },
          },
        });
        await new Promise(resolve => setTimeout(resolve, 300));
      }
      await new Promise(resolve => setTimeout(resolve, 2_500));
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('scroll stability')) {
      const opening = Array.from(
        { length: 48 },
        (_, index) => `Reading paragraph ${String(index + 1).padStart(2, '0')}: keep this viewport stable while the answer continues below.`,
      ).join('\n\n');
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'scroll-stability-answer',
          content: { type: 'text', text: opening },
        },
      });
      await new Promise(resolve => setTimeout(resolve, 900));
      for (let index = 1; index <= 6; index += 1) {
        await client.notify('session/update', {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            messageId: 'scroll-stability-answer',
            content: { type: 'text', text: `\n\nStreaming tail ${index}: additional text arrived without taking over the reader's viewport.` },
          },
        });
        await new Promise(resolve => setTimeout(resolve, 260));
      }
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('bottom follow refresh')) {
      const opening = Array.from(
        { length: 36 },
        (_, index) => `Follow paragraph ${String(index + 1).padStart(2, '0')}: the latest answer should remain attached to the viewport bottom.`,
      ).join('\n\n');
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'bottom-follow-refresh-answer',
          content: { type: 'text', text: opening },
        },
      });
      await new Promise(resolve => setTimeout(resolve, 700));
      for (let index = 1; index <= 3; index += 1) {
        await client.notify('session/update', {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            messageId: 'bottom-follow-refresh-answer',
            content: { type: 'text', text: `\n\nFollow tail ${index}: late layout growth must preserve follow-latest.` },
          },
        });
        await new Promise(resolve => setTimeout(resolve, 300));
      }
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('usage warning')) {
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: { sessionUpdate: 'usage_update', used: 190_000, size: 200_000, cost: { amount: 0.125, currency: 'USD' } },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: { sessionUpdate: 'agent_message_chunk', messageId: 'usage-warning-answer', content: { type: 'text', text: 'Usage warning published.' } },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('failed tool')) {
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: { sessionUpdate: 'tool_call', toolCallId: 'failed-tool', title: 'Run failing check', kind: 'execute', status: 'in_progress' },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: { sessionUpdate: 'tool_call_update', toolCallId: 'failed-tool', status: 'failed', rawOutput: { exitCode: 1, stderr: 'fixture failed' } },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: { sessionUpdate: 'agent_message_chunk', messageId: 'failed-answer', content: { type: 'text', text: 'The check failed; no files were changed.' } },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('unicode permission')) {
      const permission = await client.request('session/request_permission', {
        sessionId: params.sessionId,
        toolCall: {
          toolCallId: 'unicode-tool',
          title: 'Connect to requested host',
          kind: 'execute',
          _meta: {
            sandbox_authorization: {
              command: 'curl https://xn--pple-43d.com',
              network_hosts: ['xn--pple-43d.com'],
              write_paths: [`${process.cwd()}/safe\u200Bpath`],
              reason: 'Verify the external fixture',
            },
          },
        },
        options: [
          { optionId: 'allow', name: 'Allow once', kind: 'allow_once' },
          { optionId: 'allow_always', name: 'Always allow', kind: 'allow_always' },
          { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
        ],
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: { sessionUpdate: 'agent_message_chunk', messageId: 'unicode-answer', content: { type: 'text', text: `Unicode permission: ${permission.outcome.outcome}` } },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('subagent elicitation')) {
      const childSessionId = 'acp-input-child-session';
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'input-subagent-tool',
          title: 'Clarify with subagent',
          kind: 'other',
          status: 'in_progress',
          _meta: { subagent_session_info: { session_id: childSessionId, message_start_index: 0 } },
        },
      });
      await client.notify('session/update', {
        sessionId: childSessionId,
        update: { sessionUpdate: 'user_message_chunk', messageId: 'input-child-user', content: { type: 'text', text: 'Confirm the child scope' } },
      });
      const elicitation = await client.request('elicitation/create', {
        sessionId: childSessionId,
        mode: 'form',
        message: 'Confirm the subagent scope',
        requestedSchema: {
          type: 'object',
          required: ['confirmed'],
          properties: { confirmed: { type: 'boolean', title: 'Confirmed for subagent' } },
        },
      });
      await client.notify('session/update', {
        sessionId: childSessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'input-child-answer',
          content: {
            type: 'text',
            text: `Child confirmed: ${acceptedConfirmation(elicitation)}`,
          },
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'input-subagent-tool',
          status: 'completed',
          _meta: { subagent_session_info: { session_id: childSessionId, message_start_index: 0, message_end_index: 1 } },
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: { sessionUpdate: 'agent_message_chunk', messageId: 'input-subagent-answer', content: { type: 'text', text: 'Subagent input complete.' } },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('（状态演示）')) {
      const childId = (key: string) => deterministicE2eSessionId(`${params.sessionId}:${key}`);
      const notify = (update: Record<string, unknown>) => process.stdout.write(JSON.stringify({
        jsonrpc: '2.0', method: 'session/update', params: { sessionId: params.sessionId, update },
      }) + '\n');
      const children = [
        { key: 'implementation', name: '实现检查', task: '检查解析器实现和边界条件。', text: '正在检查 `parse()` 的空输入和 Unicode 边界，随后核对回归测试。', state: 'running' },
        { key: 'security', name: '安全审查', task: '检查权限边界，需要授权后运行本地安全检查。', text: '已完成静态检查，正在等待运行本地安全检查的授权。', state: 'permission' },
        { key: 'scope', name: '需求澄清', task: '确认旧版接口是否需要兼容。', text: '实现前需要确认：本次修改是否继续支持旧版接口？', state: 'input' },
        { key: 'parser', name: '解析器审查', task: '验证空输入、空白字符和错误输入。', text: '**审查完成**\n\n- 空输入返回空结果。\n- 空白字符处理符合预期。\n- 8 项边界测试通过。\n\n本轮只读检查，没有修改文件。', state: 'completed' },
        { key: 'integration', name: '集成测试', task: '运行集成测试并确认服务依赖。', text: '**集成检查失败**\n\n测试依赖服务不可用，暂时无法验证端到端链路。\n\n已保留检查结果，等待依赖恢复后继续。', state: 'failed' },
        { key: 'migration', name: '迁移检查', task: '检查迁移脚本的兼容性。', text: '检查已中断。当前未修改文件，也未执行迁移。', state: 'cancelled' },
      ];
      for (const child of children) {
        const id = childId(child.key);
        notify({ sessionUpdate: 'subagent_spawned', subagentSessionId: id, name: child.name, task: child.task, capabilities: {} });
        await client.notify('session/update', { sessionId: id, update: { sessionUpdate: 'user_message_chunk', messageId: `${child.key}-task`, content: { type: 'text', text: child.task } } });
        await client.notify('session/update', { sessionId: id, update: { sessionUpdate: 'agent_message_chunk', messageId: `${child.key}-answer`, content: { type: 'text', text: child.text } } });
        if (['completed', 'failed', 'cancelled'].includes(child.state)) {
          notify({ sessionUpdate: 'subagent_state_update', subagentSessionId: id, state: child.state });
        }
        await client.notify('session/update', { sessionId: params.sessionId, update: {
          sessionUpdate: 'tool_call', toolCallId: `gallery-${child.key}`, title: child.task, kind: 'other', status: 'completed',
          rawInput: { senderThreadId: params.sessionId, receiverThreadIds: [id],
            agentsStates: { [id]: { status: child.state === 'failed' ? 'errored' : child.state === 'cancelled' ? 'interrupted' : child.state === 'completed' ? 'completed' : 'running', message: child.text } } },
          _meta: { codex: { collaboration: { tool: 'wait', senderThreadId: params.sessionId, receiverThreadIds: [id] } } },
        } });
      }
      // Keep independent child requests pending until the isolated fixture is
      // cleaned up; captures wait on authoritative states, never timed sleeps.
      void client.request('session/request_permission', { sessionId: childId('security'),
        toolCall: { toolCallId: 'gallery-security-command', title: '运行本地安全检查', kind: 'execute' },
        options: [{ optionId: 'allow', name: '允许一次', kind: 'allow_once' }, { optionId: 'reject', name: '拒绝', kind: 'reject_once' }],
      }).catch(() => {});
      void client.request('elicitation/create', { sessionId: childId('scope'), mode: 'form', message: '是否保留旧版接口兼容？',
        requestedSchema: { type: 'object', required: ['compatible'], properties: { compatible: { type: 'boolean', title: '保留兼容' } } },
      }).catch(() => {});
      await client.notify('session/update', { sessionId: params.sessionId, update: { sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: '已分配六项并行检查。\n\n解析器审查已完成，实现检查继续运行。安全审查等待授权，需求澄清等待输入；集成测试遇到依赖错误，迁移检查已中断。\n\n可从左侧打开各个子 Agent，查看其任务、进展与结果。' } } });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('related workflow demo')) {
      const notify = (update: Record<string, unknown>) => process.stdout.write(JSON.stringify({
        jsonrpc: '2.0', method: 'session/update', params: { sessionId: params.sessionId, update },
      }) + '\n');
      for (let child = 0; child < 14; child++) {
        const childId = `${params.sessionId}-review-${child}`;
        notify({ sessionUpdate: 'subagent_spawned', subagentSessionId: childId, name: `Review ${child}`, task: `Review task ${child}`, capabilities: {} });
        const turns = child === 0 ? 260 : 1;
        for (let turn = 0; turn < turns; turn++) {
          await client.notify('session/update', { sessionId: childId, update: { sessionUpdate: 'user_message_chunk', messageId: `q-${child}-${turn}`, content: { type: 'text', text: `Question ${turn}` } } });
          await client.notify('session/update', { sessionId: childId, update: { sessionUpdate: 'agent_message_chunk', messageId: `a-${child}-${turn}`, content: { type: 'text', text: `Answer ${turn}` } } });
        }
        if (child < 12) notify({ sessionUpdate: 'subagent_state_update', subagentSessionId: childId, state: 'completed' });
        if (child === 13) notify({ sessionUpdate: 'subagent_state_update', subagentSessionId: childId, state: 'failed' });
      }
      await client.notify('session/update', { sessionId: params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Review group ready.' } } });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('agy registry children')) {
      const live = promptText.includes('live');
      for (let index = 0; index < (live ? 5 : 4); index++) {
        const child = `${params.sessionId}-agy-${index}`;
        if (live) await client.notify('session/update', { sessionId: params.sessionId, update: {
          sessionUpdate: 'tool_call', toolCallId: `invoke-${index}`, title: 'invoke_subagent', kind: 'other', status: 'in_progress',
        } });
        await client.notify('session/update', { sessionId: params.sessionId, update: {
          sessionUpdate: 'subagent_update', sessionId: child, title: `Analyzer ${index}`,
          state: live ? { state: 'running' } : null, capabilities: {},
          _meta: { farming: { name: index === 0 ? 'DeepCoder' : 'Worker' } },
        } });
        await client.notify('session/update', { sessionId: params.sessionId, update: {
          sessionUpdate: 'tool_call', toolCallId: `agy-child:${child}`, title: `Analyzer ${index}`, kind: 'other', status: 'completed',
          _meta: { subagent_session_info: { session_id: child }, farming: { nativeSubagent: true, state: live ? 'working' : 'unknown' } },
        } });
        await client.notify('session/update', { sessionId: child, update: {
          sessionUpdate: 'user_message_chunk', content: { type: 'text', text: `Analyze query ${index}` },
        } });
        await client.notify('session/update', { sessionId: child, update: {
          sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `Analysis result ${index}` },
        } });
      }
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: (live ? 'Five native children discovered.' : 'Four native children discovered.')
          + ' Delegated to `DeepCoder`. Worker shares this role.\n\n```txt\nDeepCoder\n```' },
      } });
      if (live) {
        const marker = '.finish-agy-child';
        const watcher = fs.watch(process.cwd(), (_event, filename) => {
          if (filename !== marker) return;
          watcher.close();
          void client.notify('session/update', { sessionId: params.sessionId, update: {
            sessionUpdate: 'subagent_update', sessionId: `${params.sessionId}-agy-0`, state: { state: 'idle' },
          } });
        });
        await new Promise<void>(resolve => {
          const deadline = setTimeout(resolve, 60_000);
          cancelledSessions.set(params.sessionId, () => { clearTimeout(deadline); resolve(); });
        });
        watcher.close();
        cancelledSessions.delete(params.sessionId);
        return { stopReason: 'cancelled' };
      }
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('typed native child')) {
      const childSessionId = `${params.sessionId}-typed-child`;
      const reuse = promptText.includes('reuse typed native child');
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'subagent_update', sessionId: childSessionId,
        title: 'Native reviewer', description: 'Review the current patch', state: { state: 'running' },
      } });
      await client.notify('session/update', { sessionId: childSessionId, update: {
        sessionUpdate: 'user_message_chunk', content: { type: 'text', text: reuse ? 'Review the updated patch' : 'Review parser behavior' },
      } });
      await client.notify('session/update', { sessionId: childSessionId, update: {
        sessionUpdate: 'session_message', messageId: reuse ? 'review-2' : 'review-1',
        senderSessionId: childSessionId, recipientSessionId: params.sessionId,
        content: [{ type: 'text', text: reuse ? 'Updated patch ' : 'Parser review ' }],
      } });
      await client.notify('session/update', { sessionId: childSessionId, update: {
        sessionUpdate: 'session_message_chunk', messageId: reuse ? 'review-2' : 'review-1',
        content: { type: 'text', text: 'complete.' },
      } });
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'subagent_update', sessionId: childSessionId, state: { state: 'idle', stopReason: 'end_turn' },
      } });
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Typed child completed without interrupting the parent.' },
      } });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('Review parser edge cases (demo)')) {
      const childSessionId = `${params.sessionId}-native-child`;
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'tool_call', toolCallId: 'native-collaboration', title: 'Start parser reviewer', status: 'completed', kind: 'other',
        _meta: { codex: { subagent: { threadId: childSessionId, path: '/root/parser_reviewer', activity: 'spawned' } } },
      } });
      const notifyNative = (update: Record<string, unknown>) => process.stdout.write(JSON.stringify({
        jsonrpc: '2.0', method: 'session/update', params: { sessionId: params.sessionId, update },
      }) + '\n');
      notifyNative({ sessionUpdate: 'subagent_spawned', subagentSessionId: childSessionId,
        name: 'Parser reviewer (demo)', task: 'Review empty input and whitespace handling. Summarize findings without editing files.', capabilities: {} });
      await client.notify('session/update', { sessionId: childSessionId, update: { sessionUpdate: 'user_message_chunk',
        messageId: 'native-task', content: { type: 'text', text: 'Review empty input and whitespace handling. Summarize findings without editing files.' } } });
      await client.notify('session/update', { sessionId: childSessionId, update: { sessionUpdate: 'agent_message_chunk',
        messageId: 'native-progress', content: { type: 'text', text: 'I’ll inspect the parser and its existing edge-case tests.' } } });
      await new Promise(resolve => setTimeout(resolve, 1500));
      await client.notify('session/update', { sessionId: childSessionId, update: { sessionUpdate: 'tool_call',
        toolCallId: 'native-test-run', title: 'Run parser tests', kind: 'execute', status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: 'Demo test output: 8 tests passed.' } }] } });
      await new Promise(resolve => setTimeout(resolve, 1500));
      await client.notify('session/update', { sessionId: childSessionId, update: { sessionUpdate: 'agent_message_chunk',
        messageId: 'native-result', content: { type: 'text', text: '**Review complete**\n\n- Empty input returns an empty result.\n- Surrounding whitespace is trimmed before parsing.\n- The existing tests cover both cases.\n\nNo files changed. This is a simulated review for UI verification.' } } });
      notifyNative({ sessionUpdate: 'subagent_state_update', subagentSessionId: childSessionId, state: 'completed' });
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'tool_call', toolCallId: 'native-review-finished', title: 'Wait for parser reviewer', kind: 'other', status: 'completed',
        rawInput: { senderThreadId: params.sessionId, receiverThreadIds: [childSessionId],
          agentsStates: { [childSessionId]: { status: 'completed', message: '**Review complete** — checked `parse()` and empty input.' } } },
        _meta: { codex: { collaboration: { tool: 'wait', senderThreadId: params.sessionId, receiverThreadIds: [childSessionId] } } },
      } });
      await client.notify('session/update', { sessionId: params.sessionId, update: { sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'Parent completed without interruption.' } } });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('subagent preview')) {
      const childSessionId = 'acp-child-session';
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'subagent-tool',
          title: 'Inspect with subagent',
          kind: 'other',
          status: 'in_progress',
          _meta: { subagent_session_info: { session_id: childSessionId, message_start_index: 0 } },
        },
      });
      await client.notify('session/update', {
        sessionId: childSessionId,
        update: { sessionUpdate: 'user_message_chunk', messageId: 'child-user', content: { type: 'text', text: 'Inspect the parser' } },
      });
      await client.notify('session/update', {
        sessionId: childSessionId,
        update: { sessionUpdate: 'agent_thought_chunk', messageId: 'child-thought', content: { type: 'text', text: 'Reading parser files' } },
      });
      await client.notify('session/update', {
        sessionId: childSessionId,
        update: {
          sessionUpdate: 'plan',
          entries: [
            { content: 'Inspect parser state', status: 'completed', priority: 'high' },
            { content: 'Verify parser output', status: 'in_progress', priority: 'medium' },
          ],
        },
      });
      await client.notify('session/update', {
        sessionId: childSessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'child-read-tool',
          title: 'Read parser fixture',
          kind: 'read',
          status: 'completed',
          content: [{ type: 'content', content: { type: 'text', text: 'Parser state is valid.' } }],
        },
      });
      await client.notify('session/update', {
        sessionId: childSessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'child-edit-tool',
          title: 'Edit parser fixture',
          kind: 'edit',
          status: 'completed',
          content: [{ type: 'diff', path: 'parser-fixture.txt', oldText: 'old\n', newText: 'new\n' }],
        },
      });
      await client.notify('session/update', {
        sessionId: childSessionId,
        update: { sessionUpdate: 'agent_message_chunk', messageId: 'child-answer', content: { type: 'text', text: 'The parser is consistent.' } },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'subagent-tool',
          status: 'completed',
          _meta: { subagent_session_info: { session_id: childSessionId, message_start_index: 0, message_end_index: 2 } },
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: { sessionUpdate: 'agent_message_chunk', messageId: 'subagent-answer', content: { type: 'text', text: 'Subagent inspection complete.' } },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('long subagent')) {
      const childSessionId = 'acp-long-child-session';
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'long-subagent-tool',
          title: 'Investigate with subagent',
          kind: 'other',
          status: 'in_progress',
          _meta: { subagent_session_info: { session_id: childSessionId, message_start_index: 0 } },
        },
      });
      await client.notify('session/update', {
        sessionId: childSessionId,
        update: { sessionUpdate: 'user_message_chunk', messageId: 'long-child-user', content: { type: 'text', text: 'Inspect the long-running task' } },
      });
      await client.notify('session/update', {
        sessionId: childSessionId,
        update: { sessionUpdate: 'agent_thought_chunk', messageId: 'long-child-thought', content: { type: 'text', text: 'Checking the first candidate' } },
      });
      await new Promise<void>(resolve => cancelledSessions.set(childSessionId, resolve));
      cancelledSessions.delete(childSessionId);
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'long-subagent-tool',
          status: providerToolStatus('cancelled'),
          _meta: { subagent_session_info: { session_id: childSessionId, message_start_index: 0, message_end_index: 1 } },
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: { sessionUpdate: 'agent_message_chunk', messageId: 'long-subagent-answer', content: { type: 'text', text: 'Subagent stopped.' } },
      });
      return { stopReason: 'cancelled' };
    }
    if (promptText.startsWith('Continue independently') || promptText === '继续检查错误处理') {
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `已继续检查：${promptText}` },
      } });
      return { stopReason: 'end_turn' };
    }
    if (promptText === '核对登录入口') {
      const answerMessageId = crypto.randomUUID();
      const title = '请在已打开的页面完成登录，登录后告诉我。';
      const response = await client.request('elicitation/create', {
        sessionId: params.sessionId, mode: 'form', message: 'Answer while the turn is running.',
        requestedSchema: { type: 'object', properties: { question_0: { type: 'string', title } } },
        _meta: { farming: { answerMessageId, messageIsInstructions: true } },
      });
      const values = response.action === 'accept' ? response.content : undefined;
      const answer = values && typeof values === 'object' && 'question_0' in values ? values.question_0 : '';
      for (const messageId of [answerMessageId, crypto.randomUUID()]) {
        await client.notify('session/update', { sessionId: params.sessionId, update: {
          sessionUpdate: 'session_message', messageId, _meta: { farming: { messageRole: 'user' } },
          content: [{ type: 'text', text: `> ${title}\n\n${answer}` }],
        } });
      }
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '已收到回复。' },
      } });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('pending question design fixture') || promptText === '补充登录流程测试') {
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '我会先检查现有测试结构，并补齐核心用例。\n\n' },
      } });
      const answer = client.request('elicitation/create', {
        sessionId: params.sessionId, mode: 'form',
        message: '这次测试需要覆盖哪些范围？',
        requestedSchema: { type: 'object', required: ['scope'], properties: {
          scope: { type: 'string', title: '测试范围', oneOf: [
            { const: 'core', title: '核心登录流程' },
            { const: 'full', title: '包含异常与边界情况' },
          ] },
          notes: { type: 'string', title: '其他要求', minLength: 2, description: '可以稍后回答；我会继续检查现有代码。' },
        } },
      });
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '已读取 tests/auth.test.ts，找到 3 个需要补充的边界用例。' },
      } });
      if (promptText === '补充登录流程测试') {
        await client.notify('session/update', { sessionId: params.sessionId, update: {
          sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '\n\n我先按核心登录流程补充了测试，接着核对了会话过期的处理。你可以随时回来补充测试范围。' },
        } });
        void answer.then(response => client.notify('session/update', { sessionId: params.sessionId, update: {
          sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `\n\nQuestion resolved: ${JSON.stringify(response)}` },
        } }));
        return { stopReason: 'end_turn' };
      }
      const response = await answer;
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `\n\nQuestion resolved: ${JSON.stringify(response)}` },
      } });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('request cancellation fixture')) {
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'plan', entries: [{ content: 'Verify request isolation', status: 'in_progress', priority: 'medium' }],
      } });
      const question = (message: string) => ({
        sessionId: params.sessionId, mode: 'form' as const, message,
        requestedSchema: { type: 'object' as const, properties: {} },
      });
      const inputAbort = new AbortController();
      const permissionAbort = new AbortController();
      const withdrawnInput = client.request('elicitation/create', question('Withdrawn question'), {
        cancellationSignal: inputAbort.signal,
      }).catch(() => null);
      const withdrawnPermission = client.request('session/request_permission', {
        sessionId: params.sessionId,
        toolCall: { toolCallId: 'withdrawn-tool', title: 'Withdrawn permission', kind: 'execute', status: 'pending' },
        options: [{ optionId: 'allow', name: 'Allow once', kind: 'allow_once' }],
      }, { cancellationSignal: permissionAbort.signal }).catch(() => null);
      const retained = client.request('elicitation/create', question('Retained question'));
      await client.request('elicitation/create', question('Ready to withdraw'));
      inputAbort.abort();
      permissionAbort.abort();
      await Promise.all([withdrawnInput, withdrawnPermission]);
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Withdrawals sent; unrelated question remains.' },
      } });
      await retained;
      await client.notify('session/update', { sessionId: params.sessionId, update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Request cancellation verified.' },
      } });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('client services')) {
      const filePath = path.join(process.cwd(), 'acp-client-roundtrip.txt');
      await client.request('fs/write_text_file', { sessionId: params.sessionId, path: filePath, content: 'filesystem-ok' });
      const file = await client.request('fs/read_text_file', { sessionId: params.sessionId, path: filePath });
      const terminal = await client.createTerminal({
        sessionId: params.sessionId,
        command: process.execPath,
        args: ['-e', "process.stdout.write('terminal-ok')"],
        cwd: process.cwd(),
      });
      const exit = await terminal.waitForExit();
      const output = await terminal.currentOutput();
      const elicitation = await client.request('elicitation/create', {
        sessionId: params.sessionId,
        mode: 'form',
        message: 'Confirm the protocol round trip',
        requestedSchema: {
          type: 'object',
          required: ['confirmed'],
          properties: { confirmed: { type: 'boolean', title: 'Confirmed' } },
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'client-terminal-tool',
          title: 'Run client terminal',
          kind: 'execute',
          status: 'completed',
          content: [{ type: 'terminal', terminalId: terminal.id }],
        },
      });
      await terminal.release();
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'client-services-answer',
          content: {
            type: 'text',
            text: `${file.content}; ${output.output}; exit=${exit.exitCode}; confirmed=${acceptedConfirmation(elicitation)}`,
          },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('streaming command activity')) {
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'streaming-command-tool',
          title: 'Run streaming command',
          kind: 'execute',
          status: 'in_progress',
          rawOutput: { stdout: 'stream-0\n' },
        },
      });
      for (let index = 1; index <= 3; index += 1) {
        await new Promise(resolve => setTimeout(resolve, 700));
        await client.notify('session/update', {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: 'tool_call_update',
            toolCallId: 'streaming-command-tool',
            status: 'in_progress',
            rawOutput: { stdout: `stream-${index}\n` },
          },
        });
      }
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'streaming-command-tool',
          status: 'completed',
          rawOutput: { stdout: 'stream-complete\n' },
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'streaming-command-answer',
          content: { type: 'text', text: 'Streaming command completed.' },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('long terminal')) {
      const terminal = await client.createTerminal({
        sessionId: params.sessionId,
        command: process.execPath,
        args: ['-e', "process.stdout.write('long-terminal-ready\\n'); setInterval(() => {}, 1000)"],
        cwd: process.cwd(),
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'long-terminal-tool',
          title: 'Run long command',
          kind: 'execute',
          status: 'in_progress',
          content: [{ type: 'terminal', terminalId: terminal.id }],
        },
      });
      const exit = await terminal.waitForExit();
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'long-terminal-tool',
          status: providerToolStatus(exit.signal ? 'cancelled' : 'completed'),
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'long-terminal-answer',
          content: { type: 'text', text: exit.signal ? 'Long command stopped.' : 'Long command completed.' },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('failing terminal')) {
      const terminal = await client.createTerminal({
        sessionId: params.sessionId,
        command: process.execPath,
        args: ['-e', "process.stdout.write('failing-terminal-ready\\n'); setTimeout(() => process.exit(2), 3000)"],
        cwd: process.cwd(),
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'failing-terminal-tool',
          title: 'Run failing command',
          kind: 'execute',
          status: 'in_progress',
          content: [{ type: 'terminal', terminalId: terminal.id }],
        },
      });
      const exit = await terminal.waitForExit();
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'failing-terminal-tool',
          status: 'failed',
          rawOutput: { exitCode: exit.exitCode },
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'failing-terminal-answer',
          content: { type: 'text', text: 'Failing terminal finished.' },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('interactive terminal')) {
      const terminal = await client.createTerminal({
        sessionId: params.sessionId,
        command: process.execPath,
        args: ['-e', "process.stdin.setEncoding('utf8'); process.stdout.write('name> '); process.stdin.once('data', value => { process.stdout.write('hello ' + value.trim()); process.exit(0); })"],
        cwd: process.cwd(),
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'interactive-terminal-tool',
          title: 'Ask in terminal',
          kind: 'execute',
          status: 'in_progress',
          content: [{ type: 'terminal', terminalId: terminal.id }],
        },
      });
      const exit = await terminal.waitForExit();
      const output = await terminal.currentOutput();
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'interactive-terminal-tool',
          status: exit.exitCode === 0 ? 'completed' : 'failed',
        },
      });
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'interactive-terminal-answer',
          content: { type: 'text', text: `Interactive terminal completed: ${output.output.trim()}` },
        },
      });
      return { stopReason: 'end_turn' };
    }
    if (promptText.includes('authentication error')) {
      const error = Object.assign(new Error('401 Unauthorized: sign in required'), { code: 401 });
      throw error;
    }
    if (promptText.includes('usage limit error')) {
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'The build passed. Deployment has not started.' },
          _meta: { codex: { phase: 'final_answer' } },
        },
      });
      throw new Error("You've hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at Oct 25th, 2026 4:47 AM.");
    }
    if (promptText.includes('idle timeout provider error')) {
      throw new Error('API error (attempt 1): request failed: stream idle timeout (5m0s): context deadline exceeded'
        + (promptText.includes('long diagnostic') ? `\nRequest: ${'abcdef0123456789'.repeat(16)}` : ''));
    }
    if (promptText.includes('duplicate provider error')) {
      const message = 'stream disconnected before completion: request to http://example.invalid/v1/responses failed';
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'duplicate-provider-error-answer',
          content: { type: 'text', text: message },
          _meta: { codex: { phase: 'final_answer' } },
        },
      });
      throw new Error(message);
    }
    if (promptText.includes('partial provider error')) {
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'partial-provider-error-answer',
          content: { type: 'text', text: 'Partial result before the connection failed.' },
          _meta: { codex: { phase: 'final_answer' } },
        },
      });
      throw new Error('stream disconnected before completion: request to http://example.invalid/v1/responses failed');
    }
    const permissionTurns = permissionHistoryEnabled() ? await readPermissionHistory(params.sessionId) : null;
    const answerMessageId = permissionTurns ? `permission-history-answer-${permissionTurns.length + 1}` : 'answer-1';
    const mediaTypes = params.prompt.flatMap(block => block.type === 'resource' && 'blob' in block.resource && block.resource.blob
      ? [block.resource.mimeType] : block.type === 'audio' && block.data ? [block.mimeType] : []);
    const permission = await client.request('session/request_permission', {
      sessionId: params.sessionId,
      ...(agyMediaFixture ? { _meta: { antigravity: { autoReview: { trigger: 'Media inspection', mediaTypes } } } } : {}),
      toolCall: { toolCallId: 'tool-1', title: 'Run fake command', kind: 'execute' },
      options: [
        { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
        { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
      ],
    });
    await client.notify('session/update', {
      sessionId: params.sessionId,
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'tool-1',
        title: 'Run fake command',
        kind: 'execute',
        status: 'in_progress',
      },
    });
    await client.notify('session/update', {
      sessionId: params.sessionId,
      update: {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'tool-1',
        status: 'completed',
        rawOutput: permission.outcome.outcome,
      },
    });
    await client.notify('session/update', {
      sessionId: params.sessionId,
      update: {
        sessionUpdate: 'agent_message_chunk',
        messageId: answerMessageId,
        content: { type: 'text', text: 'ACP reply' },
      },
    });
    if (permissionTurns) await writePermissionHistory(params.sessionId, [...permissionTurns, {
      prompt: promptText, reply: 'ACP reply', userMessageId: `permission-history-user-${permissionTurns.length + 1}`,
      answerMessageId,
    }]);
    return { stopReason: 'end_turn' };
  }

  async cancel(params) {
    cancelledSessions.get(params?.sessionId)?.();
  }
}

const fake = new FakeAgent();
agent()
  .onConnect(connection => { client = connection.client; })
  .onRequest('qwen/control/session/goal/get', value => value as { sessionId: string }, ({ params }) => {
    if (goalProfile === 'goal-qwen-v2') return { snapshot: { v: 2, goal: qwenGoals.get(params.sessionId) ?? null, activity: 'idle' } };
    if (goalProfile !== 'goal-qwen-hook') throw RequestError.invalidParams('The Qwen goal method is unavailable');
    const condition = objectives.get(params.sessionId);
    return { active: condition ? { condition } : null };
  })
  .onRequest('qwen/control/session/goal/clear', value => value as { sessionId: string }, ({ params }) => {
    if (goalProfile !== 'goal-qwen-hook') throw RequestError.invalidParams('Wrong Qwen protocol');
    return { cleared: objectives.delete(params.sessionId) };
  })
  .onRequest('qwen/control/session/goal/control', value => value as { sessionId: string; request: {
    action: string; expectedGoalId?: string; expectedRevision?: number; objective?: string;
  } }, async ({ params }) => {
    const { sessionId, request } = params;
    const previous = qwenGoals.get(sessionId);
    if (goalProfile !== 'goal-qwen-v2' || previous?.goalId !== request.expectedGoalId
      || previous?.revision !== request.expectedRevision) throw RequestError.invalidParams('Stale Qwen goal');
    if (request.action === 'create' && !previous) {
      qwenGoals.set(sessionId, { goalId: 'fixture', revision: 1, objective: request.objective!, status: 'active',
        turnCount: 2, turnBudget: 8, activeTimeMs: 8000, activeTimeBudgetMs: 600_000 });
    } else if (previous && request.action === 'edit') {
      previous.revision++;
      if (request.objective === 'Simulate a conflict') {
        previous.objective = 'Changed elsewhere';
        throw RequestError.invalidParams('Stale Qwen goal');
      }
      previous.objective = request.objective!;
    } else if (previous && request.action === 'clear') qwenGoals.delete(sessionId);
    else if (previous && ['pause', 'resume'].includes(request.action)) previous.status = request.action === 'pause' ? 'paused' : 'active';
    else throw RequestError.invalidParams('Unexpected Qwen action');
    const snapshot = { v: 2, goal: qwenGoals.get(sessionId) ?? null, activity: 'idle' };
    if (request.action !== 'edit') await client.notify('session/update', { sessionId, update: {
      sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '' }, _meta: { goalState: snapshot },
    } });
    return { snapshot };
  })
  .onRequest('_session/goal', value => value as { sessionId: string; action: string; objective?: string }, async ({ params }) => {
    if (!goalActions.includes(params.action)) throw RequestError.invalidParams('Unsupported goal action');
    if (params.objective === 'Reject this goal') throw RequestError.invalidParams('Rejected goal');
    if (params.objective === 'Unconfirmed goal') return {};
    if (params.objective === 'Delayed goal') await new Promise(resolve => setTimeout(resolve, 100));
    if (params.action === 'set') objectives.set(params.sessionId, params.objective!);
    if (params.action === 'clear') objectives.delete(params.sessionId);
    const goal = params.action === 'clear' ? null : {
      objective: objectives.get(params.sessionId) || 'Verify service recovery and stability',
      status: params.action === 'pause' ? 'paused' : 'active', createdAt: 100,
      tokensUsed: 1240, tokenBudget: 5000, timeUsedSeconds: 125,
    };
    await client.notify('session/update', { sessionId: params.sessionId, update: {
      sessionUpdate: 'session_info_update', _meta: { jetbrains: { air: { version: 1, goal } } },
    } });
    return {};
  })
  .onRequest('_session/async_task/stop', value => value as {sessionId: string; asyncTaskId: string}, async ({ params }) => {
    if (fake.stoppableTasks.get(params.sessionId) !== params.asyncTaskId) throw RequestError.invalidParams('Unknown task');
    fake.stoppableTasks.delete(params.sessionId);
    await client.notify('session/update', { sessionId: params.sessionId, update: { sessionUpdate: 'async_task_state_update',
      asyncTaskId: params.asyncTaskId, state: 'stopped' } });
    await client.notify('session/update', { sessionId: params.sessionId, update: { sessionUpdate: 'async_task_state_update',
      asyncTaskId: params.asyncTaskId, state: 'running' } });
    return {};
  })
  .onRequest('initialize', ({ params }) => fake.initialize(params))
  .onRequest('authenticate', ({ params, requestId }) => fake.authenticate(params.methodId, requestId))
  .onRequest('logout', () => fake.logout())
  .onRequest('session/new', ({ params }) => fake.newSession(params))
  .onRequest('session/load', ({ params }) => fake.loadSession(params))
  .onRequest('session/resume', ({ params }) => fake.resumeSession(params))
  .onRequest('session/list', () => fake.listSessions())
  .onRequest('session/fork', () => fake.unstable_forkSession())
  .onRequest('session/delete', () => fake.deleteSession())
  .onRequest('session/close', () => fake.closeSession())
  .onRequest('session/set_mode', () => fake.setSessionMode())
  .onRequest('session/set_config_option', ({ params }) => fake.setSessionConfigOption(params))
  .onRequest('session/prompt', ({ params }) => fake.prompt(params))
  .onNotification('session/cancel', ({ params }) => fake.cancel(params))
  .onRequest('*', ({ method, params }) => {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw RequestError.invalidParams('Extension params must be an object');
    }
    return fake.extMethod(method, params);
  })
  .connect(ndJsonStream(
    Writable.toWeb(process.stdout),
    Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>,
  ));
