'use strict';

import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

export const harnessUsage = `farming harness prime [--owner <owner>] [--scope all|kanban|general]
  farming harness overview [--owner <owner>]
  farming harness proposal list [--status draft|verified|applied|rejected] [--scope kanban|general]
  farming harness proposal show <id>
  farming harness proposal create --file <proposal.json>
  farming harness proposal create --title <text> --slug <slug> --scope kanban|general --body-file <path>
    [--summary <text>] [--traces <id,...>] [--rationale <text>] [--non-goals <text>] [--owner <owner>] [--by <actor>]
  farming harness proposal apply <id> [--note <text>] [--by <actor>]
  farming harness proposal reject <id> [--note <text>]
  farming harness eval case list [--scope all|kanban|general]
  farming harness eval case add --file <case.json>
  farming harness eval case remove <id>
  farming harness eval run [--proposal <id>] [--cases <id,...>] [--runner codex|claude|custom]
    [--model <name>] [--effort <level>] [--custom-cmd <cmd>] [--owner <owner>]
  farming harness eval runs [--limit <n>]
  farming harness eval show <runId>
  farming harness distill-prompt [--scope all|kanban|general] [--tag <tag>] [--since <duration>]`;

type Request = <T>(path: string, options?: { method: string; body?: unknown; timeoutMs?: number }) => Promise<T>;

function buildDistillPrompt(options: { scope: string; tag?: string; since?: string }): string {
  const filterBits = [
    options.tag ? `--tag ${options.tag}` : '',
    options.since ? `--since ${options.since}` : '',
  ].filter(Boolean).join(' ');
  return [
    '# Farming Autonomous Harness Distillation & Verification Protocol',
    '',
    'You are improving the active Farming Harness from real archived session traces.',
    `Target scope: ${options.scope} (covers both Kanban staged delivery and General dev/review/efficiency execution).`,
    '',
    '## Step 1: Inspect Archived Traces',
    `1. List archived traces: \`farming session archive list ${filterBits} --json\``,
    '2. Export and read raw trace files directly (do not rely on lossy summaries):',
    '   `farming session archive export <archiveId> --out /tmp/trace-<archiveId>`',
    '3. Look for concrete external feedback signals in raw traces:',
    '   - Repeated human steering/correction prompts (where the user had to redirect or repeat constraints)',
    '   - Tool, command, context, or token waste (re-reading whole files, blind retries, speculative broad edits)',
    '   - Kanban workflow discipline gaps (skipping verification, missing design invariants, stale revision writes)',
    '   - General code review or verification blind spots (claiming done without real checks, unrelated diffs)',
    '',
    '## Step 2: Tag Each Inspected Trace',
    'Tag every inspected archive with crisp lowercase tags and a one-sentence factual note:',
    '`farming session archive tag <archiveId> --add <tag1,tag2> --note "<factual observation>"`',
    'Suggested tags: `human-steer`, `token-waste`, `tool-retry`, `verify-gap`, `scope-creep`, `review-miss`, `kanban-discipline`, `good-execution`, `eval-worthy`.',
    '',
    '## Step 3: Distill Minimal, High-Signal Harness Proposal(s)',
    '1. Read current guides: `farming harness prime --json`',
    '2. Distill only durable, generalizable rules supported by concrete trace evidence. Explicitly list non-goals so rules do not overfit one incident.',
    '3. Create a proposal: `farming harness proposal create --file <proposal.json>`',
    '',
    '## Step 4: Verify in a Dedicated Evaluation Environment Before Applying',
    '1. Extract minimal reproducible eval case(s) with deterministic sealed checks (`farming harness eval case add --file <case.json>`).',
    '2. Run Baseline vs Candidate A/B evaluation on a dedicated Farming installation configured for trusted evaluations:',
    '   `farming harness eval run --proposal <proposalId> --cases <caseId,...>`',
    '3. Apply only when verified (or leave as draft/verified for human review in Farming Kanban -> Harness).',
  ].join('\n');
}

export async function runHarnessCli(args: string[], request: Request): Promise<unknown> {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      owner: { type: 'string' },
      scope: { type: 'string' },
      scenario: { type: 'string' },
      visibility: { type: 'string' },
      status: { type: 'string' },
      file: { type: 'string' },
      title: { type: 'string' },
      summary: { type: 'string' },
      slug: { type: 'string' },
      'body-file': { type: 'string' },
      traces: { type: 'string' },
      rationale: { type: 'string' },
      'non-goals': { type: 'string' },
      note: { type: 'string' },
      by: { type: 'string' },
      proposal: { type: 'string' },
      cases: { type: 'string' },
      runner: { type: 'string' },
      model: { type: 'string' },
      effort: { type: 'string' },
      'custom-cmd': { type: 'string' },
      limit: { type: 'string' },
      tag: { type: 'string' },
      since: { type: 'string' },
    },
  });

  const [command, sub, arg] = positionals;
  if (!command || command === 'help') {
    return { usage: harnessUsage };
  }

  const queryPath = (pathname: string, params: Record<string, string | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, v);
    }
    return pathname + (qs.size ? `?${qs.toString()}` : '');
  };

  if (command === 'prime') {
    return request(queryPath('/api/kanban/prime', { owner: values.owner, scope: values.scope }));
  }
  if (command === 'overview') {
    return request(queryPath('/api/harness/overview', { owner: values.owner, scenario: values.scenario }));
  }
  if (command === 'distill-prompt') {
    return {
      prompt: buildDistillPrompt({
        scope: values.scope || 'all',
        tag: values.tag,
        since: values.since,
      }),
    };
  }

  if (command === 'proposal') {
    if (sub === 'list' || sub === 'ls') {
      return request(queryPath('/api/harness/proposals', { status: values.status, scope: values.scope, scenario: values.scenario }));
    }
    if (sub === 'show') {
      if (!arg) throw new Error('Proposal ID is required.');
      return request(`/api/harness/proposals/${encodeURIComponent(arg)}`);
    }
    if (sub === 'create') {
      let body: Record<string, unknown>;
      if (values.file) {
        body = JSON.parse(await readFile(values.file, 'utf8')) as Record<string, unknown>;
      } else {
        if (!values.title || !values.slug || !values['body-file']) {
          throw new Error('Provide --file <proposal.json> or --title, --slug, and --body-file.');
        }
        body = {
          title: values.title,
          summary: values.summary || '',
          scope: values.scope || 'general',
          ...(values.scenario ? { scenario: values.scenario } : {}),
          ...(values.visibility ? { visibility: values.visibility } : {}),
          targetSlug: values.slug,
          owner: values.owner || 'default',
          sourceTraceIds: values.traces ? values.traces.split(',').map(s => s.trim()).filter(Boolean) : [],
          proposedBodyMd: await readFile(values['body-file'], 'utf8'),
          rationale: values.rationale || '',
          nonGoals: values['non-goals'] || '',
          createdBy: values.by || process.env.FARMING_AGENT_ID || 'agent',
        };
      }
      return request('/api/harness/proposals', { method: 'POST', body });
    }
    if (sub === 'apply') {
      if (!arg) throw new Error('Proposal ID is required.');
      return request(`/api/harness/proposals/${encodeURIComponent(arg)}/apply`, {
        method: 'POST',
        body: { note: values.note || '', updatedBy: values.by || 'user' },
      });
    }
    if (sub === 'reject') {
      if (!arg) throw new Error('Proposal ID is required.');
      return request(`/api/harness/proposals/${encodeURIComponent(arg)}/reject`, {
        method: 'POST',
        body: { note: values.note || '' },
      });
    }
    throw new Error(`Unknown proposal subcommand "${String(sub)}".\n${harnessUsage}`);
  }

  if (command === 'eval') {
    if (sub === 'case') {
      const caseAction = arg;
      const caseId = positionals[3];
      if (caseAction === 'list' || caseAction === 'ls') {
        return request(queryPath('/api/harness/eval/cases', { scope: values.scope, scenario: values.scenario }));
      }
      if (caseAction === 'add') {
        if (!values.file) throw new Error('--file <case.json> is required.');
        const body = JSON.parse(await readFile(values.file, 'utf8')) as Record<string, unknown>;
        return request('/api/harness/eval/cases', { method: 'POST', body });
      }
      if (caseAction === 'remove' || caseAction === 'rm') {
        if (!caseId) throw new Error('Eval case ID is required.');
        return request(`/api/harness/eval/cases/${encodeURIComponent(caseId)}`, { method: 'DELETE' });
      }
      throw new Error(`Unknown eval case subcommand "${String(caseAction)}".\n${harnessUsage}`);
    }
    if (sub === 'runs') {
      return request(queryPath('/api/harness/eval/runs', { limit: values.limit, scenario: values.scenario }));
    }
    if (sub === 'show') {
      if (!arg) throw new Error('Eval run ID is required.');
      return request(`/api/harness/eval/runs/${encodeURIComponent(arg)}`);
    }
    if (sub === 'run') {
      const body: Record<string, unknown> = {
        ...(values.proposal ? { proposalId: values.proposal } : {}),
        ...(values.scenario ? { scenario: values.scenario } : {}),
        ...(values.visibility ? { visibility: values.visibility } : {}),
        ...(values.cases ? { caseIds: values.cases.split(',').map(s => s.trim()).filter(Boolean) } : {}),
        runner: values.runner || 'codex',
        ...(values.model ? { model: values.model } : {}),
        ...(values.effort ? { effort: values.effort } : {}),
        ...(values['custom-cmd'] ? { customCmd: values['custom-cmd'] } : {}),
        ...(values.owner ? { owner: values.owner } : {}),
      };
      return request('/api/harness/eval/runs', { method: 'POST', body, timeoutMs: 900_000 });
    }
    throw new Error(`Unknown eval subcommand "${String(sub)}".\n${harnessUsage}`);
  }

  throw new Error(`Unknown harness subcommand "${command}".\n${harnessUsage}`);
}
