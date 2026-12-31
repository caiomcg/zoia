/**
 * The web client, served under /app/ (ADR 0061, 0062).
 *
 * Only the files that were in the build's folder when the server started are
 * served, by exact path: there is no path to traverse, and nothing added to
 * the folder afterwards is reachable. Every response from here carries the
 * headers in ADR 0062, since the policy is what lets the browser refuse code
 * that is not ours.
 */

import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Router } from 'express';

/** Everything this page does not need is denied; what it does need is for itself alone. */
const PERMISSIONS_POLICY = [
  'display-capture=(self)',
  'microphone=(self)',
  'camera=(self)',
  'fullscreen=(self)',
  'autoplay=(self)',
  'clipboard-write=(self)',
  'picture-in-picture=(self)',
  'geolocation=()',
  'payment=()',
  'usb=()',
  'serial=()',
  'bluetooth=()',
  'hid=()',
  'midi=()',
  'accelerometer=()',
  'gyroscope=()',
  'magnetometer=()',
].join(', ');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.wasm': 'application/wasm',
  '.tflite': 'application/octet-stream',
};

/** The origins a page may reach besides its own: the SFU, over its WebSocket and its HTTP side. */
export function sfuOrigins(wsUrl) {
  try {
    const url = new URL(wsUrl);
    const secure = url.protocol === 'wss:' || url.protocol === 'https:';
    return [`${secure ? 'wss' : 'ws'}://${url.host}`, `${secure ? 'https' : 'http'}://${url.host}`];
  } catch {
    return [];
  }
}

/** The Content-Security-Policy of ADR 0062, with the SFU's origins filled in. */
export function contentSecurityPolicy(wsUrl) {
  return [
    `default-src 'none'`,
    `script-src 'self' 'wasm-unsafe-eval'`,
    `style-src 'self'`,
    `style-src-attr 'unsafe-inline'`,
    `img-src 'self' data: blob: https://avatars.githubusercontent.com https://*.klipy.com`,
    `media-src 'self' blob:`,
    `font-src 'self'`,
    `connect-src ${["'self'", ...sfuOrigins(wsUrl)].join(' ')}`,
    `manifest-src 'self'`,
    `worker-src 'self' blob:`,
    `base-uri 'none'`,
    `form-action 'self'`,
    `frame-ancestors 'none'`,
    `object-src 'none'`,
    `report-uri /api/csp-report`,
  ].join('; ');
}

/** The headers every /app/ response carries, keyed as the response sets them. */
export function securityHeaders(wsUrl) {
  return {
    'Content-Security-Policy': contentSecurityPolicy(wsUrl),
    // Trusted Types reports before it blocks (ADR 0062): with no HTML sink in
    // the code, anything that trips it is news.
    'Content-Security-Policy-Report-Only': `require-trusted-types-for 'script'; report-uri /api/csp-report`,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy': PERMISSIONS_POLICY,
  };
}

/** Content-hashed files never change under their name; everything else is revalidated. */
export function cacheControl(path) {
  return path.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
}

/** Every file under `dir`, as the paths a browser asks for (dotfiles left out). */
function listFiles(dir, prefix = '') {
  return readdirSync(join(dir, prefix), { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith('.')) return [];
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    return entry.isDirectory() ? listFiles(dir, path) : [path];
  });
}

/**
 * @param {object} options
 * @param {string} options.dir   the build's output folder
 * @param {string} options.wsUrl the SFU's address, for the policy's connect-src
 * @returns {{ router: import('express').Router } | null} null when there is no web
 *   client in this checkout, which leaves /app/ unmounted rather than broken
 */
export function createWebClient({ dir, wsUrl }) {
  if (!dir || !existsSync(join(dir, 'index.html'))) return null;

  const sizes = new Map(listFiles(dir).map((path) => [path, statSync(join(dir, path)).size]));
  const headers = securityHeaders(wsUrl);

  const router = Router();

  router.use((_req, res, next) => {
    res.set(headers);
    next();
  });

  router.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.set('Allow', 'GET, HEAD');
      return res.status(405).end();
    }
    next();
  });

  router.use((req, res, next) => {
    // req.path is already decoded by Express; a lookup by exact key leaves
    // nothing to traverse, but refuse the shapes that are never ours.
    let path = req.path.replace(/^\/+/, '');
    if (path === '') path = 'index.html';
    if (path.includes('\\') || path.split('/').includes('..')) return next();
    const size = sizes.get(path);
    if (size === undefined) return next();
    res.set({
      'Content-Type': TYPES[path.slice(path.lastIndexOf('.'))] ?? 'application/octet-stream',
      'Content-Length': String(size),
      'Cache-Control': cacheControl(path),
    });
    if (req.method === 'HEAD') return res.end();
    const stream = createReadStream(join(dir, ...path.split('/')));
    stream.on('error', next);
    stream.pipe(res);
  });

  // Anything else under /app/ is not a file we have: a plain 404, not the page.
  router.use((_req, res) => res.status(404).type('text/plain').send('Not found'));

  return { router };
}
