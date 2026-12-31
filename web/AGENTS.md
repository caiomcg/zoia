# web/AGENTS.md

Zoia in the browser (ADR 0061): the desktop app's renderer, hosted at `/app/` and installable as a
PWA. Root [AGENTS.md](../AGENTS.md) holds the invariants; [ADR 0062](../docs/adr/0062-web-client-integrity.md)
holds how the served code is kept what we built.

## Shape

- **Nothing is copied from `desktop/`.** `vite.config.ts` aliases `@desktop` to `desktop/src` and sets
  `resolve.dedupe` so `react` resolves once. Do not move files out of `desktop/src`: it breaks that
  resolution and changes `electron.vite.config.ts`, which makes a full desktop release.
- `src/bridge/` implements `window.zoia` (the `ZoiaBridge` type) over `fetch` and the browser. Sign-in
  is cookie-only; the web never holds a device credential. Namespaces the browser cannot serve are in
  `unavailable.ts` and reject by name.
- `src/responsive/` is web-only layout: phone (<600) = pane plus a right drawer for the list and a
  floating voice pill; tablet (600-959) = list on the right; >=960 untouched.
- Vite plugins in `vite.config.ts` patch the desktop source at bundle time (`chatMediaOverWeb`) or
  copy assets (`mediapipeWasm`). They throw when the shape they expect changes: fix the plugin, do
  not silence it.

## What the build and the server guarantee (ADR 0062)

- `build/integrity.ts` runs last in `vite build` (`sealed()` in `vite.config.ts`): SRI into
  `index.html`. The Dockerfile builds it in its own stage and the server serves it from
  `server/web` (`WEB_DIR`), only the files that were in that folder when it started.
- **`index.html` must stay identical on every server** and a build must be reproducible: nothing
  per deployment, no timestamp, no inline script. `test/integrity.test.ts` pins it.
- A new capability (worker, font, image host, WebAssembly) is a change to the policy in
  `server/src/web-client.js` with a reason, not a loosened header.
- No service worker with a `fetch` handler, no source maps (ADR 0062).

## Rules

- **The web runs only what a browser can run** (ADR 0061). No emulating desktop branches; the broadcast
  asks its capture profile (`desktop/src/renderer/livekit/capture-profile.ts`), never the platform
  name. `app.platform` is a stopgap that only affects labels (Cmd or Ctrl).
- Phones watch only: `getDisplayMedia` is missing on iOS and Android browsers, so the share button is
  hidden by `data-display-capture='no'`.
- A new UI string goes in `desktop/src/shared/i18n/en.ts` and every other language file.
- Never log a secret or an email (root invariant 2).

## Commands

```bash
cd web && npm ci
ZOIA_SERVER_URL=https://zoia.nullptrlabs.com npx vite   # http://127.0.0.1:5175/app/, /api proxied
npm run build && npm run lint && npm test
```

`ZOIA_DEV_SERVER` overrides the proxy target (default local :3000). Tests are `node:test` over
TypeScript with `--experimental-strip-types`.
