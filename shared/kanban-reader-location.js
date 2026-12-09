// Generated from TypeScript. Do not edit.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.kanbanReaderQuery = kanbanReaderQuery;
const readerKeys = new Set(['id', 'replay', 'recording', 'event', 'frame', 'at', 'speed', 'mode', 'active', 'milestones', 'idle', 'view', 'tag', 'since', 'until', 'zoom']);
function kanbanReaderQuery(input) {
    if (typeof input !== 'string' || input.length > 4096)
        return '';
    const source = new URLSearchParams(input);
    const target = new URLSearchParams();
    for (const [key, value] of source) {
        if (!readerKeys.has(key) || value.length > 256 || value.includes('\0') || target.has(key))
            continue;
        if (key === 'id' && !/^[\w-]{1,128}$/.test(value))
            continue;
        target.set(key, value);
    }
    return target.toString();
}
