const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// `fs` is a require() value here, not a type namespace; reference fs types
// through explicit import('fs') aliases.
type FsPathLike = import('fs').PathLike;
type FsMode = import('fs').Mode;

const {
  TokenAuth,
  authenticatedAccessScopeId,
  bearerAuthorizationHeader,
  encodeCookieToken,
  farmingAuthCookieName,
  getPoeticTokenEntropyBits,
} = require('../auth.cjs');

function writeWorldReadableFixture(file: string, content: string) {
  fs.writeFileSync(file, content);
  // Creation modes are filtered by the caller's umask.
  fs.chmodSync(file, 0o644);
  assert.strictEqual(fs.statSync(file).mode & 0o777, 0o644);
}

function run() {
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-auth-'));
  const previousConfigDir = process.env.FARMING_CONFIG_DIR;
  const previousDisableAuth = process.env.FARMING_DISABLE_AUTH;
  const previousTokenLocale = process.env.FARMING_TOKEN_LOCALE;
  const previousToken = process.env.FARMING_TOKEN;
  process.env.FARMING_CONFIG_DIR = configDir;
  delete process.env.FARMING_DISABLE_AUTH;
  delete process.env.FARMING_TOKEN;
  process.env.FARMING_TOKEN_LOCALE = 'zh';

  try {
    const auth = new TokenAuth({ basePath: '/farming' });
    const token = auth.getToken();
    const instanceCookieName = farmingAuthCookieName(configDir);

    assert.strictEqual(auth.getTokenFile(), path.join(configDir, '.session-token'));
    assert.strictEqual(auth.getCookieName(), instanceCookieName);
    assert.strictEqual(fs.readFileSync(auth.getTokenFile(), 'utf8'), token);
    assert(token.length < 64, 'haiku token should be shorter than the old 64-char hex token');
    assert.match(token, /^[\u4e00-\u9fa5-]+$/, 'poetic token should use Chinese poetic words');
    assert.deepStrictEqual(
      token.split('-').map(part => Array.from(part).length),
      [5, 7, 5],
      'poetic token should read like a compact 5-7-5 haiku'
    );
    assert(getPoeticTokenEntropyBits() >= 85, '5-7-5 token should keep at least 85 bits of random entropy');
    assert.strictEqual(auth.verify(token), true);
    assert.strictEqual(auth.verifyWebSocket({ url: `/farming/ws?token=${encodeURIComponent(token)}`, headers: {} }), true);
    assert.strictEqual(
      auth.verifyWebSocket({
        url: '/farming/ws',
        headers: { authorization: bearerAuthorizationHeader(token) },
      }),
      true,
      'the UTF-8 token transport encoding should authenticate through a standard Bearer header'
    );
    assert.strictEqual(
      auth.verifyWebSocket({
        url: '/farming/ws',
        headers: { cookie: `other=1; ${instanceCookieName}=${encodeCookieToken(token)}` },
      }),
      true,
      'the config-scoped cookie with an encoded Chinese passphrase should verify'
    );
    assert.strictEqual(
      auth.verifyWebSocket({ url: '/farming/ws', headers: { cookie: `farming_token=${encodeCookieToken(token)}` } }),
      true,
      'the legacy cookie should remain a read-only authentication compatibility path'
    );
    assert.strictEqual(auth.verify(`${token}-wrong`), false);
    assert.strictEqual(auth.getTokenInfo().style, 'zh-classic-haiku');

    const readOnlyExpiresAt = Date.now() + 60_000;
    const readOnlyToken = auth.createReadOnlyToken({ expiresAt: readOnlyExpiresAt });
    const otherReadOnlyToken = auth.createReadOnlyToken({ expiresAt: readOnlyExpiresAt });
    assert.strictEqual(auth.verify(readOnlyToken), false, 'a share token must not become an owner token');
    assert.strictEqual(auth.verifyReadOnlyToken(readOnlyToken, readOnlyExpiresAt - 1), true);
    assert.strictEqual(auth.verifyReadOnlyToken(readOnlyToken, readOnlyExpiresAt), false);
    assert.strictEqual(auth.readOnlyTokenExpiresAt(readOnlyToken), readOnlyExpiresAt);
    assert.strictEqual(auth.accessForToken(token), 'owner');
    assert.strictEqual(auth.accessForToken(readOnlyToken), 'read-only');
    assert.strictEqual(auth.accessForToken(`${readOnlyToken}x`), 'none');
    assert.strictEqual(
      authenticatedAccessScopeId(readOnlyToken, 'read-only'),
      authenticatedAccessScopeId(readOnlyToken, 'read-only'),
      'the same authenticated credential must retain one stable preview scope across reconnects',
    );
    assert.notStrictEqual(
      authenticatedAccessScopeId(readOnlyToken, 'read-only'),
      authenticatedAccessScopeId(otherReadOnlyToken, 'read-only'),
      'distinct read-only credentials must receive distinct preview scopes',
    );
    assert.throws(
      () => authenticatedAccessScopeId('', 'read-only'),
      /exact authenticated credential/,
      'a read-only connection must never fall back to a shared anonymous preview scope',
    );
    // A sandbox may send only the dedicated preview cookie. It must retain
    // the initiating credential's exact scope without granting app access.
    const previewScopes = new Map([
      ['owner', authenticatedAccessScopeId(token, 'owner')],
      ['reader', authenticatedAccessScopeId(readOnlyToken, 'read-only')],
    ]);
    const previews = new TokenAuth({
      basePath: '/farming',
      previewScope: (id: string) => previewScopes.get(id),
    });
    const asset = '/farming/api/files/previews/reader/root/screen.mp4';
    const proof = previews.previewCookie(readOnlyToken);
    assert.deepStrictEqual(proof.options, {
      path: '/farming/api/files/previews/', httpOnly: true, secure: true, sameSite: 'none',
    });
    const authorized = (credential: string, url: string, dest = 'video', method = 'GET') => {
      const request = {
        headers: { host: 'localhost', cookie: `${proof.name}=${credential}`, 'sec-fetch-dest': dest },
        method, url, authAccessMode: undefined,
      };
      let result = '';
      previews.middleware()(request, {
        setHeader() {}, end() {}, writeHead(status: number) { result = String(status); },
      }, () => { result = String(request.authAccessMode); });
      return result;
    };
    assert.strictEqual(authorized(proof.value, asset), 'read-only');
    assert.strictEqual(authorized(proof.value, asset, 'video', 'HEAD'), 'read-only');
    assert.strictEqual(authorized(previews.previewCookie(token).value, asset.replace('reader', 'owner')), 'owner');
    assert.strictEqual(authorized(previews.previewCookie(otherReadOnlyToken).value, asset), '401');
    assert.strictEqual(authorized(proof.value, asset.replace('reader', 'owner')), '401');
    assert.strictEqual(authorized(proof.value, asset, 'document'), '401');
    assert.strictEqual(authorized(proof.value, asset, 'video', 'POST'), '401');
    assert.strictEqual(authorized(proof.value, '/farming/api/files/raw'), '401');
    assert.strictEqual(authorized(proof.value, asset + '?token=invalid'), '401');
    const realNow = Date.now;
    try {
      Date.now = () => readOnlyExpiresAt;
      assert.strictEqual(authorized(proof.value, asset), '401');
    } finally {
      Date.now = realNow;
    }
    previewScopes.delete('reader');
    assert.strictEqual(authorized(proof.value, asset), '401');
    assert.strictEqual(
      auth.webSocketAccess({
        url: `/farming/ws?token=${encodeURIComponent(readOnlyToken)}`,
        headers: {},
      }),
      'read-only',
    );

    for (const credential of [token, readOnlyToken]) {
      for (const method of ['GET', 'HEAD']) {
        // Repeat without cookies to model reopening the same URL after cookie loss.
        for (let visit = 0; visit < 2; visit += 1) {
          const request: { headers: { host: string }; method: string; url: string; authAccessMode?: string } = {
            headers: { host: 'localhost' },
            method,
            url: `/farming/?agent=agent-1&token=${encodeURIComponent(credential)}`,
          };
          const originalUrl = request.url;
          const headers: Record<string, string> = {};
          let nextCalled = false;
          auth.middleware()(request, {
            end() { assert.fail('valid query credentials must reach the requested route'); },
            setHeader(name, value) { headers[name] = value; },
            writeHead() { assert.fail('query credentials must not cause a redirect'); },
          }, () => { nextCalled = true; });
          assert.strictEqual(nextCalled, true);
          assert.strictEqual(request.url, originalUrl);
          assert.strictEqual(request.authAccessMode, credential === token ? 'owner' : 'read-only');
          assert.match(
            headers['Set-Cookie'],
            new RegExp(`^${instanceCookieName}=${encodeCookieToken(credential)}; Path=/farming;`),
          );
        }
      }
    }

    for (const credential of [token, readOnlyToken]) {
      for (const pathname of ['/farming/', '/farming/code/', '/farming/crt/', '/farming/review', '/farming/review/', '/farming/error-preview/']) {
        let status = 0;
        const headers: Record<string, string | string[]> = {};
        auth.middleware()({
          headers: { host: 'localhost', cookie: `${instanceCookieName}=${encodeCookieToken(credential)}` },
          method: 'GET', url: `${pathname}?view=compact`,
        }, {
          end() {},
          setHeader(name, value) { headers[name] = value; },
          writeHead(code, values = {}) { status = code; Object.assign(headers, values); },
        }, () => { assert.fail('a tokenless entry should restore its exact cookie credential'); });
        assert.strictEqual(status, 302);
        const target = new URL(String(headers.Location), 'https://example.test');
        assert.strictEqual(target.searchParams.get('token'), credential);
        assert.strictEqual(target.searchParams.get('view'), 'compact');
        assert.strictEqual(target.pathname, pathname);
        assert.strictEqual(headers['Referrer-Policy'], 'no-referrer');
      }
    }
    for (const invalid of ['', 'invalid']) {
      let status = 0;
      auth.middleware()({
        headers: { host: 'localhost', cookie: `${instanceCookieName}=${encodeCookieToken(token)}` },
        method: 'GET', url: `/farming/?${new URLSearchParams({ token: invalid })}`,
      }, {
        end() {}, setHeader() {}, writeHead(code) { status = code; },
      }, () => { assert.fail('an invalid explicit token must not fall back to an owner cookie'); });
      assert.strictEqual(status, 401);
    }
    for (const pathname of ['/farming/api/settings', '/farming/preview/index.html', '/farming/assets/entry.js']) {
      let nextCalled = false;
      auth.middleware()({
        headers: { host: 'localhost', cookie: `${instanceCookieName}=${encodeCookieToken(token)}` },
        method: 'GET', url: pathname,
      }, {
        end() { assert.fail('non-entry routes must not redirect'); }, setHeader() {},
        writeHead() { assert.fail('credentials must not be added to resource URLs'); },
      }, () => { nextCalled = true; });
      assert.strictEqual(nextCalled, true);
    }

    let readOnlyGetNextCalled = false;
    auth.middleware()({
      headers: { cookie: `${instanceCookieName}=${encodeCookieToken(readOnlyToken)}`, host: 'localhost' },
      method: 'GET',
      url: '/farming/api/settings',
    }, {
      end() {
        assert.fail('a read-only GET should not end the response');
      },
      setHeader() {},
      writeHead() {
        assert.fail('a read-only GET should not write an error response');
      },
    }, () => {
      readOnlyGetNextCalled = true;
    });
    assert.strictEqual(readOnlyGetNextCalled, true);

    let readOnlyPostStatus = 0;
    let readOnlyPostBody = '';
    let readOnlyPostNextCalled = false;
    auth.middleware()({
      headers: { cookie: `${instanceCookieName}=${encodeCookieToken(readOnlyToken)}`, host: 'localhost' },
      method: 'POST',
      url: '/farming/api/settings',
    }, {
      end(body) {
        readOnlyPostBody = body || '';
      },
      setHeader() {},
      writeHead(status) {
        readOnlyPostStatus = status;
      },
    }, () => {
      readOnlyPostNextCalled = true;
    });
    assert.strictEqual(readOnlyPostStatus, 403);
    assert.match(readOnlyPostBody, /read-only/);
    assert.strictEqual(readOnlyPostNextCalled, false);

    const readOnlyReshareRequest: {
      authAccessMode?: 'read-only';
      headers: { cookie: string; host: string };
      method: string;
      url: string;
    } = {
      headers: { cookie: `${instanceCookieName}=${encodeCookieToken(readOnlyToken)}`, host: 'localhost' },
      method: 'POST',
      url: '/farming/api/share/qr-ticket',
    };
    let readOnlyReshareNextCalled = false;
    auth.middleware()(readOnlyReshareRequest, {
      end() {
        assert.fail('read-only re-sharing should not end the response');
      },
      setHeader() {},
      writeHead() {
        assert.fail('read-only re-sharing should not write an error response');
      },
    }, () => {
      readOnlyReshareNextCalled = true;
    });
    assert.strictEqual(readOnlyReshareNextCalled, true);
    assert.strictEqual(readOnlyReshareRequest.authAccessMode, 'read-only');

    let bearerNextCalled = false;
    auth.middleware()({
      headers: { authorization: bearerAuthorizationHeader(token), host: 'localhost' },
      method: 'GET',
      url: '/farming/api/settings',
    }, {
      end() {
        assert.fail('a valid Bearer token should not end the response');
      },
      setHeader() {},
      writeHead() {
        assert.fail('a valid Bearer token should not write an error response');
      },
    }, () => {
      bearerNextCalled = true;
    });
    assert.strictEqual(bearerNextCalled, true);

    let currentAppearance = 'paper';
    const gateAuth = new TokenAuth({
      appearance: () => currentAppearance,
      basePath: '/farming',
      farmingDir: path.join(configDir, 'gate-config'),
      token: '春水照晴岚-松风入幽谷清泉-明月渡寒江',
    });
    let htmlGateStatus = 0;
    let htmlGateHeaders: Record<string, string | string[]> = {};
    let htmlGateBody = '';
    gateAuth.middleware()({
      headers: {
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        host: 'localhost',
      },
      method: 'GET',
      url: '/farming/',
    }, {
      end(body) {
        htmlGateBody = body || '';
      },
      setHeader(name, value) {
        htmlGateHeaders[name] = value;
      },
      writeHead(status, headers = {}) {
        htmlGateStatus = status;
        htmlGateHeaders = { ...htmlGateHeaders, ...headers };
      },
    }, () => {
      assert.fail('unauthenticated browser navigation must not reach the application handler');
    });
    assert.strictEqual(htmlGateStatus, 401);
    assert.strictEqual(htmlGateHeaders['Content-Type'], 'text/html; charset=utf-8');
    assert.strictEqual(htmlGateHeaders['Cache-Control'], 'no-store');
    assert.match(htmlGateBody, /data-auth-gate="poetic-tap"/);
    assert.match(htmlGateBody, /data-appearance="paper"/);
    assert.match(htmlGateBody, /<span class="slot-cell prefilled" aria-hidden="true">春<\/span><span class="slot-cell prefilled" aria-hidden="true">水<\/span>/);
    assert.match(htmlGateBody, /<span class="slot-cell prefilled" aria-hidden="true">松<\/span><span class="slot-cell prefilled" aria-hidden="true">风<\/span>/);
    assert.match(htmlGateBody, /<span class="slot-cell prefilled" aria-hidden="true">明<\/span><span class="slot-cell prefilled" aria-hidden="true">月<\/span>/);
    assert.doesNotMatch(htmlGateBody, /春水照晴岚-松风入幽谷清泉-明月渡寒江/, 'auth gate HTML must never expose the raw token');

    let apiUnauthorizedStatus = 0;
    let apiUnauthorizedHeaders: Record<string, string | string[]> = {};
    let apiUnauthorizedBody = '';
    gateAuth.middleware()({
      headers: {
        accept: 'text/html,application/xhtml+xml',
        host: 'localhost',
      },
      method: 'GET',
      url: '/farming/api/settings',
    }, {
      end(body) {
        apiUnauthorizedBody = body || '';
      },
      setHeader(name, value) {
        apiUnauthorizedHeaders[name] = value;
      },
      writeHead(status, headers = {}) {
        apiUnauthorizedStatus = status;
        apiUnauthorizedHeaders = { ...apiUnauthorizedHeaders, ...headers };
      },
    }, () => {
      assert.fail('unauthenticated API requests must fail closed');
    });
    assert.strictEqual(apiUnauthorizedStatus, 401);
    assert.strictEqual(apiUnauthorizedHeaders['Content-Type'], 'application/json');
    assert.deepStrictEqual(JSON.parse(apiUnauthorizedBody), {
      error: 'Token required. Use the URL printed in terminal.',
    });

    let badProbeStatus = 0;
    let badProbeHeaders: Record<string, string | string[]> = {};
    gateAuth.middleware()({
      headers: {
        accept: 'application/json',
        host: 'localhost',
        'x-farming-auth-probe': '1',
      },
      method: 'GET',
      url: `/farming/?token=${encodeURIComponent('春水照晴岚-松风入幽谷清泉-明月渡晚梅')}`,
    }, {
      end() {},
      setHeader(name, value) {
        badProbeHeaders[name] = value;
      },
      writeHead(status, headers = {}) {
        badProbeStatus = status;
        badProbeHeaders = { ...badProbeHeaders, ...headers };
      },
    }, () => {
      assert.fail('invalid auth probe must not call next');
    });
    assert.strictEqual(badProbeStatus, 401);
    assert.strictEqual(badProbeHeaders['Set-Cookie'], undefined);

    let goodProbeStatus = 0;
    let goodProbeHeaders: Record<string, string | string[]> = {};
    gateAuth.middleware()({
      headers: {
        accept: 'application/json',
        host: 'localhost',
        'x-farming-auth-probe': '1',
      },
      method: 'GET',
      url: `/farming/?token=${encodeURIComponent('春水照晴岚-松风入幽谷清泉-明月渡寒江')}`,
    }, {
      end() {},
      setHeader(name, value) {
        goodProbeHeaders[name] = value;
      },
      writeHead(status, headers = {}) {
        goodProbeStatus = status;
        goodProbeHeaders = { ...goodProbeHeaders, ...headers };
      },
    }, () => {
      assert.fail('valid auth probe should complete directly in middleware');
    });
    assert.strictEqual(goodProbeStatus, 204);
    assert.match(
      goodProbeHeaders['Set-Cookie'],
      new RegExp(`^${gateAuth.getCookieName()}=`),
    );
    gateAuth.cleanup({ removeTokenFile: true });

    const otherConfigDir = path.join(configDir, 'other-config');
    const otherAuth = new TokenAuth({
      basePath: '/farming',
      farmingDir: otherConfigDir,
      token,
    });
    assert.notStrictEqual(otherAuth.getCookieName(), instanceCookieName);
    assert.strictEqual(otherAuth.verifyWebSocket({
      url: '/farming/ws',
      headers: { cookie: `${instanceCookieName}=${encodeCookieToken(token)}` },
    }), false, 'another config instance cookie should not authenticate this instance');
    otherAuth.cleanup({ removeTokenFile: true });

    const configLink = path.join(configDir, 'config-link');
    fs.symlinkSync(configDir, configLink, 'dir');
    const linkedAuth = new TokenAuth({ basePath: '/farming', farmingDir: configLink });
    assert.strictEqual(
      linkedAuth.getCookieName(),
      instanceCookieName,
      'symlink and real paths for the same config directory should share one cookie identity'
    );

    process.env.FARMING_TOKEN_LOCALE = 'auto';
    const restartedAuth = new TokenAuth({ basePath: '/farming', farmingDir: configDir, timeZone: 'Asia/Tokyo' });
    assert.strictEqual(restartedAuth.getToken(), token);
    assert.strictEqual(restartedAuth.getTokenInfo().style, 'persisted');
    assert.strictEqual(restartedAuth.verify(token), true);
    assert.strictEqual(fs.readFileSync(restartedAuth.getTokenFile(), 'utf8'), token);

    process.env.FARMING_TOKEN = 'fixed-token-for-deploy';
    const configuredAuth = new TokenAuth({ basePath: '/farming', farmingDir: configDir });
    assert.strictEqual(configuredAuth.getToken(), 'fixed-token-for-deploy');
    assert.strictEqual(configuredAuth.getTokenInfo().style, 'configured');
    assert.strictEqual(configuredAuth.verify('fixed-token-for-deploy'), true);
    assert.throws(
      () => configuredAuth.rotateToken(),
      /configured with FARMING_TOKEN cannot be rotated/,
      'deployment-owned credentials must not be replaced by the share UI',
    );
    configuredAuth.cleanup({ removeTokenFile: true });
    delete process.env.FARMING_TOKEN;

    const rotationDir = path.join(configDir, 'rotation');
    const rotationAuth = new TokenAuth({
      basePath: '/farming',
      farmingDir: rotationDir,
      tokenLocale: 'zh',
    });
    const originalRotationToken = rotationAuth.getToken();
    const originalReadOnlyToken = rotationAuth.createReadOnlyToken({ expiresAt: Date.now() + 60_000 });
    const rotatedToken = rotationAuth.rotateToken();
    assert.notStrictEqual(rotatedToken, originalRotationToken);
    assert.strictEqual(rotationAuth.verify(originalRotationToken), false);
    assert.strictEqual(rotationAuth.verify(rotatedToken), true);
    assert.strictEqual(rotationAuth.verifyReadOnlyToken(originalReadOnlyToken), false);
    assert.strictEqual(fs.readFileSync(rotationAuth.getTokenFile(), 'utf8'), rotatedToken);
    assert.strictEqual(fs.statSync(rotationAuth.getTokenFile()).mode & 0o777, 0o600);
    const rotationRestart = new TokenAuth({ basePath: '/farming', farmingDir: rotationDir });
    assert.strictEqual(rotationRestart.getToken(), rotatedToken, 'restart must load the rotated credential');

    const failedRotationDir = path.join(configDir, 'failed-rotation');
    const failedRotationAuth = new TokenAuth({ basePath: '/farming', farmingDir: failedRotationDir });
    const tokenBeforeFailedRotation = failedRotationAuth.getToken();
    const tokenFileBeforeSwap = `${failedRotationAuth.getTokenFile()}.original`;
    const rotationVictim = path.join(configDir, 'rotation-victim');
    fs.writeFileSync(rotationVictim, 'do-not-touch');
    fs.renameSync(failedRotationAuth.getTokenFile(), tokenFileBeforeSwap);
    fs.symlinkSync(rotationVictim, failedRotationAuth.getTokenFile());
    assert.throws(
      () => failedRotationAuth.rotateToken(),
      /symbolic link|changed identity/,
      'a swapped token path must fail before changing auth state',
    );
    assert.strictEqual(failedRotationAuth.getToken(), tokenBeforeFailedRotation);
    assert.strictEqual(failedRotationAuth.verify(tokenBeforeFailedRotation), true);
    assert.strictEqual(fs.readFileSync(tokenFileBeforeSwap, 'utf8'), tokenBeforeFailedRotation);
    assert.strictEqual(fs.readFileSync(rotationVictim, 'utf8'), 'do-not-touch');
    fs.unlinkSync(failedRotationAuth.getTokenFile());
    fs.renameSync(tokenFileBeforeSwap, failedRotationAuth.getTokenFile());

    const netConfigDir = path.join(configDir, 'net');
    const netAuth = new TokenAuth({
      basePath: '/farming-net',
      cookieName: 'farming_net_token',
      cookiePath: '/farming-net',
      farmingDir: netConfigDir,
      token: 'private-net-token',
    });
    assert.strictEqual(netAuth.getCookieName(), 'farming_net_token');
    let redirectStatus = 0;
    let redirectHeaders: Record<string, string | string[]> = {};
    let redirectEnded = false;
    let redirectNextCalled = false;
    netAuth.middleware()({
      headers: { host: 'net.example' },
      method: 'GET',
      url: '/farming-net/?mode=compact&token=private-net-token',
    }, {
      end() {
        redirectEnded = true;
      },
      setHeader(name, value) {
        redirectHeaders[name] = value;
      },
      writeHead(status, headers = {}) {
        redirectStatus = status;
        redirectHeaders = { ...redirectHeaders, ...headers };
      },
    }, () => {
      redirectNextCalled = true;
    });
    assert.strictEqual(redirectStatus, 0);
    assert.strictEqual(redirectHeaders.Location, undefined);
    assert.match(redirectHeaders['Set-Cookie'], /^farming_net_token=private-net-token; Path=\/farming-net;/);
    assert.strictEqual(redirectEnded, false);
    assert.strictEqual(redirectNextCalled, true);
    assert.strictEqual(netAuth.verifyWebSocket({
      headers: { cookie: 'farming_token=wrong; farming_net_token=private-net-token' },
      url: '/farming-net/ws',
    }), true);
    assert.strictEqual(netAuth.verifyWebSocket({
      headers: { cookie: 'farming_token=private-net-token' },
      url: '/farming-net/ws',
    }), false, 'an explicit custom cookie name should not enable Farming legacy-cookie compatibility');
    netAuth.cleanup({ removeTokenFile: true });

    const targetDir = path.join(configDir, 'federated-target');
    const targetAuth = new TokenAuth({
      basePath: '/farming',
      farmingDir: targetDir,
      farmingNetPassVerifier: {
        verify(pass) {
          return { valid: pass === 'single-use-pass' };
        },
      },
      token: 'target-private-token',
    });
    assert.strictEqual(targetAuth.verifyWebSocket({
      headers: { authorization: 'Bearer target-private-token' },
      url: '/farming/ws',
    }), true, 'header-safe configured tokens should also work as raw Bearer credentials');
    let passStatus = 0;
    let passHeaders: Record<string, string | string[]> = {};
    let passEnded = false;
    targetAuth.middleware()({
      headers: { host: 'target.example' },
      method: 'GET',
      url: '/farming/?mode=compact&farming_net_pass=single-use-pass',
    }, {
      end() {
        passEnded = true;
      },
      setHeader(name, value) {
        passHeaders[name] = value;
      },
      writeHead(status, headers = {}) {
        passStatus = status;
        passHeaders = { ...passHeaders, ...headers };
      },
    }, () => {
      assert.fail('a valid Farming Net pass should redirect before reaching the application');
    });
    assert.strictEqual(passStatus, 302);
    assert.strictEqual(passHeaders.Location, '/farming/?mode=compact&token=target-private-token');
    assert.strictEqual(passHeaders['Cache-Control'], 'no-store');
    assert.match(
      passHeaders['Set-Cookie'],
      new RegExp(`^${targetAuth.getCookieName()}=target-private-token; Path=/farming;`),
    );
    assert.strictEqual(passEnded, true);
    targetAuth.cleanup({ removeTokenFile: true });

    process.env.FARMING_TOKEN_LOCALE = 'auto';
    const japaneseAuth = new TokenAuth({ basePath: '/farming', farmingDir: configDir, timeZone: 'Asia/Tokyo' });
    assert.strictEqual(japaneseAuth.getTokenInfo().style, 'zh-japan-haiku');
    assert.match(japaneseAuth.getToken(), /^[\u4e00-\u9fa5-]+$/);
    japaneseAuth.cleanup({ removeTokenFile: true });

    // An existing session token file must be repaired to owner-only mode
    // deterministically instead of leaking its previous permissions.
    const insecureDir = path.join(configDir, 'insecure-mode-config');
    fs.mkdirSync(insecureDir, { recursive: true });
    const insecureTokenFile = path.join(insecureDir, '.session-token');
    writeWorldReadableFixture(insecureTokenFile, 'world-readable-persisted-token');
    const insecureAuth = new TokenAuth({ basePath: '/farming', farmingDir: insecureDir });
    assert.strictEqual(insecureAuth.getToken(), 'world-readable-persisted-token');
    assert.strictEqual(
      fs.statSync(insecureTokenFile).mode & 0o777,
      0o600,
      'startup must repair a world-readable session token file to owner-only mode',
    );
    insecureAuth.cleanup({ removeTokenFile: true });

    // An owner-unreadable token file must be repaired before the read, so the
    // persisted token survives instead of startup failing with a raw EACCES.
    const unreadableDir = path.join(configDir, 'unreadable-mode-config');
    fs.mkdirSync(unreadableDir, { recursive: true });
    const unreadableTokenFile = path.join(unreadableDir, '.session-token');
    fs.writeFileSync(unreadableTokenFile, 'unreadable-persisted-token', { mode: 0o600 });
    fs.chmodSync(unreadableTokenFile, 0o000);
    if (process.platform === 'linux') {
      const unreadableAuth = new TokenAuth({ basePath: '/farming', farmingDir: unreadableDir });
      assert.strictEqual(
        unreadableAuth.getToken(),
        'unreadable-persisted-token',
        'an owned but unreadable token file must be mode-repaired before reading',
      );
      assert.strictEqual(fs.statSync(unreadableTokenFile).mode & 0o777, 0o600);
      unreadableAuth.cleanup({ removeTokenFile: true });
    } else {
      assert.throws(
        () => new TokenAuth({ basePath: '/farming', farmingDir: unreadableDir }),
        /cannot safely repair it on this platform/i,
        'platforms without a swap-safe unreadable-file repair must fail closed with actionable guidance',
      );
      fs.chmodSync(unreadableTokenFile, 0o600);
      fs.rmSync(unreadableTokenFile);
    }

    // A restrictive umask must not strip the owner-only mode at creation.
    const umaskDir = path.join(configDir, 'umask-config');
    fs.mkdirSync(umaskDir, { recursive: true });
    const previousUmask = process.umask(0o600);
    try {
      const umaskAuth = new TokenAuth({ basePath: '/farming', farmingDir: umaskDir });
      assert.strictEqual(
        fs.statSync(umaskAuth.getTokenFile()).mode & 0o777,
        0o600,
        'a newly created token file must be owner-only regardless of umask',
      );
      umaskAuth.cleanup({ removeTokenFile: true });
    } finally {
      process.umask(previousUmask);
    }

    // A token file owned by another uid must fail startup closed with an
    // actionable error and stay untouched; Farming must never read or
    // overwrite an auth file it cannot prove it owns.
    const unownedDir = path.join(configDir, 'unowned-config');
    fs.mkdirSync(unownedDir, { recursive: true });
    const unownedTokenFile = path.join(unownedDir, '.session-token');
    writeWorldReadableFixture(unownedTokenFile, 'unowned-token');
    const originalFstatSync = fs.fstatSync;
    fs.fstatSync = (...fstatArgs: Parameters<typeof originalFstatSync>) => {
      const status = originalFstatSync(...fstatArgs);
      if (status.isFile() && status.size === 'unowned-token'.length) status.uid = 99999;
      return status;
    };
    try {
      assert.throws(
        () => new TokenAuth({ basePath: '/farming', farmingDir: unownedDir }),
        (error: Error) => /owned by uid 99999/.test(error.message)
          && /prove ownership/.test(error.message),
        'an unowned token file must fail startup closed instead of being used',
      );
    } finally {
      fs.fstatSync = originalFstatSync;
    }
    assert.strictEqual(fs.readFileSync(unownedTokenFile, 'utf8'), 'unowned-token');
    assert.strictEqual(fs.statSync(unownedTokenFile).mode & 0o777, 0o644);
    fs.rmSync(unownedDir, { recursive: true, force: true });
    fs.rmSync(insecureDir, { recursive: true, force: true });
    fs.rmSync(unreadableDir, { recursive: true, force: true });

    // If the visible token path is swapped for a symlink during the mode
    // repair window, the repair must stay bound to the originally pinned
    // inode: the link target keeps its content and mode, and startup still
    // fails closed.
    const swapDir = path.join(configDir, 'swap-config');
    fs.mkdirSync(swapDir, { recursive: true });
    const swapTokenFile = path.join(swapDir, '.session-token');
    fs.writeFileSync(swapTokenFile, 'swap-me', { mode: 0o600 });
    fs.chmodSync(swapTokenFile, 0o000);
    const swapTargetDir = path.join(configDir, 'swap-target');
    fs.mkdirSync(swapTargetDir, { recursive: true });
    const swapTargetFile = path.join(swapTargetDir, 'victim');
    writeWorldReadableFixture(swapTargetFile, 'victim-content');
    const originalChmodSync = fs.chmodSync;
    fs.chmodSync = (target: FsPathLike, mode: FsMode) => {
      if (String(target).startsWith('/proc/self/fd/')) {
        // Attacker replaces the visible path with a symlink right before the
        // secured mode change lands.
        fs.unlinkSync(swapTokenFile);
        fs.symlinkSync(swapTargetFile, swapTokenFile);
      }
      return originalChmodSync(target, mode);
    };
    try {
      assert.throws(
        () => new TokenAuth({ basePath: '/farming', farmingDir: swapDir }),
        (error: Error) => process.platform === 'linux'
          ? /must be a regular file/.test(error.message) || /changed identity/.test(error.message)
          : /cannot safely repair it on this platform/i.test(error.message),
        'an unreadable token path must fail closed, including a Linux symlink swap during repair',
      );
    } finally {
      fs.chmodSync = originalChmodSync;
    }
    assert.strictEqual(fs.readFileSync(swapTargetFile, 'utf8'), 'victim-content');
    assert.strictEqual(fs.statSync(swapTargetFile).mode & 0o777, 0o644);
    fs.rmSync(swapDir, { recursive: true, force: true });
    fs.rmSync(swapTargetDir, { recursive: true, force: true });

    // If the visible path is swapped for another regular file before the
    // token rewrite, the rewrite must verify identity before truncating:
    // the victim file keeps its content and mode, and startup fails closed.
    const victimSwapDir = path.join(configDir, 'victim-swap-config');
    fs.mkdirSync(victimSwapDir, { recursive: true });
    const victimSwapTokenFile = path.join(victimSwapDir, '.session-token');
    fs.writeFileSync(victimSwapTokenFile, 'original-token', { mode: 0o600 });
    const victimFile = path.join(victimSwapDir, 'victim-file');
    writeWorldReadableFixture(victimFile, 'victim-data');
    const originalOpenSync = fs.openSync;
    fs.openSync = ((...openArgs: unknown[]) => {
      const [target, flags] = openArgs as [FsPathLike, number | string];
      if (String(target) === victimSwapTokenFile && flags === (fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW)) {
        fs.unlinkSync(victimSwapTokenFile);
        fs.linkSync(victimFile, victimSwapTokenFile);
      }
      return (originalOpenSync as (...args: unknown[]) => number)(...openArgs);
    }) as typeof originalOpenSync;
    try {
      assert.throws(
        () => new TokenAuth({ basePath: '/farming', farmingDir: victimSwapDir }),
        (error: Error) => /changed identity between securing and writing/.test(error.message),
        'a regular-file swap before the token rewrite must fail closed before truncating',
      );
    } finally {
      fs.openSync = originalOpenSync;
    }
    assert.strictEqual(fs.readFileSync(victimFile, 'utf8'), 'victim-data');
    assert.strictEqual(fs.statSync(victimFile).mode & 0o777, 0o644);
    fs.rmSync(victimSwapDir, { recursive: true, force: true });

    // When no token file existed at startup, saving must create it with
    // O_EXCL: a file racing into the path fails closed instead of being
    // clobbered.
    const raceCreateDir = path.join(configDir, 'race-create-config');
    fs.mkdirSync(raceCreateDir, { recursive: true });
    const raceCreateTokenFile = path.join(raceCreateDir, '.session-token');
    const raceVictimFile = path.join(raceCreateDir, 'race-victim');
    fs.openSync = ((...openArgs: unknown[]) => {
      const [target, flags] = openArgs as [FsPathLike, number | string];
      if (
        String(target) === raceCreateTokenFile
        && typeof flags === 'number'
        && (flags & fs.constants.O_EXCL) === fs.constants.O_EXCL
      ) {
        writeWorldReadableFixture(raceVictimFile, 'race-victim-data');
        fs.linkSync(raceVictimFile, raceCreateTokenFile);
      }
      return (originalOpenSync as (...args: unknown[]) => number)(...openArgs);
    }) as typeof originalOpenSync;
    try {
      assert.throws(
        () => new TokenAuth({ basePath: '/farming', farmingDir: raceCreateDir }),
        (error: Error) => /appeared while Farming was starting/.test(error.message),
        'a racing token file creation must fail closed instead of being overwritten',
      );
    } finally {
      fs.openSync = originalOpenSync;
    }
    assert.strictEqual(fs.readFileSync(raceVictimFile, 'utf8'), 'race-victim-data');
    assert.strictEqual(fs.statSync(raceVictimFile).mode & 0o777, 0o644);
    fs.rmSync(raceCreateDir, { recursive: true, force: true });

    // An oversized token file is not a plausible persisted token; refuse it
    // instead of silently truncating it.
    const oversizedDir = path.join(configDir, 'oversized-config');
    fs.mkdirSync(oversizedDir, { recursive: true });
    const oversizedTokenFile = path.join(oversizedDir, '.session-token');
    fs.writeFileSync(oversizedTokenFile, Buffer.allocUnsafe(70_000).fill(65), { mode: 0o600 });
    assert.throws(
      () => new TokenAuth({ basePath: '/farming', farmingDir: oversizedDir }),
      (error: Error) => /expected a small Farming token file/.test(error.message),
      'an oversized token file must fail closed instead of being truncated',
    );
    assert.strictEqual(fs.statSync(oversizedTokenFile).size, 70_000);
    fs.rmSync(oversizedDir, { recursive: true, force: true });

    // A symlinked session token file must be refused before any chmod, read,
    // or write can follow it; the link target must stay untouched.
    const symlinkTargetDir = path.join(configDir, 'symlink-target');
    fs.mkdirSync(symlinkTargetDir, { recursive: true });
    const symlinkTargetFile = path.join(symlinkTargetDir, 'real-token-target');
    writeWorldReadableFixture(symlinkTargetFile, 'target-secret');
    for (const [linkName, target] of [
      ['symlink-config', symlinkTargetFile],
      ['dangling-symlink-config', path.join(symlinkTargetDir, 'missing-target')],
    ] as const) {
      const symlinkDir = path.join(configDir, linkName);
      fs.mkdirSync(symlinkDir, { recursive: true });
      fs.symlinkSync(target, path.join(symlinkDir, '.session-token'));
      assert.throws(
        () => new TokenAuth({ basePath: '/farming', farmingDir: symlinkDir }),
        (error: Error) => /must be a regular file/.test(error.message),
        'a symlinked token file must fail startup closed instead of being followed',
      );
      fs.rmSync(symlinkDir, { recursive: true, force: true });
    }
    assert.strictEqual(fs.readFileSync(symlinkTargetFile, 'utf8'), 'target-secret');
    assert.strictEqual(fs.statSync(symlinkTargetFile).mode & 0o777, 0o644);
    fs.rmSync(symlinkTargetDir, { recursive: true, force: true });

    auth.cleanup({ removeTokenFile: true });
    assert(!fs.existsSync(auth.getTokenFile()), 'cleanup should remove the configured token file');

    const disabledAuth = new TokenAuth({ basePath: '/farming', disabled: true });
    assert.strictEqual(disabledAuth.isEnabled(), false);
    assert.strictEqual(disabledAuth.getToken(), '');
    assert.strictEqual(disabledAuth.getTokenFile(), '');
    assert.strictEqual(disabledAuth.verifyWebSocket({ url: '/farming/ws', headers: {} }), true);
    disabledAuth.cleanup({ removeTokenFile: true });

    console.log('✓ TokenAuth stores session token under FARMING_CONFIG_DIR when provided');
  } finally {
    if (previousConfigDir === undefined) {
      delete process.env.FARMING_CONFIG_DIR;
    } else {
      process.env.FARMING_CONFIG_DIR = previousConfigDir;
    }
    if (previousDisableAuth === undefined) {
      delete process.env.FARMING_DISABLE_AUTH;
    } else {
      process.env.FARMING_DISABLE_AUTH = previousDisableAuth;
    }
    if (previousTokenLocale === undefined) {
      delete process.env.FARMING_TOKEN_LOCALE;
    } else {
      process.env.FARMING_TOKEN_LOCALE = previousTokenLocale;
    }
    if (previousToken === undefined) {
      delete process.env.FARMING_TOKEN;
    } else {
      process.env.FARMING_TOKEN = previousToken;
    }
    fs.rmSync(configDir, { recursive: true, force: true });
  }
}

run();
