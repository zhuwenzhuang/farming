const assert = require('assert');

const {
  workspaceFileSupportsViewer,
  workspaceFileViewerContributions,
} = require('../../src/lib/workspace-viewer-registry.ts');
const {
  buildWorkspaceHtmlPreviewDocument,
  projectHtmlLink,
  workspaceHtmlPreviewRefreshDelay,
} = require('../../src/lib/workspace-html-preview.ts');
const {
  buildWorkspaceInlineVisualizationDocument,
} = require('../../src/lib/workspace-inline-visualization.ts');

assert.strictEqual(workspaceFileSupportsViewer('site/index.html', 'html.preview'), true);
assert.strictEqual(workspaceFileSupportsViewer('site/index.htm', 'html.preview'), true);
assert.strictEqual(workspaceFileSupportsViewer('site/INDEX.HTML', 'html.preview'), true);
assert.strictEqual(workspaceFileSupportsViewer('site/index.ts', 'html.preview'), false);
assert.deepStrictEqual(
  workspaceFileViewerContributions('README.md').map(viewer => viewer.id),
  ['markdown.preview'],
);

const baseUrl = 'https://farming.example/farming/api/files/previews/preview-1/base/';
const rootUrl = 'https://farming.example/farming/api/files/previews/preview-1/root/';
const document = buildWorkspaceHtmlPreviewDocument(
  '<!doctype html><html><head><title>Demo</title></head><body><img src="/assets/logo.png"><link rel="stylesheet" href="styles.css"><script>alert(1)</script></body></html>',
  baseUrl,
  rootUrl,
);

assert(document.includes(`base href="${baseUrl}"`));
assert(document.includes("script-src 'none'"));
assert(document.includes(`img src="${rootUrl}assets/logo.png"`));
assert(document.includes('href="styles.css"'));
assert(document.indexOf('<base') < document.indexOf('<title>'));

const inlineScript = '<script>play()</script><head></head>';
const replay = buildWorkspaceHtmlPreviewDocument(inlineScript, baseUrl, rootUrl, true);
assert(replay.startsWith('<!doctype html><meta http-equiv="Content-Security-Policy"'));
assert(replay.includes("script-src 'unsafe-inline'"));
assert(replay.includes("connect-src 'none'"));
assert(!replay.includes('unsafe-eval'));
assert(!replay.includes('cdn.jsdelivr.net'));
assert(replay.includes(`base href="${baseUrl}"`));
assert(replay.endsWith(inlineScript));

const nested = rootUrl + 'show/';
assert.deepStrictEqual(projectHtmlLink(nested + '%E7%89%87%202.html#wide', baseUrl, rootUrl),
  { path: 'show/片 2.html', fragment: 'wide' });
for (const href of ['file:///tmp/film.html', rootUrl + '../other/film.html', baseUrl + '%2e%2e%2ffilm.html',
  rootUrl + 'movie.mp4', rootUrl + 'bad%ZZ.html', 'https://elsewhere.invalid/view.html']) {
  assert.strictEqual(projectHtmlLink(href, baseUrl, rootUrl), null);
}
const fragment = buildWorkspaceHtmlPreviewDocument('<p>Only content</p>', baseUrl, rootUrl, true, '</script><img src=x>');
assert(!fragment.includes('<img src=x>'));
const films = JSON.stringify([
  { title: 'A "<tag>"', src: 'one.mp4' }, { title: 'B', src: 'two.webm' },
  { title: 'duplicate', src: 'one.mp4' }, { title: 'outside', src: 'https://elsewhere.invalid/file.mp4' },
]);
for (const manifest of [
  `<script>const films=${films}, player=document.querySelector('video')</script>`,
  `<script type="application/json">{"films":${films}}</script>`,
  `<script>const clips={"a":{"path":"one.mp4"},"b":{"path":"two.webm"}}</script>`,
  `<script>const sets=[['a','A','one.mp4',[]],['b','B','../two.webm'],['c','C','https://elsewhere.invalid/file.mp4']]</script>`,
]) {
  const menu = buildWorkspaceHtmlPreviewDocument('<video></video>' + manifest, baseUrl, rootUrl);
  assert.strictEqual(menu.match(/<video preload="none" controls/g)?.length, 2);
  assert(!menu.includes('elsewhere.invalid') && !menu.includes('<script') && !menu.includes('<tag>'));
  assert(menu.includes("script-src 'none'"));
}
const staticMovie = buildWorkspaceHtmlPreviewDocument(
  '<video></video><script>const D={"movie":"../%E8%8A%B1.mp4","frames":[]}</script>', baseUrl, rootUrl,
);
assert(staticMovie.includes('<figcaption>花.mp4</figcaption>') && staticMovie.includes('preload="none"'));
assert(!staticMovie.includes('<script'));
for (const original of [
  '<video></video><script>const D={"movie":"https://elsewhere.invalid/a.mp4"}</script>',
  "<video></video><script>const sets=[['a','A',getPath() + '.mp4']]</script>",
  '<video><source src="a.webm"></video><script>const films=' + films + '</script>',
  '<video src="a.webm"></video><script>const films=' + films + '</script>',
  '<video></video><script>const films=[loadFilm()]</script>',
]) assert(buildWorkspaceHtmlPreviewDocument(original, baseUrl, rootUrl).endsWith(original));

const inlineVisualizationDocument = buildWorkspaceInlineVisualizationDocument(
  '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@vscode/codicons/dist/codicon.css"><script>document.body.dataset.ready = "1"</script>',
  baseUrl,
  rootUrl,
);
assert(inlineVisualizationDocument.includes("script-src 'unsafe-inline'"));
assert(inlineVisualizationDocument.includes('https://cdn.jsdelivr.net'));
assert(inlineVisualizationDocument.includes('document.body.dataset.ready'));

const fragmentDocument = buildWorkspaceHtmlPreviewDocument(
  [
    '<main>',
    '<a href="/docs/start.html">Docs</a>',
    '<img SRC=\'/images/logo.svg\'>',
    '<video poster="/media/poster.png"></video>',
    '<div style="background:url( /images/background.png )"></div>',
    '<img src="//cdn.example/logo.png">',
    '</main>',
  ].join(''),
  baseUrl,
  rootUrl,
);
assert(fragmentDocument.startsWith('<head>'));
assert(fragmentDocument.includes(`href="${rootUrl}docs/start.html"`));
assert(fragmentDocument.includes(`SRC='${rootUrl}images/logo.svg'`));
assert(fragmentDocument.includes(`poster="${rootUrl}media/poster.png"`));
assert(fragmentDocument.includes(`url( ${rootUrl}images/background.png )`));
assert(fragmentDocument.includes('src="//cdn.example/logo.png"'));

const headlessHtmlDocument = buildWorkspaceHtmlPreviewDocument(
  '<html lang="zh"><body>你好 &amp; Farming</body></html>',
  baseUrl,
  rootUrl,
);
assert(headlessHtmlDocument.includes(`<html lang="zh"><head>`));
assert(headlessHtmlDocument.includes('你好 &amp; Farming'));

const escapedUrlDocument = buildWorkspaceHtmlPreviewDocument(
  '<img src="/logo.svg">',
  'https://farming.example/base/?a=1&b=2',
  'https://farming.example/root/?a=1&b=2/',
);
assert(escapedUrlDocument.includes('a=1&amp;b=2'));
assert(!escapedUrlDocument.includes('a=1&b=2'));
assert.strictEqual(workspaceHtmlPreviewRefreshDelay(200_000, 100_000), 40_000);
assert.strictEqual(workspaceHtmlPreviewRefreshDelay(100_500, 100_000), 1_000);

console.log('workspace HTML preview assertions passed');
