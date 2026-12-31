# 61. A web client, built from the desktop app's renderer

- **Status:** accepted
- **Date:** 2026-12-06
- **Supersedes** [ADR 0021](0021-retire-the-browser-viewer.md)
- **Follows** [ADR 0008](0008-retire-the-browser-client.md) and
  [ADR 0014](0014-browser-viewer.md), which tried this twice

## Context

ADR 0021 retired the browser viewer for three reasons, and each one has to be answered before
a browser client comes back:

1. **An invisible audience.** Who is watching a broadcast depends on each viewer announcing it.
   That announcement is not a desktop feature: `watching.ts` writes the `zoia.watching`
   participant attribute through `livekit-client`, from the renderer, and the broadcaster reads
   everyone's attributes. Any client that runs the same code is counted.
2. **A second client that falls behind.** ADR 0008 spelled out how it happens: every change
   landed in the desktop app and left the browser's separate copy further behind. The old
   viewer was a second implementation of the player, the room list and the LiveKit wiring.
   That is the mistake not to repeat.
3. **Attack surface.** A client nobody maintains is a liability on a public repository.

What has changed since is that the desktop renderer is already a plain React app that "never
sees a secret" (desktop/AGENTS.md). It reaches everything else through one typed bridge,
`window.zoia.*`, and `src/renderer/demo.ts` already runs it in an ordinary browser against a
fake bridge. The server does not need to change much either: `POST /api/login` already sets
the signed `httpOnly` session cookie (`device:<id>`, re-validated against the database on every
request) and the API is served from the same host the page would be.

The people who cannot use Zoia today are the ones without Windows or macOS, anyone who wants to
watch once without installing anything, and the people who want it on a phone or a tablet, an
iPhone and an iPad among them.

## Decision

### One renderer, two hosts

There is **one** UI source. The desktop app and a new web client are two hosts for it, not two
implementations of it.

- The renderer talks to its host only through `ZoiaBridge` (today `desktop/src/preload/index.d.ts`).
  The Electron host is the preload bridge exactly as it is. The web host is a second
  implementation of the same interface, written over `fetch`, cookies and `EventSource`.
- The web host answers the desktop-only parts of the bridge (global shortcuts, a tray, self-update,
  native video, the GPU encoder, choosing a window) as a machine without them would, and the UI
  already hides what such a machine cannot do. Where the renderer must tell the hosts apart it
  asks the bridge, not `process.platform` or the user agent: `app.browserCapture` (optional, true
  only on the web) says capture is the browser's own `getDisplayMedia`. The broadcast path
  does not branch on either: `renderer/livekit/capture-profile.ts` picks one **capture profile**
  (`windows`, `mac` or `browser`) from the host and answers every question that differs (GPU
  encoder, simulcast, the audio asked of `getDisplayMedia`, the warning when there is none). The
  desktop's two profiles are pinned by tests, so the browser's cannot change them. A fuller
  `capabilities` object stays the direction for the rest.
- The renderer never imports from a host (`desktop/src/main`, `web/`). Both hosts build in CI,
  so a change that breaks either one fails before it merges.
- **Nothing moves out of `desktop/`.** `web/` imports `desktop/src` through a Vite alias
  (`@desktop`) with `resolve.dedupe` for `react`. Moving the files would break that resolution and
  change `electron.vite.config.ts`, which would make every web change a full desktop release.
  Web-only needs are met by the web host and by Vite plugins that patch the desktop source at
  bundle time and fail the build when the shape they expect changes. A change to `desktop/src`
  that the web needs must leave the desktop's behaviour identical (as `app.browserCapture` does:
  absent there).

### What the web client does

Watch, chat and broadcast, and whatever else the shared renderer already shows that a browser
can carry (voice, direct messages, scheduled events, birthdays, the soundboard).

- **Broadcasting** claims a slot with `POST /api/stage/claim` like any other client, and
  publishes through `livekit-client` with the grant `stage.js` gives that participant, using
  `getDisplayMedia`. Join tokens still never carry `canPublish: true` (invariant 1); nothing
  here grants a browser more than a desktop app gets.
- **Phones and tablets watch only.** `getDisplayMedia` does not exist in iOS, iPadOS or Android
  browsers, and nothing a page can do replaces it; sharing from those devices would take native
  apps (ReplayKit, MediaProjection), which are out of scope. Where it is missing the share button
  is hidden (`data-display-capture='no'`); the camera stays.
- **What it cannot do** is accepted, not worked around: no per-application audio (the browser
  offers a tab's or the system's audio, on Chromium, and not everywhere), no GPU encoding or
  `-gpu` ingress, no global shortcuts, no tray, no self-update, no native video. These are the
  capabilities above, off.
- **The web client runs only what a browser can run.** The renderer does not choose a code path
  by the platform's name. Where the desktop's broadcast path assumes ScreenCaptureKit on a Mac or
  a Windows window with a process id, the web host gets a path of its own, built on what a browser
  offers (`getDisplayMedia`, and its audio where the browser gives any: the picker's "share audio",
  with a warning when the person did not tick it). Branches that need
  something a browser lacks are not run, emulated or imitated: they stay off, as capabilities.
  The web's `app.platform` is `darwin` on Apple devices and `linux` elsewhere, only so shortcut
  labels read Cmd or Ctrl; it is not to be relied on for anything else.
- **Who is watching** works unchanged, because the web host runs the same `watching.ts`.
  The browser audience is visible to the broadcaster, which is what ADR 0021 needed.
- **Android** stays on hold (ADR 0021's note in the root `AGENTS.md`). A phone's browser is a
  web client, not the Android app.

### Any screen size

The web client is responsive to the size of the screen it is on, whatever the device: a phone, a
tablet, a laptop, a monitor, or a desktop browser window dragged narrow. The layout answers to
the width of the viewport and the input affordances to what the pointer can do, never to the
user agent or the platform. iOS and iPadOS are why the client is a PWA (below), not what the
layout is built for.

- **Three layouts, by width.** Compact (under 600 CSS pixels): one pane (a channel, a chat, a
  broadcast) is always shown, and the channel and chat list is a drawer from the right over it.
  A floating voice pill carries the voice controls (mute, deafen, camera, leave), can be moved,
  and folds into a bubble. Medium (600 to 959): the list on the right, as on the desktop, folded
  or opened from the topbar. Full (960 and up): the desktop's layout, untouched.
  Every layout works in portrait and in landscape.
- **The desktop app does not change, and that is guaranteed by how the CSS is gated.** Its window
  cannot be narrower than 960 (`minWidth` in `src/main/index.ts`), so a rule gated on a narrower
  width never matches in it. Rules for touch apply under `(hover: none) and (pointer: coarse)`,
  which a mouse-first machine, a touch laptop included, does not match. A check fails the build on
  a new `@media` that is gated by neither.
- **Nothing should depend on hover or on a mouse.** The aim is that the places that open a context
  menu also open from a long press, since touch browsers do not all raise `contextmenu` for one,
  that what only a hover reveals is reachable by a tap, and that touch targets are at least 44 px.
  Not finished: long press is not done and the 44 px targets are partial.
- **The page respects the screen it is on:** the safe areas of a notch or rounded corners
  (`viewport-fit=cover`, `env(safe-area-inset-*)`), the dynamic viewport (`dvh`, not `100vh`, which
  on mobile browsers includes their bars) and the on-screen keyboard, so a composer is never
  covered. Text can be enlarged to 200% without losing a control.
- **What a device does not have is off, not faked.** Pop-out windows and choosing an audio output
  (`setSinkId`, absent from Safari) are capabilities that are off where unsupported. Audio
  contexts are resumed from a tap, as mobile browsers require, and every `<video>` plays inline.
- It is built one surface at a time (sign-in, then the channel list, a chat, watching, the
  broadcast and settings), each checked at the three widths, in a narrowed desktop browser and on
  a phone and a tablet, before the next.

### An installable app

The web client is a Progressive Web App, so people can keep it and open it like an app on any
device, and because on iOS and iPadOS that is the only way a web app gets there.

- It ships a web app manifest (`manifest.webmanifest` under `/app/`), `display: standalone`,
  `scope` and `start_url` of `/app/`, and the icons the platforms ask for. All are relative, so
  `index.html` stays identical on every server (ADR 0062).
- **There is no service worker.** Installing needs the manifest, not a worker, and a worker that
  caches would serve an old page to people while the server serves the new one (ADR 0062).
  Nothing here works offline, and nothing needs to: Zoia is a live connection.
- **Notifications reach a person only while the app is open**, through the page's own
  Notification API. Notifying with the app closed is Web Push, which needs a service worker, a
  push store and keys on the server, and its own decision. It is **not in this change** and gets
  its own ADR. Nothing in this one blocks it: the worker it would add is a small, push-only one
  that ADR 0062 already leaves room for.
- Apple allows Web Push only to apps added to the Home Screen, on iOS and iPadOS 16.4 and later,
  and only when the person asks for it with a tap. That is why installability comes first: it is
  the precondition for the notifications people will expect on those devices.

### Signing in

The web client signs in with the account, not a device credential kept by the page.

- `POST /api/login` sets the session cookie and also returns `deviceCredential`, which the
  desktop app keeps in the OS keychain. A page has no keychain: a credential held in JavaScript
  (or `localStorage`) is a long-lived secret one injected script can read, where the cookie is
  `httpOnly` and cannot be. The login therefore takes an optional `credential: false`, and
  answers without the credential. The web client always sends it. The desktop app does not, and
  its behaviour does not change.
- The session is the cookie alone, with the rules the server already enforces: signed, `httpOnly`,
  `sameSite: 'lax'`, `secure`, and the device and its account re-read on every request
  (invariant 3). Signing a browser out, or disabling the account, takes effect on its next call.
- A browser sign-in is a device like any other: it takes a seat in the account's device cap (ADR
  0031) and is listed under Settings › Devices, where it can be revoked.
- Nothing logs an email or a password for the web host either (invariant 2).

### Where it is served

The web client is built into the server's image and served by the server under `/app/`, on the
same two hostnames as the API (ADR 0035). **No hostname is added.** Because it is the same origin
as the API there is no CORS, and the cookie never leaves the site.

- `/` stays the static landing page, with a link to `/app/`. `server/test/landing.test.js` still
  forbids a script on `/`; the web client's scripts live under `/app/` and nowhere else.
- `/app/` is served with a strict Content-Security-Policy: scripts from the page's own origin
  only. Unlike ADR 0014's viewer, nothing is loaded from a CDN; `livekit-client` is bundled.
  How the files are kept what we built, and what the policy and the other headers are, is
  [ADR 0062](0062-web-client-integrity.md).
- The web client adds **no server routes of its own** and uses the API that already exists, so
  every route keeps its own check (invariants 3, 4, 7 and 10). The server changes are the optional
  `credential: false` above and, from ADR 0062, a CSP report endpoint.

## Consequences

- **Zoia reaches Linux, ChromeOS and phones, and anyone can watch without installing.** This is
  the point of the change, and the half of ADR 0021's cost that was avoidable.
- **There are now two implementations of the bridge.** The desktop one lives in `src/main`
  (`api.ts`, `pairing.ts`, `chat-sse.ts`, `chat-stream.ts`; `net.fetch` and `safeStorage`) and the
  web one is new. They implement one contract in two places. That is the same shape of cost ADR
  0008 named, moved from the whole UI down to the network layer, where it is smaller and a typed
  interface can hold it. A contract test against the server is how it is kept honest; without one
  this decision reproduces what it supersedes.
- **The desktop app is barely touched, but the renderer has no automated tests.** The one edit
  the web needed in `desktop/src` (`app.browserCapture`, an optional flag, and the broadcast branch
  that reads it) is inert there, yet a regression in it is one nobody's CI would see. It is
  verified by the type checks, lint and the `node --test` suite, and by running the desktop app
  from source and sharing a screen, as a person would.
- **The web builds from the desktop's source tree, so a renderer edit is also a web change.**
  Both hosts build in CI, and the Vite plugins that patch the source fail the build when its shape
  changes, but a renderer change must still be looked at in a browser.
- **The web client is public attack surface that the landing page was not.** It is the origin
  that holds a session cookie, so a script injected through chat Markdown or a link preview acts as
  the signed-in person. The renderer's Markdown rendering and every place it sets HTML are
  reviewed as part of this work, and the CSP is the second line, not the first.
- **The renderer was built for a desktop window, so making it responsive is the largest cost here.**
  It has about 10,000 lines of CSS and a mouse-first interface, and no responsive layout, no
  `viewport` declaration and no touch alternatives to its 23 context menus. The three files that
  hold most of the layout (`Sidebar`, `RemoteGrid`, `ChatView`) are each around 2,000 lines. This
  is why the work is in surfaces and gated as above: it must land in steps that leave the desktop
  app as it is, and it will take longer than the rest of this decision together.
- **iOS and iPadOS are not verified.** Whether voice and a broadcast keep playing when the app is
  in the background or the screen locks, and whether the Safari there can capture a screen at
  all (reports say it arrives only with iPadOS 27), are open. Screen capture is feature-detected,
  never assumed; the other is tested on a device before anyone is told it works.
- **Browsers differ on capture.** Tab audio when sharing a screen is a Chromium feature;
  Safari and Firefox broadcast with less or no audio. A person who broadcasts from a browser can
  sound different from one who broadcasts from the desktop app, and the app says so rather than
  hiding it.
- **Browser sign-ins use seats.** Clearing cookies leaves a device behind until it expires from
  being unused, and the cap evicts the least recently used one. Someone who signs in on several
  browsers can push a desktop machine out; the cap's default is not raised for this.
- **Chat media and avatars have to load as the browser does.** The desktop app reads them through
  its own `zoia-media:` protocol, so the web host serves the same server routes to `<img>` and
  `<video>` directly, relying on the cookie.
- **The old viewer's deletion stands.** `viewer.js` and `viewer.css` do not come back; this is new
  code, built from the renderer, not a restoration of ADR 0014.
