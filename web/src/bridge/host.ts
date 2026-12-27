import type { ZoiaBridge } from '@desktop/preload/index.d';
import type { SourceInfo, UpdaterConfig } from '@desktop/shared/ipc';
import type { Http } from './http.ts';
import { WebBridgeUnavailable } from './unavailable.ts';

/**
 * The parts of `window.zoia` that only mean something to the desktop app:
 * global shortcuts, picking a window, the hardware encoder, the updater, the
 * tray. A page can do none of them (ADR 0061: on the web, what a browser
 * cannot run is disregarded), so each answers as a machine without that
 * ability would: nothing available, nothing to list, nothing to change. The
 * renderer already handles those answers, since a desktop without a GPU or
 * without the input hook gets the same ones.
 *
 * Broadcasting from a browser is a separate path over `getDisplayMedia`, so
 * `encoder`, `nativeVideo` and `audio` refuse to start here, by name, if
 * anything reaches for them. `sources` lists the one thing a page can share.
 */

/** Starting a desktop capture is refused by name, so a stray call is found. */
const refuse = (name: string) => () => Promise.reject(new WebBridgeUnavailable(name));

const noUpdates: UpdaterConfig = { repository: '', checkOnStartup: false, autoInstall: false };

/** Only what the browser itself offers: it shows a notification where it may. */
export interface NotifyDeps {
  /** `Notification`, or undefined where the browser has none (an iPhone outside a home-screen app). */
  Notification?: typeof Notification;
  focus(): void;
}

export function createNotify(deps: NotifyDeps): ZoiaBridge['notify'] {
  const clicks = new Set<(id: number) => void>();
  return {
    async show(id, title, body) {
      const Api = deps.Notification;
      if (!Api) return false;
      try {
        // Asking only works from a tap; where it was not, the answer is no.
        const permission =
          Api.permission === 'default' ? await Api.requestPermission() : Api.permission;
        if (permission !== 'granted') return false;
        const shown = new Api(title, { body, tag: String(id) });
        shown.onclick = () => {
          deps.focus();
          shown.close();
          for (const cb of clicks) cb(id);
        };
        return true;
      } catch {
        return false;
      }
    },
    onClick(cb) {
      clicks.add(cb);
      return () => {
        clicks.delete(cb);
      };
    },
  };
}

export function createHost(
  { call }: Http,
  notify: NotifyDeps,
  version: string,
  /** What viewers are told is being shared: the page cannot know which window. */
  sharedName: () => string,
): Partial<ZoiaBridge> {
  // A browser never lists its windows: it asks, in its own picker, when the
  // capture starts (`getDisplayMedia`). So there is one thing to choose here,
  // and choosing it is what opens the browser's.
  const display = (): SourceInfo => ({
    id: 'web:display',
    name: sharedName(),
    kind: 'screen',
    thumbnailDataUrl: '',
    processId: null,
    processPath: null,
    hwnd: null,
    displayId: null,
  });
  return {
    notify: createNotify(notify),
    shortcuts: {
      get: async () => ({
        available: false,
        bindings: { pushToTalk: null, toggleMute: null, toggleDeafen: null },
      }),
      record: async () => null,
      cancel: async () => {},
      clear: async () => ({
        available: false,
        bindings: { pushToTalk: null, toggleMute: null, toggleDeafen: null },
      }),
      onFire: () => () => {},
    },
    soundboard: {
      // Myinstants is read by the desktop's main process; there is none here.
      search: async () => null,
      sound: async () => null,
    },
    browserVideo: {
      status: async () => [],
      fix: async () => ({ ok: false, reason: 'unsupported' }),
      undo: async () => ({ ok: false, reason: 'unsupported' }),
    },
    // Broadcasting from a page is its own path; these only let the screens that
    // listen and clean up mount quietly. Starting anything still fails by name.
    sources: {
      list: async () => [display()],
      instant: async () => [display()],
      select: async () => {},
      title: async () => null,
      league: async () => ({ game: null, client: null }),
      windows: async () => [],
      // Which apps could lend a screen its sound is the desktop's to know (ADR 0060).
      soundApps: async () => [],
    },
    encoder: { start: refuse('encoder.start'), stop: async () => {}, onStatus: () => () => {} },
    nativeVideo: {
      start: refuse('nativeVideo.start'),
      stop: async () => {},
      requestKeyframe: async () => {},
      setBitrate: async () => {},
      stats: async () => null,
      onError: () => () => {},
    },
    audio: { start: refuse('audio.start'), stop: async () => {}, onChunk: () => () => {} },
    gpu: {
      status: async () => ({
        hardwareEncoder: false,
        windowCapture: false,
        encoderReason: 'web',
        adapter: '',
        gpuVendor: '',
        gpuEncoder: 'none',
      }),
    },
    updater: {
      // A page is updated by being loaded again; there is nothing to install.
      config: async () => noUpdates,
      save: async () => noUpdates,
      reset: async () => noUpdates,
      check: async () => ({ status: 'disabled' }),
      install: async () => {},
      openInstaller: async () => {},
      releaseNotes: async () => null,
    },
    tray: {
      closeToTray: async () => false,
      setCloseToTray: async () => false,
    },
    devTools: {
      isEnabled: async () => false,
      setEnabled: async () => false,
      open: async () => {},
    },
    // A crash goes to the server, as on the desktop, and never throws: a
    // reporter that failed would be one more crash nobody could see.
    report: (entry) => {
      void call('/api/report', {
        method: 'POST',
        body: JSON.stringify({ ...entry, appVersion: version }),
      }).catch(() => undefined);
    },
  };
}
