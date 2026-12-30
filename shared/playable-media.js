// Generated from TypeScript. Do not edit.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.playableExtensions = void 0;
exports.playableMedia = playableMedia;
// Keep Markdown recognition and the authorized streaming route in sync.
const formats = new Map([
    ['mp4', 'video/mp4'],
    ['m4v', 'video/mp4'],
    ['webm', 'video/webm'],
    ['mov', 'video/quicktime'],
    ['ogv', 'video/ogg'],
    ['mp3', 'audio/mpeg'],
    ['wav', 'audio/wav'],
    ['m4a', 'audio/mp4'],
    ['aac', 'audio/aac'],
    ['flac', 'audio/flac'],
    ['ogg', 'audio/ogg'],
    ['oga', 'audio/ogg'],
    ['opus', 'audio/ogg'],
]);
exports.playableExtensions = Array.from(formats.keys());
function playableMedia(filePath) {
    if (typeof filePath !== 'string')
        return;
    const extension = /[^/\\]\.([a-z0-9]+)$/i.exec(filePath)?.[1];
    const mediaType = extension && formats.get(extension.toLowerCase());
    if (mediaType)
        return { kind: mediaType.startsWith('audio/') ? 'audio' : 'video', mediaType };
}
