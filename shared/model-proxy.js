// Generated from TypeScript. Do not edit.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.validModelProxyUrl = validModelProxyUrl;
// Home settings are visible in the inventory. Keep credentials out of them.
function validModelProxyUrl(value) {
    if (typeof value !== 'string' || !/^https?:\/\/[^\s@/?#\\]+\/?$/i.test(value))
        return false;
    try {
        const url = new URL(value);
        return Boolean(url.hostname) && !url.username && !url.password && url.port !== '0';
    }
    catch {
        return false;
    }
}
