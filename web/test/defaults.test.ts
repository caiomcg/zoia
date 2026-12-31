import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyWebDefaults, PREVIEW_KEY } from '../src/bridge/defaults.ts';

const store = (initial: Record<string, string> = {}) => {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => void (data[k] = v),
  };
};

test('your own broadcast is shown to you until you say otherwise', () => {
  const s = store();
  applyWebDefaults(s);
  assert.equal(s.data[PREVIEW_KEY], 'true');
});

test('a choice already made is never overwritten', () => {
  const s = store({ [PREVIEW_KEY]: 'false' });
  applyWebDefaults(s);
  assert.equal(s.data[PREVIEW_KEY], 'false');
});

test('blocked storage is not an error', () => {
  assert.doesNotThrow(() => applyWebDefaults(null));
  assert.doesNotThrow(() =>
    applyWebDefaults({
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {},
    }),
  );
});
