import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { WebSocket } from 'ws';
import {
  normalizeHttpBaseUrl,
  normalizeWsBaseUrl,
  resolveApiUrl,
  resolveWebSocketUrl,
} from '../src/utils/backendUrl.ts';
import {
  buildAllowedOrigins,
  checkOriginAccess,
  normalizeOrigin,
  parseAllowedOrigins,
  resolveRequestOrigin,
} from './originPolicy.ts';

// 1. Unit tests for frontend URL helper (same-origin in DEV, explicit-only in PROD, no hardcoded localhost)
assert.equal(resolveApiUrl('/api/rooms', { DEV: true, VITE_API_BASE_URL: 'https://unused.example.com' }), '/api/rooms');
assert.equal(
  resolveWebSocketUrl(
    '/ws',
    { DEV: true, VITE_API_BASE_URL: 'https://unused.example.com', VITE_WS_BASE_URL: 'wss://unused.example.com' },
    { protocol: 'https:', host: 'ais-dev-demo.asia-southeast1.run.app' },
  ),
  'wss://ais-dev-demo.asia-southeast1.run.app/ws',
);
assert.equal(resolveApiUrl('/api/rooms', { DEV: false }), '/api/rooms');
assert.equal(
  resolveApiUrl('/api/rooms', { DEV: false, VITE_API_BASE_URL: 'https://bingo-api.example.run.app/' }),
  'https://bingo-api.example.run.app/api/rooms',
);
assert.equal(normalizeHttpBaseUrl('javascript:alert(1)'), '');
assert.equal(normalizeHttpBaseUrl('https://user:pass@bingo-api.example.run.app'), '');
assert.equal(normalizeWsBaseUrl('https://bingo-api.example.run.app/'), 'wss://bingo-api.example.run.app');
assert.equal(
  resolveWebSocketUrl(
    '/ws',
    { DEV: false },
    { protocol: 'https:', host: 'bingo-service.a.run.app' },
  ),
  'wss://bingo-service.a.run.app/ws',
);
assert.equal(
  resolveWebSocketUrl(
    '/ws',
    { DEV: false, VITE_API_BASE_URL: 'https://bingo-api.example.run.app' },
    { protocol: 'https:', host: 'bingo2-8740c.web.app' },
  ),
  'wss://bingo-api.example.run.app/ws',
);
assert.equal(
  resolveWebSocketUrl(
    '/ws',
    {
      DEV: false,
      VITE_API_BASE_URL: 'https://bingo-api.example.run.app',
      VITE_WS_BASE_URL: 'wss://ws.bingo-api.example.run.app/',
    },
    { protocol: 'https:', host: 'bingo2-8740c.web.app' },
  ),
  'wss://ws.bingo-api.example.run.app/ws',
);

const appTsxSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
assert.doesNotMatch(appTsxSource, /localhost|127\.0\.0\.1/, 'src/App.tsx must not hardcode localhost');

const viteConfigSource = fs.readFileSync(path.resolve(process.cwd(), 'vite.config.ts'), 'utf8');
assert.match(viteConfigSource, /'\/api':\s*\{/);
assert.match(viteConfigSource, /'\/ws':\s*\{[\s\S]*ws:\s*true/);

const envExampleSource = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf8');
assert.doesNotMatch(envExampleSource, /^GEMINI_API_KEY=/m);
assert.doesNotMatch(envExampleSource, /^ALLOWED_ORIGINS=/m);
assert.doesNotMatch(envExampleSource, /^VITE_API_BASE_URL=/m);
assert.doesNotMatch(envExampleSource, /^VITE_WS_BASE_URL=/m);

// 2. Unit tests for CORS & WebSocket origin policy (no wildcard)
assert.equal(normalizeOrigin('*'), null);
assert.equal(normalizeOrigin('https://user:pass@bingo2-8740c.web.app'), null);
const allowedSet = parseAllowedOrigins([
  '*, https://bingo2-8740c.web.app/ , https://bingo2-8740c.firebaseapp.com',
  undefined,
]);
assert.equal(allowedSet.size, 2);
assert.equal(allowedSet.has('https://bingo2-8740c.web.app'), true);
assert.equal(allowedSet.has('https://bingo2-8740c.firebaseapp.com'), true);

const previewAllowed = buildAllowedOrigins({
  appUrlEnv: 'https://ais-dev-demo123.asia-southeast1.run.app',
  isProd: false,
});
assert.equal(previewAllowed.has('https://ais-dev-demo123.asia-southeast1.run.app'), true);
assert.equal(previewAllowed.has('https://ais-pre-demo123.asia-southeast1.run.app'), true);
assert.equal(previewAllowed.has('https://evil.example.com'), false);

const prodAllowed = buildAllowedOrigins({
  appUrlEnv: 'https://ais-dev-demo123.asia-southeast1.run.app',
  isProd: true,
});
assert.equal(prodAllowed.has('http://localhost:3000'), false);
assert.equal(prodAllowed.has('https://ais-pre-demo123.asia-southeast1.run.app'), false);

const cloudRunReqOrigin = resolveRequestOrigin({
  'x-forwarded-proto': 'https',
  'x-forwarded-host': 'bingo-srv-xyz.a.run.app',
  host: 'localhost:8080',
});
assert.equal(cloudRunReqOrigin, 'https://bingo-srv-xyz.a.run.app');

assert.deepEqual(
  checkOriginAccess('https://bingo-srv-xyz.a.run.app', {
    allowedOrigins: new Set(),
    requestOrigin: cloudRunReqOrigin,
    requireOriginHeader: true,
  }),
  { allowed: true, normalizedOrigin: 'https://bingo-srv-xyz.a.run.app' },
);
assert.deepEqual(
  checkOriginAccess('https://bingo2-8740c.web.app', {
    allowedOrigins: allowedSet,
    requestOrigin: cloudRunReqOrigin,
    requireOriginHeader: true,
  }),
  { allowed: true, normalizedOrigin: 'https://bingo2-8740c.web.app' },
);
assert.deepEqual(
  checkOriginAccess('https://evil.example.com', {
    allowedOrigins: allowedSet,
    requestOrigin: cloudRunReqOrigin,
    requireOriginHeader: true,
  }),
  { allowed: false, normalizedOrigin: null },
);
assert.deepEqual(
  checkOriginAccess(undefined, {
    allowedOrigins: allowedSet,
    requestOrigin: cloudRunReqOrigin,
    requireOriginHeader: true,
  }),
  { allowed: false, normalizedOrigin: null },
);

console.log('PASS: backendUrl & originPolicy unit checks passed.');

// 3. Production server smoke test (NODE_ENV=production node server.ts serving dist/)
async function getFreePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to get free port')));
        return;
      }
      const port = addr.port;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHealth(port: number): Promise<void> {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (res.ok) return;
    } catch {
      // Wait for server startup
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Production server did not become healthy in time');
}

const distIndexPath = path.resolve(process.cwd(), 'dist/index.html');
assert.equal(
  fs.existsSync(distIndexPath),
  true,
  'dist/index.html must exist before running production server smoke test (run npm run build)',
);

const port = await getFreePort();
const child = spawn('node', ['server.ts'], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(port),
    ALLOWED_ORIGINS: 'https://bingo2-8740c.web.app',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let serverLogs = '';
child.stdout.on('data', (chunk) => {
  serverLogs += String(chunk);
});
child.stderr.on('data', (chunk) => {
  serverLogs += String(chunk);
});

try {
  await waitForHealth(port);
  assert.match(serverLogs, new RegExp(`http://0\\.0\\.0\\.0:${port}`));

  // Static dist/ serving check
  const htmlRes = await fetch(`http://127.0.0.1:${port}/`);
  assert.equal(htmlRes.status, 200);
  const htmlText = await htmlRes.text();
  assert.match(htmlText, /<div id="root"><\/div>/);

  // Allowed CORS origin check
  const allowedApiRes = await fetch(`http://127.0.0.1:${port}/api/health`, {
    headers: { Origin: 'https://bingo2-8740c.web.app' },
  });
  assert.equal(allowedApiRes.status, 200);
  assert.equal(
    allowedApiRes.headers.get('access-control-allow-origin'),
    'https://bingo2-8740c.web.app',
  );

  // Disallowed CORS origin check
  const blockedApiRes = await fetch(`http://127.0.0.1:${port}/api/health`, {
    headers: { Origin: 'https://evil.example.com' },
  });
  assert.equal(blockedApiRes.status, 403);
  assert.equal(blockedApiRes.headers.get('access-control-allow-origin'), null);

  // Allowed WebSocket origin check
  await new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
      headers: { Origin: 'https://bingo2-8740c.web.app' },
    });
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error('Allowed WS timed out'));
    }, 3000);
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'ping' }));
    });
    ws.on('message', (data) => {
      const parsed = JSON.parse(String(data)) as { type?: string };
      if (parsed.type === 'pong') {
        clearTimeout(timer);
        ws.close();
        resolve();
      }
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  // Disallowed WebSocket origin check
  await new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    ws.on('open', () => {
      ws.terminate();
      reject(new Error('Disallowed WS origin should not connect'));
    });
    ws.on('unexpected-response', (_req, res) => {
      assert.equal(res.statusCode, 403);
      resolve();
    });
    ws.on('error', () => resolve());
  });

  // Missing Origin on WebSocket in production must also be rejected
  await new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.on('open', () => {
      ws.terminate();
      reject(new Error('Missing Origin WS in production should not connect'));
    });
    ws.on('unexpected-response', (_req, res) => {
      assert.equal(res.statusCode, 403);
      resolve();
    });
    ws.on('error', () => resolve());
  });

  console.log('PASS: Production server (dist/, 0.0.0.0:PORT, CORS, and WebSocket origin) smoke tests passed.');
} finally {
  child.kill('SIGTERM');
  await new Promise<void>((resolve) => {
    const forceTimer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve();
    }, 2000);
    child.once('exit', () => {
      clearTimeout(forceTimer);
      resolve();
    });
  });
}
