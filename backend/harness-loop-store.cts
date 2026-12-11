'use strict';

import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJsonAsync } from './atomic-json-store.cjs';
import type { KanbanGuideService } from './kanban-guides.cjs';
import type { SessionArchiveStore } from './session-archive-store.cjs';
import {
  buildHarnessBundle,
  compareSandboxArms,
  runSandboxArm,
  type SandboxRunnerConfig,
} from './harness-sandbox.cjs';
import {
  harnessOverviewResponseSchema,
  harnessProposalCreateInput,
  harnessProposalSchema,
  sandboxEvalCaseCreateInput,
  sandboxEvalCaseSchema,
  sandboxEvalRunRequestSchema,
  sandboxEvalRunSchema,
  type HarnessOverviewResponse,
  type HarnessProposal,
  type HarnessProposalCreateInput,
  type SandboxEvalCase,
  type SandboxEvalCaseCreateInput,
  type SandboxEvalRun,
  type SandboxEvalRunRequest,
} from '../shared/harness-loop.js';
import type { KanbanGuide } from '../shared/kanban-guides.js';
import { archiveParticipationOf, isArchiveCurated } from '../shared/session-archive.js';

export class HarnessLoopError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface ProposalsFile {
  version: 1;
  proposals: Record<string, HarnessProposal>;
}

interface EvalCasesFile {
  version: 1;
  cases: Record<string, SandboxEvalCase>;
}

interface EvalRunsFile {
  version: 1;
  runs: Record<string, SandboxEvalRun>;
}

function makeId(prefix: string): string {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = crypto.randomBytes(4).toString('hex');
  return `${prefix}-${stamp}-${rand}`;
}

function isVisibleToViewer(
  entry: { visibility?: string; owner?: string },
  viewer?: string,
): boolean {
  if ((entry.visibility || 'shared') !== 'private') return true;
  const owner = entry.owner || 'default';
  if (!viewer) return owner === 'default';
  return owner === viewer;
}

export class HarnessLoopStore {
  readonly rootDir: string;
  readonly proposalsPath: string;
  readonly casesPath: string;
  readonly runsPath: string;
  private readonly guideService: KanbanGuideService;
  private readonly archiveStore: SessionArchiveStore;
  private readonly resolveGuideService?: (scenario?: string) => KanbanGuideService;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(
    configDir: string,
    guideService: KanbanGuideService,
    archiveStore: SessionArchiveStore,
    resolveGuideService?: (scenario?: string) => KanbanGuideService,
  ) {
    this.guideService = guideService;
    this.archiveStore = archiveStore;
    this.resolveGuideService = resolveGuideService;
    this.rootDir = path.join(configDir, 'harness-loop');
    this.proposalsPath = path.join(this.rootDir, 'proposals.json');
    this.casesPath = path.join(this.rootDir, 'eval-cases.json');
    this.runsPath = path.join(this.rootDir, 'eval-runs.json');
  }

  private guidesForScenario(scenario?: string): KanbanGuideService {
    return this.resolveGuideService ? this.resolveGuideService(scenario) : this.guideService;
  }

  private safeGuideOwner(owner?: string): string {
    const trimmed = String(owner || '').trim();
    return /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(trimmed) && !trimmed.includes('..') ? trimmed : 'default';
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(fn, fn);
    this.writeQueue = next.catch(() => {});
    return next;
  }

  private async ensureDir(): Promise<void> {
    await fsp.mkdir(this.rootDir, { recursive: true, mode: 0o700 });
  }

  private async readProposalsFile(): Promise<ProposalsFile> {
    try {
      const raw = await fsp.readFile(this.proposalsPath, 'utf8');
      const parsed = JSON.parse(raw) as ProposalsFile;
      if (parsed?.version === 1 && parsed.proposals && typeof parsed.proposals === 'object') {
        return parsed;
      }
    } catch { /* fresh */ }
    return { version: 1, proposals: {} };
  }

  private async writeProposalsFile(data: ProposalsFile): Promise<void> {
    await this.ensureDir();
    await atomicWriteJsonAsync(this.proposalsPath, data, { mode: 0o600 });
  }

  private async readCasesFile(): Promise<EvalCasesFile> {
    try {
      const raw = await fsp.readFile(this.casesPath, 'utf8');
      const parsed = JSON.parse(raw) as EvalCasesFile;
      if (parsed?.version === 1 && parsed.cases && typeof parsed.cases === 'object') {
        return parsed;
      }
    } catch { /* fresh */ }
    return { version: 1, cases: {} };
  }

  private async writeCasesFile(data: EvalCasesFile): Promise<void> {
    await this.ensureDir();
    await atomicWriteJsonAsync(this.casesPath, data, { mode: 0o600 });
  }

  private async readRunsFile(): Promise<EvalRunsFile> {
    try {
      const raw = await fsp.readFile(this.runsPath, 'utf8');
      const parsed = JSON.parse(raw) as EvalRunsFile;
      if (parsed?.version === 1 && parsed.runs && typeof parsed.runs === 'object') {
        return parsed;
      }
    } catch { /* fresh */ }
    return { version: 1, runs: {} };
  }

  private async writeRunsFile(data: EvalRunsFile): Promise<void> {
    await this.ensureDir();
    await atomicWriteJsonAsync(this.runsPath, data, { mode: 0o600 });
  }

  async listProposals(filters?: { status?: string; scope?: string; scenario?: string; viewer?: string }): Promise<HarnessProposal[]> {
    const file = await this.readProposalsFile();
    return Object.values(file.proposals)
      .map(p => ({ ...p, scenario: p.scenario || 'default', visibility: p.visibility || 'shared', owner: p.owner || 'default' }))
      .filter(p => isVisibleToViewer(p, filters?.viewer))
      .filter(p => (!filters?.status || p.status === filters.status)
        && (!filters?.scope || p.scope === filters.scope)
        && (!filters?.scenario || filters.scenario === 'all' || p.scenario === filters.scenario))
      .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
  }

  async getProposal(id: string, viewer?: string): Promise<HarnessProposal | null> {
    const file = await this.readProposalsFile();
    const raw = file.proposals[id];
    if (!raw) return null;
    const proposal: HarnessProposal = {
      ...raw,
      scenario: raw.scenario || 'default',
      visibility: raw.visibility || 'shared',
      owner: raw.owner || 'default',
    };
    if (!isVisibleToViewer(proposal, viewer)) {
      throw new HarnessLoopError(403, 'This private Harness proposal is visible only to its owner.');
    }
    return proposal;
  }

  async createProposal(rawInput: HarnessProposalCreateInput): Promise<HarnessProposal> {
    const input = harnessProposalCreateInput.parse(rawInput);
    const guideOwner = this.safeGuideOwner(input.owner);
    const guides = await this.guidesForScenario(input.scenario).listGuides(guideOwner, 'all');
    const existingGuide = guides.find(g => g.slug === input.targetSlug);
    const now = Date.now();
    const id = input.id || makeId('hp');

    return this.enqueue(async () => {
      const file = await this.readProposalsFile();
      if (file.proposals[id]) {
        throw new HarnessLoopError(409, `Proposal "${id}" already exists.`);
      }
      const proposal = harnessProposalSchema.parse({
        id,
        title: input.title,
        summary: input.summary,
        scope: input.scope,
        scenario: input.scenario,
        targetSlug: input.targetSlug,
        owner: input.owner,
        visibility: input.visibility,
        status: 'draft',
        sourceTraceIds: [...new Set(input.sourceTraceIds)],
        observedPatterns: input.observedPatterns,
        baseBodyMd: existingGuide ? existingGuide.personal_md : '',
        proposedBodyMd: input.proposedBodyMd,
        baseGuideSha256: existingGuide?.sha256 || '',
        rationale: input.rationale,
        nonGoals: input.nonGoals,
        createdBy: input.createdBy,
        createdAt: now,
        updatedAt: now,
      });
      file.proposals[proposal.id] = proposal;
      await this.writeProposalsFile(file);
      return proposal;
    });
  }

  async applyProposal(id: string, note = '', updatedBy = 'user', viewer?: string): Promise<{ proposal: HarnessProposal; guide: KanbanGuide }> {
    return this.enqueue(async () => {
      const file = await this.readProposalsFile();
      const existing = file.proposals[id];
      if (!existing) throw new HarnessLoopError(404, `Proposal "${id}" not found.`);
      if (!isVisibleToViewer(existing, viewer)) {
        throw new HarnessLoopError(403, 'Only the owner can apply this private proposal.');
      }
      if (existing.status === 'rejected') {
        throw new HarnessLoopError(409, `Proposal "${id}" was rejected and cannot be applied.`);
      }
      const changeNoteParts = [
        `Distilled proposal ${existing.id}`,
        existing.scenario && existing.scenario !== 'default' ? `scenario=${existing.scenario}` : '',
        existing.sourceTraceIds.length ? `traces=${existing.sourceTraceIds.join(',')}` : '',
        existing.latestEvalRunId ? `eval=${existing.latestEvalRunId}` : '',
        note.trim(),
      ].filter(Boolean);
      const guideOwner = this.safeGuideOwner(existing.owner);
      const guide = await this.guidesForScenario(existing.scenario).applyDistilledProposal({
        owner: guideOwner,
        slug: existing.targetSlug,
        title: existing.title,
        summary: existing.summary || existing.title,
        scope: existing.scope,
        bodyMd: existing.proposedBodyMd,
        changeNote: changeNoteParts.join(' · '),
        updatedBy,
      });
      const now = Date.now();
      const updated: HarnessProposal = {
        ...existing,
        status: 'applied',
        appliedRevNo: guide.rev_no,
        appliedAt: now,
        updatedAt: now,
        ...(note.trim() ? { decisionNote: note.trim().slice(0, 2048) } : {}),
      };
      file.proposals[id] = updated;
      await this.writeProposalsFile(file);
      return { proposal: updated, guide };
    });
  }

  async rejectProposal(id: string, note = '', viewer?: string): Promise<HarnessProposal> {
    return this.enqueue(async () => {
      const file = await this.readProposalsFile();
      const existing = file.proposals[id];
      if (!existing) throw new HarnessLoopError(404, `Proposal "${id}" not found.`);
      if (!isVisibleToViewer(existing, viewer)) {
        throw new HarnessLoopError(403, 'Only the owner can reject this private proposal.');
      }
      if (existing.status === 'applied') {
        throw new HarnessLoopError(409, `Proposal "${id}" is already applied; reset the guide overlay instead.`);
      }
      const updated: HarnessProposal = {
        ...existing,
        status: 'rejected',
        updatedAt: Date.now(),
        ...(note.trim() ? { decisionNote: note.trim().slice(0, 2048) } : {}),
      };
      file.proposals[id] = updated;
      await this.writeProposalsFile(file);
      return updated;
    });
  }

  async listEvalCases(scope?: string, options?: { scenario?: string; viewer?: string }): Promise<SandboxEvalCase[]> {
    const file = await this.readCasesFile();
    return Object.values(file.cases)
      .map(c => ({ ...c, scenario: c.scenario || 'default', visibility: c.visibility || 'shared', owner: c.owner || 'default' }))
      .filter(c => isVisibleToViewer(c, options?.viewer))
      .filter(c => (!scope || scope === 'all' || c.scope === scope)
        && (!options?.scenario || options.scenario === 'all' || c.scenario === options.scenario))
      .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
  }

  async addEvalCase(rawInput: SandboxEvalCaseCreateInput): Promise<SandboxEvalCase> {
    const input = sandboxEvalCaseCreateInput.parse(rawInput);
    const now = Date.now();
    const id = input.id || makeId('ec');
    return this.enqueue(async () => {
      const file = await this.readCasesFile();
      const evalCase = sandboxEvalCaseSchema.parse({
        ...input,
        id,
        sourceTraceIds: [...new Set(input.sourceTraceIds)],
        createdAt: file.cases[id]?.createdAt || now,
        updatedAt: now,
      });
      file.cases[id] = evalCase;
      await this.writeCasesFile(file);
      return evalCase;
    });
  }

  async deleteEvalCase(id: string, viewer?: string): Promise<boolean> {
    return this.enqueue(async () => {
      const file = await this.readCasesFile();
      const existing = file.cases[id];
      if (!existing) return false;
      if (!isVisibleToViewer(existing, viewer)) {
        throw new HarnessLoopError(403, 'Only the owner can delete this private eval case.');
      }
      delete file.cases[id];
      await this.writeCasesFile(file);
      return true;
    });
  }

  async listEvalRuns(limit = 50, options?: { scenario?: string; viewer?: string }): Promise<SandboxEvalRun[]> {
    const file = await this.readRunsFile();
    return Object.values(file.runs)
      .map(r => ({ ...r, scenario: r.scenario || 'default', visibility: r.visibility || 'shared', owner: r.owner || 'default' }))
      .filter(r => isVisibleToViewer(r, options?.viewer))
      .filter(r => !options?.scenario || options.scenario === 'all' || r.scenario === options.scenario)
      .sort((a, b) => b.startedAt - a.startedAt || a.id.localeCompare(b.id))
      .slice(0, Math.max(1, Math.min(limit, 200)));
  }

  async getEvalRun(id: string, viewer?: string): Promise<SandboxEvalRun | null> {
    const file = await this.readRunsFile();
    const raw = file.runs[id];
    if (!raw) return null;
    const run: SandboxEvalRun = {
      ...raw,
      scenario: raw.scenario || 'default',
      visibility: raw.visibility || 'shared',
      owner: raw.owner || 'default',
    };
    if (!isVisibleToViewer(run, viewer)) {
      throw new HarnessLoopError(403, 'This private eval run is visible only to its owner.');
    }
    return run;
  }

  async runEvaluation(rawRequest: SandboxEvalRunRequest, viewer?: string): Promise<SandboxEvalRun> {
    const req = sandboxEvalRunRequestSchema.parse(rawRequest);
    const proposal = req.proposalId ? await this.getProposal(req.proposalId, viewer) : null;
    if (req.proposalId && !proposal) {
      throw new HarnessLoopError(404, `Proposal "${req.proposalId}" not found.`);
    }

    const effectiveScenario = proposal?.scenario || req.scenario || 'default';
    const allCases = await this.listEvalCases('all', { viewer });
    const selectedCases = req.caseIds?.length
      ? req.caseIds.map((cid) => {
        const found = allCases.find(c => c.id === cid);
        if (!found) throw new HarnessLoopError(404, `Eval case "${cid}" not found.`);
        return found;
      })
      : (proposal
        ? allCases.filter(c => c.scope === proposal.scope && c.scenario === effectiveScenario)
        : allCases.filter(c => c.scenario === effectiveScenario));

    if (selectedCases.length === 0) {
      throw new HarnessLoopError(400, 'No eval cases available to run. Add at least one eval case first.');
    }

    const rawOwner = proposal?.owner || viewer || req.owner || 'default';
    const guideOwner = this.safeGuideOwner(rawOwner);
    const effectiveVisibility = proposal?.visibility === 'private' || req.visibility === 'private'
      || selectedCases.some(c => c.visibility === 'private')
      ? 'private'
      : 'shared';
    const baseGuides = await this.guidesForScenario(effectiveScenario).listGuides(guideOwner, 'all');
    const baselineBundle = buildHarnessBundle('baseline', baseGuides);

    let candidateBundle = null;
    if (proposal) {
      const hasExisting = baseGuides.some(g => g.slug === proposal.targetSlug);
      const candidateGuides: KanbanGuide[] = hasExisting
        ? baseGuides.map(g => g.slug !== proposal.targetSlug ? g : {
          ...g,
          title: proposal.title || g.title,
          summary: proposal.summary || g.summary,
          personal_md: proposal.proposedBodyMd,
          body_md: [g.common_md, proposal.proposedBodyMd].filter(Boolean).join('\n\n'),
          rev_no: g.rev_no + 1,
          has_overlay: true,
        })
        : [
          ...baseGuides,
          {
            slug: proposal.targetSlug,
            owner: guideOwner,
            title: proposal.title,
            summary: proposal.summary || proposal.title,
            stage: proposal.scope === 'general' ? 'all' : proposal.targetSlug,
            scope: proposal.scope,
            ordinal: 60,
            body_md: proposal.proposedBodyMd,
            common_md: '',
            personal_md: proposal.proposedBodyMd,
            source_path: `profiles/${guideOwner}/${proposal.targetSlug}.md`,
            owner_path: `profiles/${guideOwner}/${proposal.targetSlug}.md`,
            common_path: '',
            sha256: '0'.repeat(64),
            rev_no: 1,
            has_overlay: true,
            updated_by: 'proposal',
            updated_at: new Date().toISOString(),
            change_note: proposal.id,
          },
        ];
      candidateBundle = buildHarnessBundle(`candidate:${proposal.id}`, candidateGuides);
    }

    const runId = makeId('er');
    const initialRun: SandboxEvalRun = sandboxEvalRunSchema.parse({
      id: runId,
      ...(proposal ? { proposalId: proposal.id } : {}),
      scenario: effectiveScenario,
      owner: rawOwner,
      visibility: effectiveVisibility,
      caseIds: selectedCases.map(c => c.id),
      runner: req.runner,
      ...(req.model ? { model: req.model } : {}),
      ...(req.effort ? { effort: req.effort } : {}),
      status: 'running',
      startedAt: Date.now(),
    });

    await this.enqueue(async () => {
      const runsFile = await this.readRunsFile();
      runsFile.runs[runId] = initialRun;
      await this.writeRunsFile(runsFile);
    });

    const runnerConfig: SandboxRunnerConfig = {
      runner: req.runner,
      model: req.model,
      effort: req.effort,
      customCmd: req.customCmd,
    };

    try {
      const baseline = await runSandboxArm(selectedCases, baselineBundle, runnerConfig);
      const candidate = candidateBundle
        ? await runSandboxArm(selectedCases, candidateBundle, runnerConfig)
        : undefined;
      const delta = candidate ? compareSandboxArms(baseline, candidate) : undefined;
      const allResults = [...baseline.results, ...(candidate ? candidate.results : [])];
      const runnerErrors = allResults.map(r => r.error).filter((e): e is string => Boolean(e));
      const allFailedDueToRunner = allResults.length > 0 && runnerErrors.length === allResults.length;
      const runStatus = allFailedDueToRunner ? 'failed' : 'completed';
      const topError = runnerErrors.length > 0
        ? (runnerErrors.length === 1 ? runnerErrors[0] : `${runnerErrors.length}/${allResults.length} sandbox runs failed: ${runnerErrors[0]}`)
        : undefined;

      const completed: SandboxEvalRun = sandboxEvalRunSchema.parse({
        ...initialRun,
        status: runStatus,
        completedAt: Date.now(),
        baseline,
        ...(candidate ? { candidate } : {}),
        ...(delta ? { delta } : {}),
        ...(topError ? { error: topError } : {}),
      });

      await this.enqueue(async () => {
        const runsFile = await this.readRunsFile();
        runsFile.runs[runId] = completed;
        await this.writeRunsFile(runsFile);

        if (proposal) {
          const propFile = await this.readProposalsFile();
          const currentProp = propFile.proposals[proposal.id];
          if (currentProp) {
            const nextStatus = currentProp.status === 'draft' && runStatus === 'completed' && delta?.verdict === 'improved'
              ? 'verified'
              : currentProp.status;
            propFile.proposals[proposal.id] = {
              ...currentProp,
              status: nextStatus,
              latestEvalRunId: runId,
              updatedAt: Date.now(),
            };
            await this.writeProposalsFile(propFile);
          }
        }
      });

      return completed;
    } catch (caught) {
      const failed: SandboxEvalRun = sandboxEvalRunSchema.parse({
        ...initialRun,
        status: 'failed',
        completedAt: Date.now(),
        error: caught instanceof Error ? caught.message : String(caught),
      });
      await this.enqueue(async () => {
        const runsFile = await this.readRunsFile();
        runsFile.runs[runId] = failed;
        await this.writeRunsFile(runsFile);
      });
      throw caught;
    }
  }

  async getOverview(owner = 'default', options?: { scenario?: string; viewer?: string }): Promise<HarnessOverviewResponse> {
    const viewer = options?.viewer || owner || 'default';
    const scenario = options?.scenario && options.scenario !== 'all' ? options.scenario : 'default';
    const filterScenario = options?.scenario && options.scenario !== 'all' ? options.scenario : undefined;
    const guideOwner = this.safeGuideOwner(owner);
    const [allVisibleArchives, archiveListing, guides, allVisibleProposals, proposals, evalCases, evalRuns] = await Promise.all([
      this.archiveStore.listArchives({ viewer, limit: 5000 }),
      this.archiveStore.listArchives({ viewer, scenario: filterScenario, limit: 5000 }),
      this.guidesForScenario(filterScenario).listGuides(guideOwner, 'all'),
      this.listProposals({ viewer }),
      this.listProposals({ viewer, scenario: filterScenario }),
      this.listEvalCases('all', { viewer, scenario: filterScenario }),
      this.listEvalRuns(20, { viewer, scenario: filterScenario }),
    ]);
    const scenarioSet = new Set<string>(['default']);
    for (const a of allVisibleArchives.archives) scenarioSet.add(a.scenario || 'default');
    for (const p of allVisibleProposals) scenarioSet.add(p.scenario || 'default');
    for (const c of evalCases) scenarioSet.add(c.scenario || 'default');
    const curatedCount = archiveListing.archives.filter(a => isArchiveCurated(a)).length;
    const humanCount = archiveListing.participationCounts?.human
      ?? archiveListing.archives.filter(a => archiveParticipationOf(a) === 'human').length;
    const autonomousCount = archiveListing.participationCounts?.autonomous
      ?? archiveListing.archives.filter(a => archiveParticipationOf(a) === 'autonomous').length;
    return harnessOverviewResponseSchema.parse({
      scenario,
      scenarios: [...scenarioSet].sort(),
      viewer,
      archiveStats: {
        total: archiveListing.total,
        curated: curatedCount,
        humanCount,
        autonomousCount,
        tags: archiveListing.tags,
        recent: archiveListing.archives.slice(0, 20),
      },
      guides,
      proposals,
      evalCases,
      evalRuns,
    });
  }
}
