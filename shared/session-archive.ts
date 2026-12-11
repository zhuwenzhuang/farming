import { z } from 'zod';

export const archiveProvider = z.enum(['codex', 'agy', 'claude', 'opencode']);
export type ArchiveProvider = z.output<typeof archiveProvider>;

export const archiveVisibility = z.enum(['private', 'shared']);
export type ArchiveVisibility = z.output<typeof archiveVisibility>;

export const archiveParticipation = z.enum(['human', 'autonomous']);
export type ArchiveParticipation = z.output<typeof archiveParticipation>;

export const archiveScenarioSchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/);
export const archiveOwnerSchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._@-]{0,127}$/);

export const archiveIdPattern = /^arc-[a-f0-9]{16}$/;
export const archiveIdSchema = z.string().regex(archiveIdPattern);

export const sessionArchiveFileEntry = z.object({
  role: z.string().min(1).max(64),
  mode: z.enum(['append', 'chunked', 'whole']),
  relPath: z.string().min(1).max(256),
  size: z.number().int().nonnegative(),
  sourceSha256: z.string().regex(/^[a-f0-9]{64}$/),
  chunkSize: z.number().int().positive().optional(),
  chunkHashes: z.array(z.string().regex(/^[a-f0-9]{64}$/)).optional(),
});
export type SessionArchiveFileEntry = z.output<typeof sessionArchiveFileEntry>;

export const sessionArchiveRecord = z.object({
  archiveId: archiveIdSchema,
  archiveKey: z.string().min(1).max(512),
  provider: archiveProvider,
  owner: archiveOwnerSchema.default('default'),
  visibility: archiveVisibility.default('shared'),
  scenario: archiveScenarioSchema.default('default'),
  participation: archiveParticipation.optional(),
  humanTurnCount: z.number().int().nonnegative().optional(),
  sessionOrigin: z.string().max(64).optional(),
  sourceHost: z.string().min(1).max(128),
  providerHomeId: z.string().min(1).max(128),
  sessionId: z.string().min(1).max(256),
  title: z.string().max(512).default(''),
  workspace: z.string().max(1024).default(''),
  gitRemote: z.string().max(512).default(''),
  tags: z.array(z.string()).default([]),
  note: z.string().max(2000).default(''),
  curated: z.boolean().optional(),
  curatedUpdatedAt: z.number().int().nonnegative().optional(),
  revision: z.number().int().nonnegative(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  sourceUpdatedAt: z.number().int().nonnegative().optional(),
  totalBytes: z.number().int().nonnegative(),
  files: z.record(z.string(), sessionArchiveFileEntry),
});
export type SessionArchiveRecord = z.output<typeof sessionArchiveRecord>;

export function archiveParticipationOf(record: Pick<SessionArchiveRecord, 'participation' | 'humanTurnCount'>): ArchiveParticipation {
  if (record.participation === 'human' || record.participation === 'autonomous') {
    return record.participation;
  }
  if (typeof record.humanTurnCount === 'number') {
    return record.humanTurnCount > 0 ? 'human' : 'autonomous';
  }
  return 'human';
}

export function isArchiveCurated(record: Pick<SessionArchiveRecord, 'curated' | 'tags' | 'note'>): boolean {
  if (typeof record.curated === 'boolean') return record.curated;
  return record.tags.length > 0 || Boolean(record.note.trim());
}

export const sessionArchiveTagCount = z.object({
  tag: z.string(),
  count: z.number().int().nonnegative(),
});
export type SessionArchiveTagCount = z.output<typeof sessionArchiveTagCount>;

export const sessionArchiveParticipationCounts = z.object({
  human: z.number().int().nonnegative(),
  autonomous: z.number().int().nonnegative(),
});
export type SessionArchiveParticipationCounts = z.output<typeof sessionArchiveParticipationCounts>;

export const sessionArchiveSort = z.enum(['updated', 'created', 'size', 'turns']);
export type SessionArchiveSort = z.output<typeof sessionArchiveSort>;

export const sessionArchiveListResponse = z.object({
  archives: z.array(sessionArchiveRecord),
  tags: z.array(sessionArchiveTagCount),
  participationCounts: sessionArchiveParticipationCounts.optional(),
  total: z.number().int().nonnegative(),
  offset: z.number().int().nonnegative().optional(),
  limit: z.number().int().positive().optional(),
  hasMore: z.boolean().optional(),
});
export type SessionArchiveListResponse = z.output<typeof sessionArchiveListResponse>;

export const sessionArchivePreviewTurn = z.object({
  role: z.string(),
  text: z.string(),
  timestamp: z.string().optional(),
});
export type SessionArchivePreviewTurn = z.output<typeof sessionArchivePreviewTurn>;

export const sessionArchiveDetailResponse = z.object({
  archive: sessionArchiveRecord,
  fileRoles: z.array(z.string()),
  rawDir: z.string().optional(),
  preview: z.object({
    turns: z.array(sessionArchivePreviewTurn),
    truncated: z.boolean().default(false),
    note: z.string().optional(),
  }).optional(),
});
export type SessionArchiveDetailResponse = z.output<typeof sessionArchiveDetailResponse>;
