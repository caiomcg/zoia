/**
 * Two screens from one person (ADR 0058) are told apart by these names alone.
 * A mistake shows as the wrong window under the wrong label, or as one volume
 * moving two sounds.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  SECOND_TRACK,
  cameraView,
  isCameraTrack,
  isSecondTrack,
  isSecondView,
  readLabels,
  secondView,
  soundOf,
  viewOwner,
  writeLabels,
} from '../src/renderer/livekit/views.ts';

const game = { sourceName: 'Game', sourceKind: 'window' as const };
const film = { sourceName: 'Film', sourceKind: 'screen' as const };
const none = { sourceName: null, sourceKind: null };

describe('views', () => {
  test('every picture leads back to its person', () => {
    for (const view of ['ana', cameraView('ana'), secondView('ana')]) {
      assert.equal(viewOwner(view), 'ana');
    }
  });

  test('a second screen has a volume of its own; a camera shares its person’s', () => {
    assert.equal(soundOf('ana'), 'ana');
    assert.equal(soundOf(cameraView('ana')), 'ana');
    assert.notEqual(soundOf(secondView('ana')), 'ana');
  });

  test('only the second screen’s tracks are the second screen’s', () => {
    assert.equal(isSecondTrack({ trackName: SECOND_TRACK }), true);
    assert.equal(isSecondTrack({ trackName: '' }), false);
    assert.equal(isSecondTrack({}), false);
    assert.equal(isSecondView('ana'), false);
    assert.equal(isSecondView(cameraView('ana')), false);
  });
});

describe('a second screen sent as a camera, for older viewers', () => {
  test('is never taken for the person’s camera', () => {
    assert.equal(isCameraTrack({ source: 'camera', trackName: SECOND_TRACK }), false);
    assert.equal(isCameraTrack({ source: 'camera', trackName: 'camera' }), true);
    assert.equal(isCameraTrack({ source: 'camera' }), true);
    assert.equal(isCameraTrack({ source: 'screen_share' }), false);
  });
});

describe('labels', () => {
  const written = (shared: Partial<Parameters<typeof writeLabels>[0]>) =>
    writeLabels({ main: null, second: null, camera: false, ...shared });

  test('two screens keep a name each', () => {
    const { main, second } = readLabels(written({ main: game, second: film }));
    assert.deepEqual(main, game);
    assert.deepEqual(second, film);
  });

  test('older versions and the channel list read the first screen, as before', () => {
    const value = JSON.parse(written({ main: game, second: film, camera: true }));
    assert.equal(value.sourceName, 'Game');
    assert.equal(value.sourceKind, 'window');
    assert.equal(
      written({ main: game }),
      JSON.stringify({ sourceName: 'Game', sourceKind: 'window' }),
    );
  });

  test('a second screen left alone names the person’s share, and never a first screen', () => {
    const { top, main, second } = readLabels(written({ second: film, camera: true }));
    assert.deepEqual(top, film);
    assert.deepEqual(second, film);
    // A first screen arriving over WHIP must not be called by the second's name.
    assert.deepEqual(main, none);
  });

  test('a camera on its own says so, and nothing shared says nothing', () => {
    assert.deepEqual(readLabels(written({ camera: true })).top, {
      sourceName: null,
      sourceKind: 'camera',
    });
    assert.equal(written({}), '');
  });

  test('anything else in the metadata reads as no label', () => {
    for (const value of [undefined, '', 'not json', 'null', '3', '{"second":"x"}']) {
      assert.deepEqual(readLabels(value), { top: none, main: none, second: none });
    }
    assert.deepEqual(readLabels('{"sourceName":5,"sourceKind":"tv"}').top, none);
  });
});
