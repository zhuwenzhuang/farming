// Generated from TypeScript. Do not edit.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SESSION_ISSUES = void 0;
exports.isSessionIssue = isSessionIssue;
// A rejected resume identifies a failure at that instant, never a durable lock.
exports.SESSION_ISSUES = [
    'session_external_writer', 'session_local_owner', 'session_missing', 'session_internal',
];
function isSessionIssue(value) {
    return exports.SESSION_ISSUES.some(issue => issue === value);
}
