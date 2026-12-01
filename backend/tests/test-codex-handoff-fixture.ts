import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const source = fs.readFileSync(path.resolve('tests/e2e/fixtures/fake-codex-handoff.cjs'), 'utf8');
const fixtureSessionId = '00000000-0000-4000-8000-000000000001';
const resumedSessionId = '00000000-0000-4000-8000-000000000002';

function runFixture(argumentsList: string[]) {
  let inputHandler: (chunk: string) => void = () => { throw new Error('Fixture input was not registered'); };
  let output = '';
  const writes = new Map<string, string>();
  const fakeFs = {
    readFileSync: () => JSON.stringify({ sessionId: fixtureSessionId }),
    watch: () => ({ close() {} }),
    appendFileSync: (filename: string, text: string) => writes.set(filename, (writes.get(filename) || '') + text),
    mkdirSync() {},
    writeFileSync: (filename: string, text: string) => writes.set(filename, text),
  };
  const fakeProcess = {
    argv: ['node', 'fake-codex-handoff.cjs', ...argumentsList],
    env: { CODEX_HOME: '/fixture/provider-home' },
    cwd: () => '/fixture/workspace',
    stdout: { write: (text: string) => { output += text; } },
    stdin: {
      setRawMode() {},
      setEncoding() {},
      on: (_event: string, handler: (chunk: string) => void) => { inputHandler = handler; },
    },
  };
  vm.runInNewContext(source, {
    require: (moduleName: string) => {
      if (moduleName === 'node:fs') return fakeFs;
      if (moduleName === 'node:path') return path;
      throw new Error(`Unexpected fixture module: ${moduleName}`);
    },
    process: fakeProcess,
  }, { timeout: 1_000 });
  inputHandler('/status\r');
  inputHandler('\x1b[200~Read the exact resumed conversation\x1b[201~\r');
  return { output, writes };
}

for (const argumentsList of [[], ['resume', '-c', 'model_provider="openai"', '-C', '/fixture/workspace', resumedSessionId]]) {
  const expectedSessionId = argumentsList.length ? resumedSessionId : fixtureSessionId;
  const result = runFixture(argumentsList);
  assert(result.output.includes(`Session: ${expectedSessionId}\r\n`));
  const historyFilename = path.join('/fixture/provider-home', 'sessions', `rollout-${expectedSessionId}.jsonl`);
  const history = JSON.parse(result.writes.get(historyFilename) || '{}');
  assert.equal(history.payload.id, expectedSessionId, 'status and materialized native history must use the same Session');
  assert.equal(history.payload.cwd, '/fixture/workspace');
  assert.equal(result.writes.get('handoff-prompts.jsonl'), '"Read the exact resumed conversation"\n');
}
for (const argumentsList of [['resume'], ['resume', fixtureSessionId, resumedSessionId]]) {
  assert.throws(() => runFixture(argumentsList), /exactly one resume Session UUID/);
}
console.log('Codex handoff fixture preserves the resumed Session in status and history.');
