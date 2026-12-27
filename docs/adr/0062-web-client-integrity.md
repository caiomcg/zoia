# 62. Keeping the web client's code what we built

- **Status:** accepted
- **Date:** 2026-12-06
- **Extends** [ADR 0061](0061-web-client.md)

## Context

A web client is the first place in Zoia where code is downloaded and run on every visit, in the
origin that holds a session cookie. The desktop app does not have this problem: its code is
signed into an installer, and its renderer never leaves the machine. Here, a script that is
injected, swapped or edited acts as the signed-in person, on every API route they may use.

Two things would let that happen:

1. **Injection:** attacker-controlled text or a URL becomes script in the page (a chat message,
   a name, a link, an image address).
2. **Tampering:** the files we serve are not the files we built (a half-finished deploy, a
   poisoned cache, a dependency that changed between builds).

The controls below are sized for a private app with approved accounts and no payment data:
a strict policy that makes the browser refuse code that is not ours, and a hash on every
script so a swapped file fails loudly. There is deliberately **no machinery to detect an
attacker who can already write to the server**: that person also holds the database, and
telling them apart from a good deploy would cost more to keep running than the app is worth.

What the codebase already has, and the controls below build on:

- The renderer has **no HTML sink** at all: no `innerHTML`, `dangerouslySetInnerHTML`, `eval` or
  `new Function`. Message text is React text; Markdown is parsed to a tree, never HTML, and a link
  is kept only when it is `http(s)`.
- A GIF is displayed only when its address is `https://*.klipy.com/…` (`chat/gif.ts`).
- Chat media and avatars are typed from their **bytes**, never from the client, and served with
  `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'`. Neither SVG
  nor HTML is accepted.
- Caddy sets HSTS, `nosniff`, `X-Frame-Options: DENY` and `Referrer-Policy`. Nothing sets a CSP.

## Decision

### 1. No script but ours, and a policy that says so

`/app/` is served by the server itself (not only by Caddy, so the tests, the homolog and a local
run all see the same headers) with:

| Header | Value |
|---|---|
| `Content-Security-Policy` | `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data: blob: https://avatars.githubusercontent.com https://*.klipy.com; media-src 'self' blob:; font-src 'self'; connect-src 'self' <sfu origin>; manifest-src 'self'; worker-src 'self' blob:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; report-uri /api/csp-report` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `same-origin` |
| `Cross-Origin-Opener-Policy` | `same-origin` |
| `Permissions-Policy` | `display-capture=(self), microphone=(self), camera=(self)`, everything else denied |
| `Cache-Control` | `no-cache` for `index.html`; `immutable` for content-hashed files |

- **No inline script and no `eval`**, so there is no nonce to leak and nothing to allow. The one
  exception is `'wasm-unsafe-eval'`, which MediaPipe's background effects need (the desktop's CSP
  has it too).
- **`connect-src` names the SFU's origin** from the server's configuration. The desktop's
  `https: wss:` is not reused: a browser client that can talk to any host can send what it reads to
  any host.
- Inline styles are allowed only as `style=""` attributes (`style-src-attr`), which React sets for
  positioning. A `<style>` element or a stylesheet from elsewhere is not.
- `img-src` keeps the two hosts the desktop already allows (avatars from GitHub, GIFs from KLIPY),
  which also bounds what a chat message can make a browser fetch.
- **Trusted Types** (`require-trusted-types-for 'script'`) ships in `Report-Only` first. With no
  HTML sink in the code, anything that trips it is news. It is enforced only once the reports are
  quiet; today the one known report is MediaPipe's loader setting a script address, which would
  need a policy before enforcing. Browsers without Trusted Types lose only this layer.
- **No service worker that caches, and no source maps.** A service worker outlives the page that
  installed it, and one with a `fetch` handler can serve an old `index.html` to a person while the
  server serves the new one. The first delivery ships no service worker at all. Web Push will need
  one, and it is allowed only as a worker that handles `push` and `notificationclick` and nothing
  else: no `fetch` handler, no Cache API, a stable URL under `/app/` served with `no-cache` and
  registered with `updateViaCache: 'none'`, and a click that opens only a path under `/app/`, never
  a URL taken from the payload. That belongs to the ADR that adds Web Push; it is recorded here so
  this decision does not have to be reversed to allow it.
- **No third-party script, font or stylesheet, ever.** The old viewer loaded `livekit-client` from a
  CDN (ADR 0014); this one bundles it.

### 2. A hash on every script

- **Subresource Integrity** is written into `index.html` by the build for every `<script>`,
  `<link rel="stylesheet">` and `modulepreload`, and the build fails if any one lacks it, is
  inline, or points off origin. A swapped chunk, a half-finished deploy or a poisoned cache then
  fails loudly in the browser instead of running.
- **`index.html` is identical on every server and the build is reproducible**, so the same source
  gives the same hashes. The build bakes nothing about a deployment into it: no server address (the
  page is on the API's own origin, so it needs none), no SFU origin (that is in the CSP header and
  in the token response), no timestamp. A per-deployment value goes in a header or a JSON response,
  never in the HTML. A test pins this.
- **Only files that were in the build folder when the server started are served**, by exact path:
  there is no path to traverse, and nothing added later is reachable.

SRI covers what `index.html` names. It does not cover what a script fetches at run time (the
WebAssembly runtime, the images), and it protects nothing against someone who can rewrite
`index.html` itself. That is accepted; see the Context.

### 3. Nothing untrusted becomes markup

- The shared renderer is linted against HTML sinks: `dangerouslySetInnerHTML`, `innerHTML`,
  `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function` and string timers.
  The desktop app is held to the same rule, since it is the same code.
- A URL that comes from a person or the server (a link, a GIF, an avatar) goes through one allowlist
  function before it reaches `href` or `src`: `https:` only (`http:` only for a local server), and
  for images only the hosts `img-src` names. `safeHref` and `GIF_URL` already do this; the rule is
  that a new one uses them rather than writing its own.
- External links open with `rel="noopener noreferrer"`.
- User files stay as they are: typed from their bytes, `nosniff`, `default-src 'none'`. A test pins
  that SVG and HTML are refused, because a file served from the same origin as the app is only safe
  while that holds.

### 4. What is built, and from what

- The web client adds **no runtime dependency** that the renderer does not already have.
- Its build uses `npm ci --ignore-scripts`, in a clean image, from the lockfile. Dependabot covers
  `web/` as it covers `desktop/`, and CI runs `npm audit --omit=dev --audit-level=high` on it.
- **CSP reports** go to `POST /api/csp-report`: no session (a browser sends a report from a page that
  may already be broken), a 4 kB body cap, its own rate limit, the report content types only. It
  logs the violated directive, the blocked host and the document path, **never a full URL or a
  query string**, which can hold a token (invariant 2). This is a new public route.

## Consequences

- **The browser refuses to run code that is not ours.** An injected `<script>`, an inline handler or
  a script from another host is blocked by the policy before it is a question of whether our own
  rendering is correct, which is the point of a second layer.
- **A malicious dependency in the bundle defeats this**, since the hashes are of what was built, not
  of what was intended. `--ignore-scripts`, the lockfile, the audit and few dependencies narrow it;
  none removes it.
- **Nobody is told if the files on the server are changed by someone with access to it.** Taken as
  a risk, not a gap to close later by default. If Zoia grows past a private circle, the pieces to
  add are a hash of `index.html` published with each release and a check that fetches `/app/` from
  outside and compares it; the build is already reproducible for that.
- **`index.html` cannot be templated.** Nothing per deployment can be written into it, which rules
  out the convenient way to hand the page a server address or a feature flag, and is accepted.
- **Strict CSP costs time.** Every new capability (a worker, a font, an image host, a WebAssembly
  module) is a header change with a reason, not a code change alone. An integration that needs an
  inline script or a new origin is rejected here rather than allowed by loosening the policy.
- **A new public route, `/api/csp-report`.** It is bounded by its cap and limit and logs no URL.
- **`SameSite=Lax` stays, and the cookie keeps its name.** Renaming it to `__Host-zoia_sid` would
  also forbid a `Domain` attribute and would sign the desktop app out once; that is left for a
  later change rather than bundled here.
- **Reports can be noisy.** Browser extensions inject script and trip the policy on the person's own
  machine. The log keeps what is needed to tell the two apart (the blocked host, and whether it is
  `inline` or `eval`), and the thing to watch is a change in volume, not one report.
