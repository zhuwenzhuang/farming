// Generated from TypeScript. Do not edit.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.kanbanSourcePath = kanbanSourcePath;
exports.kanbanReaderQuery = kanbanReaderQuery;
const kanban_boards_1 = require("./kanban-boards");
const readerKeys = new Set(['board', 'kanbanSource', 'id', 'replay', 'recording', 'event', 'frame', 'at', 'speed', 'mode', 'active', 'milestones', 'idle', 'view', 'tag', 'since', 'until', 'zoom']);
/** A path on the current gateway keeps authentication with the original service. */
function kanbanSourcePath(input) {
    const path = input.trim().replace(/\/$/, '');
    return /^\/(?:[\w-]+\/)*kanban$/.test(path) ? path : null;
}
function kanbanReaderQuery(input) {
    if (typeof input !== 'string' || input.length > 4096)
        return '';
    const source = new URLSearchParams(input);
    const target = new URLSearchParams();
    for (const [key, value] of source) {
        // Never strip a board or source constraint while forwarding its card ID.
        if (key === 'board' && !kanban_boards_1.kanbanBoardId.safeParse(value).success)
            return '';
        if (key === 'kanbanSource' && (value.length > 256 || value !== 'native' && kanbanSourcePath(value) !== value))
            return '';
        if (!readerKeys.has(key) || value.length > 256 || value.includes('\0') || target.has(key))
            continue;
        if (key === 'id' && !/^[\w-]{1,128}$/.test(value))
            continue;
        target.set(key, value);
    }
    return target.toString();
}
