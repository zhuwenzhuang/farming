import { readFile, realpath } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { isKanbanDocumentKey, kanbanDefaultDocument } from '../shared/kanban.js';
import { kanbanBoardId } from '../shared/kanban-boards.js';
import { claimAction, kanbanAction, kanbanFilters, recordRequest } from './kanban-actions.cjs';

export const kanbanUsage = `farming kanban board | list | ready [--issue-type <id>] [--domain <text>] [--column <lane>] [--stage <stage>]
    [--priority high|medium|low] [--tag <tag>] [--agent <id>] [--assignee <text>] [--q <text>] [--limit <n>]
  farming kanban replay | agents [id] [--after <cursor>] | show <id> [--focus <step> [--incremental]]
  farming kanban import-replay --file <recording.json>
  farming kanban log <id> [--after <record-id>] [--limit <n>] [--kind note|evidence|correction|review]
    (paged immutable records and the readable activity timeline)
  farming kanban create <id> --title <text> [--file <item.json>]
  farming kanban claim --next [--issue-type <id>] [--role author|refine]
  farming kanban claim <id> [--role author|reviewer|refine] [--focus <text> [--incremental]]
  farming kanban release <id>
  farming kanban stage <id> <stage> --reason <text> [--turns <n>] [--tokens <n>]
  farming kanban substep <id> <stage> <step> --status <status> --reason <text>
  farming kanban append <id> --body <markdown>|--body-file <path> [--references <record-id,...>]
    [--kind note|evidence|correction|review] [--idempotency-key <key>] [--turns <n>] [--tokens <n>]
  farming kanban comment <id> --body <markdown>|--body-file <path>
  farming kanban summarize <id> --through <record-id> --if-version <n> --body <markdown>|--body-file <path>
  farming kanban update <id> [--file <patch.json>] [--title <text>] [--summary <text>] [--priority <priority>]
    [--assignee <text>] [--tags <tag,...>] [--metric <text>] [--blocked|--unblocked] [--archive|--unarchive]
  farming kanban link <id> --kind <kind> --ref <ref> --url <https-url> | --rel <relation> --target <id> [--note <text>]
  farming kanban unlink <id> --ref <ref> | --rel <relation> --target <id>
  farming kanban pin|unpin <id>
  farming kanban mute|unmute <id> [--if-version <preference-version>] (personal; preference versions start at 0)
  farming kanban doc <id> --type <document> [--body <markdown>|--body-file <path>]
    [--version <n>] (without a body, read document history)
  farming kanban summaries <id> [--version <n>] | revisions <id>
  farming kanban move <id> <column> --reason <text>
  farming kanban close <id> --reason <text> [--outcome resolved|disproved|deferred|duplicate|cancelled] [--duplicate-of <id>]
  farming kanban reopen <id> --reason <text> [--column backlog|doing|review]
  farming kanban prime [--owner <owner>] | guide [slug] [--owner <owner>] [--stage <stage>]
  farming kanban guide-update <slug> --body <markdown>|--body-file <path> [--owner <owner>]
    [--if-rev <n> --if-sha256 <digest>] [--note <text>] | --reset
  farming kanban reference <relative-harness-path>
  farming kanban boards [--project <path>]
  farming kanban bind <board> --project <path> [--project <path> ...] --harness <relative-dir> [--owner <profile>] [--if-version <n>]
  farming kanban submit <id> --ref <revision>
  farming kanban review <id> <slot> --ref <revision> --status pass|reject --reason <evidence> --if-version <n>
  farming kanban check <id> <slot> --ref <revision> --if-version <n> [--status pass|reject --reason <evidence>]
  Agents use their Project's board automatically. Use --board <board> to select a board,
  --project <path> outside a session, or --global to explicitly use the shared global board.
  Add --agent-id <id> outside a Farming agent session. Use --if-version <n> to match an observed revision.`;

type Request = <T>(path: string, options?: { method?: string; body?: unknown; headers?: Record<string, string> }) => Promise<T>;

export async function runKanbanCli(args: string[], send: Request) {
  const { positionals: [command, id, stage, step, ...extra], values } = parseArgs({ args, allowPositionals: true,
    options: {
      'issue-type': { type: 'string' }, incremental: { type: 'boolean' },
      global: { type: 'boolean' }, board: { type: 'string' }, project: { type: 'string', multiple: true }, harness: { type: 'string' },
      after: { type: 'string' }, limit: { type: 'string' }, next: { type: 'boolean' }, title: { type: 'string' },
      file: { type: 'string' }, focus: { type: 'string' }, body: { type: 'string' }, 'body-file': { type: 'string' },
      role: { type: 'string' }, type: { type: 'string' }, reason: { type: 'string' }, status: { type: 'string' },
      'agent-id': { type: 'string' }, 'if-version': { type: 'string' }, turns: { type: 'string' }, tokens: { type: 'string' },
      references: { type: 'string' }, 'idempotency-key': { type: 'string' }, through: { type: 'string' }, kind: { type: 'string' },
      domain: { type: 'string' }, column: { type: 'string' }, stage: { type: 'string' }, priority: { type: 'string' },
      outcome: { type: 'string' }, tag: { type: 'string' }, agent: { type: 'string' }, assignee: { type: 'string' },
      q: { type: 'string' }, 'include-archived': { type: 'boolean' }, all: { type: 'boolean' },
      summary: { type: 'string' }, tags: { type: 'string' }, metric: { type: 'string' }, branch: { type: 'string' }, flag: { type: 'string' },
      blocked: { type: 'boolean' }, unblocked: { type: 'boolean' }, archive: { type: 'boolean' }, unarchive: { type: 'boolean' },
      rel: { type: 'string' }, target: { type: 'string' }, ref: { type: 'string' }, url: { type: 'string' }, note: { type: 'string' },
      'duplicate-of': { type: 'string' }, version: { type: 'string' }, owner: { type: 'string' },
      'if-rev': { type: 'string' }, 'if-sha256': { type: 'string' }, ordinal: { type: 'string' }, reset: { type: 'boolean' },
    } });
  const op = command === 'ls' ? 'list' : command === 'summary' ? 'summarize' : command;
  if (extra.length) throw new Error(kanbanUsage);
  const allow = (flags: string[], positionalCount = 1) => {
    if ([id, stage, step].slice(positionalCount).some(value => value !== undefined)
      || Object.keys(values).some(key => !flags.includes(key) && key !== 'board' && key !== 'project' && key !== 'global')) throw new Error(kanbanUsage);
  };
  const number = (name: string, value: string | undefined, minimum = 0, maximum = Number.MAX_SAFE_INTEGER) => {
    if (value === undefined) return undefined;
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < minimum || Number(value) > maximum)
      throw new Error(`Expected --${name} to be an integer from ${minimum} to ${maximum}`);
    return Number(value);
  };
  const csv = (value: string | undefined) => value === undefined ? undefined : value.split(',').map(entry => entry.trim()).filter(Boolean);
  const body = async (maximum = 100000, allowEmpty = false) => {
    if (values.body !== undefined && values['body-file'] !== undefined) throw new Error('Use either --body or --body-file, not both');
    const text = values['body-file'] === undefined ? values.body : await readFile(values['body-file'], 'utf8');
    if (text === undefined || !allowEmpty && !text.trim() || text.length > maximum)
      throw new Error(`A ${allowEmpty ? '' : 'nonempty '}body of at most ${maximum} characters is required`);
    return text;
  };
  const jsonFile = async (limitMiB = 1): Promise<Record<string, unknown>> => {
    if (!values.file) return {};
    const raw = await readFile(values.file, 'utf8');
    if (Buffer.byteLength(raw) > limitMiB * 1024 * 1024) throw new Error('--file must be at most ' + limitMiB + ' MiB');
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('--file must contain a JSON object');
    return Object.fromEntries(Object.entries(parsed));
  };
  const filters = () => kanbanFilters.parse(Object.fromEntries(Object.entries({
    issue_type: values['issue-type'], domain: values.domain, column: values.column, stage: values.stage, priority: values.priority, outcome: values.outcome,
    tag: values.tag, agent: values.agent, assignee: values.assignee, q: values.q,
    limit: number('limit', values.limit, 1, 500), include_archived: values['include-archived'] ? 'true' : undefined,
  }).filter(([, value]) => value !== undefined)));
  const queryPath = (pathname: string, query: Record<string, unknown>) => {
    const search = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]));
    return pathname + (search.size ? '?' + search : '');
  };
  const prefix = '/api/kanban';
  const agent = process.env.FARMING_AGENT_ID;
  if (values.global && (values.board !== undefined || values.project || op === 'bind' || op === 'boards')) throw new Error(kanbanUsage);
  if (op === 'bind') {
    allow(['harness', 'owner', 'if-version']);
    if (!id || !kanbanBoardId.safeParse(id).success || !values.project?.length || !values.harness || values.board !== undefined) throw new Error(kanbanUsage);
    return send(prefix + '/boards/' + id, { method: 'PUT', body: {
      projects: await Promise.all(values.project.map(value => realpath(value))), harness: values.harness,
      owner: values.owner, expected_version: number('if-version', values['if-version']) ?? 0,
    } });
  }
  let board = values.global ? 'default' : values.board;
  if (board !== undefined && board !== 'default' && !kanbanBoardId.safeParse(board).success || (values.project?.length || 0) > 1) throw new Error(kanbanUsage);
  const workspace = values.project && await realpath(values.project[0]!);
  if (op === 'boards') {
    allow([], 0);
    if (board !== undefined) throw new Error(kanbanUsage);
    return send(queryPath(prefix + '/boards', { project: workspace }));
  }
  if ((agent || values.project) && (!values.global || workspace)) {
    const { boards, projectBoards = [] } = await send<{ boards: { id: string }[]; projectBoards?: { id: string }[] }>(
      queryPath(prefix + '/boards', { agent, project: workspace }));
    const choices = [...boards, ...projectBoards];
    if (board ? board !== 'default' && !choices.some(b => b.id === board) : boards.length > 1)
      throw new Error('Select a board with --board from: ' + choices.map(b => b.id).join(', '));
    board ??= choices[0]?.id;
    if (!board) throw new Error('Cannot resolve the Project board. Check the mounted Project or explicitly select --global.');
  }
  if (agent && values['agent-id'] && values['agent-id'] !== agent && board)
    throw new Error('Use the current Farming Agent identity');
  const request: Request = (url, options) => board && board !== 'default'
    ? send(prefix + '/boards/' + board + url.slice(prefix.length), agent ? { ...options, headers: { 'X-Farming-Agent-Id': agent } } : options)
    : send(url, options);
  const filterFlags = ['issue-type', 'domain', 'column', 'stage', 'priority', 'outcome', 'tag', 'agent', 'assignee', 'q', 'limit', 'include-archived', 'all'];
  if (op === 'board' || op === 'list' || op === 'ready') {
    allow(filterFlags, 0);
    return request(queryPath('/api/kanban/' + (op === 'list' ? 'items' : op), filters()));
  }
  if (op === 'replay' || op === 'prime') {
    allow(op === 'prime' ? ['owner'] : [], 0);
    return request(queryPath('/api/kanban/' + op, { owner: values.owner }));
  }
  if (op === 'import-replay') {
    allow(['file'], 0);
    if (!values.file) throw new Error('A recording --file is required');
    return request('/api/kanban/replay/import', { method: 'PUT', body: await jsonFile(16) });
  }
  if (op === 'guide') {
    allow(['owner', 'stage']);
    return request(queryPath('/api/kanban/guides', { owner: values.owner, slug: id, stage: values.stage }));
  }
  if (op === 'reference') {
    allow([]);
    if (!id || id.startsWith('/') || id.split(/[\\/]/).includes('..')) throw new Error('Expected a relative harness reference path');
    return request(queryPath('/api/kanban/harness-reference', { path: id }));
  }
  if (op === 'guide-update') {
    allow(['owner', 'if-rev', 'if-sha256', 'body', 'body-file', 'title', 'summary', 'stage', 'ordinal', 'note', 'reset']);
    if (!id || !/^[\w-]{1,128}$/.test(id)) throw new Error('Expected a guide slug');
    const revision = number('if-rev', values['if-rev'], 1);
    if ((revision === undefined) !== (values['if-sha256'] === undefined)) throw new Error('Supply --if-rev and --if-sha256 together');
    if (values['if-sha256'] !== undefined && !/^[a-f0-9]{64}$/.test(values['if-sha256'])) throw new Error('Expected a SHA-256 --if-sha256');
    if (values.reset && [values.body, values['body-file'], values.title, values.summary, values.stage, values.ordinal].some(value => value !== undefined))
      throw new Error('--reset cannot be combined with guide edits');
    const edit = {
      owner: values.owner, title: values.title, summary: values.summary, stage: values.stage,
      ordinal: number('ordinal', values.ordinal, 0, 10000), change_note: values.note,
      ...(values.reset ? { reset: true } : {}),
      ...(values.body !== undefined || values['body-file'] !== undefined ? { body_md: await body(262144, true) } : {}),
    };
    if (!values.reset && !['title', 'summary', 'stage', 'ordinal', 'body_md'].some(key => Object.entries(edit).some(([name, value]) => name === key && value !== undefined)))
      throw new Error('A guide edit or --reset is required');
    const observed = revision === undefined ? await request<{ guides: { slug: string; rev_no: number; sha256: string }[] }>(
      queryPath('/api/kanban/guides', { owner: values.owner, slug: id })) : undefined;
    const guide = observed?.guides.find(entry => entry.slug === id);
    if (revision === undefined && !guide) throw new Error('Kanban guide not found');
    return request('/api/kanban/guides/' + encodeURIComponent(id), { method: 'PUT', body: {
      ...edit, expected_rev: revision ?? guide!.rev_no, expected_sha256: values['if-sha256'] ?? guide!.sha256,
    } });
  }
  if (op === 'agents') {
    allow(['after']);
    if (id && values.after !== undefined) throw new Error(kanbanUsage);
    return request(queryPath('/api/kanban/agents', { id, after: values.after }));
  }
  const actor = values['agent-id'] || process.env.FARMING_AGENT_ID;
  if (values.next) {
    if (op !== 'claim' || id || values['if-version']) throw new Error(kanbanUsage);
    allow(['next', 'agent-id', 'focus', 'role', ...filterFlags], 0);
    const action = claimAction.parse({ op, actor, focus: values.focus, role: values.role, filters: filters() });
    return request('/api/kanban/claim', { method: 'POST', body: action });
  }
  if (!id || !/^[\w-]{1,128}$/.test(id)) throw new Error(kanbanUsage);
  if (op === 'mute' || op === 'unmute') {
    allow(['if-version', 'agent-id']);
    const preferencePath = '/api/kanban/preferences/' + id;
    const revision = number('if-version', values['if-version'])
      ?? (await request<{ version: number }>(preferencePath)).version;
    if (!Number.isSafeInteger(revision) || revision < 0) throw new Error('Expected a nonnegative preference version');
    return request(preferencePath, { method: 'PUT', body: { muted: op === 'mute', expected_version: revision } });
  }
  const path = '/api/kanban/items/' + id;
  if (op === 'show' || op === 'revisions') {
    allow(op === 'show' ? ['focus', 'incremental'] : []);
    if (values.incremental && !values.focus) throw new Error('Incremental review requires --focus');
    return request(op === 'revisions' ? path + '/revisions' : queryPath(path, { focus: values.focus, incremental: values.incremental }));
  }
  if (op === 'log') {
    allow(['after', 'limit', 'kind']);
    return request(queryPath(path + '/records', { after: values.after, limit: number('limit', values.limit, 1, 500), kind: values.kind }));
  }
  const documentType = values.type === 'test' ? 'test_report' : values.type === 'refine' ? 'walkthrough' : values.type;
  if (op === 'doc' && (!isKanbanDocumentKey(documentType) || ((!board || board === 'default')
    && !kanbanDefaultDocument.safeParse(documentType).success))) throw new Error('Expected a valid document --type for this board');
  if (op === 'summaries' || op === 'doc' && values.body === undefined && values['body-file'] === undefined) {
    allow(op === 'summaries' ? ['version'] : ['type', 'version']);
    return request(queryPath(path + (op === 'summaries' ? '/summaries' : '/docs/' + documentType), { version: number('version', values.version, 1) }));
  }
  if (op === 'create' || op === 'add') {
    allow(['title', 'file', 'domain', 'priority', 'assignee', 'tags', 'metric', 'agent-id']);
    const input = await jsonFile();
    if ((input.id && input.id !== id) || !(values.title || input.title)) throw new Error('A matching item ID and a title are required');
    return request(path, { method: 'PUT', body: { expected_version: 0, item: {
      column: 'backlog', ...input, id, title: values.title || input.title,
      ...Object.fromEntries(Object.entries({ domain: values.domain, priority: values.priority, assignee: values.assignee,
        tags: csv(values.tags), impact_metric: values.metric }).filter(([, value]) => value !== undefined)),
    } } });
  }
  const mutationFlags = ['agent-id', 'if-version'];
  const expected = async () => {
    const version = number('if-version', values['if-version'], 1) ?? (await request<{ version: number }>(path)).version;
    if (!Number.isSafeInteger(version) || version < 1) throw new Error('Expected a positive card version');
    return version;
  };
  if (op === 'append') {
    allow([...mutationFlags, 'body', 'body-file', 'references', 'idempotency-key', 'turns', 'tokens', 'kind']);
    const record = recordRequest.parse(Object.fromEntries(Object.entries({ actor, body: await body(), kind: values.kind,
      references: csv(values.references), idempotency_key: values['idempotency-key'],
      turns: number('turns', values.turns), tokens: number('tokens', values.tokens),
    }).filter(([, value]) => value !== undefined)));
    return request(path + '/records', { method: 'POST', body: { ...record, expected_version: await expected() } });
  }
  let actionInput: Record<string, unknown>;
  if (op === 'update' || op === 'pin' || op === 'unpin') {
    allow([...mutationFlags, 'reason', ...(op === 'update' ? ['file', 'title', 'summary', 'priority', 'domain', 'assignee', 'tags', 'metric', 'branch', 'flag', 'blocked', 'unblocked', 'archive', 'unarchive', 'column'] : [])]);
    if (values.blocked && values.unblocked || values.archive && values.unarchive) throw new Error('Conflicting metadata flags');
    const patch = { ...await jsonFile(), ...Object.fromEntries(Object.entries({
      title: values.title, summary: values.summary, priority: values.priority, domain: values.domain, assignee: values.assignee, tags: csv(values.tags),
      impact_metric: values.metric, branch: values.branch, flag: values.flag,
      is_blocked: values.blocked ? true : values.unblocked ? false : undefined,
      archived: values.archive ? true : values.unarchive ? false : undefined,
      pinned: op === 'pin' ? true : op === 'unpin' ? false : undefined,
    }).filter(([, value]) => value !== undefined)) };
    if (values.column !== undefined) {
      if (Object.keys(patch).length) throw new Error('Change a column separately from metadata to preserve one atomic transition');
      actionInput = { op: 'move', actor, column: values.column, reason: values.reason || 'Updated column from Kanban CLI' };
    } else {
      if (!Object.keys(patch).length) throw new Error('A metadata edit is required');
      actionInput = { op: 'update', actor, patch, reason: values.reason || 'Updated from Kanban CLI' };
    }
  } else if (op === 'link' || op === 'unlink') {
    allow([...mutationFlags, 'rel', 'target', 'ref', ...(op === 'link' ? ['kind', 'url', 'note'] : [])]);
    const relation = values.rel !== undefined || values.target !== undefined;
    if (relation ? !values.rel || !values.target || values.kind !== undefined || values.ref !== undefined || values.url !== undefined
      : !values.ref || op === 'link' && (!values.kind || !values.url)) throw new Error('Specify one complete artifact or item relation');
    if (!relation && op === 'link') {
      const url = new URL(values.url!);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Artifact URLs must use HTTP or HTTPS');
    }
    actionInput = relation ? { op, actor, rel: values.rel, target: values.target, note: values.note }
      : { op, actor, ref: values.ref, kind: values.kind, url: values.url };
  } else if (op === 'summarize') {
    allow([...mutationFlags, 'through', 'body', 'body-file']);
    if (!values.through || values['if-version'] === undefined) throw new Error('Summary requires --through and --if-version from the observed latest record');
    actionInput = { op, actor, body: await body(), through: values.through };
  } else {
    const flags: Record<string, string[]> = {
      submit: ['ref'], review: ['ref', 'status', 'reason'], check: ['ref', 'status', 'reason'],
      claim: ['focus', 'role', 'incremental'], release: [], stage: ['reason', 'turns', 'tokens'], substep: ['status', 'reason'],
      comment: ['body', 'body-file', 'kind'], doc: ['body', 'body-file', 'type'], move: ['reason'],
      close: ['reason', 'outcome', 'duplicate-of'], reopen: ['reason', 'column'],
    };
    if (!op || !flags[op]) throw new Error(kanbanUsage);
    allow([...mutationFlags, ...flags[op]], op === 'substep' ? 3 : ['stage', 'move', 'review', 'check'].includes(op) ? 2 : 1);
    if ((op === 'review' || op === 'check') && !values['if-version']) throw new Error('Provide the observed --if-version');
    if (values.incremental && (values.role !== 'reviewer' || !values.focus))
      throw new Error('Incremental review requires --role reviewer and --focus');
    actionInput = { op, actor, ref: values.ref, slot: stage, verdict: values.status, incremental: values.incremental,
      stage, step, column: op === 'close' ? 'done' : op === 'reopen' ? 'backlog' : stage, type: values.type,
      status: values.status, role: values.role, focus: values.focus, reason: values.reason, body: values.body,
      turns: number('turns', values.turns), tokens: number('tokens', values.tokens),
      ...(op === 'doc' || op === 'comment' ? { body: await body(), type: documentType, kind: values.kind } : {}),
      ...(op === 'close' ? { outcome: values.outcome || 'resolved', duplicate_of: values['duplicate-of'] } : {}),
      ...(op === 'reopen' ? { column: values.column || 'backlog' } : {}),
    };
  }
  const action = kanbanAction.parse(Object.fromEntries(Object.entries(actionInput).filter(([, value]) => value !== undefined)));
  return request(path + '/actions', { method: 'POST', body: { expected_version: await expected(), action } });
}
