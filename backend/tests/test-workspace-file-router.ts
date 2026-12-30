const assert = require('assert');
const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { PreviewSessionManager } = require('../preview-session-manager.cjs');
const { WorkspaceFileService } = require('../workspace-file-service.cjs');
const {
  createWorkspaceFileRouter,
  createVisualizationResourceRouter,
  executeWorkspaceFileRequest,
} = require('../workspace-file-router.cjs');

type HttpServer = import('http').Server;

function serverPort(server: HttpServer): number {
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('expected a TCP listener');
  return address.port;
}

async function fetchJson(baseUrl: string, pathname: string, options: RequestInit = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  return { response, body: await response.json() };
}

async function fetchRaw(baseUrl: string, pathname: string, options: RequestInit = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, options);
  return { response, buffer: Buffer.from(await response.arrayBuffer()) };
}

async function run() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-file-transport-'));
  const workspace = path.join(tempRoot, 'project');
  const previewSessions = new PreviewSessionManager();
  const service = new WorkspaceFileService({
    maxFileSize: 256,
    maxWriteSize: 1024 * 32,
    maxPreviewFileSize: 128,
  });
  let branchRequest: Record<string, unknown> | null = null;

  try {
    fs.mkdirSync(path.join(workspace, 'site', 'assets'), { recursive: true });
    fs.writeFileSync(path.join(workspace, 'README.md'), 'hello farming\n');
    fs.writeFileSync(path.join(workspace, 'large.log'), 'large text line\n'.repeat(8));
    fs.writeFileSync(path.join(workspace, 'binary.bin'), Buffer.from([0, 1, 2, 3]));
    fs.writeFileSync(path.join(workspace, 'site', 'index.html'), '<link rel="stylesheet" href="assets/site.css"><h1>Preview</h1>\n');
    fs.writeFileSync(path.join(workspace, 'site', 'assets', 'site.css'), 'h1 { color: green; }\n');
    fs.mkdirSync(path.join(workspace, 'site', 'assets', 'vendor', 'lib'), { recursive: true });
    fs.writeFileSync(path.join(workspace, 'site', 'assets', 'vendor', 'lib', 'deep.js'), '/* deep preview asset */\n');
    const outsideAllowedSearchFile = path.join(tempRoot, 'outside-allowed-search.txt');
    fs.writeFileSync(outsideAllowedSearchFile, 'global metadata must stay hidden\n');
    const outsideSearchDirectory = path.join(tempRoot, 'outside-search-directory');
    fs.mkdirSync(outsideSearchDirectory, { recursive: true });
    fs.writeFileSync(path.join(outsideSearchDirectory, 'secret.txt'), 'symlink metadata must stay hidden\n');
    const outsideSearchLink = path.join(workspace, 'outside-search-link');
    try {
      fs.symlinkSync(outsideSearchDirectory, outsideSearchLink);
    } catch {
      // Some environments disallow symlinks; skip the symlink-specific assertion there.
    }

    const agentManager = {
      configManager: {
        getSettings: () => ({ projectWorkspaces: [workspace], workspaceHistory: [] }),
      },
      getAgentWorkspaceRoot: (agentId: string) => agentId === 'agent-main' ? workspace : null,
      getState: () => ({
        agents: [{ id: 'agent-main', cwd: workspace, projectWorkspace: workspace, isMain: true }],
      }),
      inspectProjectBranches: async () => ({
        isGitRepo: true,
        workspace,
        mainWorkspace: workspace,
        currentBranch: 'main',
        head: 'a'.repeat(40),
        dirtyCount: 0,
        canSwitch: true,
        blockedReason: '',
        blockedReasonCode: '',
        blockingAgentIds: [],
        items: [],
        truncated: false,
      }),
      switchProjectBranch: async (_workspace: string, request: Record<string, unknown>) => {
        branchRequest = request;
        return { switched: true, uncertain: false, previousBranch: 'main', previousHead: 'a'.repeat(40) };
      },
    };
    const requestOptions = { previewSessionManager: previewSessions, maxInlineResponseBytes: 32 };

    assert.deepStrictEqual(await executeWorkspaceFileRequest(agentManager, service, {
      operation: 'resolve-path', rootId: 'agent-main', path: 'README.md',
    }), { path: 'README.md', kind: 'file' });
    assert.deepStrictEqual(await executeWorkspaceFileRequest(agentManager, service, {
      operation: 'resolve-path', rootId: 'agent-main', path: 'site',
    }), { path: 'site', kind: 'directory' });
    await assert.rejects(() => executeWorkspaceFileRequest(agentManager, service, {
      operation: 'resolve-path', rootId: 'agent-main', path: 'missing.ts',
    }), /path not found/);
    await assert.rejects(() => executeWorkspaceFileRequest(agentManager, service, {
      operation: 'resolve-path', rootId: 'wroot_global', path: outsideAllowedSearchFile.slice(1), exactExternal: true,
    }, { accessMode: 'read-only' }), /read-only/);
    assert.deepStrictEqual(await executeWorkspaceFileRequest(agentManager, service, {
      operation: 'resolve-path', rootId: 'wroot_global', path: outsideAllowedSearchFile.slice(1), exactExternal: true,
    }), { path: outsideAllowedSearchFile.slice(1), kind: 'file' });

    const access = await executeWorkspaceFileRequest(agentManager, service, {
      operation: 'file-link-access', rootId: 'agent-main',
      paths: ['README.md', 'README.md', 'missing.ts', 'site', '../outside-allowed-search.txt', 'outside-search-link/secret.txt'],
    });
    assert.deepStrictEqual(access.items, [
      { path: 'README.md', accessible: true },
      { path: 'missing.ts', accessible: false },
      { path: 'site', accessible: false },
      { path: '../outside-allowed-search.txt', accessible: false },
      { path: 'outside-search-link/secret.txt', accessible: false },
    ]);
    await assert.rejects(() => executeWorkspaceFileRequest(agentManager, service, {
      operation: 'file-link-access', rootId: 'wroot_global', paths: [outsideAllowedSearchFile.slice(1)],
    }, { accessMode: 'read-only' }), /read-only/);
    const externalAccess = await executeWorkspaceFileRequest(agentManager, service, {
      operation: 'file-link-access', rootId: 'wroot_global', paths: [outsideAllowedSearchFile.slice(1)],
    });
    assert.strictEqual(externalAccess.items[0].accessible, true);
    await assert.rejects(() => service.fileLinkAccess(workspace, Array(65).fill('README.md')), /invalid file-link batch/);
    const cancelled = new AbortController();
    cancelled.abort();
    assert.deepStrictEqual(await service.fileLinkAccess(workspace, ['README.md'], { signal: cancelled.signal }), {
      items: [{ path: 'README.md', accessible: false }],
    });

    const tree = await executeWorkspaceFileRequest(agentManager, service, {
      operation: 'tree', rootId: 'agent-main', path: '',
    }, { ...requestOptions, maxInlineResponseBytes: 32 * 1024 });
    assert(tree.items.some((item: { path: string }) => item.path === 'README.md'));
    for (const request of [
      { operation: 'tree', rootId: 'agent-main', path: '' },
      { operation: 'tree', rootId: 'wroot_global', path: workspace.replace(/^\//, '') },
    ]) {
      const received: string[] = [];
      let cursor: string | undefined;
      let releaseCursor: string | undefined;
      do {
        const page = await executeWorkspaceFileRequest(agentManager, service, { ...request, cursor },
          { maxInlineResponseBytes: 800 });
        assert(Buffer.byteLength(JSON.stringify(page)) <= 800);
        received.push(...page.items.map((item: { name: string }) => item.name));
        cursor = page.nextCursor || undefined;
        if (cursor) releaseCursor = cursor;
      } while (cursor);
      assert(releaseCursor, 'both Project and global tree routes continue byte-bounded pages');
      assert.deepStrictEqual(received.sort(), tree.items.map((item: { name: string }) => item.name).sort());
      await executeWorkspaceFileRequest(agentManager, service, { ...request, cursor: releaseCursor, release: true });
    }
    const cancelledTree = new AbortController();
    cancelledTree.abort(new Error('tree request cancelled'));
    for (const request of [
      { operation: 'tree', rootId: 'agent-main', path: '' },
      { operation: 'tree', rootId: 'wroot_global', path: workspace.replace(/^\//, '') },
    ]) {
      await assert.rejects(
        executeWorkspaceFileRequest(agentManager, service, request, { signal: cancelledTree.signal }),
        /tree request cancelled/,
      );
    }
    const treeDecorations = await executeWorkspaceFileRequest(agentManager, service, {
      operation: 'tree-decorations',
      rootId: 'agent-main',
      path: '',
      entryPaths: tree.items.map((item: { path: string }) => item.path),
    }, requestOptions);
    assert.strictEqual(treeDecorations.path, '');

    const read = await executeWorkspaceFileRequest(agentManager, service, {
      operation: 'read-file', rootId: 'agent-main', path: 'README.md',
    }, { ...requestOptions, maxInlineResponseBytes: 1024 });
    assert.strictEqual(read.content, 'hello farming\n');

    const largeRead = await executeWorkspaceFileRequest(agentManager, service, {
      operation: 'read-file', rootId: 'agent-main', path: 'large.log',
    }, requestOptions);
    assert.deepStrictEqual(largeRead.transfer, { kind: 'http' });
    assert.strictEqual(largeRead.content, '');

    for (const mutation of [
      { operation: 'save-file', rootId: 'agent-main', path: 'README.md', content: 'changed\n', baseSha1: '' },
      { operation: 'move-entry', rootId: 'agent-main', sourcePath: 'README.md', targetDirectory: 'site' },
      { operation: 'create-entry', rootId: 'agent-main', parentPath: '', name: 'blocked.md', entryType: 'file' },
      { operation: 'rename-entry', rootId: 'agent-main', path: 'README.md', name: 'blocked.md' },
      { operation: 'delete-entry', rootId: 'agent-main', path: 'README.md' },
      {
        operation: 'switch-branch',
        rootId: 'agent-main',
        branch: 'blocked',
        expectedBranch: 'main',
        expectedHead: 'a'.repeat(40),
        operationId: 'blocked-switch',
      },
    ]) {
      await assert.rejects(
        executeWorkspaceFileRequest(agentManager, service, mutation, { accessMode: 'read-only' }),
        (error: Error & { statusCode?: number }) => error.statusCode === 403 && /read-only/.test(error.message),
        `${mutation.operation} must be rejected before reaching its mutation handler`,
      );
    }
    assert.strictEqual(fs.readFileSync(path.join(workspace, 'README.md'), 'utf8'), 'hello farming\n');
    assert.strictEqual(fs.existsSync(path.join(workspace, 'blocked.md')), false);
    assert.strictEqual(branchRequest, null);
    await assert.rejects(
      executeWorkspaceFileRequest(agentManager, service, {
        operation: 'tree-decorations',
        rootId: 'agent-main',
        path: 'site',
        entryPaths: ['README.md'],
      }, requestOptions),
      (error: Error) => /direct directory entry/.test(error.message),
    );

    await executeWorkspaceFileRequest(agentManager, service, {
      operation: 'create-entry', rootId: 'agent-main', parentPath: '', name: 'draft.md', entryType: 'file',
    });
    await executeWorkspaceFileRequest(agentManager, service, {
      operation: 'save-file', rootId: 'agent-main', path: 'draft.md', content: 'draft\n', overwrite: true,
    });
    const renamed = await executeWorkspaceFileRequest(agentManager, service, {
      operation: 'rename-entry', rootId: 'agent-main', path: 'draft.md', name: 'ready.md',
    });
    assert.strictEqual(renamed.targetPath, 'ready.md');
    await executeWorkspaceFileRequest(agentManager, service, {
      operation: 'delete-entry', rootId: 'agent-main', path: 'ready.md',
    });
    assert.strictEqual(fs.existsSync(path.join(workspace, 'ready.md')), false);

    await executeWorkspaceFileRequest(agentManager, service, {
      operation: 'switch-branch',
      rootId: 'agent-main',
      branch: 'feature/ws',
      expectedBranch: 'main',
      expectedHead: 'a'.repeat(40),
      operationId: 'switch-1',
    });
    assert.strictEqual(branchRequest?.requestId, 'switch-1');

    const searchAbort = new AbortController();
    const originalSearch = service.search.bind(service);
    let routedSearchSignal: AbortSignal | undefined;
    let routedSearchScope: string | undefined;
    service.search = async (_root, query, options: { signal?: AbortSignal; scope?: string } = {}) => {
      routedSearchSignal = options.signal as AbortSignal | undefined;
      routedSearchScope = options.scope;
      return { query, path: '.', matches: [], truncated: false };
    };
    try {
      await executeWorkspaceFileRequest(agentManager, service, {
        operation: 'search', rootId: 'agent-main', query: 'hello', scope: 'file-path',
      }, { ...requestOptions, signal: searchAbort.signal });
      assert.strictEqual(routedSearchSignal, searchAbort.signal);
      assert.strictEqual(routedSearchScope, 'file-path');
      await executeWorkspaceFileRequest(agentManager, service, {
        operation: 'search', rootId: 'agent-main', query: 'hello', scope: 'entries',
      }, { ...requestOptions, signal: searchAbort.signal });
      assert.strictEqual(routedSearchScope, 'entries');
    } finally {
      service.search = originalSearch;
    }

    const globalScopedSearch = await executeWorkspaceFileRequest(agentManager, service, {
      operation: 'search',
      rootId: 'wroot_global',
      path: workspace.replace(/^[/\\]+/, ''),
      query: outsideAllowedSearchFile.replace(/^[/\\]+/, ''),
      scope: 'file-path',
    }, requestOptions);
    assert.deepStrictEqual(globalScopedSearch.matches, []);
    if (fs.existsSync(outsideSearchLink)) {
      const globalScopedSymlinkSearch = await executeWorkspaceFileRequest(agentManager, service, {
        operation: 'search',
        rootId: 'wroot_global',
        path: workspace.replace(/^[/\\]+/, ''),
        query: 'outside-search-link/secret.txt',
        scope: 'file-path',
      }, requestOptions);
      assert.deepStrictEqual(globalScopedSymlinkSearch.matches, []);
    }

    const preview = await executeWorkspaceFileRequest(agentManager, service, {
      operation: 'create-preview', rootId: 'agent-main', path: 'site/index.html',
    }, requestOptions);
    const readOnlyPreview = await executeWorkspaceFileRequest(agentManager, service, {
      operation: 'create-preview', rootId: 'agent-main', path: 'site/index.html',
    }, { ...requestOptions, accessMode: 'read-only', previewScopeId: 'viewer-a' });
    const crossAuthorityDelete = await executeWorkspaceFileRequest(agentManager, service, {
      operation: 'delete-preview', rootId: 'agent-main', previewId: preview.id,
    }, { ...requestOptions, accessMode: 'read-only', previewScopeId: 'viewer-a' });
    assert.strictEqual(crossAuthorityDelete.deleted, false);
    const crossViewerDelete = await executeWorkspaceFileRequest(agentManager, service, {
      operation: 'delete-preview', rootId: 'agent-main', previewId: readOnlyPreview.id,
    }, { ...requestOptions, accessMode: 'read-only', previewScopeId: 'viewer-b' });
    assert.strictEqual(crossViewerDelete.deleted, false);

    const app = express();
    app.use((req, _res, next) => {
      req.authAccessMode = req.headers['x-test-access'] === 'read-only' ? 'read-only' : 'owner';
      next();
    });
    app.use('/api/visualization-resources', createVisualizationResourceRouter(service, previewSessions));
    app.use('/api/files', createWorkspaceFileRouter(agentManager, service, {
      previewSessionManager: previewSessions,
    }));
    const server = await new Promise<HttpServer>(resolve => {
      const listener = app.listen(0, () => resolve(listener));
    });
    const baseUrl = `http://127.0.0.1:${serverPort(server)}`;

    try {
      for (const legacy of ['/tree?agentId=agent-main', '/file?agentId=agent-main&path=README.md', '/search?agentId=agent-main&q=hello']) {
        const response = await fetch(`${baseUrl}/api/files${legacy}`);
        assert.strictEqual(response.status, 404, `${legacy} must not keep an HTTP control-plane fallback`);
      }

      const transferred = await fetchRaw(
        baseUrl,
        `/api/files/raw?agentId=agent-main&path=large.log&transfer=1&sha1=${largeRead.sha1}`,
      );
      assert.strictEqual(transferred.response.status, 200);
      assert.strictEqual(transferred.buffer.toString('utf8'), 'large text line\n'.repeat(8));

      const stale = await fetchJson(
        baseUrl,
        '/api/files/raw?agentId=agent-main&path=large.log&transfer=1&sha1=stale',
      );
      assert.strictEqual(stale.response.status, 409);

      const binary = await fetchJson(baseUrl, '/api/files/raw?agentId=agent-main&path=binary.bin');
      assert.strictEqual(binary.response.status, 415);

      const replayPath = path.join(workspace, 'replay.HTM');
      const replay = '<!doctype html>' + ' '.repeat(300) + '<script>play()</script>';
      fs.writeFileSync(replayPath, replay);
      const replayFile = await executeWorkspaceFileRequest(agentManager, service, {
        operation: 'read-file', rootId: 'agent-main', path: 'replay.HTM',
      });
      assert.strictEqual(replayFile.preview.truncated, true);
      const replayUrl = '/api/files/raw?rootId=agent-main&path=replay.HTM&htmlPreview=1';
      const versionedReplay = replayUrl + '&sha1=' + replayFile.sha1;
      const htmlSource = await fetchRaw(baseUrl, versionedReplay);
      assert.strictEqual(htmlSource.response.status, 200);
      assert.match(htmlSource.response.headers.get('content-type') || '', /^text\/plain/);
      assert.match(htmlSource.response.headers.get('content-security-policy') || '', /sandbox/);
      assert.strictEqual(htmlSource.response.headers.get('x-content-type-options'), 'nosniff');
      assert.strictEqual(htmlSource.response.headers.get('x-workspace-file-sha1'), replayFile.sha1);
      assert.strictEqual(htmlSource.buffer.toString('utf8'), replay);
      assert.strictEqual((await fetchRaw(baseUrl, replayUrl)).response.status, 400);
      assert.strictEqual((await fetchRaw(baseUrl, versionedReplay + '&transfer=1')).response.status, 400);
      assert.strictEqual((await fetchRaw(baseUrl, versionedReplay.replace('replay.HTM', 'large.log'))).response.status, 400);
      assert.strictEqual((await fetchRaw(baseUrl, versionedReplay.replace('replay.HTM', '../outside.html'))).response.status, 403);
      fs.appendFileSync(replayPath, 'changed');
      assert.strictEqual((await fetchRaw(baseUrl, versionedReplay)).response.status, 409);
      fs.truncateSync(replayPath, 64 * 1024 * 1024 + 1);
      const bigFile = await service.readFile(workspace, 'replay.HTM');
      const bigRange = await fetchRaw(baseUrl, replayUrl + '&sha1=' + bigFile.sha1, { headers: { Range: 'bytes=0-7' } });
      assert.strictEqual(bigRange.response.status, 206);
      assert.strictEqual(bigRange.buffer.length, 8);
      fs.truncateSync(replayPath, 128 * 1024 * 1024 + 1);
      assert.strictEqual((await fetchRaw(baseUrl, versionedReplay)).response.status, 413);

      const archiveName = '审片 01.ZIP';
      const archivePath = path.join(workspace, archiveName);
      fs.writeFileSync(archivePath, Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(512)]));
      const archive = await service.readFile(workspace, archiveName);
      assert.deepStrictEqual(archive.preview, { kind: 'binary', mediaType: 'application/zip' });
      assert.strictEqual(archive.content, '');
      const archiveUrl = '/api/files/raw?rootId=agent-main&path=' + encodeURIComponent(archiveName) + '&download=1';
      const download = archiveUrl + '&sha1=' + archive.sha1;
      const zip = await fetchRaw(baseUrl, download, { headers: { Range: 'bytes=0-3' } });
      assert.strictEqual(zip.response.status, 206);
      assert.strictEqual(zip.response.headers.get('content-type'), 'application/zip');
      assert.match(zip.response.headers.get('content-disposition') || '', /^attachment;.*filename\*=UTF-8''/i);
      assert.deepStrictEqual(zip.buffer, Buffer.from('PK\x03\x04'));
      assert.strictEqual((await fetchRaw(baseUrl, archiveUrl)).response.status, 400);
      assert.strictEqual((await fetchRaw(baseUrl, download + '&transfer=1')).response.status, 400);
      assert.strictEqual((await fetchRaw(baseUrl, download.replace(encodeURIComponent(archiveName), 'README.md'))).response.status, 400);
      assert.strictEqual((await fetchRaw(baseUrl, download, { headers: { 'X-Test-Access': 'read-only' } })).response.status, 403);
      fs.appendFileSync(archivePath, 'changed');
      assert.strictEqual((await fetchRaw(baseUrl, download)).response.status, 409);

      // Larger than the buffered preview budget. A seek must read just its requested slice.
      const movie = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
      fs.writeFileSync(path.join(workspace, 'site', 'replay.mp4'), movie);
      const embedded = await fetchRaw(baseUrl, `/api/files/previews/${preview.id}/base/replay.mp4`, {
        headers: { Range: 'bytes=8-23' },
      });
      assert.strictEqual(embedded.response.status, 206);
      assert.strictEqual(embedded.response.headers.get('content-type'), 'video/mp4');
      assert.deepStrictEqual(embedded.buffer, movie.subarray(8, 24));
      const hiddenVideo = await fetchRaw(baseUrl, `/api/files/previews/${preview.id}/base/replay.mp4`, {
        headers: { 'X-Test-Access': 'read-only' },
      });
      assert.strictEqual(hiddenVideo.response.status, 404);
      fs.symlinkSync(outsideAllowedSearchFile, path.join(workspace, 'site', 'escape.mp4'));
      assert.strictEqual((await fetchRaw(baseUrl, `/api/files/previews/${preview.id}/base/escape.mp4`)).response.status, 403);
      fs.writeFileSync(path.join(workspace, 'bee.BLEND'), movie);
      const model = await executeWorkspaceFileRequest(agentManager, service, {
        operation: 'read-file', rootId: 'agent-main', path: 'bee.BLEND',
      });
      assert.deepStrictEqual(model.preview, { kind: 'blend', mediaType: 'application/octet-stream' });
      assert.strictEqual(model.content, '');
      const modelUrl = '/api/files/raw?rootId=agent-main&path=bee.BLEND&sha1=' + model.sha1;
      const prefix = await fetchRaw(baseUrl, modelUrl, { headers: { Range: 'bytes=0-15' } });
      assert.strictEqual(prefix.response.status, 206);
      assert.deepStrictEqual(prefix.buffer, movie.subarray(0, 16));
      fs.appendFileSync(path.join(workspace, 'bee.BLEND'), 'x');
      assert.strictEqual((await fetchRaw(baseUrl, modelUrl)).response.status, 409);
      const moviePath = '访花 01.MP4';
      fs.writeFileSync(path.join(workspace, moviePath), movie);
      const opened = await executeWorkspaceFileRequest(agentManager, service, {
        operation: 'read-file', rootId: 'agent-main', path: moviePath,
      });
      assert.deepStrictEqual(opened.preview, { kind: 'video', mediaType: 'video/mp4' });
      assert.strictEqual(opened.binary, true);
      assert.strictEqual(opened.content, '');
      const videoUrl = '/api/files/raw?rootId=agent-main&path=' + encodeURIComponent(moviePath) + '&sha1=' + opened.sha1;
      const head = await fetchRaw(baseUrl, videoUrl, { method: 'HEAD' });
      assert.strictEqual(head.response.headers.get('content-type'), 'video/mp4');
      assert.strictEqual(head.response.headers.get('accept-ranges'), 'bytes');
      assert.strictEqual(head.response.headers.get('content-length'), '256');
      assert.strictEqual(head.response.headers.get('x-workspace-file-sha1'), opened.sha1);
      const seek = (range: string) => fetchRaw(baseUrl, videoUrl, { headers: { Range: range } });
      const part = await seek('bytes=32-47');
      assert.strictEqual(part.response.status, 206);
      assert.strictEqual(part.response.headers.get('content-range'), 'bytes 32-47/256');
      assert.deepStrictEqual(part.buffer, movie.subarray(32, 48));
      assert.deepStrictEqual((await seek('bytes=-8')).buffer, movie.subarray(-8));
      assert.strictEqual((await seek('bytes=256-')).response.status, 416);
      const outside = await fetchRaw(baseUrl, '/api/files/raw?rootId=agent-main&path=../outside.mp4');
      assert.strictEqual(outside.response.status, 403);
      fs.appendFileSync(path.join(workspace, moviePath), 'x');
      assert.strictEqual((await seek('bytes=0-')).response.status, 409);

      for (const [name, mediaType] of [['旁白 01.WAV', 'audio/wav'], ['voice.mp3', 'audio/mpeg']] as const) {
        fs.writeFileSync(path.join(workspace, name), movie);
        const audio = await executeWorkspaceFileRequest(agentManager, service, {
          operation: 'read-file', rootId: 'agent-main', path: name,
        });
        assert.deepStrictEqual(audio.preview, { kind: 'audio', mediaType });
        assert.strictEqual(audio.content, '');
        assert.strictEqual(audio.binary, true);
        const url = '/api/files/raw?rootId=agent-main&path=' + encodeURIComponent(name);
        const chunk = await fetchRaw(baseUrl, url, { headers: { Range: 'bytes=16-31' } });
        assert.strictEqual(chunk.response.status, 206);
        assert.strictEqual(chunk.response.headers.get('content-type'), mediaType);
        assert.deepStrictEqual(chunk.buffer, movie.subarray(16, 32));
        const versioned = url + '&sha1=' + audio.sha1;
        assert.strictEqual((await fetchRaw(baseUrl, versioned)).response.status, 200);
        fs.appendFileSync(path.join(workspace, name), 'x');
        assert.strictEqual((await fetchRaw(baseUrl, versioned)).response.status, 409);
      }

      // The reference photo is larger than this service's buffered limit.
      // Chat has no version, the image tab supplies one, and HTML uses a scoped URL.
      const photoPath = 'site/原图 01.JPEG';
      const photo = Buffer.alloc(512, 0x6d);
      fs.writeFileSync(path.join(workspace, photoPath), photo);
      const reference = await executeWorkspaceFileRequest(agentManager, service, {
        operation: 'read-file', rootId: 'agent-main', path: photoPath,
      });
      assert.deepStrictEqual(reference.preview, { kind: 'image', mediaType: 'image/jpeg' });
      assert.strictEqual(reference.content, '');
      assert.strictEqual(reference.binary, true);
      const photoUrl = '/api/files/raw?rootId=agent-main&path=' + encodeURIComponent(photoPath);
      const fullPhoto = await fetchRaw(baseUrl, photoUrl);
      assert.strictEqual(fullPhoto.response.status, 200);
      assert.strictEqual(fullPhoto.response.headers.get('content-type'), 'image/jpeg');
      assert.strictEqual(fullPhoto.response.headers.get('x-content-type-options'), 'nosniff');
      assert.strictEqual(fullPhoto.response.headers.get('x-workspace-file-sha1'), reference.sha1);
      assert.deepStrictEqual(fullPhoto.buffer, photo);
      const versionedPhoto = photoUrl + '&sha1=' + reference.sha1;
      const crop = await fetchRaw(baseUrl, versionedPhoto, { headers: { Range: 'bytes=100-149' } });
      assert.strictEqual(crop.response.status, 206);
      assert.deepStrictEqual(crop.buffer, photo.subarray(100, 150));
      assert.deepStrictEqual((await fetchRaw(baseUrl, versionedPhoto + '&transfer=1')).buffer, photo);
      const embeddedPhoto = '/api/files/previews/' + preview.id + '/base/' + encodeURIComponent(path.basename(photoPath));
      assert.deepStrictEqual((await fetchRaw(baseUrl, embeddedPhoto)).buffer, photo);
      assert.strictEqual((await fetchRaw(baseUrl, embeddedPhoto, { headers: { 'X-Test-Access': 'read-only' } })).response.status, 404);
      fs.symlinkSync(outsideAllowedSearchFile, path.join(workspace, 'site', 'escape.png'));
      assert.strictEqual((await fetchRaw(baseUrl, `/api/files/previews/${preview.id}/base/escape.png`)).response.status, 403);
      fs.writeFileSync(path.join(workspace, photoPath), photo.subarray(0, 64));
      assert.strictEqual((await fetchRaw(baseUrl, versionedPhoto)).response.status, 409);
      assert.strictEqual((await fetchRaw(baseUrl, photoUrl)).buffer.length, 64);
      for (const extension of ['svg', 'pdf', 'csv']) {
        fs.writeFileSync(path.join(workspace, 'oversized.' + extension), photo);
        assert.strictEqual((await fetchRaw(baseUrl, '/api/files/raw?rootId=agent-main&path=oversized.' + extension)).response.status, 413);
      }

      fs.writeFileSync(path.join(workspace, 'diagram.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><circle cx="4" cy="4" r="3"/></svg>');
      const svgRaw = await fetchRaw(baseUrl, '/api/files/raw?agentId=agent-main&path=diagram.svg');
      assert.strictEqual(svgRaw.response.status, 200);
      assert.match(String(svgRaw.response.headers.get('content-type') || ''), /image\/svg\+xml/);
      assert.match(String(svgRaw.response.headers.get('content-security-policy') || ''), /sandbox/);

      const html = await fetchRaw(baseUrl, `/api/files/previews/${preview.id}/base/index.html`);
      assert.strictEqual(html.response.status, 200);
      assert.match(html.buffer.toString('utf8'), /Preview/);
      const css = await fetchRaw(baseUrl, `/api/files/previews/${preview.id}/base/assets/site.css`);
      assert.strictEqual(css.response.status, 200);
      assert.match(css.buffer.toString('utf8'), /green/);
      // Express 5 named wildcards report segment arrays; the router must
      // rejoin them so multi-level preview assets keep their slash paths.
      const deep = await fetchRaw(baseUrl, `/api/files/previews/${preview.id}/base/assets/vendor/lib/deep.js`);
      assert.strictEqual(deep.response.status, 200);
      assert.match(deep.buffer.toString('utf8'), /deep preview asset/);
      const emptyAsset = await fetchRaw(baseUrl, `/api/files/previews/${preview.id}/base/`);
      assert.strictEqual(emptyAsset.response.status, 400, 'an empty preview asset path must stay rejected');
      const missingAsset = await fetchRaw(baseUrl, `/api/files/previews/${preview.id}/base`);
      assert.strictEqual(missingAsset.response.status, 400, 'a missing preview asset path must stay rejected');
      const hiddenOwnerPreview = await fetchRaw(
        baseUrl,
        `/api/files/previews/${preview.id}/base/index.html`,
        { headers: { 'X-Test-Access': 'read-only' } },
      );
      assert.strictEqual(hiddenOwnerPreview.response.status, 404);
      const visibleReadOnlyPreview = await fetchRaw(
        baseUrl,
        `/api/files/previews/${readOnlyPreview.id}/base/index.html`,
        { headers: { 'X-Test-Access': 'read-only' } },
      );
      assert.strictEqual(visibleReadOnlyPreview.response.status, 200);

      const viz = await executeWorkspaceFileRequest(agentManager, service, {
        operation: 'create-preview', rootId: 'agent-main', path: 'site/index.html', visualization: true,
      }, requestOptions);
      assert.match(viz.source, /Preview/);
      const vizCss = await fetchRaw(baseUrl, `/api/visualization-resources/${viz.id}/assets/site.css`, { headers: { Origin: 'null' } });
      assert.strictEqual(vizCss.response.status, 200);
      assert.strictEqual(vizCss.response.headers.get('access-control-allow-origin'), '*');
      assert.match(vizCss.response.headers.get('content-type'), /text\/css/);
      const vizHtml = await fetchRaw(baseUrl, `/api/visualization-resources/${viz.id}/index.html`);
      assert.match(vizHtml.response.headers.get('content-security-policy'), /sandbox/);
      fs.symlinkSync(outsideAllowedSearchFile, path.join(workspace, 'site', 'escape.txt'));
      assert.strictEqual((await fetchRaw(baseUrl, `/api/visualization-resources/${viz.id}/escape.txt`)).response.status, 403);
      assert.strictEqual((await fetchRaw(baseUrl, `/api/visualization-resources/${preview.id}/index.html`)).response.status, 404);
      await assert.rejects(() => executeWorkspaceFileRequest(agentManager, service, {
        operation: 'create-preview', rootId: 'agent-main', path: 'site/index.html', visualization: true,
      }, { ...requestOptions, accessMode: 'read-only' }));
      const rooted = await executeWorkspaceFileRequest(agentManager, service, {
        operation: 'create-preview', rootId: 'agent-main', path: 'site/index.html', visualization: true, resourceRoot: '..',
      }, requestOptions);
      assert.strictEqual(rooted.basePath, 'site');
      assert.strictEqual((await fetchRaw(baseUrl, `/api/visualization-resources/${rooted.id}/README.md`)).response.status, 200);
      await executeWorkspaceFileRequest(agentManager, service, { operation: 'delete-preview', previewId: rooted.id }, requestOptions);
      await assert.rejects(() => executeWorkspaceFileRequest(agentManager, service, {
        operation: 'create-preview', rootId: 'agent-main', path: 'site/index.html', visualization: true, resourceRoot: '/',
      }, requestOptions));
      const renewed = await executeWorkspaceFileRequest(agentManager, service, { operation: 'renew-preview', previewId: viz.id }, requestOptions);
      assert(renewed.expiresAt >= viz.expiresAt);
      await executeWorkspaceFileRequest(agentManager, service, { operation: 'delete-preview', previewId: viz.id }, requestOptions);
      assert.strictEqual((await fetchRaw(baseUrl, `/api/visualization-resources/${viz.id}/assets/site.css`)).response.status, 404);

      const save = await fetchJson(baseUrl, '/api/files/file', {
        method: 'PUT',
        body: JSON.stringify({ agentId: 'agent-main', path: 'bulk.txt', content: 'bulk\n', overwrite: true }),
      });
      assert.strictEqual(save.response.status, 200);
      assert.strictEqual(fs.readFileSync(path.join(workspace, 'bulk.txt'), 'utf8'), 'bulk\n');

      const deleted = await executeWorkspaceFileRequest(agentManager, service, {
        operation: 'delete-preview', rootId: 'agent-main', previewId: preview.id,
      }, requestOptions);
      assert.strictEqual(deleted.deleted, true);
      const expired = await fetch(`${baseUrl}/api/files/previews/${preview.id}/base/index.html`);
      assert.strictEqual(expired.status, 404);
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  } finally {
    await service.dispose();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }

  assert.strictEqual(fs.existsSync(tempRoot), false);
  console.log('Workspace File WebSocket control and HTTP data-plane regression test passed.');
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
