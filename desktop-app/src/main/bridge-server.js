'use strict';

const http = require('node:http');

const BRIDGE_HOST = '127.0.0.1';
const BRIDGE_PORT = 47821;
const MAX_BODY_BYTES = 1024;
const EXTENSION_ORIGIN_RE = /^(?:(?:chrome|moz|safari-web)-)?extension:\/\/[a-z0-9-]+$/i;

function isAllowedOrigin(origin) {
  return typeof origin === 'string' && EXTENSION_ORIGIN_RE.test(origin.trim());
}

function isLoopbackAddress(addr) {
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function createBridgeServer({
  host = BRIDGE_HOST,
  port = BRIDGE_PORT,
  onHeartbeat
} = {}) {
  const server = http.createServer((req, res) => {
    const origin = req.headers.origin;

    if (!isLoopbackAddress(req.socket?.remoteAddress)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end('{"ok":false,"error":"forbidden"}');
      return;
    }

    if (req.url !== '/heartbeat') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end('{"ok":false,"error":"not_found"}');
      return;
    }

    // Reject random websites or non-extension origins strictly.
    if (!isAllowedOrigin(origin)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end('{"ok":false,"error":"invalid_origin"}');
      return;
    }

    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-VT-Client');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json' });
      res.end('{"ok":false,"error":"method_not_allowed"}');
      return;
    }

    if (req.headers['x-vt-client'] !== 'browser-extension') {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end('{"ok":false,"error":"invalid_client"}');
      return;
    }

    let size = 0;
    const chunks = [];
    let aborted = false;

    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        aborted = true;
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end('{"ok":false,"error":"payload_too_large"}');
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (aborted) return;
      try {
        const body = Buffer.concat(chunks).toString('utf8');
        const parsed = body ? JSON.parse(body) : {};
        onHeartbeat?.({
          active: Boolean(parsed.active),
          enabled: parsed.enabled !== undefined ? Boolean(parsed.enabled) : Boolean(parsed.active),
          tabId: typeof parsed.tabId === 'number' ? parsed.tabId : null,
          origin
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end('{"ok":false,"error":"invalid_json"}');
      }
    });
  });

  function start() {
    return new Promise((resolve) => {
      server.once('error', (err) => {
        resolve({ ok: false, error: err.code || err.message, port });
      });
      server.listen(port, host, () => {
        const addr = server.address();
        resolve({ ok: true, host, port: typeof addr === 'object' && addr ? addr.port : port });
      });
    });
  }

  function stop() {
    return new Promise((resolve) => {
      if (!server.listening) return resolve();
      server.close(() => resolve());
    });
  }

  return {
    server,
    start,
    stop,
    isAllowedOrigin
  };
}

module.exports = {
  BRIDGE_HOST,
  BRIDGE_PORT,
  isAllowedOrigin,
  isLoopbackAddress,
  createBridgeServer
};
