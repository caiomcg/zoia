import { parseSse, toChatEvent } from '@desktop/main/chat-sse';
import { translate } from '@desktop/shared/i18n';
import { applyWebDefaults } from './defaults.ts';
import { createChat } from './chat.ts';
import { createAdmin } from './admin.ts';
import { createApp, platformOf } from './app.ts';
import { deviceNameOf } from './device-name.ts';
import { createHttp } from './http.ts';
import { createHost } from './host.ts';
import { createLanguage } from './language.ts';
import { createRooms } from './rooms.ts';
import { createSession } from './session.ts';
import { createBridge } from './unavailable.ts';

/** The browser's own storage, or null where it is blocked (a private window). */
function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * The web host's `window.zoia` (ADR 0061): the same interface the desktop app's
 * preload exposes, over `fetch`, cookies and `EventSource`. Each namespace is
 * built in its own file and listed here; what is not yet is `unavailable`.
 */
export function installWebBridge(): void {
  applyWebDefaults(storage());
  const http = createHttp((input, init) => fetch(input, init));
  const language = createLanguage({ storage: storage(), locales: () => navigator.languages });
  const { pairing, account } = createSession({
    ...http,
    origin: location.origin,
    deviceName: () => deviceNameOf(navigator.userAgent, navigator.maxTouchPoints),
    say: (key, vars) => translate(language.current(), key, vars),
  });

  window.zoia = createBridge({
    ...createHost(
      http,
      {
        Notification: 'Notification' in window ? window.Notification : undefined,
        focus: () => window.focus(),
      },
      __WEB_VERSION__,
      () => translate(language.current(), 'picker.screenMode'),
    ),
    pairing,
    account,
    ...createRooms(http),
    ...createAdmin(http),
    ...createChat(http, { parseSse, toChatEvent }),
    language: language.api,
    app: createApp({ version: __WEB_VERSION__, platform: platformOf(navigator.userAgent) }),
  });
}
