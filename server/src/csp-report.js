/**
 * Where a browser sends Content-Security-Policy violations.
 * It has no session, because a report comes from a page that may already be
 * broken, so it is bounded instead: a 4 kB body, at most a few reports per
 * request, a rate limit per address and one for everyone together, and only the
 * report content types. It logs what tells a real injection from a
 * browser extension (the directive, and the blocked host or `inline`/`eval`)
 * and never a full URL or a query string, which can hold a token.
 */

import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';

/** Entries read from one Reporting API request; a real browser sends a handful at most. */
const MAX_PER_REQUEST = 3;
const REPORT_TYPES = ['application/csp-report', 'application/reports+json'];
const KEYWORDS = new Set([
  'inline',
  'eval',
  'wasm-eval',
  'trusted-types-policy',
  'trusted-types-sink',
]);

/** What of a blocked address is safe to log: a keyword, a scheme, or a host. Never a path or query. */
export function blockedSummary(value) {
  if (typeof value !== 'string' || value === '') return 'unknown';
  if (KEYWORDS.has(value)) return value;
  try {
    const url = new URL(value);
    if (url.host) return /^[a-z0-9.:[\]-]{1,100}$/i.test(url.host) ? url.host : 'other';
    return /^[a-z]{1,20}:$/.test(url.protocol) ? url.protocol : 'other';
  } catch {
    return 'other';
  }
}

/** The document's path, only when it is ours (under /app/), without query or fragment. */
export function documentPath(value) {
  try {
    const { pathname } = new URL(value);
    return pathname.startsWith('/app/') ? pathname.slice(0, 100) : '(other)';
  } catch {
    return '(unknown)';
  }
}

function directive(value) {
  return typeof value === 'string' && /^[a-z-]{1,40}$/.test(value) ? value : 'other';
}

/** Both shapes a browser sends: the legacy `csp-report` object and the Reporting API list. */
export function readReports(body) {
  const out = [];
  const take = (r) => {
    if (!r || typeof r !== 'object') return;
    out.push({
      directive: directive(
        r['effective-directive'] ?? r.effectiveDirective ?? r['violated-directive'],
      ),
      blocked: blockedSummary(r['blocked-uri'] ?? r.blockedURL),
      document: documentPath(r['document-uri'] ?? r.documentURL),
    });
  };
  if (Array.isArray(body)) {
    for (const entry of body.slice(0, MAX_PER_REQUEST))
      if (entry?.type === 'csp-violation') take(entry.body);
  } else if (body && typeof body === 'object') {
    take(body['csp-report']);
  }
  return out;
}

export function cspReportRoute({
  logger = console,
  limit = 30,
  globalLimit = 300,
  windowMs = 60_000,
} = {}) {
  const router = Router();
  // Past this, reports from every address together are dropped without a word:
  // a 204 tells whoever floods nothing, and costs no log line.
  const everyone = rateLimit({
    windowMs,
    limit: globalLimit,
    keyGenerator: () => 'all',
    handler: (_req, res) => res.status(204).end(),
  });
  router.post(
    '/',
    rateLimit({ windowMs, limit, standardHeaders: true, legacyHeaders: false }),
    everyone,
    express.json({ type: REPORT_TYPES, limit: '4kb' }),
    (req, res) => {
      if (!REPORT_TYPES.some((t) => req.is(t))) return res.status(415).end();
      const reports = readReports(req.body);
      if (!reports.length) return res.status(400).end();
      for (const r of reports) {
        logger.warn(`[csp] ${r.directive} blocked ${r.blocked} on ${r.document}`);
      }
      res.status(204).end();
    },
  );
  // A body past the cap or not JSON is a plain refusal, not the app's 500.
  router.use((err, _req, res, next) => {
    if (err?.status === 413) return res.status(413).end();
    if (err?.status === 400 || err?.type === 'entity.parse.failed') return res.status(400).end();
    next(err);
  });
  return router;
}
