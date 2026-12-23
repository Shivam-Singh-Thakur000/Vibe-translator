import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  isAllowedOrigin,
  isLoopbackAddress,
  createBridgeServer
} = require('../src/main/bridge-server.js');

function request({ port, method = 'POST', path = '/heartbeat', headers = {}, body = '' }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

test('isAllowedOrigin permits only extension origins and loopback addresses', () => {
  assert.equal(isAllowedOrigin('chrome-extension://abcdefghijklmnop'), true);
  assert.equal(isAllowedOrigin('moz-extension://12345678-abcd-efgh'), true);
  assert.equal(isAllowedOrigin('extension://gbgcafgalpidmjfnpbicjcknejdgnlkg'), true);
  assert.equal(isAllowedOrigin('https://evil.example'), false);
  assert.equal(isAllowedOrigin('http://127.0.0.1:3000'), false);
  assert.equal(isAllowedOrigin(''), false);
  assert.equal(isAllowedOrigin(undefined), false);
  assert.equal(isLoopbackAddress('127.0.0.1'), true);
  assert.equal(isLoopbackAddress('::1'), true);
  assert.equal(isLoopbackAddress('::ffff:127.0.0.1'), true);
  assert.equal(isLoopbackAddress('192.168.1.50'), false);
});

test('bridge server enforces Origin, X-VT-Client, preflight, and delivers valid heartbeats', async () => {
  const received = [];
  const bridge = createBridgeServer({
    port: 0,
    onHeartbeat: (hb) => received.push(hb)
  });
  const started = await bridge.start();
  assert.equal(started.ok, true);
  const { port } = started;

  try {
    // Reject web origins.
    const webRes = await request({
      port,
      headers: {
        Origin: 'https://random-site.example',
        'X-VT-Client': 'browser-extension',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ active: true })
    });
    assert.equal(webRes.status, 403);
    assert.equal(received.length, 0);

    // Reject missing Origin.
    const noOriginRes = await request({
      port,
      headers: { 'X-VT-Client': 'browser-extension' },
      body: JSON.stringify({ active: true })
    });
    assert.equal(noOriginRes.status, 403);

    // Reject missing X-VT-Client header.
    const badClientRes = await request({
      port,
      headers: { Origin: 'chrome-extension://abcdefghijklmnop' },
      body: JSON.stringify({ active: true })
    });
    assert.equal(badClientRes.status, 403);

    // Allow CORS preflight with Private Network Access header for valid extension origin.
    const preflight = await request({
      port,
      method: 'OPTIONS',
      headers: { Origin: 'chrome-extension://abcdefghijklmnop' }
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers['access-control-allow-origin'], 'chrome-extension://abcdefghijklmnop');
    assert.equal(preflight.headers['access-control-allow-private-network'], 'true');

    // Accept valid heartbeat from extension.
    const okRes = await request({
      port,
      headers: {
        Origin: 'chrome-extension://abcdefghijklmnop',
        'X-VT-Client': 'browser-extension',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ active: true, enabled: true, tabId: 42 })
    });
    assert.equal(okRes.status, 200);
    assert.equal(received.length, 1);
    assert.deepEqual(received[0], {
      active: true,
      enabled: true,
      tabId: 42,
      origin: 'chrome-extension://abcdefghijklmnop'
    });

    // Reject unknown routes and oversized bodies.
    const notFound = await request({ port, path: '/other' });
    assert.equal(notFound.status, 404);

    const tooLarge = await request({
      port,
      headers: {
        Origin: 'chrome-extension://abcdefghijklmnop',
        'X-VT-Client': 'browser-extension',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ pad: 'x'.repeat(2048) })
    });
    assert.equal(tooLarge.status, 413);
  } finally {
    await bridge.stop();
  }
});
