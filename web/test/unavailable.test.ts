import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBridge, WebBridgeUnavailable } from '../src/bridge/unavailable.ts';

test('a part that is implemented is used, and one that is not rejects by name', async () => {
  const bridge = createBridge({ app: { version: async () => '1' } } as never);
  assert.equal(await bridge.app.version(), '1');
  await assert.rejects(
    () => bridge.rooms.list(),
    (err: unknown) => err instanceof WebBridgeUnavailable && err.path === 'zoia.rooms.list',
  );
});

test('a subscription that is not implemented still returns how to stop it', () => {
  const bridge = createBridge({});
  const stop = bridge.chat.onEvent(() => {});
  assert.equal(typeof stop, 'function');
  assert.doesNotThrow(() => stop());
});
