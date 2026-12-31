import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHttp } from '../src/bridge/http.ts';
import { createSession } from '../src/bridge/session.ts';
import { fakeServer } from './fake-server.ts';

const ORIGIN = 'https://zoia.example';

const me = {
  name: 'Ana',
  id: 'dev-1',
  avatar: null,
  accountId: 'acc-1',
  email: 'ana@example.com',
  role: 'user',
  status: 'active',
  birthday: null,
};

function build(routes: Parameters<typeof fakeServer>[0]) {
  const server = fakeServer(routes);
  const session = createSession({
    ...createHttp(server.doFetch),
    origin: ORIGIN,
    deviceName: () => 'Safari on iPad',
    say: (key, vars) => `${key}${vars ? ` ${JSON.stringify(vars)}` : ''}`,
  });
  return { ...server, ...session };
}

test('a cookie the server still honours is a signed-in browser, before anything is typed', async () => {
  const { pairing } = build({ 'GET /api/session': { body: me } });
  const status = await pairing.status();
  assert.equal(status.paired, true);
  assert.equal(status.deviceName, 'Ana');
  assert.equal(status.serverUrl, ORIGIN);
  assert.equal(status.account?.id, 'acc-1');
});

test('no cookie, or one the server refuses, is simply signed out, with nothing to apologise for', async () => {
  for (const status of [401, 403]) {
    const { pairing } = build({
      'GET /api/session': { status, body: { error: 'unauthenticated' } },
    });
    const result = await pairing.status();
    assert.equal(result.paired, false);
    assert.equal(result.error, null);
    assert.equal(result.offline, undefined);
  }
});

test('an unreachable server is not a sign-out: the page says so and keeps waiting', async () => {
  const { pairing } = build({ 'GET /api/session': 'network' });
  const status = await pairing.status();
  assert.equal(status.paired, false);
  assert.equal(status.offline, true);
  assert.match(status.error ?? '', /pair\.error\.unreachable/);
});

test('signing in asks for the session alone, names the browser, and tells whoever is listening', async () => {
  const { account, pairing, asked } = build({
    'GET /api/session': { status: 401 },
    'POST /api/login': { body: me },
  });
  const heard: boolean[] = [];
  pairing.onChange((s) => heard.push(s.paired));
  await pairing.status();

  const result = await account.signIn('https://elsewhere.example', 'ana@example.com', 'secret');
  assert.equal(result.ok, true);
  assert.deepEqual(heard, [false, true]);

  const login = asked.find((a) => a.path === '/api/login');
  assert.deepEqual(login?.body, {
    email: 'ana@example.com',
    password: 'secret',
    deviceName: 'Safari on iPad',
    credential: false,
  });
});

test("a password goes to the page's own origin and nowhere else, whatever address is typed", async () => {
  const { account, asked } = build({
    'GET /api/session': { status: 401 },
    'POST /api/login': { body: me },
    'POST /api/signup': { status: 201, body: { status: 'pending' } },
    'POST /api/reset': { body: { ok: true, email: 'ana@example.com' } },
  });
  await account.signIn('https://evil.example', 'a@b.c', 'pw');
  await account.signUp('https://evil.example', 'a@b.c', 'pw', { month: 1, day: 2 });
  await account.redeem('https://evil.example', 'CODE', 'pw');
  assert.ok(asked.length > 3);
  for (const request of asked) {
    assert.match(request.path, /^\/api\//, request.path);
    assert.equal(request.credentials, 'same-origin');
  }
});

test("a refusal comes back as the server's code, and no answer as `unreachable`", async () => {
  const wrong = build({
    'GET /api/session': { status: 401 },
    'POST /api/login': { status: 401, body: { error: 'invalid_login' } },
  });
  assert.deepEqual(await wrong.account.signIn('', 'a', 'b'), { ok: false, error: 'invalid_login' });

  const bare = build({ 'GET /api/session': { status: 401 }, 'POST /api/login': { status: 500 } });
  assert.deepEqual(await bare.account.signIn('', 'a', 'b'), { ok: false, error: 'http_500' });

  const down = build({ 'GET /api/session': { status: 401 }, 'POST /api/login': 'network' });
  assert.deepEqual(await down.account.signIn('', 'a', 'b'), { ok: false, error: 'unreachable' });
});

test('signing up stops at a refused sign-up, and otherwise signs in to the new account', async () => {
  const taken = build({
    'GET /api/session': { status: 401 },
    'POST /api/signup': { status: 409, body: { error: 'email_taken' } },
    'POST /api/login': { body: me },
  });
  assert.deepEqual(await taken.account.signUp('', 'a@b.c', 'pw', { month: 1, day: 2 }), {
    ok: false,
    error: 'email_taken',
  });
  assert.equal(
    taken.asked.some((a) => a.path === '/api/login'),
    false,
  );

  const fresh = build({
    'GET /api/session': { status: 401 },
    'POST /api/signup': { status: 201, body: { status: 'pending' } },
    'POST /api/login': { body: { ...me, status: 'pending' } },
  });
  const result = await fresh.account.signUp('', 'a@b.c', 'pw', { month: 1, day: 2 });
  assert.equal(result.ok && result.status.account?.status, 'pending');
});

test('a reset code signs in with the email the server answers, then the new password', async () => {
  const { account, asked } = build({
    'GET /api/session': { status: 401 },
    'POST /api/reset': { body: { ok: true, email: 'ana@example.com' } },
    'POST /api/login': { body: me },
  });
  const result = await account.redeem('', '  CODE  ', 'New-pass-1');
  assert.equal(result.ok, true);
  assert.deepEqual(asked.find((a) => a.path === '/api/reset')?.body, {
    code: 'CODE',
    password: 'New-pass-1',
  });
  assert.equal(
    (asked.find((a) => a.path === '/api/login')?.body as { email: string }).email,
    'ana@example.com',
  );
});

test('refreshing drops back to sign-in when the machine was signed out, and ignores a bad network', async () => {
  let answer: { status: number; body?: unknown } | 'network' = { status: 200, body: me };
  const { account, pairing } = build({ 'GET /api/session': () => answer });
  await pairing.status();

  answer = 'network';
  assert.equal((await account.refresh()).paired, true);

  answer = { status: 401 };
  const out = await account.refresh();
  assert.equal(out.paired, false);
  assert.match(out.error ?? '', /pair\.error\.removed/);

  // Already signed out: nothing to ask.
  const before = out;
  assert.equal(await account.refresh(), before);
});

test('signing out forgets the machine and clears the cookie, and is signed out even if the server is gone', async () => {
  const ok = build({
    'GET /api/session': { body: me },
    'POST /api/device/forget': { body: { ok: true } },
    'POST /api/logout': { body: { ok: true } },
  });
  await ok.pairing.status();
  assert.equal((await ok.account.signOut()).paired, false);
  assert.deepEqual(
    ok.asked.filter((a) => a.method === 'POST').map((a) => a.path),
    ['/api/device/forget', '/api/logout'],
  );

  const gone = build({
    'GET /api/session': { body: me },
    'POST /api/device/forget': 'network',
    'POST /api/logout': 'network',
  });
  await gone.pairing.status();
  assert.equal((await gone.account.signOut()).paired, false);
});

test('the list of machines, a password change and a birthday go through, and a birthday refreshes who you are', async () => {
  const device = {
    id: 'd1',
    name: 'Safari on iPad',
    createdAt: 'x',
    lastSeen: null,
    current: true,
  };
  const { account, asked } = build({
    'GET /api/session': { body: me },
    'GET /api/devices': { body: { devices: [device] } },
    'DELETE /api/devices/d%2F1': { body: { ok: true } },
    'POST /api/password': { body: { ok: true, signedOut: 2 } },
    'PUT /api/birthday': { body: { ok: true, birthday: '01-02' } },
  });
  assert.deepEqual(await account.devices(), { ok: true, value: [device] });
  assert.deepEqual(await account.removeDevice('d/1'), { ok: true, value: { ok: true } });
  assert.deepEqual(await account.changePassword('old', 'new'), {
    ok: true,
    value: { ok: true, signedOut: 2 },
  });
  assert.deepEqual(asked.find((a) => a.path === '/api/password')?.body, {
    currentPassword: 'old',
    newPassword: 'new',
  });

  const sessions = () => asked.filter((a) => a.path === '/api/session').length;
  const before = sessions();
  assert.equal((await account.setBirthday({ month: 1, day: 2 })).ok, true);
  assert.equal(sessions(), before + 1);
});
