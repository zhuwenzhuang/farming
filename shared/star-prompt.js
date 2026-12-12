// Generated from TypeScript. Do not edit.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.STAR_PROMPT_DAY_MS = exports.STAR_PROMPT_DECLINE_OFFER_AFTER_CLOSES = exports.STAR_PROMPT_MAX_APPEARANCES = exports.STAR_PROMPT_BACKOFF_DAYS = exports.STAR_PROMPT_INITIAL_THRESHOLD = exports.FARMING_GITHUB_URL = exports.FARMING_GITHUB_REPO = void 0;
exports.FARMING_GITHUB_REPO = 'zhuwenzhuang/farming';
exports.FARMING_GITHUB_URL = `https://github.com/${exports.FARMING_GITHUB_REPO}`;
/** Completed real Agent turns before the first invitation. */
exports.STAR_PROMPT_INITIAL_THRESHOLD = 5;
/** Cooldown after the 1st, 2nd and 3rd close. */
exports.STAR_PROMPT_BACKOFF_DAYS = [2, 7, 30];
/** The invitation is shown at most this many times; the last close ends it. */
exports.STAR_PROMPT_MAX_APPEARANCES = exports.STAR_PROMPT_BACKOFF_DAYS.length + 1;
/** "No thanks" is offered from the 3rd appearance onward. */
exports.STAR_PROMPT_DECLINE_OFFER_AFTER_CLOSES = 2;
exports.STAR_PROMPT_DAY_MS = 24 * 60 * 60 * 1000;
