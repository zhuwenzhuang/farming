// Generated from TypeScript. Do not edit.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.kanbanBoardsResponse = exports.projectBoard = exports.kanbanBoardUpdate = exports.kanbanBoardBinding = exports.kanbanBoardId = void 0;
const zod_1 = require("zod");
exports.kanbanBoardId = zod_1.z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'Use a lowercase board ID with letters, numbers, hyphens or underscores')
    .refine(value => value !== 'default', 'The default board is reserved');
const project = zod_1.z.string().min(1).max(4096);
exports.kanbanBoardBinding = zod_1.z.object({
    id: exports.kanbanBoardId,
    name: zod_1.z.string().trim().min(1).max(255).optional(),
    projects: zod_1.z.array(project).min(1).max(64),
    harness: zod_1.z.string().max(512).refine(value => value.split('/').every(part => /^(?:\.farming|[\p{L}\p{N}_-][\p{L}\p{N}_. -]*)$/u.test(part) && !/[ .]$/.test(part)), 'Use a relative Harness directory beneath the first Project'),
    owner: zod_1.z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/).refine(value => !value.includes('..')).default('default'),
    version: zod_1.z.number().int().positive(),
}).strict();
exports.kanbanBoardUpdate = exports.kanbanBoardBinding.omit({ id: true, version: true })
    .extend({ expected_version: zod_1.z.number().int().nonnegative() });
// Built-in project boards have isolated native storage, without a repository Harness.
exports.projectBoard = zod_1.z.object({ id: exports.kanbanBoardId, name: zod_1.z.string().min(1), project });
exports.kanbanBoardsResponse = zod_1.z.object({
    boards: zod_1.z.array(exports.kanbanBoardBinding), projects: zod_1.z.array(project), projectBoards: zod_1.z.array(exports.projectBoard).default([]),
});
