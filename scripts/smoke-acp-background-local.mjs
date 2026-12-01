#!/usr/bin/env node
// Run after preparing the ACP vendor. Requires the Pi, Qwen and OpenCode CLIs
// on PATH. Pass provider names to exercise a subset. Model traffic is loopback.
// Pass opencode-child to test OpenCode 2 child interactions. FARMING_OPENCODE_BIN
// can select an existing OpenCode binary for either OpenCode scenario.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const require = createRequire(import.meta.url);
const { AcpRuntime } = require('../backend/acp-runtime.cjs');
const { getProviderAdapter } = require('../backend/provider-adapters.cjs');
const supported = ['pi', 'qwen', 'opencode'];
const selectable = [...supported, 'opencode-child'];
const requested = process.argv.slice(2);
const providers = requested.length ? [...new Set(requested)] : supported;
assert(providers.every(provider => selectable.includes(provider)), `Choose from ${selectable.join(', ')}`);
const model = 'farming-smoke-local';
const dummyKey = 'local-fixture';
const filename = 'background-proof.txt';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-acp-background-local-'));
const fixtures = new Map();
const PiExtension = `export default function (pi) {
  let scheduled = false;
  pi.on('agent_end', () => {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => pi.sendUserMessage('Run the isolated shell verification now'), 750);
  });
}`;

function configure(provider, providerHome, baseURL, env) {
  const write = (filename, data) => fs.writeFileSync(path.join(providerHome, filename), JSON.stringify(data));
  if (provider === 'pi') {
    write('models.json', { providers: { farming: { baseUrl: baseURL, api: 'openai-completions', apiKey: dummyKey,
      models: [{ id: model, contextWindow: 32000, maxTokens: 128, reasoning: false }] } } });
    write('settings.json', { defaultProvider: 'farming', defaultModel: model, defaultThinkingLevel: 'off' });
    fs.mkdirSync(path.join(providerHome, 'extensions'));
    fs.writeFileSync(path.join(providerHome, 'extensions', 'wake.js'), PiExtension);
  } else if (provider === 'qwen') {
    env.FARMING_SMOKE_DUMMY_KEY = dummyKey;
    write('settings.json', { $version: 4, security: { auth: { selectedType: 'openai' } }, model: { name: model },
      modelProviders: { openai: [{ id: model, baseUrl: baseURL, envKey: 'FARMING_SMOKE_DUMMY_KEY', generationConfig: { maxRetries: 0 } }] } });
  } else if (provider === 'opencode-child') {
    write('opencode.json', { update: 'disable', model: `farming/${model}`, permission: { '*': 'allow' },
      experimental: { subagent_depth: 3 },
      providers: { farming: { name: 'Farming fixture', package: 'aisdk:@ai-sdk/openai-compatible',
        settings: { baseURL, apiKey: dummyKey }, models: { [model]: { name: model,
          capabilities: { tools: true, input: ['text'], output: ['text'] },
          limit: { context: 32000, output: 128 } } } } } });
  } else {
    write('opencode.json', { model: `farming/${model}`, enabled_providers: ['farming'], permission: 'allow',
      provider: { farming: { npm: '@ai-sdk/openai-compatible', options: { baseURL, apiKey: dummyKey },
        models: { [model]: { name: model, tool_call: true, limit: { context: 32000, output: 128 } } } } } });
  }
}

const rootPrompt = 'Prepare a handover for this checkout.';
const middlePrompt = 'Coordinate the checkout report review.';
const leafPrompt = 'Ask the maintainer which report to inspect and read it in this checkout.';

const reportFiles = ['compile.log', 'unit.log'];
const handover = 'The checkout review has been assigned.';

async function childCompletion(prompt, tools, scenario) {
  const users = JSON.stringify(prompt.messages.filter(message => message.role === 'user'));
  const group = [leafPrompt, middlePrompt, rootPrompt].find(marker => users.includes(marker));
  if (!group || !tools.length) return { text: 'Nested smoke' };
  const step = scenario.calls.get(group) || 0;
  scenario.calls.set(group, step + 1);
  if (group === rootPrompt) {
    if (step === 0) return { tool: 'subagent', args: { agent: 'general', description: 'Coordinate review', prompt: middlePrompt } };
    await scenario.finishRoot.promise;
    return { text: handover };
  }
  if (group === middlePrompt) {
    if (step === 0) return { tool: 'subagent', args: { agent: 'general', description: 'Inspect report', prompt: leafPrompt, background: true } };
    return { text: 'The report reviewer will collect the result.' };
  }
  if (step === 0) {
    await scenario.askLeaf.promise;
    return { tool: 'question', args: { questions: [{ question: 'Which report should I read?', header: 'Checkout report', custom: false,
      options: reportFiles.map(label => ({ label, description: `Inspect ${label} in this checkout` })) }] } };
  }
  const lastToolResult = JSON.stringify(prompt.messages.findLast(message => message.role === 'tool')?.content);
  if (step === 1) {
    const selected = reportFiles.filter(file => lastToolResult?.includes(file));
    assert.equal(selected.length, 1, 'the leaf must receive one report choice');
    scenario.reportToRead = selected[0];
    return { tool: 'read', args: { path: scenario.reportToRead } };
  }
  const receipt = lastToolResult?.match(/checkout receipt ([0-9a-f-]{36})/);
  assert(receipt, 'the report must contain a checkout receipt');
  return { text: `Reviewed ${scenario.reportToRead}: ${receipt[1]}` };
}

const server = http.createServer(async (request, response) => {
  const [, provider] = request.url.split('/');
  const fixture = fixtures.get(provider);
  if (!fixture || request.method !== 'POST' || request.url !== `/${provider}/v1/chat/completions`) {
    response.writeHead(404).end();
    return;
  }
  try {
    let body = '';
    for await (const chunk of request) body += chunk;
    const prompt = JSON.parse(body);
    assert.equal(prompt.model, model);
    const usage = { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 };
    const completion = { id: `chatcmpl-${++fixture.requests}`, created: 1, model };
    assert(fixture.requests <= 12, 'Unexpected model request loop');
    if (!prompt.stream) {
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        ...completion, object: 'chat.completion', usage,
        choices: [{ index: 0, message: { role: 'assistant', content: 'Background check' }, finish_reason: 'stop' }],
      }));
      return;
    }

    const tools = (prompt.tools || []).map(tool => tool.function.name);
    const shell = tools.find(name => /^(bash|run_shell_command)$/i.test(name));
    const childPrompt = `FARMING_CHILD_PROOF: Run exactly this shell command: ${fixture.command}`;
    const lastUser = prompt.messages.findLast(message => message.role === 'user');
    const qwenChild = provider === 'qwen' && JSON.stringify(lastUser).includes('FARMING_CHILD_PROOF');
    let functionCall;
    let text = 'DONE';
    if (fixture.child) {
      const next = await childCompletion(prompt, tools, fixture.child);
      if (next.tool) {
        assert(tools.includes(next.tool), `OpenCode did not offer ${next.tool}`);
        functionCall = { name: next.tool, arguments: JSON.stringify(next.args) };
      } else text = next.text;
    } else if (provider === 'qwen' && !fixture.startedChild) {
      assert(tools.includes('agent'), 'Qwen did not offer its background agent tool');
      fixture.startedChild = true;
      functionCall = { name: 'agent', arguments: JSON.stringify({ description: 'Write isolated proof',
        prompt: childPrompt, subagent_type: 'general-purpose', run_in_background: true }) };
    } else if (shell && !fixture.ranShell && (qwenChild || provider !== 'qwen')
      && (provider !== 'pi' || JSON.stringify(lastUser).includes('isolated shell verification'))) {
      fixture.ranShell = true;
      const args = { command: fixture.command };
      if (provider !== 'pi') args.description = 'Write isolated proof after a delay';
      if (provider === 'qwen') args.is_background = true;
      functionCall = { name: shell, arguments: JSON.stringify(args) };
    }

    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const send = value => response.write(`data: ${JSON.stringify({ ...completion, object: 'chat.completion.chunk', ...value })}\n\n`);
    const delta = functionCall ? { tool_calls: [{ index: 0, type: 'function', id: `call_${fixture.requests}`, function: functionCall }] }
      : { content: text };
    send({ choices: [{ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: null }] });
    send({ choices: [{ index: 0, delta: {}, finish_reason: functionCall ? 'tool_calls' : 'stop' }] });
    send({ choices: [], usage });
    response.end('data: [DONE]\n\n');
  } catch (error) {
    fixture.error = error;
    response.writeHead(500).end();
  }
});

async function waitFor(read, label) {
  const deadline = Date.now() + 15000;
  do {
    const value = read();
    if (value) return value;
    await delay(25);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${label}`);
}

async function verifyChild(runtime, agentId, fixture, earlyQuestion) {
  const read = () => runtime.getSession(agentId);
  assert.match(read().agentInfo.version, /^2\./, 'The child smoke requires OpenCode 2');
  const result = runtime.prompt(agentId, [{ type: 'text', text: rootPrompt }]);
  void result.catch(() => {});
  if (!earlyQuestion) {
    await waitFor(() => read().chatTurn?.status === 'completed', 'root completion');
    fixture.child.askLeaf.resolve();
  }
  const question = await waitFor(() => read().pendingElicitation, 'nested OpenCode question');
  assert.match(question.message, /^Inspect report:/);
  assert.equal(question.sessionId, read().sessionId);
  if (earlyQuestion) {
    fixture.child.finishRoot.resolve();
    await waitFor(() => JSON.stringify(read().entries).includes(handover), 'root final message');
    await delay(200);
    assert.equal(read().chatTurn.status, 'active', 'OpenCode ACP holds its root request for a question already queued');
  } else assert.equal(read().chatTurn.status, 'completed');
  runtime.respondElicitation(agentId, question.requestId, 'accept', { q0: fixture.child.selected });
  await waitFor(() => read().chatTurn?.status === 'completed', 'root turn after the answer');
  assert.equal((await result).stopReason, 'end_turn');
  const [middle] = (await runtime.listSubagents(agentId)).children;
  assert(middle, 'OpenCode did not announce the middle session');
  const leafId = await waitFor(() => runtime.getSubagentTranscriptSession(agentId, middle.sessionId)?.entries
    .find(entry => entry._meta?.subagent_session_info?.session_id)?._meta.subagent_session_info.session_id,
  'the middle session linking to the leaf');
  const childReport = `Reviewed ${fixture.child.selected}: ${fixture.child.receipt}`;
  const hasReport = entries => entries.some(entry => entry.role === 'assistant'
    && entry.content?.some(part => part.type === 'text' && part.text === childReport));
  await waitFor(() => {
    if (fixture.error) throw fixture.error;
    return hasReport(runtime.getSubagentTranscriptSession(agentId, leafId)?.entries ?? []);
  }, 'review in the leaf transcript');
  assert(!hasReport(read().entries), 'the parent transcript must keep its own handover');
  assert.equal(read().entries.find(entry => entry.id === question.requestId)?.status, 'answered');
  console.log(JSON.stringify({ provider: 'opencode', version: read().agentInfo.version,
    questionTiming: earlyQuestion ? 'before-root-completion' : 'after-root-completion', report: fixture.child.selected, checkoutVerified: true }));
}

async function verifyOpenCodeWorkspaces(runtime, options, fixtureDir) {
  const sibling = path.join(options.projectWorkspace, 'sibling-checkout');
  const otherProject = path.join(fixtureDir, 'other-project');
  const otherCheckout = path.join(otherProject, 'checkout');
  fs.mkdirSync(sibling);
  fs.mkdirSync(otherCheckout, { recursive: true });
  const siblingId = `${options.agentId}-sibling`;
  const otherId = `${options.agentId}-other`;
  await runtime.prepareAgent({ ...options, agentId: siblingId, cwd: sibling });
  await runtime.prepareAgent({ ...options, agentId: otherId, cwd: otherCheckout, projectWorkspace: otherProject });
  const pid = agentId => runtime.bindings.get(agentId).child.pid;
  assert.equal(pid(siblingId), pid(options.agentId), 'OpenCode shares one ACP process for checkouts of the same Project');
  assert.notEqual(pid(otherId), pid(options.agentId), 'another Project must use its own ACP process');
  for (const [agentId, cwd] of [[options.agentId, options.cwd], [siblingId, sibling], [otherId, otherCheckout]]) {
    assert.equal(runtime.getSessionRequestOptions(agentId).cwd, cwd);
  }
}

async function verify(provider, port, earlyQuestion = false) {
  const childSmoke = provider === 'opencode-child';
  const adapter = getProviderAdapter(childSmoke ? 'opencode' : provider);
  const fixtureDir = path.join(root, earlyQuestion ? `${provider}-early` : provider);
  const home = path.join(fixtureDir, 'home');
  const providerHome = path.join(home, adapter.usage.defaultHomeDirectory);
  const configDir = path.join(fixtureDir, 'config');
  const projectWorkspace = path.join(fixtureDir, 'workspace');
  const cwd = adapter.id === 'opencode' ? path.join(projectWorkspace, 'checkout') : projectWorkspace;
  for (const dir of [providerHome, configDir, cwd]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const proof = path.join(cwd, filename);
  const marker = randomUUID();
  const fixture = { requests: 0, command: `sleep 2; printf '%s' '${marker}' > ${filename}` };
  if (childSmoke) {
    const selected = earlyQuestion ? 'compile.log' : 'unit.log';
    for (const file of reportFiles) {
      fs.writeFileSync(path.join(cwd, file), `checkout receipt ${file === selected ? marker : randomUUID()}\n`);
    }
    fixture.child = { selected, receipt: marker, calls: new Map(), finishRoot: Promise.withResolvers(), askLeaf: Promise.withResolvers() };
    if (earlyQuestion) fixture.child.askLeaf.resolve();
    else fixture.child.finishRoot.resolve();
  }
  fixtures.set(provider, fixture);
  const env = { PATH: process.env.PATH, HOME: home, TMPDIR: path.dirname(home), NO_COLOR: '1',
    XDG_DATA_HOME: path.join(home, 'xdg-data'), XDG_CONFIG_HOME: path.join(home, 'xdg-config'),
    XDG_CACHE_HOME: path.join(home, 'xdg-cache'), XDG_STATE_HOME: path.join(home, 'xdg-state'),
    OPENCODE_DISABLE_AUTOUPDATE: 'true', OPENCODE_DISABLE_MODELS_FETCH: 'true', OPENCODE_DISABLE_DEFAULT_PLUGINS: 'true',
    [adapter.homeEnvKey]: providerHome };
  configure(provider, providerHome, `http://127.0.0.1:${port}/${provider}/v1`, env);
  const runtime = new AcpRuntime({ initializeTimeoutMs: 15000, sessionSetupTimeoutMs: 15000, requestTimeoutMs: 15000 });
  let timeout;
  try {
    const executable = adapter.id === 'opencode' ? process.env.FARMING_OPENCODE_BIN || adapter.executable : adapter.executable;
    const options = { agentId: provider, provider: adapter.id, executable, configDir,
      projectWorkspace, cwd, providerHomePath: providerHome, approvalMode: 'full', env };
    const prepared = await runtime.prepareAgent(options);
    assert(prepared.sessionId, `${provider} did not open the isolated session`);
    if (adapter.id === 'opencode') await verifyOpenCodeWorkspaces(runtime, options, fixtureDir);
    if (childSmoke) {
      await verifyChild(runtime, provider, fixture, earlyQuestion);
      return;
    }
    let activeBeforeProof = false;
    let autonomousTurn = false;
    let idleBeforeProof = false;
    runtime.on('agent-runtime', event => {
      if (fs.existsSync(proof)) return;
      if (event.state === 'idle') idleBeforeProof = true;
      if (event.state === 'working') activeBeforeProof = true;
      if (event.state === 'working' && event.providerTurnId && idleBeforeProof) autonomousTurn = true;
    });
    const result = await Promise.race([
      runtime.prompt(provider, [{ type: 'text', text: 'Perform the isolated background working check.' }]),
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error(`${provider} foreground deadline exceeded`)), 20000); }),
    ]);
    assert.equal(result.stopReason, 'end_turn');
    const deadline = Date.now() + 16000;
    while ((!fs.existsSync(proof) || runtime.getSession(provider).state !== 'idle') && Date.now() < deadline) await delay(35);
    if (fixture.error) throw fixture.error;
    assert(activeBeforeProof && fixture.ranShell, `${provider} did not run the proof command`);
    assert(fs.existsSync(proof), `${provider} did not write the file proof`);
    assert.equal(fs.readFileSync(proof, 'utf8'), marker);
    assert.equal(runtime.getSession(provider).state, 'idle');
    if (provider === 'opencode') assert(!idleBeforeProof, 'OpenCode reported idle before the tool produced its result');
    else assert(autonomousTurn, `${provider} did not report its autonomous turn after foreground idle`);
    console.log(JSON.stringify({ provider, upstream: 'loopback model fixture', autonomousTurn, fileProof: true }));
  } finally {
    fixture.child?.askLeaf.resolve();
    fixture.child?.finishRoot.resolve();
    clearTimeout(timeout);
    await runtime.dispose();
  }
}

try {
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const results = await Promise.allSettled(providers.map(async provider => {
    await verify(provider, server.address().port);
    if (provider === 'opencode-child') await verify(provider, server.address().port, true);
  }));
  const failures = results.flatMap(result => result.status === 'rejected' ? [result.reason] : []);
  if (failures.length) throw new AggregateError(failures, 'ACP background smoke failed');
} finally {
  server.closeAllConnections();
  server.close();
  fs.rmSync(root, { recursive: true, force: true });
}
