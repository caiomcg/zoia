import { translate, type Language } from '@desktop/shared/i18n';
import { createPill, readControls, type Page } from './pill.ts';
import { layoutFor, NOT_A_PANE, OPENS_PANE, type Layout, type View } from './layout.ts';

/**
 * The part of the responsive layout that CSS cannot do (ADR 0061): whether a
 * phone's list of channels and chats is open over the pane, and the buttons
 * that change it (one at the top right on a phone, one folding the list on a
 * tablet). It sets `data-layout`, `data-view` and `data-display-capture` on
 * the root element and responsive.css does the rest. The renderer's own components are not touched: it reads the
 * page, and clicks the controls the renderer already has.
 */
export function installResponsiveLayout(): void {
  const root = document.documentElement;
  let view: View = 'list';

  // The phone's menu button, the tablet's fold button, and what dims the pane
  // behind an open drawer, which closes it when tapped.
  const menu = button('zoia-menu', '');
  const toggle = button('zoia-rail-toggle', '');
  const scrim = document.createElement('div');
  scrim.className = 'zoia-scrim';
  scrim.hidden = true;
  document.body.append(scrim, menu, toggle);

  const page: Page = {
    inChannel: () => document.querySelector('.voice-panel') !== null,
    one: (selector) => document.querySelector<HTMLButtonElement>(selector),
    all: (selector) => [...document.querySelectorAll<HTMLButtonElement>(selector)],
    // Both dialogs are a `.picker-backdrop`; one that is fading out no longer counts.
    modal: () => {
      const open = document.querySelector('.picker-backdrop:not(.closing)');
      if (!open) return null;
      if (open.querySelector('.camera-dialog')) return 'camera';
      return open.querySelector('.picker') ? 'screen' : null;
    },
    // A tap on the backdrop itself is what closes either.
    closeModal: () =>
      document.querySelector<HTMLElement>('.picker-backdrop:not(.closing)')?.click(),
  };
  const pill = createPill(
    page,
    () => translate((document.documentElement.lang as Language) || 'en', 'common.close'),
    () => translate((document.documentElement.lang as Language) || 'en', 'voice.connected'),
  );

  const language = () => document.documentElement.lang as Language;
  const label = (key: 'sidebar.collapse' | 'sidebar.expand') => translate(language() || 'en', key);

  function layout(): Layout {
    return layoutFor(window.innerWidth);
  }

  function setView(next: View): void {
    view = next;
    sync();
  }

  function sidebar(): HTMLElement | null {
    return document.querySelector<HTMLElement>('.sidebar');
  }

  /** The renderer's own control for opening and closing the sidebar. */
  function toggleSidebar(): void {
    const edge = document.querySelector<HTMLElement>('.sidebar-resize');
    edge?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  }

  function sync(): void {
    const current = layout();
    root.dataset.layout = current;
    root.dataset.view = view;
    // Left for styling; the picker itself explains why a phone cannot share.
    root.dataset.displayCapture = canCaptureDisplay() ? 'yes' : 'no';
    const inApp = document.querySelector('.app') !== null;
    const side = sidebar();
    const collapsed = side?.classList.contains('collapsed') ?? false;

    // A phone's list is the whole screen: there is no rail to fall back to.
    if (current === 'compact' && collapsed) toggleSidebar();

    const drawerOpen = view === 'list';
    menu.hidden = !(inApp && current === 'compact');
    menu.textContent = drawerOpen ? '✕' : '☰';
    menu.setAttribute('aria-expanded', String(drawerOpen));
    const verb = label(drawerOpen ? 'sidebar.collapse' : 'sidebar.expand');
    menu.setAttribute('aria-label', verb);
    menu.title = verb;
    scrim.hidden = !(inApp && current === 'compact' && drawerOpen);

    // The phone's voice controls: over the pane, and never under the menu.
    root.dataset.pane = document.querySelector('.main.chat-full') ? 'chat' : 'stage';
    pill.update(
      inApp ? readControls(page, canCaptureDisplay()) : null,
      inApp && current === 'compact' && !drawerOpen,
    );
    toggle.hidden = !(inApp && current === 'medium' && side !== null);
    const next = label(collapsed ? 'sidebar.expand' : 'sidebar.collapse');
    toggle.setAttribute('aria-label', next);
    toggle.title = next;
    // The list is on the right: opening it is leftwards, folding it rightwards.
    toggle.textContent = collapsed ? '«' : '»';
  }

  menu.addEventListener('click', () => setView(view === 'list' ? 'pane' : 'list'));
  scrim.addEventListener('click', () => setView('pane'));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && layout() === 'compact' && view === 'list') setView('pane');
  });
  toggle.addEventListener('click', () => {
    toggleSidebar();
    requestAnimationFrame(sync);
  });

  // Capture phase: the renderer's own handlers run after, and the click is
  // still theirs. Only a phone leaves the list when a row is chosen.
  document.addEventListener(
    'click',
    (event) => {
      if (layout() !== 'compact' || !(event.target instanceof Element)) return;
      if (event.target.closest(NOT_A_PANE)) return;
      if (event.target.closest(OPENS_PANE)) setView('pane');
    },
    true,
  );

  // A chat can also be opened from outside the list: the bell's notifications.
  // Then the pane's own tab changes. Only a recent touch or key counts, so the
  // app opening a channel by itself, at start, does not take the list away.
  let lastGesture = 0;
  const touched = () => (lastGesture = Date.now());
  for (const type of ['pointerdown', 'keydown']) {
    document.addEventListener(type, touched, true);
  }
  let shown = '';
  const paneSignature = () =>
    `${document.querySelector('.main')?.className ?? ''}|${
      document.querySelector('.main-tab.current')?.textContent ?? ''
    }`;
  function followPane(): void {
    const now = paneSignature();
    const changed = now !== shown;
    shown = now;
    if (changed && layout() === 'compact' && view === 'list' && Date.now() - lastGesture < 2000) {
      view = 'pane';
    }
  }

  // The renderer changes the page without telling us (signing out removes the
  // list, a language change relabels the buttons), so look again when it does.
  let queued = false;
  const again = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      // Back to the list once the app is gone: the next sign-in starts there.
      if (document.querySelector('.app') === null) view = 'list';
      followPane();
      sync();
    });
  };
  new MutationObserver(again).observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['class', 'lang', 'aria-pressed', 'aria-label', 'disabled'],
  });
  new MutationObserver(again).observe(root, { attributes: true, attributeFilter: ['lang'] });
  window.addEventListener('resize', again);
  window.addEventListener('orientationchange', again);
  sync();
}

/** Whether this browser can share a screen at all: no phone's can. */
function canCaptureDisplay(): boolean {
  return typeof navigator.mediaDevices?.getDisplayMedia === 'function';
}

function button(className: string, text: string): HTMLButtonElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = className;
  el.textContent = text;
  el.hidden = true;
  return el;
}
