// Generated from TypeScript. Do not edit.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.sessionArchiveDetailResponse = exports.sessionArchivePreviewTurn = exports.sessionArchiveListResponse = exports.sessionArchiveSort = exports.sessionArchiveTagCount = exports.sessionArchiveRecord = exports.sessionArchiveFileEntry = exports.archiveIdSchema = exports.archiveIdPattern = exports.archiveOwnerSchema = exports.archiveScenarioSchema = exports.archiveVisibility = exports.archiveProvider = void 0;
const zod_1 = require("zod");
exports.archiveProvider = zod_1.z.enum(['codex', 'agy', 'claude', 'opencode']);
exports.archiveVisibility = zod_1.z.enum(['private', 'shared']);
exports.archiveScenarioSchema = zod_1.z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/);
exports.archiveOwnerSchema = zod_1.z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._@-]{0,127}$/);
exports.archiveIdPattern = /^arc-[a-f0-9]{16}$/;
exports.archiveIdSchema = zod_1.z.string().regex(exports.archiveIdPattern);
exports.sessionArchiveFileEntry = zod_1.z.object({
    role: zod_1.z.string().min(1).max(64),
    mode: zod_1.z.enum(['append', 'chunked', 'whole']),
    relPath: zod_1.z.string().min(1).max(256),
    size: zod_1.z.number().int().nonnegative(),
    sourceSha256: zod_1.z.string().regex(/^[a-f0-9]{64}$/),
    chunkSize: zod_1.z.number().int().positive().optional(),
    chunkHashes: zod_1.z.array(zod_1.z.string().regex(/^[a-f0-9]{64}$/)).optional(),
});
exports.sessionArchiveRecord = zod_1.z.object({
    archiveId: exports.archiveIdSchema,
    archiveKey: zod_1.z.string().min(1).max(512),
    provider: exports.archiveProvider,
    owner: exports.archiveOwnerSchema.default('default'),
    visibility: exports.archiveVisibility.default('shared'),
    scenario: exports.archiveScenarioSchema.default('default'),
    sourceHost: zod_1.z.string().min(1).max(128),
    providerHomeId: zod_1.z.string().min(1).max(128),
    sessionId: zod_1.z.string().min(1).max(256),
    title: zod_1.z.string().max(512).default(''),
    workspace: zod_1.z.string().max(1024).default(''),
    gitRemote: zod_1.z.string().max(512).default(''),
    tags: zod_1.z.array(zod_1.z.string()).default([]),
    note: zod_1.z.string().max(2000).default(''),
    curatedUpdatedAt: zod_1.z.number().int().nonnegative().optional(),
    revision: zod_1.z.number().int().nonnegative(),
    createdAt: zod_1.z.number().int().nonnegative(),
    updatedAt: zod_1.z.number().int().nonnegative(),
    sourceUpdatedAt: zod_1.z.number().int().nonnegative().optional(),
    totalBytes: zod_1.z.number().int().nonnegative(),
    files: zod_1.z.record(zod_1.z.string(), exports.sessionArchiveFileEntry),
});
exports.sessionArchiveTagCount = zod_1.z.object({
    tag: zod_1.z.string(),
    count: zod_1.z.number().int().nonnegative(),
});
exports.sessionArchiveSort = zod_1.z.enum(['updated', 'created', 'size']);
exports.sessionArchiveListResponse = zod_1.z.object({
    archives: zod_1.z.array(exports.sessionArchiveRecord),
    tags: zod_1.z.array(exports.sessionArchiveTagCount),
    total: zod_1.z.number().int().nonnegative(),
    offset: zod_1.z.number().int().nonnegative().optional(),
    limit: zod_1.z.number().int().positive().optional(),
    hasMore: zod_1.z.boolean().optional(),
});
exports.sessionArchivePreviewTurn = zod_1.z.object({
    role: zod_1.z.string(),
    text: zod_1.z.string(),
    timestamp: zod_1.z.string().optional(),
});
exports.sessionArchiveDetailResponse = zod_1.z.object({
    archive: exports.sessionArchiveRecord,
    fileRoles: zod_1.z.array(zod_1.z.string()),
    rawDir: zod_1.z.string().optional(),
    preview: zod_1.z.object({
        turns: zod_1.z.array(exports.sessionArchivePreviewTurn),
        truncated: zod_1.z.boolean().default(false),
        note: zod_1.z.string().optional(),
    }).optional(),
});
