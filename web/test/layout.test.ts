import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COMPACT_MAX, layoutFor, MEDIUM_MAX } from '../src/responsive/layout.ts';

test('the layout follows the width alone, at the edges of each range', () => {
  assert.equal(layoutFor(320), 'compact');
  assert.equal(layoutFor(COMPACT_MAX), 'compact');
  assert.equal(layoutFor(COMPACT_MAX + 1), 'medium');
  assert.equal(layoutFor(MEDIUM_MAX), 'medium');
  assert.equal(layoutFor(MEDIUM_MAX + 1), 'full');
  assert.equal(layoutFor(2560), 'full');
});

test('the desktop window can never be narrower than the full layout', () => {
  // desktop/src/main/index.ts sets minWidth: 960, which is what keeps every
  // rule gated below it from ever matching in the app (ADR 0061).
  assert.equal(MEDIUM_MAX + 1, 960);
});
