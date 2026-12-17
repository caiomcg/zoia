/**
 * This server's own emoji (ADR 0057): who may add and remove them, what is
 * accepted, how everyone hears of a change, and their use as reactions.
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';

import { createApp } from '../src/app.js';
import { createChatHub } from '../src/chat-routes.js';
import { createStage } from '../src/stage.js';
import {
  EMOJI_MAX_BYTES,
  createCustomEmojiStore,
  customReactionName,
  isEmojiName,
} from '../src/custom-emoji.js';
import { signIn, testStores } from './people.js';
import { memoryMessages } from './memory-messages.js';

const quiet = { info() {}, warn() {}, error() {} };

// A 1x1 GIF and PNG, as the bytes start; enough to be judged by them.
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

let dir;
let stores;
let emoji;
let hub;
let published;
let app;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'zoia-emoji-'));
  stores = testStores(join(dir, 'zoia.db'));
  emoji = createCustomEmojiStore({ db: stores.db, dir: join(dir, 'emoji'), max: 3, logger: quiet });
  hub = createChatHub();
  published = [];
  const messages = memoryMessages();
  const publish = hub.publish.bind(hub);
  hub.publish = (event, data, to) => {
    published.push(event);
    publish(event, data, to);
  };
  app = createApp({
    config: {
      sessionSecret: 'test-session-secret-long-enough',
      trustProxy: 1,
      secureCookies: false,
      roomName: 'zoia',
      rateLimit: { windowMs: 60_000, limit: 1000 },
      chat: {},
    },
    accountStore: stores.accounts,
    deviceStore: stores.devices,
    chatStore: stores.chats,
    messageStore: () => messages,
    customEmojiStore: emoji,
    chatHub: hub,
    stage: createStage({
      rooms: { listParticipants: async () => [], updateParticipant: async () => {} },
      roomName: 'zoia',
      logger: quiet,
    }),
    logger: quiet,
  });
});

afterEach(async () => {
  await stores.db.idle();
  stores.db.close();
  await rm(dir, { recursive: true, force: true });
});

const upload = (who, name, bytes = GIF) =>
  who.agent.put(`/api/emoji/${name}`).set('content-type', 'application/octet-stream').send(bytes);

describe('names', () => {
  test('are what can be typed between colons, and nothing that could be a path', () => {
    for (const ok of ['ok', 'party_parrot', 'catjam', 'a-b', '100', 'lol2']) {
      assert.equal(isEmojiName(ok), true, ok);
    }
    for (const bad of ['a', '_x', '-x', 'Caps', 'a b', '../x', 'x.gif', 'ção', 'a'.repeat(33), 7]) {
      assert.equal(isEmojiName(bad), false, String(bad));
    }
    assert.equal(customReactionName(':party_parrot:'), 'party_parrot');
    assert.equal(customReactionName('party_parrot'), null);
    assert.equal(customReactionName(':../x:'), null);
  });
});

describe('the emoji routes', () => {
  test('anyone approved adds one, everyone sees it and hears of it', async () => {
    const ana = await signIn(app, stores.accounts, 'Ana');
    const bia = await signIn(app, stores.accounts, 'Bia');
    const added = (await upload(ana, 'parrot').expect(201)).body.emoji;
    assert.equal(added.name, 'parrot');
    assert.equal(added.type, 'image/gif');
    assert.equal(added.createdBy, ana.account.id);
    assert.deepEqual(published, ['emoji']);

    const list = (await bia.agent.get('/api/emoji').expect(200)).body;
    assert.deepEqual(
      list.emoji.map((e) => e.name),
      ['parrot'],
    );
    assert.equal(list.maxBytes, EMOJI_MAX_BYTES);
    const file = await bia.agent.get(`/api/emoji/parrot?v=${added.version}`).expect(200);
    assert.equal(file.headers['content-type'], 'image/gif');
    assert.match(file.headers['cache-control'], /max-age/);
    assert.deepEqual(Buffer.from(file.body), GIF);
  });

  test('without a session there are none to see or add', async () => {
    await request(app).get('/api/emoji').expect(401);
    await request(app).get('/api/emoji/parrot').expect(401);
    await request(app).put('/api/emoji/parrot').send(GIF).expect(401);
  });

  test('a name is taken once, and only pictures are accepted', async () => {
    const ana = await signIn(app, stores.accounts, 'Ana');
    await upload(ana, 'parrot').expect(201);
    assert.equal((await upload(ana, 'parrot', PNG).expect(409)).body.error, 'name_taken');
    assert.equal((await upload(ana, 'Bad Name').expect(400)).body.error, 'invalid_name');
    const html = Buffer.from('<svg onload="alert(1)"></svg>');
    assert.equal((await upload(ana, 'svg', html).expect(400)).body.error, 'invalid_image');
    const huge = Buffer.concat([GIF, Buffer.alloc(EMOJI_MAX_BYTES)]);
    assert.equal((await upload(ana, 'huge', huge).expect(413)).body.error, 'emoji_too_large');
  });

  test('a server holds only so many', async () => {
    const ana = await signIn(app, stores.accounts, 'Ana');
    for (const name of ['one', 'two', 'three']) await upload(ana, name).expect(201);
    assert.equal((await upload(ana, 'four').expect(409)).body.error, 'emoji_limit');
  });

  test('only whoever added one, or an admin, removes it, and its file goes', async () => {
    const ana = await signIn(app, stores.accounts, 'Ana');
    const bia = await signIn(app, stores.accounts, 'Bia');
    const cris = await signIn(app, stores.accounts, 'Cris', { role: 'admin' });
    await upload(ana, 'parrot').expect(201);
    await upload(ana, 'cat', PNG).expect(201);

    assert.equal((await bia.agent.delete('/api/emoji/parrot').expect(403)).body.error, 'forbidden');
    await ana.agent.delete('/api/emoji/parrot').expect(200);
    await cris.agent.delete('/api/emoji/cat').expect(200);
    await ana.agent.delete('/api/emoji/cat').expect(404);
    assert.deepEqual((await ana.agent.get('/api/emoji').expect(200)).body.emoji, []);
    assert.deepEqual(await readdir(join(dir, 'emoji')), []);
  });

  test('an admin made a user again can no longer remove what others added', async () => {
    const ana = await signIn(app, stores.accounts, 'Ana');
    const cris = await signIn(app, stores.accounts, 'Cris', { role: 'admin' });
    await upload(ana, 'parrot').expect(201);
    await stores.accounts.setRole(cris.account.id, 'user', 'test');
    await cris.agent.delete('/api/emoji/parrot').expect(403);
  });

  test('two emoji of the same picture share a file, kept until neither is left', async () => {
    const ana = await signIn(app, stores.accounts, 'Ana');
    await upload(ana, 'one').expect(201);
    await upload(ana, 'two').expect(201);
    await ana.agent.delete('/api/emoji/one').expect(200);
    await ana.agent.get('/api/emoji/two').expect(200);
  });
});

describe('as reactions', () => {
  test('one of the server’s own is a reaction; one that is not there is refused', async () => {
    const ana = await signIn(app, stores.accounts, 'Ana');
    const chat = (await stores.chats.list())[0];
    const message = (
      await ana.agent.post(`/api/chats/${chat.id}/messages`).send({ body: 'oi' }).expect(201)
    ).body.message;
    const path = (e) =>
      `/api/chats/${chat.id}/messages/${message.id}/reactions/${encodeURIComponent(e)}`;

    assert.equal(
      (await ana.agent.put(path(':parrot:')).expect(400)).body.error,
      'invalid_reaction',
    );
    await upload(ana, 'parrot').expect(201);
    await ana.agent.put(path(':parrot:')).expect(200);
    await ana.agent.put(path(':../etc:')).expect(400);

    // Gone from the server, it may still be taken off a message.
    await ana.agent.delete('/api/emoji/parrot').expect(200);
    await ana.agent.delete(path(':parrot:')).expect(200);
  });
});
