// Generated from TypeScript. Do not edit.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.harnessOverviewResponseSchema = exports.sandboxEvalRunRequestSchema = exports.sandboxEvalRunSchema = exports.sandboxEvalVerdict = exports.sandboxEvalArmSummarySchema = exports.sandboxEvalCaseRunResultSchema = exports.sandboxEvalCheckResultSchema = exports.sandboxEvalCaseCreateInput = exports.sandboxEvalCaseSchema = exports.sandboxRepoSourceSchema = exports.sandboxSealedChecksSchema = exports.sandboxOutputChecksSchema = exports.sandboxFileCheckSchema = exports.sandboxCommandCheckSchema = exports.harnessProposalCreateInput = exports.harnessProposalSchema = exports.harnessProposalStatus = exports.observedPatternSchema = exports.guideSlugSchema = exports.harnessIdSchema = void 0;
exports.buildLineDiff = buildLineDiff;
const zod_1 = require("zod");
const kanban_guides_js_1 = require("./kanban-guides.js");
const session_archive_js_1 = require("./session-archive.js");
exports.harnessIdSchema = zod_1.z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{1,95}$/);
exports.guideSlugSchema = zod_1.z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);
exports.observedPatternSchema = zod_1.z.object({
    tag: zod_1.z.string().trim().min(1).max(64),
    symptom: zod_1.z.string().trim().min(1).max(512),
    traceIds: zod_1.z.array(zod_1.z.string().min(1).max(128)).max(64).default([]),
    evidence: zod_1.z.string().trim().max(2000).default(''),
});
exports.harnessProposalStatus = zod_1.z.enum(['draft', 'verified', 'applied', 'rejected']);
exports.harnessProposalSchema = zod_1.z.object({
    id: exports.harnessIdSchema,
    title: zod_1.z.string().trim().min(1).max(256),
    summary: zod_1.z.string().trim().max(2048).default(''),
    scope: kanban_guides_js_1.kanbanGuideScope,
    scenario: session_archive_js_1.archiveScenarioSchema.default('default'),
    targetSlug: exports.guideSlugSchema,
    owner: session_archive_js_1.archiveOwnerSchema.default('default'),
    visibility: session_archive_js_1.archiveVisibility.default('shared'),
    status: exports.harnessProposalStatus,
    sourceTraceIds: zod_1.z.array(zod_1.z.string().min(1).max(128)).max(128).default([]),
    observedPatterns: zod_1.z.array(exports.observedPatternSchema).max(32).default([]),
    baseBodyMd: zod_1.z.string().max(262144).default(''),
    proposedBodyMd: zod_1.z.string().min(1).max(262144),
    baseGuideSha256: zod_1.z.string().max(64).default(''),
    rationale: zod_1.z.string().max(4096).default(''),
    nonGoals: zod_1.z.string().max(2048).default(''),
    createdBy: zod_1.z.string().max(128).default('agent'),
    createdAt: zod_1.z.number().int().nonnegative(),
    updatedAt: zod_1.z.number().int().nonnegative(),
    latestEvalRunId: zod_1.z.string().max(96).optional(),
    appliedRevNo: zod_1.z.number().int().positive().optional(),
    appliedAt: zod_1.z.number().int().nonnegative().optional(),
    decisionNote: zod_1.z.string().max(2048).optional(),
});
exports.harnessProposalCreateInput = zod_1.z.object({
    id: exports.harnessIdSchema.optional(),
    title: zod_1.z.string().trim().min(1).max(256),
    summary: zod_1.z.string().trim().max(2048).default(''),
    scope: kanban_guides_js_1.kanbanGuideScope.default('general'),
    scenario: session_archive_js_1.archiveScenarioSchema.default('default'),
    targetSlug: exports.guideSlugSchema,
    owner: session_archive_js_1.archiveOwnerSchema.default('default'),
    visibility: session_archive_js_1.archiveVisibility.default('shared'),
    sourceTraceIds: zod_1.z.array(zod_1.z.string().min(1).max(128)).max(128).default([]),
    observedPatterns: zod_1.z.array(exports.observedPatternSchema).max(32).default([]),
    proposedBodyMd: zod_1.z.string().trim().min(1).max(262144),
    rationale: zod_1.z.string().max(4096).default(''),
    nonGoals: zod_1.z.string().max(2048).default(''),
    createdBy: zod_1.z.string().max(128).default('agent'),
});
exports.sandboxCommandCheckSchema = zod_1.z.object({
    name: zod_1.z.string().trim().min(1).max(128),
    cmd: zod_1.z.string().trim().min(1).max(4096),
    expectExitCode: zod_1.z.number().int().default(0),
    mustContain: zod_1.z.array(zod_1.z.string().min(1).max(512)).max(16).default([]),
    mustNotContain: zod_1.z.array(zod_1.z.string().min(1).max(512)).max(16).default([]),
});
exports.sandboxFileCheckSchema = zod_1.z.object({
    path: zod_1.z.string().trim().min(1).max(512),
    mustExist: zod_1.z.boolean().default(true),
    mustContain: zod_1.z.array(zod_1.z.string().min(1).max(512)).max(16).default([]),
    mustNotContain: zod_1.z.array(zod_1.z.string().min(1).max(512)).max(16).default([]),
});
exports.sandboxOutputChecksSchema = zod_1.z.object({
    mustContain: zod_1.z.array(zod_1.z.string().min(1).max(512)).max(16).default([]),
    mustNotContain: zod_1.z.array(zod_1.z.string().min(1).max(512)).max(16).default([]),
    regexMustMatch: zod_1.z.array(zod_1.z.string().min(1).max(512)).max(16).default([]),
    regexMustNotMatch: zod_1.z.array(zod_1.z.string().min(1).max(512)).max(16).default([]),
});
exports.sandboxSealedChecksSchema = zod_1.z.object({
    commands: zod_1.z.array(exports.sandboxCommandCheckSchema).max(16).default([]),
    fileChecks: zod_1.z.array(exports.sandboxFileCheckSchema).max(32).default([]),
    outputChecks: exports.sandboxOutputChecksSchema.optional(),
    maxDiffFiles: zod_1.z.number().int().nonnegative().optional(),
    maxDiffLines: zod_1.z.number().int().nonnegative().optional(),
    maxDurationMs: zod_1.z.number().int().positive().optional(),
    maxOutputTokens: zod_1.z.number().int().positive().optional(),
});
exports.sandboxRepoSourceSchema = zod_1.z.discriminatedUnion('type', [
    zod_1.z.object({
        type: zod_1.z.literal('fixture'),
        files: zod_1.z.record(zod_1.z.string().min(1).max(512), zod_1.z.string().max(262144)),
    }),
    zod_1.z.object({
        type: zod_1.z.literal('git'),
        repoPath: zod_1.z.string().trim().min(1).max(1024),
        ref: zod_1.z.string().trim().min(1).max(256).default('HEAD'),
    }),
]);
exports.sandboxEvalCaseSchema = zod_1.z.object({
    id: exports.harnessIdSchema,
    title: zod_1.z.string().trim().min(1).max(256),
    summary: zod_1.z.string().trim().max(2048).default(''),
    scope: kanban_guides_js_1.kanbanGuideScope,
    scenario: session_archive_js_1.archiveScenarioSchema.default('default'),
    owner: session_archive_js_1.archiveOwnerSchema.default('default'),
    visibility: session_archive_js_1.archiveVisibility.default('shared'),
    sourceTraceIds: zod_1.z.array(zod_1.z.string().min(1).max(128)).max(64).default([]),
    prompt: zod_1.z.string().trim().min(1).max(32768),
    repoSource: exports.sandboxRepoSourceSchema,
    sealedChecks: exports.sandboxSealedChecksSchema,
    timeoutMs: zod_1.z.number().int().min(5000).max(900000).default(180000),
    createdBy: zod_1.z.string().max(128).default('agent'),
    createdAt: zod_1.z.number().int().nonnegative(),
    updatedAt: zod_1.z.number().int().nonnegative(),
});
exports.sandboxEvalCaseCreateInput = zod_1.z.object({
    id: exports.harnessIdSchema.optional(),
    title: zod_1.z.string().trim().min(1).max(256),
    summary: zod_1.z.string().trim().max(2048).default(''),
    scope: kanban_guides_js_1.kanbanGuideScope.default('general'),
    scenario: session_archive_js_1.archiveScenarioSchema.default('default'),
    owner: session_archive_js_1.archiveOwnerSchema.default('default'),
    visibility: session_archive_js_1.archiveVisibility.default('shared'),
    sourceTraceIds: zod_1.z.array(zod_1.z.string().min(1).max(128)).max(64).default([]),
    prompt: zod_1.z.string().trim().min(1).max(32768),
    repoSource: exports.sandboxRepoSourceSchema,
    sealedChecks: exports.sandboxSealedChecksSchema,
    timeoutMs: zod_1.z.number().int().min(5000).max(900000).default(180000),
    createdBy: zod_1.z.string().max(128).default('agent'),
});
exports.sandboxEvalCheckResultSchema = zod_1.z.object({
    name: zod_1.z.string(),
    passed: zod_1.z.boolean(),
    detail: zod_1.z.string(),
});
exports.sandboxEvalCaseRunResultSchema = zod_1.z.object({
    caseId: zod_1.z.string(),
    caseTitle: zod_1.z.string(),
    scope: kanban_guides_js_1.kanbanGuideScope,
    passed: zod_1.z.boolean(),
    checks: zod_1.z.array(exports.sandboxEvalCheckResultSchema),
    exitCode: zod_1.z.number().int().nullable(),
    durationMs: zod_1.z.number().int().nonnegative(),
    inputTokens: zod_1.z.number().int().nonnegative().optional(),
    cachedTokens: zod_1.z.number().int().nonnegative().optional(),
    outputTokens: zod_1.z.number().int().nonnegative().optional(),
    turnCount: zod_1.z.number().int().nonnegative().optional(),
    changedFiles: zod_1.z.array(zod_1.z.string()),
    diffLines: zod_1.z.number().int().nonnegative(),
    outputExcerpt: zod_1.z.string(),
    error: zod_1.z.string().optional(),
});
exports.sandboxEvalArmSummarySchema = zod_1.z.object({
    label: zod_1.z.string(),
    harnessDigest: zod_1.z.string(),
    passed: zod_1.z.number().int().nonnegative(),
    total: zod_1.z.number().int().nonnegative(),
    passRate: zod_1.z.number().min(0).max(1),
    totalDurationMs: zod_1.z.number().int().nonnegative(),
    totalInputTokens: zod_1.z.number().int().nonnegative().optional(),
    totalOutputTokens: zod_1.z.number().int().nonnegative().optional(),
    results: zod_1.z.array(exports.sandboxEvalCaseRunResultSchema),
});
exports.sandboxEvalVerdict = zod_1.z.enum(['improved', 'neutral', 'regressed', 'inconclusive']);
exports.sandboxEvalRunSchema = zod_1.z.object({
    id: exports.harnessIdSchema,
    proposalId: exports.harnessIdSchema.optional(),
    scenario: session_archive_js_1.archiveScenarioSchema.default('default'),
    owner: session_archive_js_1.archiveOwnerSchema.default('default'),
    visibility: session_archive_js_1.archiveVisibility.default('shared'),
    caseIds: zod_1.z.array(exports.harnessIdSchema).min(1),
    runner: zod_1.z.enum(['codex', 'claude', 'custom']),
    model: zod_1.z.string().max(128).optional(),
    effort: zod_1.z.string().max(64).optional(),
    status: zod_1.z.enum(['running', 'completed', 'failed', 'cancelled']),
    startedAt: zod_1.z.number().int().nonnegative(),
    completedAt: zod_1.z.number().int().nonnegative().optional(),
    baseline: exports.sandboxEvalArmSummarySchema.optional(),
    candidate: exports.sandboxEvalArmSummarySchema.optional(),
    delta: zod_1.z.object({
        passRateDelta: zod_1.z.number(),
        durationDeltaMs: zod_1.z.number().int(),
        inputTokensDelta: zod_1.z.number().int().optional(),
        outputTokensDelta: zod_1.z.number().int().optional(),
        verdict: exports.sandboxEvalVerdict,
        summary: zod_1.z.string(),
    }).optional(),
    error: zod_1.z.string().optional(),
});
exports.sandboxEvalRunRequestSchema = zod_1.z.object({
    proposalId: exports.harnessIdSchema.optional(),
    scenario: session_archive_js_1.archiveScenarioSchema.default('default'),
    visibility: session_archive_js_1.archiveVisibility.default('shared'),
    caseIds: zod_1.z.array(exports.harnessIdSchema).min(1).max(32).optional(),
    runner: zod_1.z.enum(['codex', 'claude', 'custom']).default('codex'),
    model: zod_1.z.string().trim().max(128).optional(),
    effort: zod_1.z.string().trim().max(64).optional(),
    customCmd: zod_1.z.string().trim().max(2048).optional(),
    owner: session_archive_js_1.archiveOwnerSchema.default('default'),
});
exports.harnessOverviewResponseSchema = zod_1.z.object({
    scenario: session_archive_js_1.archiveScenarioSchema.default('default'),
    scenarios: zod_1.z.array(session_archive_js_1.archiveScenarioSchema).default(['default']),
    viewer: session_archive_js_1.archiveOwnerSchema.default('default'),
    archiveStats: zod_1.z.object({
        total: zod_1.z.number().int().nonnegative(),
        curated: zod_1.z.number().int().nonnegative(),
        humanCount: zod_1.z.number().int().nonnegative().optional(),
        autonomousCount: zod_1.z.number().int().nonnegative().optional(),
        tags: zod_1.z.array(session_archive_js_1.sessionArchiveTagCount),
        recent: zod_1.z.array(session_archive_js_1.sessionArchiveRecord),
    }),
    guides: zod_1.z.array(kanban_guides_js_1.kanbanGuide),
    proposals: zod_1.z.array(exports.harnessProposalSchema),
    evalCases: zod_1.z.array(exports.sandboxEvalCaseSchema),
    evalRuns: zod_1.z.array(exports.sandboxEvalRunSchema),
});
/** Order-preserving LCS line diff (bounded O(m*n) for typical Harness chapters <= 400 lines/side). */
function buildLineDiff(beforeText, afterText) {
    const before = beforeText.trim() ? beforeText.replace(/\r\n?/g, '\n').split('\n') : [];
    const after = afterText.trim() ? afterText.replace(/\r\n?/g, '\n').split('\n') : [];
    const m = before.length;
    const n = after.length;
    if (m === 0)
        return after.map(text => ({ kind: 'add', text }));
    if (n === 0)
        return before.map(text => ({ kind: 'del', text }));
    const maxLcsLines = 400;
    if (m > maxLcsLines || n > maxLcsLines) {
        let prefix = 0;
        while (prefix < m && prefix < n && before[prefix] === after[prefix])
            prefix += 1;
        let suffix = 0;
        while (suffix < m - prefix && suffix < n - prefix && before[m - 1 - suffix] === after[n - 1 - suffix])
            suffix += 1;
        return [
            ...before.slice(0, prefix).map(text => ({ kind: 'same', text })),
            ...before.slice(prefix, m - suffix).map(text => ({ kind: 'del', text })),
            ...after.slice(prefix, n - suffix).map(text => ({ kind: 'add', text })),
            ...before.slice(m - suffix).map(text => ({ kind: 'same', text })),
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
    const result = [];
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
        const leftLine = before[i] ?? '';
        const rightLine = after[j] ?? '';
        if (leftLine === rightLine) {
            result.push({ kind: 'same', text: leftLine });
            i += 1;
            j += 1;
        }
        else if ((dp[(i + 1) * stride + j] ?? 0) >= (dp[i * stride + j + 1] ?? 0)) {
            result.push({ kind: 'del', text: leftLine });
            i += 1;
        }
        else {
            result.push({ kind: 'add', text: rightLine });
            j += 1;
        }
    }
    while (i < m) {
        result.push({ kind: 'del', text: before[i++] ?? '' });
    }
    while (j < n) {
        result.push({ kind: 'add', text: after[j++] ?? '' });
    }
    return result;
}
