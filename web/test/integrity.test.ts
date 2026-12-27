import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addIntegrity, auditIndex, sealBundle, sri } from '../build/integrity.ts';

const PAGE = `<!doctype html><html><head>
<script type="module" crossorigin src="/app/assets/index-A.js"></script>
<link rel="modulepreload" crossorigin href="/app/assets/chunk-B.js">
<link rel="stylesheet" crossorigin href="/app/assets/index-C.css">
<link rel="icon" href="logo.png" />
</head><body><div id="root"></div></body></html>`;

const fake = (path: string) => `sha384-${path}`;

test('sri is the base64 SHA-384 an integrity attribute takes', () => {
  const want = createHash('sha384').update('hello').digest('base64');
  assert.equal(sri(Buffer.from('hello')), `sha384-${want}`);
});

test('every script, stylesheet and modulepreload gets an integrity; an icon does not', () => {
  const out = addIntegrity(PAGE, '/app/', () => 'sha384-X');
  assert.match(out, /src="\/app\/assets\/index-A.js" integrity="sha384-X"><\/script>/);
  assert.match(out, /href="\/app\/assets\/chunk-B.js" integrity="sha384-X">/);
  assert.match(out, /href="\/app\/assets\/index-C.css" integrity="sha384-X">/);
  assert.doesNotMatch(out, /logo.png" integrity/);
});

test('a reference off /app/ stops the build', () => {
  const html = '<script type="module" src="https://cdn.example/x.js"></script>';
  assert.throws(() => addIntegrity(html, '/app/', fake), /not under \/app\//);
});

test('auditIndex flags a missing integrity, an off-origin script and an inline script', () => {
  assert.deepEqual(
    auditIndex(
      addIntegrity(PAGE, '/app/', () => 'sha384-AAAA'),
      '/app/',
    ),
    [],
  );
  const bad = auditIndex(PAGE, '/app/');
  assert.equal(bad.length, 3);
  assert.ok(bad.every((p) => p.startsWith('no integrity')));
  assert.ok(auditIndex('<script>alert(1)</script>', '/app/')[0]?.startsWith('inline script'));
  assert.ok(
    auditIndex(
      '<script src="https://x.example/a.js" integrity="sha384-AA"></script>',
      '/app/',
    )[0]?.startsWith('off origin'),
  );
});

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'zoia-seal-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), PAGE);
  for (const f of ['assets/index-A.js', 'assets/chunk-B.js', 'assets/index-C.css', 'logo.png']) {
    writeFileSync(join(dir, f), `content of ${f}`);
  }
  return dir;
}

test('sealBundle puts the hash of each file into index.html', () => {
  const dir = fixture();
  sealBundle(dir, '/app/');
  const html = readFileSync(join(dir, 'index.html'), 'utf8');
  assert.deepEqual(auditIndex(html, '/app/'), []);
  assert.match(
    html,
    new RegExp(
      `src="/app/assets/index-A.js" integrity="${sri(Buffer.from('content of assets/index-A.js')).replace(/[+/]/g, '\\$&')}"`,
    ),
  );
});

test('sealing the same files twice gives the same index.html, byte for byte', () => {
  const a = fixture();
  const b = fixture();
  sealBundle(a, '/app/');
  sealBundle(b, '/app/');
  assert.equal(
    readFileSync(join(a, 'index.html'), 'utf8'),
    readFileSync(join(b, 'index.html'), 'utf8'),
  );
});
