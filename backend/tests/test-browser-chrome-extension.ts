const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { WebSocket, WebSocketServer } = require('ws');
const { BrowserExtensionRelay } = require('../../extensions/browser/backend/browser-extension-relay.cjs');
const {
  browserExtensionPath,
  ensureBrowserExtensionLink,
  removeBrowserExtensionLink,
} = require('../../extensions/browser/backend/browser-extension-location.cjs');
const { ExtensionRelayBridge } = require('../../extensions/browser/backend/openclaw-relay/relay-bridge.cjs');
const {
  createRelayProof,
  randomRelayNonce,
  relayKeyIdFromHex,
  verifyRelayProof,
} = require('../../extensions/browser/backend/openclaw-relay/auth-v2-crypto.cjs');
const { BrowserResourceManager } = require('../../extensions/browser/backend/browser-resource-manager.cjs');

type BrowserRelayAuthChallenge = import(
  '../../extensions/browser/backend/openclaw-relay/auth-v2-crypto.cjs'
).BrowserRelayAuthChallenge;
type BrowserRelayAuthOk = import(
  '../../extensions/browser/backend/openclaw-relay/auth-v2-crypto.cjs'
).BrowserRelayAuthOk;

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

function getStatus(url) {
  return new Promise((resolve, reject) => {
    const request = http.get(url, response => {
      response.resume();
      response.on('end', () => resolve(response.statusCode));
    });
    request.on('error', reject);
  });
}

function getJson(url): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const request = http.get(url, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => resolve(JSON.parse(body)));
    });
    request.on('error', reject);
  });
}

async function waitFor(check, timeoutMs = 1000) {
  const startedAt = Date.now();
  while (!check()) {
    if (Date.now() - startedAt >= timeoutMs) throw new Error('Timed out waiting for Browser extension state');
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

async function run() {
  const extensionRoot = path.resolve(__dirname, '../../extensions/browser/chrome-extension');
  const syncScript = read(path.resolve(__dirname, '../../scripts/sync-openclaw-browser-extension.mjs'));
  const manifest = JSON.parse(read(path.join(extensionRoot, 'manifest.json')));
  const background = read(path.join(extensionRoot, 'background.js'));
  const popupBackground = read(path.join(extensionRoot, 'modules/popup-background.js'));
  const relayCore = read(path.join(extensionRoot, 'modules/relay-core.js'));
  const sidePanel = read(path.join(extensionRoot, 'sidepanel.html'));
  const sidePanelScript = read(path.join(extensionRoot, 'sidepanel.js'));
  const sidePanelModule = read(path.join(extensionRoot, 'modules/farming-side-panel.js'));
  const relayCommandHandler = read(path.join(extensionRoot, 'modules/relay-command-handler.js'));
  assert.strictEqual(manifest.name, 'Farming Browser Connector');
  assert.strictEqual(manifest.version, '0.0.1');
  assert.strictEqual(manifest.description, 'Let Agents in Farming use your browser.');
  assert.deepStrictEqual(manifest.icons, {
    16: 'icons/farming-16.png',
    32: 'icons/farming-32.png',
    48: 'icons/farming-48.png',
    128: 'icons/farming-128.png',
  });
  for (const icon of Object.values(manifest.icons)) {
    assert.strictEqual(fs.existsSync(path.join(extensionRoot, icon as string)), true);
  }
  assert.strictEqual(manifest.permissions.includes('debugger'), true);
  assert.strictEqual(manifest.permissions.includes('activeTab'), false);
  assert.match(syncScript, /permission !== 'activeTab'/);
  assert.strictEqual(manifest.permissions.includes('scripting'), true);
  assert.deepStrictEqual(manifest.host_permissions, ['<all_urls>']);
  assert.strictEqual(manifest.options_ui, undefined);
  assert.strictEqual(manifest.action.default_popup, undefined);
  assert.deepStrictEqual(manifest.side_panel, { default_path: 'sidepanel.html' });
  assert.strictEqual(manifest.permissions.includes('sidePanel'), true);
  assert.strictEqual(manifest.permissions.includes('cookies'), false);
  assert.match(background, /registerFarmingSidePanel/);
  assert.match(background, /handleFarmingSidePanelMessage/);
  assert.match(background, /color: FARMING_TAB_GROUP_COLOR/);
  assert.match(background, /await syncFarmingTabGroupAppearance\(\)/);
  assert.match(background, /await relayIsReachable\(relayUrl\)/);
  assert.match(background, /mode: "no-cors"/);
  assert.match(background, /function startAutomationSafely\(\)/);
  assert.doesNotMatch(background, /^\s*void startAutomation\(\);\s*$/m);
  assert.match(background, /AUTO_RECONNECT_KEY = "autoReconnectEnabled"/);
  assert.match(background, /stored\[AUTO_RECONNECT_KEY\] !== false/);
  assert.match(background, /if \(!autoReconnectEnabled \|\| reconnectTimer\)/);
  assert.match(background, /await chrome\.alarms\.clear\(RELAY_WATCHDOG_ALARM\)/);
  assert.match(background, /void autoReconnectReady\.then/);
  assert.match(popupBackground, /autoReconnectEnabled: await getAutoReconnectEnabled\(\)/);
  assert.match(popupBackground, /case "setAutoReconnectEnabled"/);
  assert.match(relayCommandHandler, /restoreDiscardedTab/);
  assert.match(relayCommandHandler, /initialTab\?\.discarded !== true/);
  assert.match(relayCommandHandler, /Subscribe before reload/);
  assert.match(relayCommandHandler, /captureAccess\(message\.tabId\)/);
  assert.match(sidePanel, />Farming</);
  assert.match(sidePanel, /<iframe id="farming"/);
  assert.match(sidePanel, /id="autoReconnect"[^>]*checked/);
  assert.match(sidePanelModule, /chromeApi\.sidePanel\.open/);
  assert.match(sidePanelModule, /pairCurrentFarmingPage/);
  assert.match(sidePanelModule, /applyPairing/);
  assert.match(sidePanelModule, /openFarmingSidePanel/);
  assert.match(sidePanelModule, /sidePanelUrlForFarmingTab\(farmingTab\.id\)/);
  assert.match(sidePanelModule, /hostname === "localhost"/);
  assert.match(sidePanelModule, /hostname === "127\.0\.0\.1"/);
  assert.match(sidePanelModule, /lastAccessed/);
  assert.match(sidePanelModule, /farmingSidePanelUrl: sidePanelUrl/);
  assert.match(sidePanelScript, /chrome\.runtime\.sendMessage\(\{ type: "openFarmingSidePanel" \}\)/);
  assert.match(sidePanelScript, /if \(!response\?\.ok\)/);
  assert.match(sidePanelScript, /farming\.src = target/);
  assert.match(sidePanelScript, /type: "getStatus"/);
  assert.match(sidePanelScript, /type: "setAutoReconnectEnabled"/);
  assert.doesNotMatch(`${sidePanel}\n${sidePanelScript}`, />Disconnect</);
  assert.match(syncScript, /autoReconnectEnabled/);
  assert.match(syncScript, /chrome\.alarms\.clear\(RELAY_WATCHDOG_ALARM\)/);
  assert.match(syncScript, /300_000/);
  assert.doesNotMatch(background, /text: "ON"|text: "…"|text: "!"/);
  assert.strictEqual(fs.existsSync(path.join(extensionRoot, 'popup.html')), false);
  assert.strictEqual(fs.existsSync(path.join(extensionRoot, 'popup.js')), false);
  assert.strictEqual(fs.existsSync(path.join(extensionRoot, 'options.html')), false);
  assert.strictEqual(fs.existsSync(path.join(extensionRoot, 'options.js')), false);

  const relayCommandHandlerModule = await import(
    `data:text/javascript,${encodeURIComponent(relayCommandHandler)}`
  );
  const reloads = [];
  let restoredTab = {
    id: 17,
    status: 'complete',
    discarded: false,
    url: 'https://account.example/',
  };
  const updatedListeners = new Set<(
    tabId: number,
    changeInfo: { status: string },
    tab: typeof restoredTab,
  ) => void>();
  const discardedChrome = {
    tabs: {
      get: async () => restoredTab,
      reload: async tabId => {
        reloads.push(tabId);
        restoredTab = {
          id: tabId,
          status: 'complete',
          discarded: false,
          url: 'https://account.example/',
        };
        for (const listener of updatedListeners) {
          listener(tabId, { status: 'complete' }, restoredTab);
        }
      },
      onUpdated: {
        addListener: listener => updatedListeners.add(listener),
        removeListener: listener => updatedListeners.delete(listener),
      },
    },
  };
  assert.deepStrictEqual(await relayCommandHandlerModule.restoreDiscardedTab({
    chromeApi: discardedChrome,
    tabId: 17,
    initialTab: {
      id: 17,
      status: 'unloaded',
      discarded: true,
      url: 'https://account.example/',
    },
    revalidate: async () => restoredTab,
    timeoutMs: 10,
  }), restoredTab);
  assert.deepStrictEqual(reloads, [17]);
  await relayCommandHandlerModule.restoreDiscardedTab({
    chromeApi: discardedChrome,
    tabId: 18,
    initialTab: { id: 18, status: 'complete', discarded: false },
    revalidate: async () => {
      throw new Error('non-discarded tabs must not be revalidated');
    },
    timeoutMs: 10,
  });
  assert.deepStrictEqual(reloads, [17]);

  const nativeBootstrap = read(path.join(extensionRoot, 'modules/native-bootstrap.js'));
  const pagePairing = read(path.join(extensionRoot, 'modules/farming-page-pairing.js'));
  assert.match(relayCore, /farming-extension-relay\.v2/);
  assert.match(relayCore, /FARMING_TAB_GROUP_TITLE = "Farming"/);
  assert.match(relayCore, /FARMING_TAB_GROUP_COLOR = "green"/);
  assert.match(relayCore, /groupColor: FARMING_TAB_GROUP_COLOR/);
  assert.match(
    popupBackground,
    /pairingConfigStore\.save\(parsed, FARMING_TAB_GROUP_COLOR, normalizedMode\)/,
  );
  const relayCoreModule = await import(`data:text/javascript,${encodeURIComponent(relayCore)}`);
  assert.strictEqual(relayCoreModule.reconnectDelayMs(0), 1_000);
  assert.strictEqual(relayCoreModule.reconnectDelayMs(5), 32_000);
  assert.strictEqual(relayCoreModule.reconnectDelayMs(8), 256_000);
  assert.strictEqual(relayCoreModule.reconnectDelayMs(9), 300_000);
  assert.strictEqual(relayCoreModule.reconnectDelayMs(100), 300_000);
  const fixedColorConfig = await relayCoreModule.createPairingConfigStore({
    get: async () => ({
      relayUrl: 'ws://127.0.0.1:3000/farming/browser/extension',
      gatewayUrl: 'ws://127.0.0.1:3000/farming',
      token: 'a'.repeat(64),
      authVersion: 2,
      accessMode: 'all',
      groupColor: 'orange',
    }),
    set: async () => {},
    remove: async () => {},
  }).read();
  assert.strictEqual(fixedColorConfig.groupColor, 'green');
  assert.match(relayCore, /endsWith\("\/browser\/extension"\)/);
  assert.match(nativeBootstrap, /ai\.farming\.browser_bootstrap/);
  assert.match(pagePairing, /world: "MAIN"/);
  assert.doesNotMatch(pagePairing, /browserSource: "extension"/);
  assert.match(pagePairing, /accessMode: "all"/);
  assert.doesNotMatch(
    `${relayCore}\n${nativeBootstrap}\n${background}\n${sidePanelModule}`,
    /OpenClaw|openclaw|OPENCLAW/,
  );

  const pageRequests = [];
  const extensionMessages = [];
  const globals = globalThis as Record<string, unknown>;
  const previousChrome = globals.chrome;
  const previousFetch = globals.fetch;
  const previousWindow = globals.window;
  let extensionStatusReads = 0;
  globals.window = {
    __FARMING_BASE_PATH__: '/farming',
    location: { href: 'http://127.0.0.1:3000/farming/' },
  };
  globals.fetch = async (url, options = {}) => {
    pageRequests.push({ url, options });
    const isExtensionStatus = url.endsWith('/api/browsers/extension');
    const isSidePanelTicket = url.endsWith('/api/share/qr-ticket');
    if (isExtensionStatus) extensionStatusReads += 1;
    return {
      ok: true,
      json: async () => {
        if (isExtensionStatus) {
          return {
            connected: extensionStatusReads >= 3,
            pairingString: `ws://127.0.0.1/farming/browser/extension#${'a'.repeat(64)}`,
          };
        }
        if (isSidePanelTicket) {
          return {
            shortUrl: 'http://127.0.0.1:3000/farming/j/TESTCODE',
            fullAccessUrl: 'http://127.0.0.1:3000/farming/?token=OWNER',
          };
        }
        return { settings: { browserSource: 'extension' } };
      },
    };
  };
  const pairingScriptTabIds = [];
  globals.chrome = {
    scripting: {
      executeScript: async options => {
        pairingScriptTabIds.push(options.target.tabId);
        return [{ result: await options.func(...options.args) }];
      },
    },
    runtime: {
      sendMessage: async message => {
        extensionMessages.push(message);
        return { ok: true };
      },
    },
  };
  try {
    const pairingModule = await import(`data:text/javascript,${encodeURIComponent(pagePairing)}`);
    await assert.rejects(
      () => pairingModule.pairCurrentFarmingPage(),
      /Farming tab id is required/,
    );
    await pairingModule.pairCurrentFarmingPage({ tabId: 7 });
    assert.strictEqual(pageRequests[0].url, '/farming/api/browsers/extension');
    assert.strictEqual(pageRequests[1].url, '/farming/api/browsers/extension');
    assert.strictEqual(pageRequests[2].url, '/farming/api/browsers/extension');
    assert.strictEqual(pageRequests[3].url, '/farming/api/settings');
    assert.deepStrictEqual(extensionMessages[0].accessMode, 'all');
    assert.deepStrictEqual(JSON.parse(pageRequests[3].options.body), {
      browserExtensionEnabled: true,
    });
    assert.deepStrictEqual(await pairingModule.pairCurrentFarmingPage({
      waitForConnection: false,
      tabId: 7,
    }), {
      pageUrl: 'http://127.0.0.1:3000/farming/',
    });
    let directlyAppliedPairing;
    assert.deepStrictEqual(await pairingModule.pairCurrentFarmingPage({
      waitForConnection: false,
      tabId: 7,
      applyPairing: async request => {
        directlyAppliedPairing = request;
        return { ok: true };
      },
    }), {
      pageUrl: 'http://127.0.0.1:3000/farming/',
    });
    assert.strictEqual(directlyAppliedPairing.accessMode, 'all');
    assert.strictEqual(directlyAppliedPairing.source, 'manual');
    assert.strictEqual(
      await pairingModule.sidePanelUrlForFarmingTab(7),
      'http://127.0.0.1:3000/farming/?token=OWNER',
    );
    const sidePanelRequest = pageRequests.at(-1);
    assert.strictEqual(sidePanelRequest.url, '/farming/api/share/qr-ticket');
    assert.deepStrictEqual(JSON.parse(sidePanelRequest.options.body), {});
    assert.strictEqual(sidePanelRequest.options.credentials, 'same-origin');
    assert(pairingScriptTabIds.length > 0);
    assert.deepStrictEqual([...new Set(pairingScriptTabIds)], [7]);
  } finally {
    globals.chrome = previousChrome;
    globals.fetch = previousFetch;
    globals.window = previousWindow;
  }

  let sidePanelPairingOptions;
  let sidePanelRequestedTabId;
  globals.__testPairCurrentFarmingPage = async options => {
    sidePanelPairingOptions = options;
    return { pageUrl: 'http://127.0.0.1:3000/farming/' };
  };
  globals.__testSidePanelUrlForFarmingTab = async tabId => {
    sidePanelRequestedTabId = tabId;
    return 'http://127.0.0.1:3000/farming/j/FRESH';
  };
  const pairingStub = encodeURIComponent(`
    export const pairCurrentFarmingPage = (...args) => globalThis.__testPairCurrentFarmingPage(...args);
    export const sidePanelUrlForFarmingTab = (...args) => globalThis.__testSidePanelUrlForFarmingTab(...args);
  `);
  const testableSidePanelModule = sidePanelModule.replace(
    './farming-page-pairing.js',
    `data:text/javascript,${pairingStub}`,
  );
  const sidePanelModuleUnderTest = await import(
    `data:text/javascript,${encodeURIComponent(testableSidePanelModule)}`
  );
  const storedSidePanelValues = [];
  const removedSidePanelKeys = [];
  const sidePanelChrome = {
    tabs: {
      query: async query => query.active
        ? [{ id: 2, url: 'https://example.test/' }]
        : [
            { id: 3, url: 'https://example.test/farming/', lastAccessed: 300 },
            { id: 4, url: 'http://localhost:3000/farming/', lastAccessed: 100 },
            { id: 5, url: 'http://127.0.0.1:3000/farming/', lastAccessed: 200 },
          ],
    },
    storage: {
      session: {
        set: async value => storedSidePanelValues.push(value),
        remove: async key => removedSidePanelKeys.push(key),
      },
    },
  };
  const sidePanelReply = await new Promise(resolve => {
    assert.strictEqual(sidePanelModuleUnderTest.handleFarmingSidePanelMessage(
      { type: 'openFarmingSidePanel' },
      resolve,
      { chromeApi: sidePanelChrome, applyPairing: async () => ({ ok: true }) },
    ), true);
  });
  assert.deepStrictEqual(sidePanelReply, { ok: true });
  assert.strictEqual(sidePanelRequestedTabId, 5);
  assert.deepStrictEqual(storedSidePanelValues, [{
    farmingSidePanelUrl: 'http://127.0.0.1:3000/farming/j/FRESH',
  }]);
  await waitFor(() => sidePanelPairingOptions != null);
  assert.strictEqual(sidePanelPairingOptions.tabId, 5);
  assert.strictEqual(sidePanelPairingOptions.waitForConnection, false);

  sidePanelChrome.tabs.query = async query => query.active
    ? [{ id: 2, url: 'https://example.test/' }]
    : [];
  const missingFarmingReply = await new Promise(resolve => {
    sidePanelModuleUnderTest.handleFarmingSidePanelMessage(
      { type: 'openFarmingSidePanel' },
      resolve,
      { chromeApi: sidePanelChrome },
    );
  });
  assert.deepStrictEqual(missingFarmingReply, { ok: false });
  assert.deepStrictEqual(removedSidePanelKeys, ['farmingSidePanelUrl']);
  delete globals.__testPairCurrentFarmingPage;
  delete globals.__testSidePanelUrlForFarmingTab;

  const bridge = new ExtensionRelayBridge();
  const relayMessages = [];
  const extensionSocket = {
    send: message => relayMessages.push(JSON.parse(message)),
    close: () => {},
  };
  const extension = bridge.attachExtensionSocket(extensionSocket);
  extension.onMessage(JSON.stringify({
    type: 'hello',
    userAgent: 'Chrome Test',
    browserVersion: 'Chrome/144.0.0.0',
    extensionVersion: manifest.version,
    tabs: [],
  }));
  assert.strictEqual(bridge.extensionConnected, true);

  const cdpMessages = [];
  const cdp = bridge.attachCdpClientSocket({
    send: message => cdpMessages.push(JSON.parse(message)),
    close: () => {},
  });
  cdp.onMessage(JSON.stringify({ id: 1, method: 'Browser.getVersion' }));
  await new Promise(resolve => setImmediate(resolve));
  assert.strictEqual(cdpMessages[0].id, 1);
  assert.strictEqual(cdpMessages[0].result.product, 'Chrome/144.0.0.0');
  cdp.onClose();
  extension.onClose();
  bridge.dispose();

  const discoveryBridge = new ExtensionRelayBridge();
  const discoveryRelayMessages = [];
  let discoveryExtension;
  const discoveryExtensionSocket = {
    send: message => {
      const parsed = JSON.parse(message);
      discoveryRelayMessages.push(parsed);
      if (parsed.type === 'attach') {
        setImmediate(() => discoveryExtension.onMessage(JSON.stringify({
          type: 'result',
          seq: parsed.seq,
          result: { targetId: 'existing-page-target' },
        })));
      }
    },
    close: () => {},
  };
  discoveryExtension = discoveryBridge.attachExtensionSocket(discoveryExtensionSocket);
  discoveryExtension.onMessage(JSON.stringify({
    type: 'hello',
    userAgent: 'Chrome Test',
    browserVersion: 'Chrome/144.0.0.0',
    extensionVersion: manifest.version,
    tabs: [{
      tabId: 42,
      url: 'https://example.test/signed-in',
      title: 'Existing signed-in page',
      active: true,
    }],
  }));
  const discoveryCdpMessages = [];
  const discoveryCdp = discoveryBridge.attachCdpClientSocket({
    send: message => discoveryCdpMessages.push(JSON.parse(message)),
    close: () => {},
  });
  discoveryCdp.onMessage(JSON.stringify({ id: 2, method: 'Target.getTargets' }));
  await waitFor(() => discoveryCdpMessages.some(message => message.id === 2));
  assert.deepStrictEqual(
    discoveryCdpMessages.find(message => message.id === 2).result.targetInfos,
    [{
      targetId: 'existing-page-target',
      type: 'page',
      title: 'Existing signed-in page',
      url: 'https://example.test/signed-in',
      browserContextId: 'farming-extension-context',
      attached: true,
      canAccessOpener: false,
    }],
  );
  assert.strictEqual(
    discoveryRelayMessages.some(message => message.type === 'createTab'),
    false,
  );
  discoveryCdp.onClose();
  discoveryExtension.onClose();
  discoveryBridge.dispose();

  const scopedBridge = new ExtensionRelayBridge();
  const scopedRelayMessages = [];
  let nextTabId = 43;
  let scopedExtension;
  const scopedExtensionSocket = {
    send: message => {
      const parsed = JSON.parse(message);
      scopedRelayMessages.push(parsed);
      if (parsed.type === 'createTab' || parsed.type === 'closeTab') {
        const result = parsed.type === 'createTab' ? { tabId: nextTabId++ } : {};
        setImmediate(() => scopedExtension.onMessage(JSON.stringify({
          type: 'result', seq: parsed.seq, result,
        })));
      }
      if (parsed.type === 'attach') {
        setImmediate(() => scopedExtension.onMessage(JSON.stringify({
          type: 'result',
          seq: parsed.seq,
          result: { targetId: `target-${parsed.tabId}` },
        })));
      }
    },
    close: () => {},
  };
  scopedExtension = scopedBridge.attachExtensionSocket(scopedExtensionSocket);
  scopedExtension.onMessage(JSON.stringify({
    type: 'hello',
    userAgent: 'Chrome Test',
    browserVersion: 'Chrome/144.0.0.0',
    extensionVersion: manifest.version,
    tabs: [{ tabId: 41, url: 'https://unrelated.test/', title: 'Unrelated', active: false }, {
      tabId: 42,
      url: 'https://selected.test/',
      title: 'Selected',
      active: true,
    }],
  }));
  const scopedCdpMessages = [];
  const scopedCdp = scopedBridge.attachCdpClientSocket({
    send: message => scopedCdpMessages.push(JSON.parse(message)),
    close: () => {},
  }, { allowedTabId: 42 });
  scopedCdp.onMessage(JSON.stringify({ id: 3, method: 'Target.getTargets' }));
  await waitFor(() => scopedCdpMessages.some(message => message.id === 3));
  assert.deepStrictEqual(
    scopedCdpMessages.find(message => message.id === 3).result.targetInfos.map(info => info.url),
    ['https://selected.test/'],
  );
  assert.deepStrictEqual(
    scopedRelayMessages.filter(message => message.type === 'attach').map(message => message.tabId),
    [42],
    'a scoped CDP client must not initialize unrelated Chrome pages',
  );
  const scopedCall = async (id: number, method: string, params = {}, sessionId?: string) => {
    scopedCdp.onMessage(JSON.stringify({ id, method, params, sessionId }));
    await waitFor(() => scopedCdpMessages.some(m => m.id === id));
    return scopedCdpMessages.find(m => m.id === id);
  };
  const selectedTab = { targetId: 'target-42' };
  const session = (await scopedCall(11, 'Target.attachToTarget', selectedTab)).result.sessionId;
  assert.deepStrictEqual((await scopedCall(12, 'Target.activateTarget', selectedTab)).result, {});
  assert.deepStrictEqual((await scopedCall(13, 'Page.bringToFront', {}, session)).result, {});
  assert.deepStrictEqual((await scopedCall(14, 'Target.activateTarget', selectedTab, session)).result, {});
  assert((await scopedCall(15, 'Target.activateTarget', { targetId: 'target-41' })).error);
  assert((await scopedCall(16, 'Page.bringToFront', {}, 'missing-session')).error);
  assert(!scopedRelayMessages.some(m => m.type === 'activateTab' || m.method === 'Page.bringToFront'));
  scopedCdp.onMessage(JSON.stringify({ id: 4, method: 'Target.setDiscoverTargets', params: { discover: true } }));
  await waitFor(() => scopedCdpMessages.some(message => message.id === 4));
  assert.deepStrictEqual(scopedCdpMessages.filter(message => message.method === 'Target.targetCreated')
    .map(message => message.params.targetInfo.targetId), ['target-42']);
  scopedExtension.onMessage(JSON.stringify({ type: 'tabs', tabs: [
    { tabId: 41, url: 'https://unrelated.test/', title: 'Unrelated', active: false },
    { tabId: 42, url: 'https://selected.test/next', title: 'Next', active: true },
  ] }));
  assert.strictEqual(scopedCdpMessages.find(message => message.method === 'Target.targetInfoChanged').params.targetInfo.url,
    'https://selected.test/next', 'an unwatched borrowed page must still report navigation');
  scopedExtension.onMessage(JSON.stringify({ type: 'tabs', tabs: [
    { tabId: 41, url: 'https://unrelated.test/', title: 'Unrelated', active: false },
  ] }));
  assert.deepStrictEqual(scopedCdpMessages.filter(message => message.method === 'Target.targetDestroyed')
    .map(message => message.params.targetId), ['target-42']);
  assert.deepStrictEqual(scopedRelayMessages.filter(message => message.type === 'attach').map(message => message.tabId),
    [42], 'passive discovery must not create additional debugger attachments');
  const newTabMessages = [];
  const newTabClient = scopedBridge.attachCdpClientSocket({
    send: message => newTabMessages.push(JSON.parse(message)), close: () => {},
  }, { newTabsOnly: true });
  newTabClient.onMessage(JSON.stringify({ id: 17, method: 'Target.createTarget',
    params: { url: 'about:blank', background: false, focus: true } }));
  await waitFor(() => newTabMessages.some(m => m.id === 17));
  assert.strictEqual(newTabMessages.find(m => m.id === 17).result.targetId, 'target-43');
  const creation = scopedRelayMessages.find(m => m.type === 'createTab');
  assert.strictEqual(creation.background, true);
  assert.strictEqual(creation.focus, false);
  newTabClient.onClose();
  scopedCdp.onClose();
  const owned = await scopedBridge.createBackgroundTab();
  assert.strictEqual(owned.tabId, 44);
  const request = scopedRelayMessages.at(-1);
  assert.strictEqual(request.background, true);
  assert.strictEqual(request.focus, false);
  const ownedMessages = [];
  const ownedClient = scopedBridge.attachCdpClientSocket({
    send: message => ownedMessages.push(JSON.parse(message)), close: () => {},
  }, { allowedTabId: owned.tabId });
  ownedClient.onMessage(JSON.stringify({ id: 18, method: 'Target.createTarget', params: {} }));
  await waitFor(() => ownedMessages.some(m => m.id === 18));
  assert.strictEqual(ownedMessages.find(m => m.id === 18).result.targetId, 'target-45');
  ownedClient.onClose();
  await owned.close();
  await owned.close();
  const detached = await scopedBridge.createBackgroundTab();
  scopedExtension.onClose();
  await detached.close();
  assert.deepStrictEqual(scopedRelayMessages.filter(m => m.type === 'closeTab').map(m => m.tabId), [44, 45]);
  scopedBridge.dispose();

  const extensionTestRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-browser-extension-'));
  const configDir = path.join(extensionTestRoot, '.farming');
  fs.mkdirSync(configDir);
  const relay = new BrowserExtensionRelay({ configDir });
  let publicServer;
  let publicWss;
  let extensionClient;
  try {
    const initialCapability = relay.capability();
    assert.strictEqual(initialCapability.installed, false);
    assert.strictEqual(initialCapability.integrity, 'missing');
    assert.ok(initialCapability.sizeBytes > 0);
    assert.strictEqual(fs.existsSync(browserExtensionPath(configDir)), false);
    await relay.init();
    assert.strictEqual(relay.capability().installed, false);
    assert.strictEqual(fs.existsSync(browserExtensionPath(configDir)), false);
    const capability = relay.prepare();
    assert.strictEqual(capability.installed, true);
    assert.strictEqual(capability.connected, false);
    assert.strictEqual(capability.integrity, 'valid');
    assert.strictEqual(capability.sizeBytes, initialCapability.sizeBytes);
    assert.strictEqual(capability.extensionPath, path.join(extensionTestRoot, 'farming-browser-connector'));
    assert.strictEqual(browserExtensionPath(configDir), capability.extensionPath);
    assert.strictEqual(
      browserExtensionPath(path.join(extensionTestRoot, '.farming-demo')),
      path.join(extensionTestRoot, 'farming-browser-connector-farming-demo'),
    );
    assert.strictEqual(fs.existsSync(path.join(capability.extensionPath, 'manifest.json')), true);
    assert.strictEqual(fs.lstatSync(capability.extensionPath).isSymbolicLink(), true);
    assert.strictEqual(
      fs.realpathSync(capability.extensionPath),
      fs.realpathSync(path.join(__dirname, '../../extensions/browser/chrome-extension')),
    );
    const alternateSource = path.join(extensionTestRoot, 'alternate-extension');
    fs.mkdirSync(alternateSource);
    fs.writeFileSync(path.join(alternateSource, 'manifest.json'), '{}');
    fs.unlinkSync(capability.extensionPath);
    fs.symlinkSync(alternateSource, capability.extensionPath, 'dir');
    assert.strictEqual(relay.capability().installed, false);
    assert.strictEqual(relay.capability().integrity, 'invalid');
    assert.throws(
      () => removeBrowserExtensionLink(
        path.join(__dirname, '../../extensions/browser/chrome-extension'),
        configDir,
      ),
      /is not managed by this Farming installation/,
    );
    assert.strictEqual(ensureBrowserExtensionLink(
      path.join(__dirname, '../../extensions/browser/chrome-extension'),
      configDir,
    ), capability.extensionPath);
    assert.strictEqual(
      fs.realpathSync(capability.extensionPath),
      fs.realpathSync(path.join(__dirname, '../../extensions/browser/chrome-extension')),
    );
    const unmanagedConfigDir = path.join(extensionTestRoot, '.farming-unmanaged');
    fs.mkdirSync(unmanagedConfigDir);
    const unmanagedPath = browserExtensionPath(unmanagedConfigDir);
    fs.mkdirSync(unmanagedPath);
    assert.throws(
      () => ensureBrowserExtensionLink(
        path.join(__dirname, '../../extensions/browser/chrome-extension'),
        unmanagedConfigDir,
      ),
      /already exists and is not managed by Farming/,
    );
    assert.throws(
      () => removeBrowserExtensionLink(
        path.join(__dirname, '../../extensions/browser/chrome-extension'),
        unmanagedConfigDir,
      ),
      /already exists and is not managed by Farming/,
    );
    const removedCapability = relay.remove();
    assert.strictEqual(removedCapability.installed, false);
    assert.strictEqual(removedCapability.integrity, 'missing');
    assert.strictEqual(fs.existsSync(capability.extensionPath), false);
    assert.strictEqual(relay.remove().installed, false);
    assert.match(relay.pairingString('ws://127.0.0.1:3000/farming/browser/extension'), /^ws:.*#[0-9a-f]{64}$/);
    assert.strictEqual(await getStatus(`${relay.cdpUrl()}/json/version`), 503);
    const secret = path.join(configDir, 'credentials', 'farming-browser-extension-relay.secret');
    assert.strictEqual(fs.statSync(secret).mode & 0o077, 0);

    publicServer = http.createServer();
    publicWss = new WebSocketServer({ server: publicServer });
    publicWss.on('connection', (socket, request) => {
      relay.attachWebSocket(socket, request, '/farming/browser/extension');
    });
    await new Promise(resolve => publicServer.listen(0, '127.0.0.1', resolve));
    const publicPort = publicServer.address().port;
    const pairing = relay.pairingString(`ws://127.0.0.1:${publicPort}/farming/browser/extension`);
    const token = pairing.slice(pairing.indexOf('#') + 1);
    const clientNonce = randomRelayNonce();
    extensionClient = new WebSocket(pairing.slice(0, pairing.indexOf('#')), ['farming-extension-relay.v2']);
    await new Promise((resolve, reject) => {
      extensionClient.once('open', resolve);
      extensionClient.once('error', reject);
    });
    extensionClient.send(JSON.stringify({
      type: 'auth.hello',
      v: 2,
      keyId: relayKeyIdFromHex(token),
      clientNonce,
    }));
    const challenge = await new Promise<BrowserRelayAuthChallenge>((resolve, reject) => {
      extensionClient.once('message', raw => resolve(JSON.parse(raw.toString())));
      extensionClient.once('error', reject);
    });
    const fields = {
      keyId: challenge.keyId,
      instanceId: challenge.instanceId,
      sessionId: challenge.sessionId,
      clientNonce: challenge.clientNonce,
      serverNonce: challenge.serverNonce,
      issuedAtMs: challenge.issuedAtMs,
      expiresAtMs: challenge.expiresAtMs,
      role: challenge.role,
      transport: challenge.transport,
      method: challenge.method,
      resource: challenge.resource,
      flow: challenge.flow,
    };
    assert.strictEqual(verifyRelayProof(token, 'server', fields, challenge.serverProof), true);
    const clientProof = createRelayProof(token, 'client', fields);
    extensionClient.send(JSON.stringify({
      type: 'auth.response',
      v: 2,
      sessionId: challenge.sessionId,
      clientProof,
    }));
    const accepted = await new Promise<BrowserRelayAuthOk>((resolve, reject) => {
      extensionClient.once('message', raw => resolve(JSON.parse(raw.toString())));
      extensionClient.once('error', reject);
    });
    assert.strictEqual(verifyRelayProof(token, 'accept', fields, accepted.acceptProof, clientProof), true);
    extensionClient.send(JSON.stringify({
      type: 'hello',
      userAgent: 'Chrome Test',
      browserVersion: 'Chrome/144.0.0.0',
      extensionVersion: manifest.version,
      tabs: [],
    }));
    await waitFor(() => relay.capability().connected === true);
    assert.strictEqual(relay.capability().connected, true);
    assert.strictEqual(await getStatus(`${relay.cdpUrl()}/json/version`), 200);
    assert.strictEqual(relay.cdpUrl(42).endsWith('?tabId=42'), true);
    assert.strictEqual(relay.cdpUrl('new').endsWith('?tabId=new'), true);
    const scopedVersionUrl = new URL(relay.cdpUrl(42));
    scopedVersionUrl.pathname = '/json/version';
    const scopedVersion = await getJson(scopedVersionUrl.toString());
    assert.strictEqual(
      String(scopedVersion.webSocketDebuggerUrl).endsWith('/cdp?tabId=42'),
      true,
    );
  } finally {
    extensionClient?.close();
    publicWss?.close();
    if (publicServer) await new Promise(resolve => publicServer.close(resolve));
    await relay.close();
    fs.rmSync(extensionTestRoot, { recursive: true, force: true });
  }

  const managerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-browser-extension-manager-'));
  try {
    const discovered = [];
    const connectedRelay = {
      capability: () => ({ connected: true }),
      cdpUrl: () => 'http://127.0.0.1:19444',
      pairingString: url => `${url}#${'a'.repeat(64)}`,
    };
    const manager = new BrowserResourceManager({
      configDir: managerDir,
      getBrowserSettings: () => ({ browserSource: 'extension' }),
      browserExtensionRelay: connectedRelay,
      discoverBrowserOptions: () => [],
      discoverExecutable: async selection => {
        discovered.push(selection);
        return selection.source === 'external-cdp'
          ? { kind: 'external-cdp', path: '', cdpUrl: selection.externalCdpUrl, agentBrowserPath: '/agent-browser' }
          : null;
      },
    });
    const probe = await manager.probeCapability(manager.browserSelection());
    assert.strictEqual(probe.runtimeCapability.kind, 'chrome-extension');
    assert.strictEqual(probe.runtimeCapability.cdpUrl, 'http://127.0.0.1:19444');
    assert.strictEqual(discovered.at(-1).source, 'external-cdp');
  } finally {
    fs.rmSync(managerDir, { recursive: true, force: true });
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
