/**
 * An app drawn by a WebView2 is heard: Windows leaves the WebView2's sound out
 * of the app's own process tree, so it is found and captured beside it.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { HOLD_MS, createTurns, parseRows, webviewsOf } from '../src/main/webview-audio.ts';

const row = (pid: number, parentPid: number, name: string, created: number) => ({
  pid,
  parentPid,
  name,
  created,
});

describe('webviewsOf', () => {
  test("finds the app's own WebView2, not another app's", () => {
    const rows = [
      row(10268, 12200, 'ps5upload-desktop.exe', 100),
      row(20432, 10268, 'msedgewebview2.exe', 101),
      row(34568, 39960, 'msedgewebview2.exe', 101),
      row(17904, 10268, 'ps5upload-engine.exe', 101),
    ];
    assert.deepEqual(webviewsOf(10268, rows), [20432]);
  });

  test('a WebView2 older than the app was left by a process whose id was reused', () => {
    const rows = [row(10, 1, 'app.exe', 100), row(20, 10, 'msedgewebview2.exe', 50)];
    assert.deepEqual(webviewsOf(10, rows), []);
  });

  test('finds nothing once the app is gone', () => {
    assert.deepEqual(webviewsOf(10, [row(20, 10, 'msedgewebview2.exe', 50)]), []);
  });
});

describe('parseRows', () => {
  test('reads the lines PowerShell prints, and skips blank ones', () => {
    assert.deepEqual(parseRows('10|1|20000|app.exe\r\n20|10|30000|msedgewebview2.exe\r\n\r\n'), [
      row(10, 1, 'app.exe', 2),
      row(20, 10, 'msedgewebview2.exe', 3),
    ]);
  });
});

describe('createTurns', () => {
  test('the WebView2 is heard while the app itself is silent', () => {
    const heard = createTurns();
    assert.equal(heard(1, 0), true);
    assert.equal(heard(1, 10), true);
  });

  test('the app is heard over its WebView2, never both at once', () => {
    const heard = createTurns();
    assert.equal(heard(1, 0), true);
    assert.equal(heard(0, 5), true);
    assert.equal(heard(1, 10), false);
    assert.equal(heard(0, 15), true);
  });

  test('the WebView2 is heard again once the app has gone quiet', () => {
    const heard = createTurns();
    assert.equal(heard(0, 0), true);
    assert.equal(heard(1, HOLD_MS - 1), false);
    assert.equal(heard(1, HOLD_MS), true);
  });
});
