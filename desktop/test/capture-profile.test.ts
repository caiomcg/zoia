/**
 * The desktop's broadcast rules, pinned. They used to be `isMac` checks spread
 * through startBroadcast; these tests state what each machine does so that
 * adding the browser's profile cannot have changed a line of the other two.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { captureProfile } from '../src/renderer/livekit/capture-profile.ts';

const screen = { kind: 'screen', processId: null } as const;
const windowWithPid = { kind: 'window', processId: 42 } as const;
const windowWithoutPid = { kind: 'window', processId: null } as const;

describe('which profile', () => {
  test('the desktop on Windows and Linux is "windows"', () => {
    assert.equal(captureProfile({ platform: 'win32' }).name, 'windows');
    assert.equal(captureProfile({ platform: 'linux' }).name, 'windows');
  });
  test('the desktop on macOS is "mac"', () => {
    assert.equal(captureProfile({ platform: 'darwin' }).name, 'mac');
  });
  test('the browser is told by what the host says, not by its platform name', () => {
    assert.equal(captureProfile({ platform: 'darwin', browserCapture: true }).name, 'browser');
    assert.equal(captureProfile({ platform: 'linux', browserCapture: true }).name, 'browser');
    assert.equal(captureProfile({ platform: 'darwin', browserCapture: false }).name, 'mac');
  });
});

describe('windows (unchanged)', () => {
  const p = captureProfile({ platform: 'win32' });
  test('uses the GPU encoder and simulcast, and asks the display stream for no audio', () => {
    assert.equal(p.gpuVideo, true);
    assert.equal(p.simulcast, true);
    assert.equal(p.displayAudio, null);
  });
  test('a window with a process sends its own audio', () => {
    assert.deepEqual(p.audioPlan(windowWithPid, false), { use: 'process-capture' });
  });
  test('a window without a process, and a screen, send none, each with its warning', () => {
    assert.deepEqual(p.audioPlan(windowWithoutPid, false), {
      use: 'none',
      warning: 'room.windowNoAudio',
    });
    assert.deepEqual(p.audioPlan(screen, false), { use: 'none', warning: 'room.screenNoAudio' });
  });
});

describe('mac (unchanged)', () => {
  const p = captureProfile({ platform: 'darwin' });
  test('no GPU encoder and no simulcast; system audio without Zoia’s own', () => {
    assert.equal(p.gpuVideo, false);
    assert.equal(p.simulcast, false);
    assert.deepEqual(p.displayAudio, {
      channelCount: 2,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      restrictOwnAudio: true,
    });
  });
  test('audio comes with the display stream, or is warned about', () => {
    assert.deepEqual(p.audioPlan(screen, true), { use: 'display-stream' });
    assert.deepEqual(p.audioPlan(windowWithPid, false), {
      use: 'none',
      warning: 'room.macNoAudio',
    });
  });
});

describe('browser', () => {
  const p = captureProfile({ platform: 'darwin', browserCapture: true });
  test('no GPU encoder, simulcast on, unprocessed stereo audio asked for', () => {
    assert.equal(p.gpuVideo, false);
    assert.equal(p.simulcast, true);
    assert.deepEqual(p.displayAudio, {
      channelCount: 2,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    });
  });
  test('whatever the source, sound is the browser’s: used if ticked, warned about if not', () => {
    for (const source of [screen, windowWithPid, windowWithoutPid]) {
      assert.deepEqual(p.audioPlan(source, true), { use: 'display-stream' });
      assert.deepEqual(p.audioPlan(source, false), {
        use: 'none',
        warning: 'room.browserNoAudio',
      });
    }
  });
});

describe('windows: a screen with a chosen sound (ADR 0060)', () => {
  const p = captureProfile({ platform: 'win32' });
  test('sends that sound; with none chosen, warns as before', () => {
    assert.deepEqual(p.audioPlan({ ...screen, sound: 'all' }, false), { use: 'process-capture' });
    assert.deepEqual(p.audioPlan({ ...screen, sound: 7 }, false), { use: 'process-capture' });
    assert.deepEqual(p.audioPlan({ ...screen, sound: null }, false), {
      use: 'none',
      warning: 'room.screenNoAudio',
    });
  });
});
