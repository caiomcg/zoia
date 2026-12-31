import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampSpot,
  pressControl,
  readControls,
  signature,
  type ButtonLike,
  type Page,
} from '../src/responsive/pill.ts';

const button = (
  label: string,
  pressed?: boolean,
  disabled = false,
): ButtonLike & { clicks: number } => ({
  clicks: 0,
  disabled,
  getAttribute(name) {
    if (name === 'aria-label') return label;
    if (name === 'aria-pressed') return pressed === undefined ? null : String(pressed);
    return null;
  },
  click() {
    this.clicks += 1;
  },
});

function page(
  opts: { inChannel?: boolean; withVoice?: boolean; modal?: 'camera' | 'screen' | null } = {},
) {
  let modal = opts.modal ?? null;
  let closed = 0;
  const screen = button('Share screen', false);
  const camera = button('Camera', true);
  const mic = button('Unmute microphone', true);
  const deaf = button('Deafen', false);
  const leave = button('Leave channel');
  const p: Page = {
    inChannel: () => opts.inChannel ?? true,
    modal: () => modal,
    closeModal: () => {
      modal = null;
      closed += 1;
    },
    one: (s) => (s === '.sidebar-leave' ? leave : null),
    all: (s) =>
      s === '.voice-share.wide .voice-share-button'
        ? [screen, camera]
        : s === '.sidebar-voice-group > .sidebar-voice-main'
          ? opts.withVoice === false
            ? []
            : [mic, deaf]
          : [],
  };
  return { p, screen, camera, mic, deaf, leave, closed: () => closed };
}

test('out of a channel there is no pill', () => {
  assert.equal(readControls(page({ inChannel: false }).p, true), null);
});

test('in a channel it offers screen, mic, deafen, camera and leave, in that order, with their state and names', () => {
  const controls = readControls(page().p, true)!;
  assert.deepEqual(
    controls.map((c) => [c.key, c.label, c.pressed]),
    [
      ['screen', 'Share screen', false],
      ['mic', 'Unmute microphone', true],
      ['deafen', 'Deafen', false],
      ['camera', 'Camera', true],
      ['leave', 'Leave channel', false],
    ],
  );
});

test('where the browser cannot share a screen, the screen button is left out', () => {
  const keys = readControls(page().p, false)!.map((c) => c.key);
  assert.deepEqual(keys, ['mic', 'deafen', 'camera', 'leave']);
});

test('with voice not on yet there is no mute or deafen, and the rest still work', () => {
  const keys = readControls(page({ withVoice: false }).p, false)!.map((c) => c.key);
  assert.deepEqual(keys, ['camera', 'leave']);
});

test('a tap on the pill taps the real button, and only that one', () => {
  const x = page();
  const controls = readControls(x.p, true)!;
  controls.find((c) => c.key === 'deafen')!.press();
  assert.equal(x.deaf.clicks, 1);
  assert.equal(x.mic.clicks + x.leave.clicks + x.camera.clicks + x.screen.clicks, 0);
});

test('the signature changes with a state or a name, and with nothing else', () => {
  const a = signature(readControls(page().p, true)!);
  assert.equal(a, signature(readControls(page().p, true)!));
  const x = page();
  const controls = readControls(x.p, true)!;
  controls[2] = { ...controls[2]!, pressed: true };
  assert.notEqual(a, signature(controls));
});

test('a second tap on the camera while its dialog is open closes it, and presses nothing', () => {
  const x = page({ modal: 'camera' });
  const camera = readControls(x.p, true)!.find((c) => c.key === 'camera')!;
  pressControl(camera, x.p);
  assert.equal(x.closed(), 1);
  assert.equal(x.camera.clicks, 0);
});

test('the same for the screen: its picker open, a tap on it closes the picker', () => {
  const x = page({ modal: 'screen' });
  const screen = readControls(x.p, true)!.find((c) => c.key === 'screen')!;
  pressControl(screen, x.p);
  assert.equal(x.closed(), 1);
  assert.equal(x.screen.clicks, 0);
});

test('with the camera dialog open, a tap on the screen swaps it for the screen picker, and the other way round', () => {
  const x = page({ modal: 'camera' });
  const controls = readControls(x.p, true)!;
  pressControl(
    controls.find((c) => c.key === 'screen')!,
    x.p,
  );
  assert.equal(x.closed(), 1);
  assert.equal(x.screen.clicks, 1);

  const y = page({ modal: 'screen' });
  pressControl(
    readControls(y.p, true)!.find((c) => c.key === 'camera')!,
    y.p,
  );
  assert.equal(y.closed(), 1);
  assert.equal(y.camera.clicks, 1);
});

test('with no dialog open a tap just presses, and mute never touches a dialog', () => {
  const x = page();
  pressControl(
    readControls(x.p, true)!.find((c) => c.key === 'camera')!,
    x.p,
  );
  assert.equal(x.camera.clicks, 1);
  assert.equal(x.closed(), 0);

  const y = page({ modal: 'camera' });
  pressControl(
    readControls(y.p, true)!.find((c) => c.key === 'mic')!,
    y.p,
  );
  assert.equal(y.closed(), 0);
  assert.equal(y.mic.clicks, 1);
});

const view = { width: 400, height: 800, top: 45, bottom: 34 };
const size = { width: 300, height: 56 };

test('a moved pill is kept wholly on screen, below the bar and above the home indicator', () => {
  // Dragged off to the left and down: pulled back in.
  const low = clampSpot({ x: 0, y: 0 }, size, view);
  assert.equal(low.x * view.width, 158);
  assert.equal(low.y * view.height, 42);
  // Dragged up past the bar and off to the right.
  const high = clampSpot({ x: 1, y: 1 }, size, view);
  assert.equal(high.x * view.width, 242);
  assert.equal(high.y * view.height, 800 - 45 - 56 - 8);
});

test('a place already on screen is left alone', () => {
  const spot = { x: 0.5, y: 0.25 };
  assert.deepEqual(clampSpot(spot, size, view), spot);
});

test('a pill nearly as wide as the screen has almost no room to move sideways', () => {
  const wide = clampSpot({ x: 0.9, y: 0.1 }, { width: 500, height: 56 }, view);
  assert.equal(wide.x * view.width, 258);
});
