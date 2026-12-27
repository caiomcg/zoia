import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChat } from '../src/bridge/chat.ts';
import { createHttp } from '../src/bridge/http.ts';
import { fakeServer } from './fake-server.ts';

function build(routes: Parameters<typeof fakeServer>[0]) {
  const server = fakeServer(routes);
  return {
    ...server,
    ...createChat(createHttp(server.doFetch), {
      parseSse: () => ({ events: [], rest: '' }),
      toChatEvent: () => null,
    }),
  };
}

test('a chat id goes into the path encoded, and the page is asked for with `before`', async () => {
  const { chat, asked } = build({
    'GET /api/chats/abcdef01/messages?before=m%201': { body: { messages: [], authors: {} } },
  });
  const result = await chat.messages('abcdef01', 'm 1');
  assert.equal(result.ok, true);
  assert.equal(asked.length, 1);
});

test('a refusal comes back as the server’s code, not as a throw', async () => {
  const { chat } = build({
    'POST /api/chats/abcdef01/messages': { status: 429, body: { error: 'rate_limited' } },
  });
  assert.deepEqual(await chat.send('abcdef01', 'oi'), { ok: false, error: 'rate_limited' });
});

test('a picture is only asked for with ids the server could have made', async () => {
  const { chat, avatars, asked } = build({});
  assert.equal(await avatars.get('../x', 'a1'), null);
  assert.equal(await chat.avatar('abcdef01', '../'), null);
  assert.equal(asked.length, 0);
});

test('saving or copying media with an id that is not a chat’s or a file’s is not_found', async () => {
  const { chat, asked } = build({});
  assert.deepEqual(await chat.saveMedia('../x', '0123456789abcdef', null, 'image/png'), {
    ok: false,
    error: 'not_found',
  });
  assert.deepEqual(await chat.copyMedia('abcdef01', 'nope'), { ok: false, error: 'not_found' });
  assert.equal(asked.length, 0);
});

test('a device renames through /api/name, and a taken name is its code', async () => {
  const { device } = build({
    'POST /api/name': { status: 409, body: { error: 'name_taken' } },
  });
  assert.deepEqual(await device.rename('Ana'), { ok: false, error: 'name_taken' });
});
