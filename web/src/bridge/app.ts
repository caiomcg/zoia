import type { ZoiaBridge } from '@desktop/preload/index.d';

type Platform = ZoiaBridge['app']['platform'];

/**
 * What the renderer branches on, not the browser's real OS. It reads this to
 * pick the shortcut label (`darwin` is "Cmd") and to switch on application
 * audio, which is `win32` only, and which no browser can capture. So Apple
 * devices are `darwin`, and everything else `linux`, Windows included, so the
 * desktop-only paths stay off. The broadcast no longer reads it (it asks its
 * capture profile, ADR 0061); only labels do, and it goes away with them.
 */
export function platformOf(userAgent: string): Platform {
  return /iPhone|iPad|iPod|Macintosh|Mac OS X/.test(userAgent) ? 'darwin' : 'linux';
}

export function createApp(deps: { version: string; platform: Platform }): ZoiaBridge['app'] {
  return {
    version: async () => deps.version,
    // There is no administrator to be, no process to relaunch and no system
    // emoji panel to open from a page.
    elevated: async () => false,
    restartUnelevated: async () => false,
    emojiPanel: async () => {},
    platform: deps.platform,
    browserCapture: true,
  };
}
