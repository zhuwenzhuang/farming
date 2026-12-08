// Generated from TypeScript. Do not edit.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.normalizeSessionTag = normalizeSessionTag;
exports.normalizeSessionTags = normalizeSessionTags;
exports.normalizeSessionNote = normalizeSessionNote;
exports.parseSessionDisplayPatch = parseSessionDisplayPatch;
exports.sessionCuration = sessionCuration;
exports.applySessionCurationPatch = applySessionCurationPatch;
exports.availableSessionTags = availableSessionTags;
function normalizeSessionTag(value) {
    if (typeof value !== 'string' || /[\p{Cc},]/u.test(value)) {
        throw new Error('Tags must be strings without commas or control characters');
    }
    const tag = value.trim().toLowerCase().replace(/\s+/gu, '-');
    if (!/^[\p{L}\p{N}][\p{L}\p{N}\p{M}._:/-]*$/u.test(tag) || [...tag].length > 32) {
        throw new Error('Tags must contain 1–32 letters, numbers, or . _ : / - characters');
    }
    return tag;
}
function normalizeSessionTags(value) {
    if (!Array.isArray(value))
        throw new Error('Tags must be an array');
    const tags = [...new Set(value.map(normalizeSessionTag))];
    if (tags.length > 16)
        throw new Error('A session may have at most 16 tags');
    return tags;
}
function normalizeSessionNote(value) {
    if (typeof value !== 'string' || value.includes('\0')) {
        throw new Error('Note must be a string without NUL characters');
    }
    const note = value.replace(/\r\n?/g, '\n').trim();
    if ([...note].length > 2000)
        throw new Error('Note must contain at most 2000 characters');
    return note;
}
function parseSessionDisplayPatch(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('A session display or curation field is required');
    }
    const body = value;
    const patch = {};
    for (const field of ['pinned', 'clearCuration']) {
        if (body[field] !== undefined) {
            if (typeof body[field] !== 'boolean')
                throw new Error(`${field} must be a boolean`);
            patch[field] = body[field];
        }
    }
    for (const field of ['tags', 'addTags', 'removeTags']) {
        if (body[field] !== undefined)
            patch[field] = normalizeSessionTags(body[field]);
    }
    if (body.note !== undefined)
        patch.note = normalizeSessionNote(body.note);
    if (!Object.keys(patch).length)
        throw new Error('A session display or curation field is required');
    return patch;
}
function sessionCuration(record) {
    return {
        tags: Array.isArray(record?.sessionTags) ? record.sessionTags.filter((tag) => typeof tag === 'string') : [],
        note: typeof record?.sessionNote === 'string' ? record.sessionNote : '',
        ...(typeof record?.curatedUpdatedAt === 'number' ? { curatedUpdatedAt: record.curatedUpdatedAt } : {}),
    };
}
function applySessionCurationPatch(current, patch) {
    const base = patch.clearCuration ? { tags: [], note: '' } : current;
    const removed = new Set(patch.removeTags || []);
    const tags = normalizeSessionTags([...(patch.tags ?? base.tags), ...(patch.addTags || [])].filter(tag => !removed.has(tag)));
    return { tags, note: patch.note ?? base.note };
}
function availableSessionTags(sessions) {
    const counts = new Map();
    for (const session of sessions) {
        for (const name of new Set(session.tags || []))
            counts.set(name, (counts.get(name) || 0) + 1);
    }
    return [...counts].map(([name, count]) => ({ name, count })).sort((first, second) => second.count - first.count || first.name.localeCompare(second.name));
}
