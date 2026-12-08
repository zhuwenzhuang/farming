// Generated from TypeScript. Do not edit.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.kanbanGuideUpdate = exports.kanbanGuideReference = exports.kanbanGuides = exports.kanbanGuide = exports.kanbanGuideScope = void 0;
const zod_1 = require("zod");
const key = zod_1.z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/).refine(value => !value.includes('..'), 'Invalid identifier');
exports.kanbanGuideScope = zod_1.z.enum(['kanban', 'general']);
exports.kanbanGuide = zod_1.z.object({
    slug: key, owner: key, title: zod_1.z.string().max(256), summary: zod_1.z.string().max(2048),
    stage: key, scope: exports.kanbanGuideScope.default('kanban'), ordinal: zod_1.z.number().int().min(0).max(10000), body_md: zod_1.z.string(),
    common_md: zod_1.z.string(), personal_md: zod_1.z.string(), source_path: zod_1.z.string(),
    owner_path: zod_1.z.string(), common_path: zod_1.z.string(), sha256: zod_1.z.string().regex(/^[a-f0-9]{64}$/),
    rev_no: zod_1.z.number().int().positive(), has_overlay: zod_1.z.boolean(),
    updated_by: zod_1.z.string(), updated_at: zod_1.z.string(), change_note: zod_1.z.string(),
});
exports.kanbanGuides = zod_1.z.object({ owner: key, guides: zod_1.z.array(exports.kanbanGuide) });
exports.kanbanGuideReference = zod_1.z.object({
    path: zod_1.z.string(), title: zod_1.z.string(), body_md: zod_1.z.string(), sha256: zod_1.z.string(),
});
exports.kanbanGuideUpdate = zod_1.z.object({
    owner: key.default('default'), expected_rev: zod_1.z.number().int().positive(),
    expected_sha256: zod_1.z.string().regex(/^[a-f0-9]{64}$/),
    body_md: zod_1.z.string().max(262144).optional(), title: zod_1.z.string().trim().min(1).max(256).optional(),
    summary: zod_1.z.string().max(2048).optional(), stage: key.optional(),
    ordinal: zod_1.z.number().int().min(0).max(10000).optional(),
    change_note: zod_1.z.string().max(2048).default(''), reset: zod_1.z.boolean().default(false),
}).strict();
