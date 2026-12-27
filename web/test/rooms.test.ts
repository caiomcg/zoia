import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHttp } from '../src/bridge/http.ts';
import { createRooms } from '../src/bridge/rooms.ts';
import { fakeServer } from './fake-server.ts';

function build(routes: Parameters<typeof fakeServer>[0]) {
  const server = fakeServer(routes);
  return { ...server, ...createRooms(createHttp(server.doFetch)) };
}

test('stage and voice are about the channel last joined, as the desktop does it', async () => {
  const { token, stage, voice, asked } = build({
    'POST /api/token': { body: { room: 'games-1a2b', token: 't', url: 'wss://x' } },
    'GET /api/stage?room=games-1a2b': { body: { broadcasters: [] } },
    'POST /api/voice/join': { body: { ok: true } },
  });
  await token.get('games-1a2b');
  await stage.get();
  assert.equal(await voice.join(), true);
  const join = asked.find((a) => a.path === '/api/voice/join');
  assert.deepEqual(join?.body, { room: 'games-1a2b' });
  assert.ok(asked.every((a) => a.credentials === 'same-origin'));
});

test('a full stage is { ok: false }, not an error, and so is a voice join before the room is joined', async () => {
  const { stage, voice } = build({
    'POST /api/stage/claim': { status: 409, body: { error: 'occupied' } },
    'POST /api/voice/join': { status: 409, body: { error: 'not_in_room' } },
  });
  assert.deepEqual(await stage.claim(), { ok: false });
  assert.equal(await voice.join(), false);
});

test('a refusal worth hearing about comes back as its code; a server failure still throws', async () => {
  const { rooms } = build({
    'POST /api/rooms': { status: 409, body: { error: 'channel_limit' } },
    'DELETE /api/rooms/a': { status: 500, body: {} },
  });
  assert.deepEqual(await rooms.create('x'), { ok: false, error: 'channel_limit' });
  await assert.rejects(rooms.remove('a'));
});

test('a preview is only asked for with ids the server could have made', async () => {
  const { rooms, asked } = build({});
  assert.equal(await rooms.preview('../etc', 'abcdef01', 'a1'), null);
  assert.equal(await rooms.preview('games-1', 'a b', 'a1'), null);
  assert.equal(await rooms.preview('games-1', 'abcdef01', '../'), null);
  assert.equal(asked.length, 0);
});

test('presence answers in the renderer’s shape, a refusal as its code', async () => {
  const { presence } = build({
    'PUT /api/presence': { status: 400, body: { error: 'bad_status' } },
  });
  assert.deepEqual(await presence.set('busy'), { ok: false, error: 'bad_status' });
});
