import { buildWorkspacePreviewDocument } from './workspace-preview-document'
import { staticMediaPlaylist } from './workspace-media-playlist'

export function workspaceHtmlPreviewRefreshDelay(expiresAt: number, now = Date.now()) {
  return Math.max(1_000, expiresAt - now - 60_000)
}

// A srcdoc has an opaque origin. Its asset base is not a URL it can put into history.
// Install this before authored scripts and keep the sending port in a private closure.
function previewNavigation(fragment: string) {
  const initialHash = JSON.stringify(fragment).replace(/</g, '\\u003c')
  return `<script>(() => {
    const here = location.href.split('#')[0];
    for (const method of ['replaceState', 'pushState']) {
      const native = history[method].bind(history);
      history[method] = (state, title, url) => native(state, title,
        typeof url === 'string' && url.startsWith('#') ? here + url : url);
    }
    const initial = ${initialHash};
    if (initial) history.replaceState(null, '', '#' + initial);
    const channel = new MessageChannel();
    const open = channel.port1.postMessage.bind(channel.port1);
    parent.postMessage('workspace-html-navigation', '*', [channel.port2]);
    // Only actual media loads participate. Never inspect the page's playlist
    // or request metadata for an unplayed entry.
    const videos = () => Array.from(document.querySelectorAll('video'));
    const report = event => {
      if (!event.isTrusted || !(event.target instanceof HTMLVideoElement)) return;
      if (event.type === 'emptied' && event.target.hasAttribute('src')) return;
      open(videos().filter(v => v.readyState && v.currentSrc.startsWith('http')).map(v => v.currentSrc));
    };
    document.addEventListener('loadedmetadata', report, true);
    document.addEventListener('emptied', report, true);
    channel.port1.onmessage = ({ data: src }) => {
      for (const video of videos()) {
        if (video.currentSrc !== src) continue;
        const { currentTime, paused, playbackRate } = video;
        video.addEventListener('loadedmetadata', () => {
          if (video.currentSrc !== src) return;
          video.playbackRate = playbackRate;
          if (currentTime > 0 && currentTime < video.duration) video.currentTime = currentTime;
          if (!paused) video.play().catch(() => {});
        }, { once: true });
        video.load();
      }
    };
    document.addEventListener('click', event => {
      if (!event.isTrusted || event.defaultPrevented || event.button !== 0) return;
      const link = event.target.closest('a[href]');
      if (!link || link.hasAttribute('download')) return;
      const href = link.getAttribute('href');
      if (href.startsWith('#')) {
        event.preventDefault();
        location.hash = href;
      } else if (/\\.html?$/i.test(link.pathname)) {
        const base = new URL(document.baseURI);
        if (link.origin !== base.origin) return;
        event.preventDefault();
        open(link.href);
      }
    });
  })()</script>`
}

export function projectPreviewTarget(href: unknown, baseUrl: string, rootUrl: string) {
  if (typeof href !== 'string' || href.length > 8192) return null
  try {
    const url = new URL(href)
    const scope = [rootUrl, baseUrl].find(prefix => url.href.startsWith(prefix))
    if (!scope) return null
    const path = decodeURIComponent(url.pathname.slice(new URL(scope).pathname.length))
    if (/[\\\0\r\n]/.test(path) || path.split('/').some(part => !part || part === '..' || part === '.')) return null
    return { path, fragment: url.hash.slice(1) }
  } catch {
    return null
  }
}

export function projectHtmlLink(href: unknown, baseUrl: string, rootUrl: string) {
  const target = projectPreviewTarget(href, baseUrl, rootUrl)
  return target && /\.html?$/i.test(target.path) ? target : null
}

export function buildWorkspaceHtmlPreviewDocument(source: string, baseUrl: string, rootUrl: string, interactive = false, fragment = '') {
  const body = interactive ? previewNavigation(fragment) + source : staticMediaPlaylist(source, fragment) ?? source
  return buildWorkspacePreviewDocument(body, baseUrl, rootUrl, interactive ? 'interactive' : 'static')
}
