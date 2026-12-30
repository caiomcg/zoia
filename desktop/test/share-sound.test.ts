import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { SourceInfo } from '../src/shared/ipc.ts';
import { currentSound, soundOf, soundsOverlap } from '../src/shared/share-sound.ts';
import { soundApps, type OpenWindow } from '../src/main/sound-apps.ts';

const source = (over: Partial<SourceInfo>): SourceInfo => ({
  id: 'x',
  name: 'x',
  kind: 'screen',
  thumbnailDataUrl: '',
  processId: null,
  processPath: null,
  hwnd: null,
  ...over,
});

describe('soundOf', () => {
  test('a window sends its own application, whatever was chosen for screens', () => {
    assert.equal(soundOf(source({ kind: 'window', processId: 7, sound: 'all' })), 7);
    assert.equal(soundOf(source({ kind: 'window', processId: null, sound: 'all' })), null);
  });

  test('a screen sends what was chosen, and nothing when nothing was', () => {
    assert.equal(soundOf(source({ sound: 'all' })), 'all');
    assert.equal(soundOf(source({ sound: 7 })), 7);
    assert.equal(soundOf(source({ sound: null })), null);
    assert.equal(soundOf(source({})), null);
  });
});

describe('soundsOverlap', () => {
  test('the same application twice, or everything beside anything', () => {
    assert.equal(soundsOverlap(7, 7), true);
    assert.equal(soundsOverlap('all', 7), true);
    assert.equal(soundsOverlap(7, 'all'), true);
    assert.equal(soundsOverlap('all', 'all'), true);
  });

  test('two applications, or a silent screen, do not', () => {
    assert.equal(soundsOverlap(7, 8), false);
    assert.equal(soundsOverlap(null, 'all'), false);
    assert.equal(soundsOverlap(null, null), false);
  });
});

describe('currentSound', () => {
  const spotify = { processId: 7, name: 'Spotify', title: 'A song' };

  test('follows the title of an application still open', () => {
    const now = { ...spotify, title: 'Another song' };
    assert.deepEqual(currentSound(spotify, [now]), now);
  });

  test('an application that closed is no sound, even if its id was reused', () => {
    assert.equal(currentSound(spotify, []), null);
    assert.equal(currentSound(spotify, [{ processId: 7, name: 'Discord', title: 'x' }]), null);
  });

  test('everything and nothing need no application', () => {
    assert.equal(currentSound('all', []), 'all');
    assert.equal(currentSound(null, [spotify]), null);
  });
});

describe('soundApps', () => {
  const OWN = 1;
  const window = (over: Partial<OpenWindow>): OpenWindow => ({
    processId: 7,
    path: 'C:\\Apps\\Spotify.exe',
    title: 'A song',
    bounds: { x: 0, y: 0, width: 800, height: 600 },
    ...over,
  });

  test('a minimized player is offered', () => {
    const parked = window({ bounds: { x: -32000, y: -32000, width: 160, height: 28 } });
    assert.deepEqual(soundApps([parked], OWN), [
      { processId: 7, name: 'Spotify', title: 'A song' },
    ]);
  });

  test('one entry for each process, named by its frontmost window', () => {
    const apps = soundApps([window({ title: 'Front' }), window({ title: 'Behind' })], OWN);
    assert.deepEqual(
      apps.map((a) => a.title),
      ['Front'],
    );
  });

  test('two copies of one program are both offered, sorted by name', () => {
    const apps = soundApps(
      [
        window({ processId: 9 }),
        window({ processId: 8 }),
        window({ processId: 5, path: 'C:\\chrome.exe' }),
      ],
      OWN,
    );
    assert.deepEqual(
      apps.map((a) => [a.name, a.processId]),
      [
        ['Chrome', 5],
        ['Spotify', 8],
        ['Spotify', 9],
      ],
    );
  });

  test('Zoia itself, the shell, helpers and untitled windows are not', () => {
    const hidden = [
      window({ processId: OWN }),
      window({ path: 'C:\\Windows\\explorer.exe' }),
      window({ path: 'C:\\Windows\\System32\\ApplicationFrameHost.exe' }),
      window({ bounds: { x: 0, y: 0, width: 1, height: 1 } }),
      window({ bounds: null }),
      window({ title: '' }),
      window({ path: '' }),
    ];
    assert.deepEqual(soundApps(hidden, OWN), []);
  });
});
