// Extract a JSON literal without evaluating JavaScript, including declarations
// followed by other variables and arrays containing quotes or nested objects.
function playlistData(source: string): unknown {
  const declaration = /<script\b[^>]*\btype=["']application\/json["'][^>]*>\s*|\b(?:const|let|var)\s+(?:films|clips|playlist)\s*=\s*/gi
  for (const match of source.matchAll(declaration)) {
    const start = match.index + match[0].length
    if (source[start] !== '[' && source[start] !== '{') continue
    let depth = 0
    let quoted = false
    for (let i = start; i < source.length; i++) {
      const c = source[i]
      if (quoted && c === '\\') { i++; continue }
      if (c === '"') quoted = !quoted
      if (quoted) continue
      if (c === '{' || c === '[') depth++
      if ((c === '}' || c === ']') && --depth === 0) {
        try {
          return JSON.parse(source.slice(start, i + 1))
        } catch {
          return null
        }
      }
    }
    return null
  }
  return null
}

// Older review pages store [label, title, file, ...] rows or a single
// "movie" property beside a large simulation. Read only complete literals.
function literalClips(source: string) {
  const clips: { src: string; title: string }[] = []
  if (/\b(?:const|let|var)\s+sets\s*=\s*\[/.test(source)) {
    const rows = /\[\s*'[^'\\\r\n]*'\s*,\s*'([^'\\\r\n]*)'\s*,\s*'([^'\\\r\n]+)'\s*[,\]]/g
    for (const [, title, src] of source.matchAll(rows)) {
      if (!title || !src || !/\.(?:mp4|webm|mov|m4v|ogv)$/i.test(src)) continue
      clips.push({ title, src })
      if (clips.length === 64) break
    }
  }
  const movie = /"movie"\s*:\s*"([^"\\\r\n]+)"\s*[,}]/.exec(source)?.[1]
  if (movie) {
    const filename = movie.split('/').pop() || movie
    try {
      clips.push({ src: movie, title: decodeURIComponent(filename) })
    } catch {
      // Ignore invalid URL escapes.
    }
  }
  return clips
}

function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function clipTime(seconds: unknown) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return ''
  const duration = Math.max(1, Math.round(seconds))
  return `<small>${Math.floor(duration / 60)}:${String(duration % 60).padStart(2, '0')}</small>`
}

export function staticMediaPlaylist(source: string, fragment: string) {
  if (source.length > 2 * 1024 * 1024 || !/<video\b/i.test(source)
    || /<(?:video|source)\b[^>]*\bsrc\s*=/i.test(source)) return null
  const data = playlistData(source) ?? literalClips(source)
  if (!data || typeof data !== 'object') return null
  const list = 'films' in data ? data.films : 'clips' in data ? data.clips : 'playlist' in data ? data.playlist : data
  if (!list || typeof list !== 'object') return null
  // Share a single inert poster. Native preload=none otherwise looks stuck on
  // a spinner in Chromium. Neither the clips nor their covers need a request.
  const poster = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="#202327"/>'
    + '<circle cx="160" cy="90" r="18" fill="white" fill-opacity=".14"/><path fill="white" d="M156 83v14l11-7z"/></svg>',
  )
  const videos = new Map<string, string>()
  for (const [key, item] of Object.entries(list)) {
    if (!item || typeof item !== 'object') continue
    const src: unknown = item.src ?? item.path
    if (typeof src !== 'string' || !/\.(mp4|webm|mov|m4v|ogv)$/i.test(src)
      || /^[\s/]|[:\\\r\n\t]/.test(src) || videos.has(src)) continue
    const title = typeof item.title === 'string' ? item.title : src
    const first = fragment && [item.id, item.kind, key].includes(fragment)
    videos.set(src, `<figure${first ? ' style="order:-1"' : ''}><figcaption>${escapeHtml(title)}${clipTime(item.seconds)}</figcaption>`
      + `<video preload="none" controls playsinline poster="${poster}" aria-label="${escapeHtml(title)}" src="${escapeHtml(src)}"></video></figure>`)
    if (videos.size === 64) break
  }
  if (!videos.size) return null
  const title = /<title>([^<]{1,256})<\/title>/i.exec(source)?.[1]
  return `<!doctype html><html><head><style>
    :root{color-scheme:light dark;background:Canvas;color:CanvasText;font:15px/1.5 system-ui}body{margin:clamp(12px,3vw,28px)}
    h1{font-size:1.3rem;margin:0 0 1em}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:20px}
    figure{margin:0;min-width:0}figcaption{display:flex;justify-content:space-between;gap:8px;margin-bottom:6px;overflow-wrap:anywhere}
    small{font-variant-numeric:tabular-nums;opacity:.75;white-space:nowrap}
    video{display:block;width:100%;aspect-ratio:16/9;background:#111;border-radius:8px}
  </style></head><body>${title ? `<h1>${escapeHtml(title)}</h1>` : ''}<main>${Array.from(videos.values()).join('')}</main></body></html>`
}
