/**
 * The web client's host (ADR 0061, 0062): only the files of the build, with
 * the policy's headers; and the CSP report route.
 */

import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';

import { createApp } from '../src/app.js';
import { testStores } from './people.js';
import { createStage } from '../src/stage.js';
import { blockedSummary, cspReportRoute, documentPath, readReports } from '../src/csp-report.js';
import { contentSecurityPolicy, sfuOrigins } from '../src/web-client.js';

const FILES = {
  'index.html': '<!doctype html><script type="module" src="/app/assets/index-A.js"></script>',
  'assets/index-A.js': 'console.log("zoia")',
  'logo.png': 'not really a png',
};

let dir;
let logLines;

async function build({ files = FILES, web = true } = {}) {
  dir = await mkdtemp(join(tmpdir(), 'zoia-web-'));
  await mkdir(join(dir, 'assets'));
  for (const [path, text] of Object.entries(files)) await writeFile(join(dir, path), text);
  // Outside the folder, so it is the thing a traversal would reach for.
  await writeFile(join(dir, '..', 'zoia-web-secret.txt'), 'not for the web');

  logLines = [];
  const capture = (line) => logLines.push(String(line));
  const logger = { info: capture, warn: capture, error: capture, log: capture };
  const rooms = { listParticipants: async () => [], updateParticipant: async () => {} };
  const app = createApp({
    config: {
      port: 0,
      publicHost: 'zoia.example',
      roomName: 'zoia',
      trustProxy: 1,
      sessionSecret: 'x'.repeat(32),
      livekit: {
        apiKey: 'k',
        apiSecret: 's'.repeat(32),
        wsUrl: 'wss://sfu.example.com',
        apiUrl: 'http://s',
      },
      web: web ? { dir } : undefined,
      rateLimit: { windowMs: 60_000, limit: 1000 },
    },
    ...(({ accounts, devices }) => ({ accountStore: accounts, deviceStore: devices }))(
      testStores(':memory:'),
    ),
    tokenIssuer: { issue: async () => ({ token: 't', wsUrl: 'wss://s' }) },
    stage: createStage({ rooms, roomName: 'zoia', logger }),
    logger,
  });
  return app;
}

afterEach(async () => {
  await rm(join(tmpdir(), 'zoia-web-secret.txt'), { force: true });
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = null;
});

describe('serving /app/', () => {
  test('the page and its files come with the policy of ADR 0062', async () => {
    const app = await build();
    const res = await request(app).get('/app/').expect(200);
    assert.equal(res.text, FILES['index.html']);
    assert.match(res.headers['content-type'], /text\/html/);
    const csp = res.headers['content-security-policy'];
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /script-src 'self' 'wasm-unsafe-eval'/);
    assert.match(csp, /connect-src 'self' wss:\/\/sfu\.example\.com https:\/\/sfu\.example\.com/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /report-uri \/api\/csp-report/);
    assert.doesNotMatch(csp, /(?<!wasm-)unsafe-eval|script-src[^;]*unsafe-inline/);
    assert.match(
      res.headers['content-security-policy-report-only'],
      /require-trusted-types-for 'script'/,
    );
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['referrer-policy'], 'same-origin');
    assert.equal(res.headers['cross-origin-opener-policy'], 'same-origin');
    assert.match(res.headers['permissions-policy'], /display-capture=\(self\)/);
    assert.match(res.headers['permissions-policy'], /geolocation=\(\)/);
    assert.equal(res.headers['cache-control'], 'no-cache');
  });

  test('hashed assets are immutable and everything else revalidates', async () => {
    const app = await build();
    const asset = await request(app).get('/app/assets/index-A.js').expect(200);
    assert.equal(asset.headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.match(asset.headers['content-type'], /javascript/);
    assert.equal(asset.headers['x-content-type-options'], 'nosniff');
    const logo = await request(app).get('/app/logo.png').expect(200);
    assert.equal(logo.headers['cache-control'], 'no-cache');
  });

  test('a file that is not in the build is not served, and nothing traverses', async () => {
    const app = await build();
    await request(app).get('/app/%2e%2e/zoia-web-secret.txt').expect(404);
    await request(app).get('/app/..%2fzoia-web-secret.txt').expect(404);
    await request(app).get('/app/assets/').expect(404);
    const miss = await request(app).get('/app/nope').expect(404);
    assert.equal(miss.headers['content-security-policy'] !== undefined, true);
  });

  test('/app redirects to /app/, and only GET and HEAD are answered', async () => {
    const app = await build();
    await request(app).get('/app').expect(308).expect('Location', '/app/');
    await request(app).head('/app/').expect(200);
    await request(app).post('/app/').expect(405);
  });

  test('without a build there is no /app/, and the rest still answers', async () => {
    const app = await build({ web: false });
    await request(app).get('/app/').expect(404);
    await request(app).get('/healthz').expect(200);
  });

  test('the policy names the SFU and nothing else it could reach', () => {
    assert.deepEqual(sfuOrigins('wss://sfu.example.com'), [
      'wss://sfu.example.com',
      'https://sfu.example.com',
    ]);
    assert.deepEqual(sfuOrigins('not a url'), []);
    assert.match(
      contentSecurityPolicy('ws://localhost:7880'),
      /connect-src 'self' ws:\/\/localhost:7880 http:\/\/localhost:7880;/,
    );
  });
});

describe('POST /api/csp-report', () => {
  const legacy = {
    'csp-report': {
      'document-uri': 'https://zoia.example/app/?token=SECRET#frag',
      'effective-directive': 'script-src-elem',
      'blocked-uri': 'https://evil.example/x.js?key=SECRET',
    },
  };

  test('takes both report formats without a session and logs no URL or query', async () => {
    const app = await build();
    await request(app)
      .post('/api/csp-report')
      .set('Content-Type', 'application/csp-report')
      .send(JSON.stringify(legacy))
      .expect(204);
    await request(app)
      .post('/api/csp-report')
      .set('Content-Type', 'application/reports+json')
      .send(
        JSON.stringify([
          {
            type: 'csp-violation',
            body: {
              documentURL: 'https://zoia.example/app/',
              effectiveDirective: 'script-src',
              blockedURL: 'inline',
            },
          },
        ]),
      )
      .expect(204);
    const lines = logLines.filter((l) => l.startsWith('[csp]'));
    assert.deepEqual(lines, [
      '[csp] script-src-elem blocked evil.example on /app/',
      '[csp] script-src blocked inline on /app/',
    ]);
    assert.ok(!logLines.join('\n').includes('SECRET'));
  });

  test('refuses other content types, oversized and malformed bodies, and empty reports', async () => {
    const app = await build();
    await request(app).post('/api/csp-report').send({ a: 1 }).expect(415);
    await request(app)
      .post('/api/csp-report')
      .set('Content-Type', 'application/csp-report')
      .send(JSON.stringify({ 'csp-report': { 'blocked-uri': 'x'.repeat(5000) } }))
      .expect(413);
    await request(app)
      .post('/api/csp-report')
      .set('Content-Type', 'application/csp-report')
      .send('{nope')
      .expect(400);
    await request(app)
      .post('/api/csp-report')
      .set('Content-Type', 'application/csp-report')
      .send('{}')
      .expect(400);
  });

  test('has its own rate limit', async () => {
    const app = await build();
    // The report route's limit is its own and not the sign-in one: 30 a minute.
    let last;
    for (let i = 0; i < 31; i++) {
      last = await request(app)
        .post('/api/csp-report')
        .set('Content-Type', 'application/csp-report')
        .send(JSON.stringify(legacy));
    }
    assert.equal(last.status, 429);
  });

  test('reads only the first few entries of a batch', () => {
    const entry = (n) => ({
      type: 'csp-violation',
      body: {
        effectiveDirective: 'script-src',
        blockedURL: `https://h${n}.example/`,
        documentURL: 'https://zoia.example/app/',
      },
    });
    const reports = readReports(Array.from({ length: 10 }, (_, n) => entry(n)));
    assert.deepEqual(
      reports.map((r) => r.blocked),
      ['h0.example', 'h1.example', 'h2.example'],
    );
  });

  test('past the limit for everyone together, reports are dropped silently', async () => {
    const lines = [];
    const app = express();
    app.use(
      '/r',
      cspReportRoute({ logger: { warn: (l) => lines.push(l) }, limit: 100, globalLimit: 2 }),
    );
    const send = () =>
      request(app)
        .post('/r')
        .set('Content-Type', 'application/csp-report')
        .send(JSON.stringify(legacy));
    for (let i = 0; i < 4; i++) assert.equal((await send()).status, 204);
    assert.equal(lines.length, 2);
  });

  test('what is logged is bounded to a keyword, a scheme or a host', () => {
    assert.equal(blockedSummary('eval'), 'eval');
    assert.equal(blockedSummary('data:text/html,<script>'), 'data:');
    assert.equal(blockedSummary('https://a.example:8443/p?q=1'), 'a.example:8443');
    assert.equal(blockedSummary(undefined), 'unknown');
    assert.equal(blockedSummary('::::'), 'other');
    assert.equal(documentPath('https://zoia.example/app/x?t=1'), '/app/x');
    assert.equal(documentPath('https://zoia.example/api/token?t=1'), '(other)');
    assert.equal(
      readReports({ 'csp-report': { 'violated-directive': 'x'.repeat(200) } })[0].directive,
      'other',
    );
  });
});
