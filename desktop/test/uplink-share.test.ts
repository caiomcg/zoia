/**
 * Two hardware encoders each fitting themselves to the whole uplink would send
 * twice what it carries.
 */

import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setUplinkUser, uplinkShare } from '../src/renderer/livekit/uplink-share.ts';

const user = (max: number, active = true) => ({ max, active: () => active });

describe('uplinkShare', () => {
  beforeEach(() => {
    setUplinkUser(0, null);
    setUplinkUser(1, null);
  });

  test('one screen has the whole uplink', () => {
    setUplinkUser(0, user(12e6));
    assert.equal(uplinkShare(0), 1);
  });

  test('two split it by what each asks for, and never more than there is', () => {
    setUplinkUser(0, user(12e6));
    setUplinkUser(1, user(4e6));
    assert.equal(uplinkShare(0), 0.75);
    assert.equal(uplinkShare(1), 0.25);
  });

  test('a screen nobody watches is not sent, so it takes nothing from the other', () => {
    setUplinkUser(0, user(12e6));
    setUplinkUser(1, user(4e6, false));
    assert.equal(uplinkShare(0), 1);
  });

  test('the one left has it all again once the other stops', () => {
    setUplinkUser(0, user(12e6));
    setUplinkUser(1, user(4e6));
    setUplinkUser(1, null);
    assert.equal(uplinkShare(0), 1);
  });
});
