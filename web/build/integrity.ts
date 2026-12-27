import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * What ADR 0062 asks of the build: a Subresource Integrity hash on every
 * script, stylesheet and modulepreload that index.html names, so the browser
 * refuses one that is not the file the build wrote. Pure functions plus one
 * entry point (`sealBundle`), so the tests exercise them without a build.
 */

/** `sha384-<base64>`: the form an `integrity` attribute takes. */
export function sri(bytes: Uint8Array): string {
  return `sha384-${createHash('sha384').update(bytes).digest('base64')}`;
}

const TAG = /<(script|link)\b([^>]*)>/g;

/** The address a tag loads, if it is one SRI covers: a script, a stylesheet or a modulepreload. */
function refOf(name: string, attrs: string): string | null {
  const rel = /\brel="([^"]*)"/.exec(attrs)?.[1];
  if (name === 'script') return /\bsrc="([^"]*)"/.exec(attrs)?.[1] ?? null;
  if (rel === 'stylesheet' || rel === 'modulepreload') {
    return /\bhref="([^"]*)"/.exec(attrs)?.[1] ?? null;
  }
  return null;
}

/**
 * Writes `integrity` into every `<script src>`, `<link rel="stylesheet">` and
 * `<link rel="modulepreload">`. `hashOf` takes the path as it appears under
 * /app/ and throws on a file that does not exist, so a dangling reference
 * fails the build rather than shipping.
 */
export function addIntegrity(html: string, base: string, hashOf: (path: string) => string): string {
  return html.replace(TAG, (tag: string, name: string, attrs: string) => {
    const url = refOf(name, attrs);
    if (url === null || /\bintegrity=/.test(attrs)) return tag;
    if (!url.startsWith(base)) {
      throw new Error(`index.html references ${url}, which is not under ${base}`);
    }
    const hash = hashOf(url.slice(base.length));
    return tag.replace(/\s*\/?>$/, (end) => ` integrity="${hash}"${end}`);
  });
}

/** Problems in an index.html: a script, stylesheet or modulepreload with no integrity, or off origin. */
export function auditIndex(html: string, base: string): string[] {
  const problems: string[] = [];
  for (const m of html.matchAll(TAG)) {
    const [tag = '', name = '', attrs = ''] = m;
    const url = refOf(name, attrs);
    if (name === 'script' && url === null) problems.push(`inline script: ${tag}`);
    if (url === null) continue;
    if (!url.startsWith(base)) problems.push(`off origin or not under ${base}: ${url}`);
    if (!/\bintegrity="sha384-[A-Za-z0-9+/]+=*"/.test(attrs)) problems.push(`no integrity: ${url}`);
  }
  return problems;
}

/** Seals a finished `dist/`: SRI into index.html, and a refusal if anything is left unsealed. */
export function sealBundle(dir: string, base: string): void {
  const index = join(dir, 'index.html');
  const html = readFileSync(index, 'utf8');
  const sealed = addIntegrity(html, base, (path) => sri(readFileSync(join(dir, path))));
  writeFileSync(index, sealed);
  const problems = auditIndex(sealed, base);
  if (problems.length) throw new Error(`index.html is not sealed:\n${problems.join('\n')}`);
}
