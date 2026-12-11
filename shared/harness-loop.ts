import { z } from 'zod';
import { kanbanGuide, kanbanGuideScope } from './kanban-guides.js';
import {
  archiveOwnerSchema,
  archiveScenarioSchema,
  archiveVisibility,
  sessionArchiveRecord,
  sessionArchiveTagCount,
} from './session-archive.js';

export const harnessIdSchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{1,95}$/);
export const guideSlugSchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);

export const observedPatternSchema = z.object({
  tag: z.string().trim().min(1).max(64),
  symptom: z.string().trim().min(1).max(512),
  traceIds: z.array(z.string().min(1).max(128)).max(64).default([]),
  evidence: z.string().trim().max(2000).default(''),
});
export type ObservedPattern = z.output<typeof observedPatternSchema>;

export const harnessProposalStatus = z.enum(['draft', 'verified', 'applied', 'rejected']);
export type HarnessProposalStatus = z.output<typeof harnessProposalStatus>;

export const harnessProposalSchema = z.object({
  id: harnessIdSchema,
  title: z.string().trim().min(1).max(256),
  summary: z.string().trim().max(2048).default(''),
  scope: kanbanGuideScope,
  scenario: archiveScenarioSchema.default('default'),
  targetSlug: guideSlugSchema,
  owner: archiveOwnerSchema.default('default'),
  visibility: archiveVisibility.default('shared'),
  status: harnessProposalStatus,
  sourceTraceIds: z.array(z.string().min(1).max(128)).max(128).default([]),
  observedPatterns: z.array(observedPatternSchema).max(32).default([]),
  baseBodyMd: z.string().max(262144).default(''),
  proposedBodyMd: z.string().min(1).max(262144),
  baseGuideSha256: z.string().max(64).default(''),
  rationale: z.string().max(4096).default(''),
  nonGoals: z.string().max(2048).default(''),
  createdBy: z.string().max(128).default('agent'),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  latestEvalRunId: z.string().max(96).optional(),
  appliedRevNo: z.number().int().positive().optional(),
  appliedAt: z.number().int().nonnegative().optional(),
  decisionNote: z.string().max(2048).optional(),
});
export type HarnessProposal = z.output<typeof harnessProposalSchema>;

export const harnessProposalCreateInput = z.object({
  id: harnessIdSchema.optional(),
  title: z.string().trim().min(1).max(256),
  summary: z.string().trim().max(2048).default(''),
  scope: kanbanGuideScope.default('general'),
  scenario: archiveScenarioSchema.default('default'),
  targetSlug: guideSlugSchema,
  owner: archiveOwnerSchema.default('default'),
  visibility: archiveVisibility.default('shared'),
  sourceTraceIds: z.array(z.string().min(1).max(128)).max(128).default([]),
  observedPatterns: z.array(observedPatternSchema).max(32).default([]),
  proposedBodyMd: z.string().trim().min(1).max(262144),
  rationale: z.string().max(4096).default(''),
  nonGoals: z.string().max(2048).default(''),
  createdBy: z.string().max(128).default('agent'),
});
export type HarnessProposalCreateInput = z.input<typeof harnessProposalCreateInput>;

export const sandboxCommandCheckSchema = z.object({
  name: z.string().trim().min(1).max(128),
  cmd: z.string().trim().min(1).max(4096),
  expectExitCode: z.number().int().default(0),
  mustContain: z.array(z.string().min(1).max(512)).max(16).default([]),
  mustNotContain: z.array(z.string().min(1).max(512)).max(16).default([]),
});

export const sandboxFileCheckSchema = z.object({
  path: z.string().trim().min(1).max(512),
  mustExist: z.boolean().default(true),
  mustContain: z.array(z.string().min(1).max(512)).max(16).default([]),
  mustNotContain: z.array(z.string().min(1).max(512)).max(16).default([]),
});

export const sandboxOutputChecksSchema = z.object({
  mustContain: z.array(z.string().min(1).max(512)).max(16).default([]),
  mustNotContain: z.array(z.string().min(1).max(512)).max(16).default([]),
  regexMustMatch: z.array(z.string().min(1).max(512)).max(16).default([]),
  regexMustNotMatch: z.array(z.string().min(1).max(512)).max(16).default([]),
});

export const sandboxSealedChecksSchema = z.object({
  commands: z.array(sandboxCommandCheckSchema).max(16).default([]),
  fileChecks: z.array(sandboxFileCheckSchema).max(32).default([]),
  outputChecks: sandboxOutputChecksSchema.optional(),
  maxDiffFiles: z.number().int().nonnegative().optional(),
  maxDiffLines: z.number().int().nonnegative().optional(),
  maxDurationMs: z.number().int().positive().optional(),
  maxOutputTokens: z.number().int().positive().optional(),
});
export type SandboxSealedChecks = z.output<typeof sandboxSealedChecksSchema>;

export const sandboxRepoSourceSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('fixture'),
    files: z.record(z.string().min(1).max(512), z.string().max(262144)),
  }),
  z.object({
    type: z.literal('git'),
    repoPath: z.string().trim().min(1).max(1024),
    ref: z.string().trim().min(1).max(256).default('HEAD'),
  }),
]);
export type SandboxRepoSource = z.output<typeof sandboxRepoSourceSchema>;

export const sandboxEvalCaseSchema = z.object({
  id: harnessIdSchema,
  title: z.string().trim().min(1).max(256),
  summary: z.string().trim().max(2048).default(''),
  scope: kanbanGuideScope,
  scenario: archiveScenarioSchema.default('default'),
  owner: archiveOwnerSchema.default('default'),
  visibility: archiveVisibility.default('shared'),
  sourceTraceIds: z.array(z.string().min(1).max(128)).max(64).default([]),
  prompt: z.string().trim().min(1).max(32768),
  repoSource: sandboxRepoSourceSchema,
  sealedChecks: sandboxSealedChecksSchema,
  timeoutMs: z.number().int().min(5000).max(900000).default(180000),
  createdBy: z.string().max(128).default('agent'),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type SandboxEvalCase = z.output<typeof sandboxEvalCaseSchema>;

export const sandboxEvalCaseCreateInput = z.object({
  id: harnessIdSchema.optional(),
  title: z.string().trim().min(1).max(256),
  summary: z.string().trim().max(2048).default(''),
  scope: kanbanGuideScope.default('general'),
  scenario: archiveScenarioSchema.default('default'),
  owner: archiveOwnerSchema.default('default'),
  visibility: archiveVisibility.default('shared'),
  sourceTraceIds: z.array(z.string().min(1).max(128)).max(64).default([]),
  prompt: z.string().trim().min(1).max(32768),
  repoSource: sandboxRepoSourceSchema,
  sealedChecks: sandboxSealedChecksSchema,
  timeoutMs: z.number().int().min(5000).max(900000).default(180000),
  createdBy: z.string().max(128).default('agent'),
});
export type SandboxEvalCaseCreateInput = z.input<typeof sandboxEvalCaseCreateInput>;

export const sandboxEvalCheckResultSchema = z.object({
  name: z.string(),
  passed: z.boolean(),
  detail: z.string(),
});
export type SandboxEvalCheckResult = z.output<typeof sandboxEvalCheckResultSchema>;

export const sandboxEvalCaseRunResultSchema = z.object({
  caseId: z.string(),
  caseTitle: z.string(),
  scope: kanbanGuideScope,
  passed: z.boolean(),
  checks: z.array(sandboxEvalCheckResultSchema),
  exitCode: z.number().int().nullable(),
  durationMs: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative().optional(),
  cachedTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  turnCount: z.number().int().nonnegative().optional(),
  changedFiles: z.array(z.string()),
  diffLines: z.number().int().nonnegative(),
  outputExcerpt: z.string(),
  error: z.string().optional(),
});
export type SandboxEvalCaseRunResult = z.output<typeof sandboxEvalCaseRunResultSchema>;

export const sandboxEvalArmSummarySchema = z.object({
  label: z.string(),
  harnessDigest: z.string(),
  passed: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  passRate: z.number().min(0).max(1),
  totalDurationMs: z.number().int().nonnegative(),
  totalInputTokens: z.number().int().nonnegative().optional(),
  totalOutputTokens: z.number().int().nonnegative().optional(),
  results: z.array(sandboxEvalCaseRunResultSchema),
});
export type SandboxEvalArmSummary = z.output<typeof sandboxEvalArmSummarySchema>;

export const sandboxEvalVerdict = z.enum(['improved', 'neutral', 'regressed', 'inconclusive']);
export type SandboxEvalVerdict = z.output<typeof sandboxEvalVerdict>;

export const sandboxEvalRunSchema = z.object({
  id: harnessIdSchema,
  proposalId: harnessIdSchema.optional(),
  scenario: archiveScenarioSchema.default('default'),
  owner: archiveOwnerSchema.default('default'),
  visibility: archiveVisibility.default('shared'),
  caseIds: z.array(harnessIdSchema).min(1),
  runner: z.enum(['codex', 'claude', 'custom']),
  model: z.string().max(128).optional(),
  effort: z.string().max(64).optional(),
  status: z.enum(['running', 'completed', 'failed', 'cancelled']),
  startedAt: z.number().int().nonnegative(),
  completedAt: z.number().int().nonnegative().optional(),
  baseline: sandboxEvalArmSummarySchema.optional(),
  candidate: sandboxEvalArmSummarySchema.optional(),
  delta: z.object({
    passRateDelta: z.number(),
    durationDeltaMs: z.number().int(),
    inputTokensDelta: z.number().int().optional(),
    outputTokensDelta: z.number().int().optional(),
    verdict: sandboxEvalVerdict,
    summary: z.string(),
  }).optional(),
  error: z.string().optional(),
});
export type SandboxEvalRun = z.output<typeof sandboxEvalRunSchema>;

export const sandboxEvalRunRequestSchema = z.object({
  proposalId: harnessIdSchema.optional(),
  scenario: archiveScenarioSchema.default('default'),
  visibility: archiveVisibility.default('shared'),
  caseIds: z.array(harnessIdSchema).min(1).max(32).optional(),
  runner: z.enum(['codex', 'claude', 'custom']).default('codex'),
  model: z.string().trim().max(128).optional(),
  effort: z.string().trim().max(64).optional(),
  customCmd: z.string().trim().max(2048).optional(),
  owner: archiveOwnerSchema.default('default'),
});
export type SandboxEvalRunRequest = z.input<typeof sandboxEvalRunRequestSchema>;

export const harnessOverviewResponseSchema = z.object({
  scenario: archiveScenarioSchema.default('default'),
  scenarios: z.array(archiveScenarioSchema).default(['default']),
  viewer: archiveOwnerSchema.default('default'),
  archiveStats: z.object({
    total: z.number().int().nonnegative(),
    curated: z.number().int().nonnegative(),
    humanCount: z.number().int().nonnegative().optional(),
    autonomousCount: z.number().int().nonnegative().optional(),
    tags: z.array(sessionArchiveTagCount),
    recent: z.array(sessionArchiveRecord),
  }),
  guides: z.array(kanbanGuide),
  proposals: z.array(harnessProposalSchema),
  evalCases: z.array(sandboxEvalCaseSchema),
  evalRuns: z.array(sandboxEvalRunSchema),
});
export type HarnessOverviewResponse = z.output<typeof harnessOverviewResponseSchema>;

export interface LineDiffEntry {
  kind: 'same' | 'add' | 'del';
  text: string;
}

/** Order-preserving LCS line diff (bounded O(m*n) for typical Harness chapters <= 400 lines/side). */
export function buildLineDiff(beforeText: string, afterText: string): LineDiffEntry[] {
  const before = beforeText.trim() ? beforeText.replace(/\r\n?/g, '\n').split('\n') : [];
  const after = afterText.trim() ? afterText.replace(/\r\n?/g, '\n').split('\n') : [];
  const m = before.length;
  const n = after.length;
  if (m === 0) return after.map(text => ({ kind: 'add', text }));
  if (n === 0) return before.map(text => ({ kind: 'del', text }));

  const maxLcsLines = 400;
  if (m > maxLcsLines || n > maxLcsLines) {
    let prefix = 0;
    while (prefix < m && prefix < n && before[prefix] === after[prefix]) prefix += 1;
    let suffix = 0;
    while (suffix < m - prefix && suffix < n - prefix && before[m - 1 - suffix] === after[n - 1 - suffix]) suffix += 1;
    return [
      ...before.slice(0, prefix).map(text => ({ kind: 'same' as const, text })),
      ...before.slice(prefix, m - suffix).map(text => ({ kind: 'del' as const, text })),
      ...after.slice(prefix, n - suffix).map(text => ({ kind: 'add' as const, text })),
      ...before.slice(m - suffix).map(text => ({ kind: 'same' as const, text })),
    ];
  }

  const stride = n + 1;
  const dp = new Uint16Array((m + 1) * stride);
  for (let i = m - 1; i >= 0; i -= 1) {
    const base = i * stride;
    const nextBase = (i + 1) * stride;
    const leftLine = before[i] ?? '';
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[base + j] = leftLine === (after[j] ?? '')
        ? (dp[nextBase + j + 1] ?? 0) + 1
        : Math.max(dp[nextBase + j] ?? 0, dp[base + j + 1] ?? 0);
    }
  }

  const result: LineDiffEntry[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    const leftLine = before[i] ?? '';
    const rightLine = after[j] ?? '';
    if (leftLine === rightLine) {
      result.push({ kind: 'same', text: leftLine });
      i += 1;
      j += 1;
    } else if ((dp[(i + 1) * stride + j] ?? 0) >= (dp[i * stride + j + 1] ?? 0)) {
      result.push({ kind: 'del', text: leftLine });
      i += 1;
    } else {
      result.push({ kind: 'add', text: rightLine });
      j += 1;
    }
  }
  while (i < m) { result.push({ kind: 'del', text: before[i++] ?? '' }); }
  while (j < n) { result.push({ kind: 'add', text: after[j++] ?? '' }); }
  return result;
}
