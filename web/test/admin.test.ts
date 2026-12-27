import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAdmin } from '../src/bridge/admin.ts';
import { createHttp } from '../src/bridge/http.ts';
import { fakeServer } from './fake-server.ts';

function build(routes: Parameters<typeof fakeServer>[0]) {
  const server = fakeServer(routes);
  return { ...server, ...createAdmin(createHttp(server.doFetch)) };
}

test('an admin action sends only a role the server knows, and a name that is a string', async () => {
  const { admin, asked } = build({ 'POST /api/admin/accounts/a1/role': { body: {} } });
  await admin.act('a1', 'role', { role: 'super_admin' as never, name: 5 as never });
  assert.deepEqual(asked[0]?.body, {});
  await admin.act('a1', 'role', { role: 'admin', name: 'Ana' });
  assert.deepEqual(asked[1]?.body, { role: 'admin', name: 'Ana' });
});

test('a refused admin call is its code: the server, not this file, decides who may', async () => {
  const { admin } = build({
    'GET /api/admin/accounts': { status: 403, body: { error: 'forbidden' } },
  });
  assert.deepEqual(await admin.accounts(), { ok: false, error: 'forbidden' });
});

test('an addon refusal keeps what it said besides its code', async () => {
  const { addons } = build({
    'POST /api/admin/addons/a1/update': {
      status: 409,
      body: { error: 'permissions_added', added: ['voice.publish'] },
    },
  });
  assert.deepEqual(await addons.update('a1', false), {
    ok: false,
    error: 'permissions_added',
    added: ['voice.publish'],
  });
});

test('the calendar answers with the event, or the server’s code', async () => {
  const { schedule } = build({
    'PUT /api/schedule/e1/rsvp': { body: { event: { id: 'e1' } } },
    'DELETE /api/schedule/e2': { status: 403, body: { error: 'forbidden' } },
  });
  assert.deepEqual(await schedule.rsvp('e1', 'going'), { ok: true, value: { id: 'e1' } });
  assert.deepEqual(await schedule.remove('e2'), { ok: false, error: 'forbidden' });
});
