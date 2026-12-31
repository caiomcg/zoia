import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, platformOf } from '../src/bridge/app.ts';
import { createLanguage } from '../src/bridge/language.ts';

function memory(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  };
}

test('with no choice made the page follows the browser, and says what that would be', async () => {
  const { api } = createLanguage({ storage: memory(), locales: () => ['pt-BR', 'en'] });
  assert.deepEqual(await api.get(), { preference: 'system', language: 'pt', system: 'pt' });
});

test('a choice wins over the browser, is remembered, and a stranger is ignored', async () => {
  const storage = memory();
  const language = createLanguage({ storage, locales: () => ['pt-BR'] });
  assert.deepEqual(await language.api.set('es'), {
    preference: 'es',
    language: 'es',
    system: 'pt',
  });
  assert.equal(storage.data['zoia.language'], 'es');
  assert.equal(language.current(), 'es');

  assert.equal((await language.api.set('klingon')).preference, 'es');

  // Back after a reload.
  const again = createLanguage({ storage, locales: () => ['pt-BR'] });
  assert.equal((await again.api.get()).preference, 'es');
});

test('a browser that blocks storage is not an error: the choice lasts the visit', async () => {
  const blocked = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
  };
  const language = createLanguage({ storage: blocked, locales: () => ['en'] });
  assert.equal((await language.api.get()).preference, 'system');
  assert.equal((await language.api.set('pt')).language, 'pt');

  const none = createLanguage({ storage: null, locales: () => ['en'] });
  assert.equal((await none.api.set('es')).language, 'es');
});

test('Apple devices are `darwin` for the shortcut label, and nothing is ever `win32`', () => {
  assert.equal(platformOf('Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X)'), 'darwin');
  assert.equal(platformOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'), 'darwin');
  assert.equal(platformOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), 'linux');
  assert.equal(platformOf('Mozilla/5.0 (X11; Linux x86_64)'), 'linux');
});

test('a page is never elevated and has nothing to restart or open', async () => {
  const app = createApp({ version: '0.17.4', platform: 'linux' });
  assert.equal(await app.version(), '0.17.4');
  assert.equal(await app.elevated(), false);
  assert.equal(await app.restartUnelevated(), false);
  assert.equal(await app.emojiPanel(), undefined);
  assert.equal(app.browserCapture, true);
});
