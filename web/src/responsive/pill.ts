/**
 * The phone's floating voice controls: mute, deafen, camera, screen and leave,
 * in a pill over the pane while you are in a channel, so they are always at
 * hand and not behind the menu. It is a second face for the renderer's own
 * buttons in the sidebar's voice bar: it reads their state and their (already
 * translated) names, and a tap on the pill taps the real button. Nothing about
 * what a control does lives here, so it cannot drift from the desktop's.
 */

export type ControlKey = 'screen' | 'mic' | 'deafen' | 'camera' | 'leave';

export interface Control {
  key: ControlKey;
  label: string;
  /** Muted, deafened, or sharing: the button is `aria-pressed`. */
  pressed: boolean;
  disabled: boolean;
  press(): void;
}

/** The little of a DOM element this reads, so it can be tested without a DOM. */
export interface ButtonLike {
  getAttribute(name: string): string | null;
  disabled?: boolean;
  click(): void;
}

export interface Page {
  /** The voice panel: there only while you are in a channel. */
  inChannel(): boolean;
  /** The dialog open now, if any: the camera's, or the screen's picker. */
  modal(): 'camera' | 'screen' | null;
  /** Closes it, as a tap outside it does. */
  closeModal(): void;
  one(selector: string): ButtonLike | null;
  all(selector: string): ButtonLike[];
}

const control = (key: ControlKey, button: ButtonLike | null | undefined): Control | null =>
  button
    ? {
        key,
        label: button.getAttribute('aria-label') ?? button.getAttribute('title') ?? '',
        pressed: button.getAttribute('aria-pressed') === 'true',
        disabled: Boolean(button.disabled),
        press: () => button.click(),
      }
    : null;

/**
 * What the pill offers now, in order, or null when you are in no channel.
 * `screen` only where the browser can capture one.
 */
export function readControls(page: Page, canShareScreen: boolean): Control[] | null {
  if (!page.inChannel()) return null;
  const [screen, camera] = page.all('.voice-share.wide .voice-share-button');
  const mains = page.all('.sidebar-voice-group > .sidebar-voice-main');
  return [
    canShareScreen ? control('screen', screen) : null,
    control('mic', mains[0]),
    control('deafen', mains[1]),
    control('camera', camera),
    control('leave', page.one('.sidebar-leave')),
  ].filter((c): c is Control => c !== null);
}

/**
 * A tap on the pill. Camera and screen each open a dialog, so a second tap on
 * the one whose dialog is open closes it, and a tap on the other one swaps the
 * dialog for its own. Everything else just taps the real button.
 */
export function pressControl(control: Control, page: Page): void {
  const kind = control.key === 'camera' || control.key === 'screen' ? control.key : null;
  const open = kind ? page.modal() : null;
  if (open) {
    page.closeModal();
    if (open === kind) return;
  }
  control.press();
}

/** Where the pill rests once moved: its centre across the width, its bottom up the height, as fractions. */
export interface Spot {
  x: number;
  y: number;
}

/** The nearest place on screen to `spot` that keeps the whole pill in view. */
export function clampSpot(
  spot: Spot,
  size: { width: number; height: number },
  view: { width: number; height: number; top: number; bottom: number },
): Spot {
  const margin = 8;
  const half = size.width / 2 + margin;
  const x = Math.min(Math.max(spot.x * view.width, half), Math.max(half, view.width - half));
  const lowest = view.bottom + margin;
  const highest = Math.max(lowest, view.height - view.top - size.height - margin);
  const y = Math.min(Math.max(spot.y * view.height, lowest), highest);
  return { x: x / view.width, y: y / view.height };
}

/** Changes with what the pill would show, so it is only redrawn when it must be. */
export const signature = (controls: Control[]): string =>
  controls.map((c) => `${c.key}:${c.pressed ? 1 : 0}${c.disabled ? 'd' : ''}:${c.label}`).join('|');

/** An icon is a list of shapes, built as elements: nothing here is ever parsed as markup. */
type Shape = [tag: 'rect' | 'path' | 'circle', attrs: Record<string, string>];

const ICONS: Record<string, Shape[]> = {
  screen: [
    ['rect', { x: '2.5', y: '4', width: '19', height: '13', rx: '2' }],
    ['path', { d: 'M8 20.5h8' }],
  ],
  mic: [
    ['rect', { x: '9', y: '3', width: '6', height: '11', rx: '3' }],
    ['path', { d: 'M5 11a7 7 0 0 0 14 0M12 18v3' }],
  ],
  micOff: [
    ['rect', { x: '9', y: '3', width: '6', height: '11', rx: '3' }],
    ['path', { d: 'M5 11a7 7 0 0 0 14 0M12 18v3M3 3l18 18' }],
  ],
  deafen: [['path', { d: 'M4 14a8 8 0 0 1 16 0M4 14v4h3v-5H4zM20 14v4h-3v-5h3z' }]],
  deafenOff: [['path', { d: 'M4 14a8 8 0 0 1 16 0M4 14v4h3v-5H4zM20 14v4h-3v-5h3zM3 3l18 18' }]],
  camera: [
    ['rect', { x: '3', y: '6', width: '13', height: '12', rx: '2' }],
    ['path', { d: 'M16 10l5-3v10l-5-3' }],
  ],
  leave: [['path', { d: 'M3 14c5-5 13-5 18 0l-3 3-3-2v-2a10 10 0 0 0-6 0v2l-3 2z' }]],
};

const SVG = 'http://www.w3.org/2000/svg';

function icon(shapes: Shape[]): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const [tag, attrs] of shapes) {
    const el = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
    svg.append(el);
  }
  return svg;
}

function iconFor(c: Control): string {
  if (c.key === 'mic') return c.pressed ? 'micOff' : 'mic';
  if (c.key === 'deafen') return c.pressed ? 'deafenOff' : 'deafen';
  return c.key;
}

const STORAGE_KEY = 'zoia.web.voicePillFolded';
const SPOT_KEY = 'zoia.web.voicePillSpot';

function readFolded(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function readSpot(): Spot | null {
  try {
    const raw = JSON.parse(localStorage.getItem(SPOT_KEY) ?? 'null') as Partial<Spot> | null;
    return raw && Number.isFinite(raw.x) && Number.isFinite(raw.y) ? (raw as Spot) : null;
  } catch {
    return null;
  }
}

function remember(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Remembering is a convenience.
  }
}

const GRIP: Shape[] = [
  ['circle', { cx: '9', cy: '6', r: '1.6' }],
  ['circle', { cx: '15', cy: '6', r: '1.6' }],
  ['circle', { cx: '9', cy: '12', r: '1.6' }],
  ['circle', { cx: '15', cy: '12', r: '1.6' }],
  ['circle', { cx: '9', cy: '18', r: '1.6' }],
  ['circle', { cx: '15', cy: '18', r: '1.6' }],
];
const CHEVRON: Shape[] = [['path', { d: 'M6 10l6 6 6-6' }]];

let probe: HTMLElement | null = null;

/** The home indicator's height, which only the browser can resolve: `env()` is not readable as a number. */
function safeAreaBottom(): number {
  if (!probe) {
    probe = document.createElement('div');
    probe.style.cssText =
      'position:fixed;visibility:hidden;pointer-events:none;padding-bottom:env(safe-area-inset-bottom,0px)';
    document.body.append(probe);
  }
  return Number.parseFloat(getComputedStyle(probe).paddingBottom) || 0;
}

/** The pill and its folded bubble, on the page. `update` shows or hides them. */
export function createPill(page: Page, closeLabel: () => string, connectedLabel: () => string) {
  let folded = readFolded();
  let spot = readSpot();
  let last = '';
  let controls: Control[] = [];
  let wanted = false;

  const pill = document.createElement('div');
  pill.className = 'zoia-pill';
  pill.setAttribute('role', 'toolbar');
  const bubble = document.createElement('button');
  bubble.type = 'button';
  bubble.className = 'zoia-bubble';
  pill.hidden = true;
  bubble.hidden = true;
  document.body.append(pill, bubble);

  /** The pill's own place, or where the stylesheet puts it when it was never moved. */
  function place(): void {
    if (!spot || pill.hidden) {
      pill.style.removeProperty('left');
      pill.style.removeProperty('bottom');
      return;
    }
    const topBar = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0;
    const safeBottom = safeAreaBottom();
    const rect = pill.getBoundingClientRect();
    const view = {
      width: window.innerWidth,
      height: window.innerHeight,
      top: topBar,
      bottom: safeBottom,
    };
    const at = clampSpot(spot, { width: rect.width, height: rect.height }, view);
    pill.style.left = `${at.x * view.width}px`;
    pill.style.bottom = `${at.y * view.height}px`;
  }

  /** Shrinks toward the bubble, or grows out of it: the origin is where the bubble is. */
  function aim(): void {
    const from = pill.getBoundingClientRect();
    const to = bubble.getBoundingClientRect();
    if (!from.width || !to.width) return;
    const x = to.left + to.width / 2 - from.left;
    const y = to.top + to.height / 2 - from.top;
    pill.style.transformOrigin = `${x}px ${y}px`;
  }

  function reveal(): void {
    pill.dataset.open = String(!folded);
    bubble.dataset.open = String(folded);
    pill.inert = folded;
    bubble.inert = !folded;
  }

  function startDrag(event: PointerEvent): void {
    event.preventDefault();
    const grip = event.currentTarget as HTMLElement;
    grip.setPointerCapture(event.pointerId);
    pill.classList.add('dragging');
    const rect = pill.getBoundingClientRect();
    const dx = event.clientX - (rect.left + rect.width / 2);
    const dy = event.clientY - rect.bottom;
    const move = (e: PointerEvent) => {
      spot = {
        x: (e.clientX - dx) / window.innerWidth,
        y: (window.innerHeight - (e.clientY - dy)) / window.innerHeight,
      };
      place();
    };
    const end = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', end);
      grip.removeEventListener('pointercancel', end);
      pill.classList.remove('dragging');
      if (spot) remember(SPOT_KEY, JSON.stringify(spot));
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
  }

  function draw(): void {
    pill.replaceChildren();
    const grip = document.createElement('span');
    grip.className = 'zoia-pill-grip';
    grip.append(icon(GRIP));
    grip.addEventListener('pointerdown', startDrag);
    // Back to where it started.
    grip.addEventListener('dblclick', () => {
      spot = null;
      remember(SPOT_KEY, null);
      place();
    });
    pill.append(grip);
    for (const c of controls) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `zoia-pill-button ${c.key}${c.pressed ? ' pressed' : ''}`;
      b.disabled = c.disabled;
      b.title = c.label;
      b.setAttribute('aria-label', c.label);
      if (c.key !== 'leave') b.setAttribute('aria-pressed', String(c.pressed));
      b.append(icon(ICONS[iconFor(c)] ?? []));
      b.addEventListener('click', () => pressControl(c, page));
      pill.append(b);
    }
    const fold = document.createElement('button');
    fold.type = 'button';
    fold.className = 'zoia-pill-fold';
    fold.setAttribute('aria-label', closeLabel());
    fold.title = closeLabel();
    fold.append(icon(CHEVRON));
    fold.addEventListener('click', () => {
      aim();
      folded = true;
      remember(STORAGE_KEY, 'true');
      reveal();
    });
    pill.append(fold);

    const mic = controls.find((c) => c.key === 'mic');
    bubble.replaceChildren(icon(ICONS[mic?.pressed ? 'micOff' : 'mic'] ?? []));
    bubble.classList.toggle('pressed', Boolean(mic?.pressed));
    const dot = document.createElement('span');
    dot.className = 'zoia-bubble-dot';
    bubble.append(dot);
    bubble.setAttribute('aria-label', connectedLabel());
    bubble.title = connectedLabel();
  }

  bubble.addEventListener('click', () => {
    aim();
    folded = false;
    remember(STORAGE_KEY, 'false');
    reveal();
  });

  window.addEventListener('resize', () => place());

  return {
    /** `next` is null out of a channel. Shown only when `on` (a phone, menu closed). */
    update(next: Control[] | null, on: boolean): void {
      controls = next ?? [];
      const sig = next ? signature(next) : '';
      if (sig !== last) {
        last = sig;
        if (next) draw();
      }
      const show = on && next !== null && next.length > 0;
      if (show !== wanted) {
        wanted = show;
        pill.hidden = !show;
        bubble.hidden = !show;
        if (show) {
          // Appearing, it does not animate: it is just there.
          pill.classList.add('settling');
          reveal();
          place();
          requestAnimationFrame(() => pill.classList.remove('settling'));
        }
      } else if (show && sig !== '') {
        place();
      }
    },
  };
}
