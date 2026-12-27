import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHost, createNotify } from '../src/bridge/host.ts';
import { createHttp } from '../src/bridge/http.ts';
import { fakeServer } from './fake-server.ts';

test('what only the desktop can do answers as a machine without it would', async () => {
  const host = createHost(
    createHttp(fakeServer({}).doFetch),
    { focus() {} },
    '1.0.0',
    () => 'Screen',
  );
  assert.equal((await host.shortcuts!.get()).available, false);
  assert.equal((await host.gpu!.status()).hardwareEncoder, false);
  assert.deepEqual(await host.updater!.check(), { status: 'disabled' });
  assert.equal(await host.tray!.closeToTray(), false);
  assert.equal(await host.devTools!.isEnabled(), false);
  assert.equal(await host.soundboard!.search('x', 1), null);
  // A page lists no windows: it has one thing to share, and the browser picks which.
  assert.deepEqual(
    (await host.sources!.instant()).map((s) => [s.kind, s.name]),
    [['screen', 'Screen']],
  );
  assert.deepEqual(await host.sources!.windows(), []);
});

test('a crash is reported to the server with the web version, and never throws', async () => {
  const server = fakeServer({ 'POST /api/report': 'network' });
  const host = createHost(createHttp(server.doFetch), { focus() {} }, '1.2.3', () => 'Screen');
  host.report!({ kind: 'error', message: 'boom' });
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(server.asked[0]?.body, { kind: 'error', message: 'boom', appVersion: '1.2.3' });
});

test('with no Notification in the browser, nothing is shown and nothing throws', async () => {
  const notify = createNotify({ focus() {} });
  assert.equal(await notify.show(1, 'a', 'b'), false);
});

test('a notification is shown only once the browser has allowed it, and a click brings the page forward', async () => {
  const shown: Array<{ onclick: (() => void) | null; close(): void; title: string }> = [];
  class Fake {
    static permission = 'granted';
    static requestPermission = async () => 'granted';
    onclick: (() => void) | null = null;
    title: string;
    constructor(title: string) {
      this.title = title;
      shown.push(this);
    }
    close() {}
  }
  let focused = 0;
  const notify = createNotify({
    Notification: Fake as unknown as typeof Notification,
    focus: () => focused++,
  });
  const clicked: number[] = [];
  notify.onClick((id) => clicked.push(id));
  assert.equal(await notify.show(7, 'Marina', 'oi'), true);
  shown[0]!.onclick!();
  assert.equal(focused, 1);
  assert.deepEqual(clicked, [7]);

  Fake.permission = 'denied';
  assert.equal(await notify.show(8, 'x', 'y'), false);
  assert.equal(shown.length, 1);
});
