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
])

export const playableExtensions = Array.from(formats.keys())

export function playableMedia(filePath: unknown): { kind: 'audio' | 'video'; mediaType: string } | undefined {
  if (typeof filePath !== 'string') return
  const extension = /[^/\\]\.([a-z0-9]+)$/i.exec(filePath)?.[1]
  const mediaType = extension && formats.get(extension.toLowerCase())
  if (mediaType) return { kind: mediaType.startsWith('audio/') ? 'audio' : 'video', mediaType }
}
