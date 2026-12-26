import { parseDocument } from 'yaml';
import { z } from 'zod';
import { kanbanDocumentKey, type KanbanDetail, type KanbanStage } from '../shared/kanban.js';
import { GuideError, readHarnessText, type KanbanGuideService } from './kanban-guides.cjs';

const key = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);
const name = z.string().trim().min(1).max(120);
const step = z.union([key.transform(id => ({ id, name: id })),
  z.object({ id: key, name, reference: z.string().min(1).max(512).optional(), description: z.string().max(1024).optional(), allow_na: z.boolean().optional(),
    document: kanbanDocumentKey.optional(), required: z.boolean().optional() }).strict()]);
const check = z.union([key, z.object({ id: key, report: z.literal(true) }).strict()]);
const prompts = z.record(key, z.string().min(1).max(512)).default({});
const definition = z.object({
  id: key, name, guide: key.optional(), short_name: name.optional(),
  budget_turns: z.number().int().positive().max(1000000).optional(),
  substeps: z.array(z.union([step, z.object({ parallel: z.array(step).min(2).max(16) }).strict()])).max(64).default([]),
  reviews: z.array(key).max(16).default([]), checks: z.array(check).max(16).default([]),
  prompts, incremental: prompts,
}).strict();
const stages = z.array(definition).min(1).max(32);
const issueType = z.object({ id: key, name, prefix: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_]{0,63}$/), stages }).strict();
const singleFlow = z.object({ stages }).strict();
const typedFlows = z.object({ issue_types: z.array(issueType).min(1).max(32) }).strict();
const report = z.object({
  submission: z.string().uuid(), slot: key, ref: z.string().min(1).max(240),
  status: z.enum(['pass', 'reject']), reason: z.string().trim().min(1).max(8000),
}).strict();

function unique(ids: string[]) {
  if (new Set(ids).size !== ids.length) throw new GuideError(400, 'Duplicate workflow identifier');
}

function compileStage(s: z.output<typeof definition>): KanbanStage {
  const checks = s.checks.map(check => typeof check === 'string' ? check : check.id);
  const reports = s.checks.flatMap(check => typeof check === 'string' ? [] : [check.id]);
  const gates = [...checks, ...s.reviews];
  unique(gates);
  const substeps: NonNullable<KanbanStage['substeps']> = [];
  for (const group of s.substeps) {
    const items = 'parallel' in group ? group.parallel : [group];
    items.forEach(({ id, name, ...options }, i) => {
      const owner = s.reviews.includes(id) ? 'reviewer' : checks.includes(id) ? 'machine' : 'author';
      if (owner !== 'author' && ('document' in options || 'allow_na' in options || 'required' in options && !options.required))
        throw new GuideError(400, 'Only author steps can bind documents, be optional or permit exemptions');
      substeps.push({ ...options, key: id, label: name, status: 'pending', owner, join: i + 1 < items.length ? '∥' : '>' });
    });
  }
  unique(substeps.map(t => t.key));
  const first = substeps.findIndex(t => t.owner !== 'author');
  if (first >= 0) {
    if (gates.some(slot => !substeps.some(t => t.key === slot)) ||
      substeps.slice(first).some(t => t.owner === 'author') || substeps[first - 1]?.join === '∥')
      throw new GuideError(400, 'Place all check and review steps after the author steps');
  } else {
    for (const group of [checks, s.reviews]) {
      group.forEach((slot, i) => substeps.push({ key: slot, label: slot, status: 'pending',
        owner: checks.includes(slot) ? 'machine' : 'reviewer', join: i + 1 < group.length ? '∥' : '>' }));
    }
  }
  if (substeps.length) substeps.at(-1)!.join = '';
  const triggers = new Set(['claim', 'reviewer', 'submit', 'repair', 'redesign', 'stage', 'review', 'check', 'substep', 'doc',
    ...substeps.map(t => t.key)]);
  for (const op of Object.keys(s.prompts)) {
    if (!triggers.has(op)) throw new GuideError(400, 'Unknown prompt trigger: ' + op);
  }
  for (const op of Object.keys(s.incremental)) {
    if (!s.reviews.includes(op)) throw new GuideError(400, 'Unknown incremental review slot: ' + op);
  }
  return { key: s.id, label: s.name, short_label: s.short_name, budget_turns: s.budget_turns, status: 'pending', substeps,
    workflow: { guide: s.guide || s.id, prompts: s.prompts, checks, reviews: s.reviews,
      ...(reports.length && { reports }), ...(Object.keys(s.incremental).length && { incremental: s.incremental }),
      approvals: [], rejected: 0 } };
}

// Use the same vocabulary when checking a binding and rendering a live prompt.
// Substituted issue text stays data, including any template syntax within it.
function renderPrompt(template: string, context?: {
  item: KanbanDetail; current: KanbanStage; trigger: string; guide: string;
  previous?: NonNullable<KanbanDetail['timeline']>[number];
}) {
  const { item, current, trigger, guide, previous } = context ?? {};
  const revision = current?.workflow?.revision || previous?.decision?.ref || '';
  const values: Record<string, string> = {
    item_id: item?.id || '', title: item?.title || '', summary: item?.summary || '', stage: current?.key || '', role: trigger || '',
    head: revision, ref: revision, previous_head: previous?.decision?.ref || '', guide_md: guide || '',
    design_md: item?.docs?.design?.body_md || '', last_review_md: previous?.body_md || '',
  };
  let size = template.length;
  return template.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_match, name: string) => {
    let replacement: string;
    if (Object.hasOwn(values, name)) replacement = values[name]!;
    else if (name.endsWith('_tag')) {
      const kind = name.slice(0, -4);
      replacement = (item?.external_links || []).filter(link => link.kind === kind)
        .map(link => ' ' + kind + ' ' + (link.ref || link.url || '')).join('');
    } else throw new GuideError(400, 'Unknown Harness prompt variable: ' + name);
    size += replacement.length;
    if (size > 524288) throw new GuideError(413, 'Rendered Harness prompt exceeds the size limit');
    return replacement;
  });
}

export function boardWorkflow(root: string, guides: KanbanGuideService, owner: string) {
  async function chapter(slug: string, entries: Awaited<ReturnType<typeof guides.listGuides>>) {
    const content = slug.startsWith('profiles/') ? (await guides.readReference(slug)).body_md
      : entries.find(g => g.slug === slug)?.body_md;
    if (!content?.trim()) throw new GuideError(400, 'Missing Harness guide: ' + slug);
    return content;
  }
  async function load() {
    const source = await readHarnessText(root, 'workflow.yaml', 65536);
    if (!source) throw new GuideError(400, 'Expected workflow.yaml (regular file, up to 64 KiB)');
    const doc = parseDocument(source);
    if (doc.errors.length || doc.warnings.length) throw new GuideError(400, 'Invalid workflow.yaml');
    let raw: unknown;
    try { raw = doc.toJS({ maxAliasCount: 0 }); }
    catch { throw new GuideError(400, 'Invalid workflow.yaml aliases'); }
    const config = raw && typeof raw === 'object' && Object.hasOwn(raw, 'issue_types')
      ? typedFlows.parse(raw) : singleFlow.parse(raw);
    const required = new Set(['prime']);
    const templates = new Set<string>();
    function compile(definitions: z.output<typeof stages>) {
      unique(definitions.map(s => s.id));
      const result = definitions.map(compileStage);
      unique(result.flatMap(s => s.substeps?.flatMap(t => t.document ? [t.document] : []) || []));
      for (const stage of result) {
        for (const step of stage.substeps ?? []) if (step.reference) required.add(step.reference);
      }
      for (const s of definitions) {
        required.add(s.guide || s.id);
        for (const slug of [...Object.values(s.prompts), ...Object.values(s.incremental)]) {
          required.add(slug);
          templates.add(slug);
        }
      }
      return result;
    }
    if ('issue_types' in config) {
      unique(config.issue_types.map(t => t.id));
      unique(config.issue_types.map(t => t.prefix));
    }
    const result = 'stages' in config
      ? { stages: compile(config.stages) }
      : { issue_types: config.issue_types.map(t => ({ ...t, stages: compile(t.stages) })) };
    const entries = await guides.listGuides(owner);
    if (required.size > 128) throw new GuideError(400, 'Too many distinct guide chapters');
    for (const slug of required) {
      const text = await chapter(slug, entries);
      if (templates.has(slug)) renderPrompt(text);
    }
    return result;
  }
  async function prime() {
    const config = await load();
    const ids = (stages: KanbanStage[]) => stages.map(s => s.key);
    if (config.stages) return { workflow: ids(config.stages) };
    return { issue_types: config.issue_types.map(t => ({ ...t, stages: ids(t.stages) })) };
  }
  async function forIssue(id: string) {
    const config = await load();
    if (config.stages) return { stage_budget: { stages: config.stages } };
    const type = config.issue_types.find(t => id.startsWith(t.prefix + '-') && id.length > t.prefix.length + 1);
    if (!type) throw new GuideError(400, 'Enter a manual Issue ID with one of these prefixes and a suffix: '
      + config.issue_types.map(t => t.prefix + '-').join(', '));
    return { issue_type: type.id, issue_type_name: type.name, stage_budget: { stages: type.stages } };
  }
  async function validation(item: KanbanDetail, slot: string, ref: string) {
    const flow = item.stage_budget?.stages?.find(s => s.status === 'current')?.workflow;
    if (!flow?.reports?.includes(slot)) return;
    if (flow.revision !== ref || !flow.submission) throw new GuideError(409, 'Read the current submission before checking it');
    const relative = 'reports/' + flow.submission + '/' + key.parse(slot) + '.json';
    const raw = await readHarnessText(root, relative, 65536);
    if (!raw) throw new GuideError(409, 'Project validation report missing: ' + relative);
    let parsed: unknown;
    try { parsed = JSON.parse(raw); }
    catch { throw new GuideError(400, 'Invalid project validation JSON'); }
    const receipt = report.parse(parsed);
    if (receipt.submission !== flow.submission || receipt.ref !== ref || receipt.slot !== slot)
      throw new GuideError(409, 'The project report does not match the current submission, revision and check');
    return receipt;
  }
  async function instructions(item: KanbanDetail, trigger: string, fallback?: string, incremental = false) {
    const current = item.stage_budget?.stages?.find(s => s.status === 'current');
    const flow = current?.workflow;
    if (incremental && (!flow?.reviews.includes(trigger) || !flow.submission))
      throw new GuideError(400, 'Select a review slot on the current submission for incremental review');
    if (!flow) return {};
    const entries = await guides.listGuides(owner);
    const guide = await chapter(flow.guide, entries);
    const ref = current.substeps?.find(step => step.key === trigger)?.reference;
    const reference = ref ? await chapter(ref, entries) : undefined;
    const rejection = item.timeline?.find(t => t.decision?.status === 'reject'
      && (trigger === 'redesign' || flow.rejected > 0 && t.decision.stage === current.key));
    // A machine failure, or a peer's vote before this slot ran, cannot turn
    // a first review into an incremental one.
    const previous = rejection && flow.reviews.includes(trigger)
      ? item.timeline?.find(t => t.decision?.source === 'review' && t.decision.slot === trigger
          && t.decision.submission === rejection.decision?.submission)
      : rejection;
    if (incremental && (!previous || !flow.incremental || !Object.hasOwn(flow.incremental, trigger)))
      throw new GuideError(409, 'Incremental review needs a configured prompt and a prior review of this slot on the rejected submission');
    const slug = incremental ? flow.incremental![trigger] : (Object.hasOwn(flow.prompts, trigger) ? flow.prompts[trigger]
      : fallback && Object.hasOwn(flow.prompts, fallback) ? flow.prompts[fallback] : undefined);
    const prompt = slug ? renderPrompt(await chapter(slug, entries), {
      item, current, trigger, guide: reference || guide, previous,
    }) : undefined;
    return { harness: { stage: current.key, trigger, guide, prompt, reference,
      ...(previous && { previous_ref: previous.decision?.ref, last_review: previous.body_md }) } };
  }
  return { prime, forIssue, instructions, validation };
}
export type BoardWorkflow = ReturnType<typeof boardWorkflow>;
