import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deviceNameOf } from '../src/bridge/device-name.ts';

const UAS: Array<[string, string, number, string]> = [
  [
    'Safari on iPhone',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1',
    5,
    'Safari on iPhone',
  ],
  [
    'iPadOS Safari reports as a Mac, and has a touch screen',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15',
    5,
    'Safari on iPad',
  ],
  [
    'a real Mac with no touch screen',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15',
    0,
    'Safari on macOS',
  ],
  [
    'Chrome on Windows',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    0,
    'Chrome on Windows',
  ],
  [
    'Edge says Chrome and Safari too, and is Edge',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
    0,
    'Edge on Windows',
  ],
  [
    'Firefox on Linux',
    'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
    0,
    'Firefox on Linux',
  ],
  [
    'Chrome on Android',
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    5,
    'Chrome on Android',
  ],
  [
    'Chrome on iOS',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.0.0 Mobile/15E148 Safari/604.1',
    5,
    'Chrome on iPhone',
  ],
];

for (const [what, ua, touch, expected] of UAS) {
  test(`names ${what}`, () => assert.equal(deviceNameOf(ua, touch), expected));
}

test('an agent it does not know is still named, and carries nothing identifying', () => {
  assert.equal(deviceNameOf('curl/8.0'), 'Browser');
  assert.equal(deviceNameOf(''), 'Browser');
  assert.ok(deviceNameOf('x'.repeat(500)).length <= 64);
});
