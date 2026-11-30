import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { claimAction, kanbanAction } from './kanban-actions.cjs';

export const kanbanUsage = `farming kanban board | ready | replay | agents [id] [--after <cursor>] | show <id> | log <id>
  farming kanban create <id> --title <text> [--file <item.json>]
  farming kanban claim <id>|--next [--role author|reviewer|refine] [--focus <text>]
  farming kanban release <id>
  farming kanban stage <id> <stage> --reason <text> [--turns <n>] [--tokens <n>]
  farming kanban substep <id> <stage> <step> --status <status> --reason <text>
  farming kanban append|comment <id> --body <markdown>
  farming kanban doc <id> --type design|walkthrough|test_report --body <markdown>
  farming kanban move <id> <column> --reason <text>
  farming kanban close|reopen <id> --reason <text>
  Add --agent-id <id> outside a Farming agent session. Use --if-version <n> to match an observed revision.`;

type Request = <T>(path: string, options?: { method: string; body: unknown }) => Promise<T>;

export async function runKanbanCli(args: string[], request: Request) {
  const { positionals: [op, id, stage, step, ...extra], values } = parseArgs({ args, allowPositionals: true,
    options: { after: { type: 'string' }, next: { type: 'boolean' }, title: { type: 'string' }, file: { type: 'string' }, focus: { type: 'string' }, body: { type: 'string' },
      role: { type: 'string' }, type: { type: 'string' }, reason: { type: 'string' }, status: { type: 'string' }, 'agent-id': { type: 'string' },
      'if-version': { type: 'string' }, turns: { type: 'string' }, tokens: { type: 'string' } } });
  if (values.after !== undefined && (op !== 'agents' || id)) throw new Error(kanbanUsage);
  if (op === 'board' || op === 'ready' || op === 'replay') {
    if (id || values.next) throw new Error(kanbanUsage);
    return request('/api/kanban/' + op);
  }
  if (op === 'agents') {
    if (stage || values.next) throw new Error(kanbanUsage);
    const query = id ? new URLSearchParams({ id }) : new URLSearchParams(values.after ? { after: values.after } : {});
    return request('/api/kanban/agents' + (query.size ? '?' + query : ''));
  }
  const actor = values['agent-id'] || process.env.FARMING_AGENT_ID;
  if (values.next) {
    if (op !== 'claim' || id || values['if-version']) throw new Error(kanbanUsage);
    const action = claimAction.parse({ op, actor, focus: values.focus, role: values.role });
    return request('/api/kanban/claim', { method: 'POST', body: action });
  }
  if (!id || !/^[\w-]{1,128}$/.test(id) || extra.length) throw new Error(kanbanUsage);
  const path = '/api/kanban/items/' + id;
  if (op === 'show' || op === 'log') {
    if (stage) throw new Error(kanbanUsage);
    const item = await request<{ timeline?: unknown[] }>(path);
    return op === 'show' ? item : item.timeline || [];
  }
  if (op === 'create' || op === 'add') {
    if (stage) throw new Error(kanbanUsage);
    const input = values.file ? JSON.parse(await readFile(values.file, 'utf8')) : {};
    if ((input.id && input.id !== id) || !(values.title || input.title)) throw new Error('A matching item ID and a title are required');
    return request(path, { method: 'PUT', body: { expected_version: 0, item: { column: 'backlog', ...input, id, title: values.title || input.title } } });
  }
  if ((op !== 'substep' && step) || (stage && !['stage', 'substep', 'move'].includes(op || ''))) throw new Error(kanbanUsage);
  const action = kanbanAction.parse({ op: op === 'close' || op === 'reopen' ? 'move' : op, actor,
    stage, step, column: op === 'close' ? 'done' : op === 'reopen' ? 'backlog' : stage, type: values.type,
    status: values.status, role: values.role, focus: values.focus, reason: values.reason, body: values.body,
    turns: values.turns === undefined ? undefined : Number(values.turns),
    tokens: values.tokens === undefined ? undefined : Number(values.tokens) });
  const expected = values['if-version'] === undefined
    ? (await request<{ version: number }>(path)).version : Number(values['if-version']);
  if (!Number.isSafeInteger(expected) || expected < 1) throw new Error('Expected a positive --if-version');
  return request(path + '/actions', { method: 'POST', body: { expected_version: expected, action } });
}
