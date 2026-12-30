import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  MessageChannelMain,
  Notification,
  type MessagePortMain,
  powerMonitor,
  screen,
  session,
  shell,
  systemPreferences,
} from 'electron';
import { join } from 'node:path';
import * as pairing from './pairing';
import * as config from './config';
import * as api from './api';
import { isElevated, restartUnelevated } from './elevation';
import * as sources from './sources';
import { browserVideoStatus, setBrowserVideoFix } from './browser-video';
import * as audioCapture from './audio';
import * as encoder from './encoder';
import * as capture from './capture';
import { createChatStream } from './chat-stream';
import { createIdleWatch } from './idle-watch';
import { copyMedia, handleMediaScheme, registerMediaScheme, saveMedia } from './chat-media';
import { getCloseToTray, installTray, setCloseToTray, showWindow } from './tray';
import { isDevToolsEnabled, openDevTools, setDevToolsEnabled } from './devtools';
import * as language from './language';
import * as shortcuts from './shortcuts';
import * as soundboard from './soundboard';
import { isShortcutAction } from '../shared/shortcuts';
import type { ShareSound } from '../shared/share-sound';
import { isLanguagePreference } from '../shared/i18n';
import {
  CHAT_MEDIA_MAX_BYTES,
  CUSTOM_EMOJI_MAX_BYTES,
  IDLE_AWAY_MS,
  IPC,
  MAIN_SHARE,
  PRESENCES,
  SECOND_SHARE,
} from '../shared/ipc';
import type {
  Birthday,
  ChatSendExtras,
  GpuStatus,
  ScheduledEventInput,
  ShareSlot,
} from '../shared/ipc';
import {
  checkForUpdate,
  getUpdaterConfig,
  installCurrentUpdate,
  currentReleaseNotes,
  resetUpdaterConfig,
  runUpdateCheck,
  saveUpdaterConfig,
  startUpdater,
  stopUpdater,
} from './updater';

// A separate profile — its own sign-in, settings and logs — for trying a
// build against another server without touching the everyday one. Set before
// anything reads a path, and before the single-instance lock, which is per
// profile: two profiles can run side by side, as an admin and a second user.
if (process.env.ZOIA_USER_DATA) app.setPath('userData', process.env.ZOIA_USER_DATA);

// Chat photos and videos load from a scheme of our own; see chat-media.ts.
registerMediaScheme();

let mainWindow: BrowserWindow | null = null;

/**
 * GPU switches for the capture/compositing path.
 *
 * Note on hardware *encoding*: it does not happen here, and these switches
 * cannot make it happen. Measured on this machine (RTX 4070 SUPER, driver
 * 32.0.16.1047): navigator.mediaCapabilities.encodingInfo() reports
 * powerEfficient=false for H.264, VP8, VP9 and AV1 at every resolution, and
 * a live broadcast reports encoderImplementation "OpenH264". Stock Chrome on
 * the same machine reports exactly the same, so this is Chromium's WebRTC
 * stack rather than anything Electron or this app does. Getting NVENC would
 * mean encoding natively and bypassing Chromium's WebRTC encoder entirely.
 *
 * Software H.264 sustains 1080p60 at ~12Mbps here; 4K is where it hurts.
 *
 * Chromium will fall back to *software* H.264 without complaining, and at
 * 1080p60 (let alone 4K) that pins several CPU cores — which shows up as
 * laggy, blurry video for viewers and, because the same process relays
 * captured audio over IPC, as periodic gaps in that audio too. Both symptoms
 * have one cause.
 *
 * These switches must be set before app ready, which is why this runs at
 * module scope.
 */
function requestHardwareEncoding(): void {
  app.commandLine.appendSwitch('ignore-gpu-blocklist');

  // Chromium throttles renderers that are not in the foreground: timers are
  // clamped, rendering is suspended, and occluded windows get backgrounded
  // outright. For an ordinary app that saves battery. For this one it stops
  // the broadcast, because the capture and encode loop lives in the renderer
  // — and the moment you share a window you switch *to* that window, putting
  // Zoia in the background. That is the stream halting when a window goes to
  // the background.
  app.commandLine.appendSwitch('disable-background-timer-throttling');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

  // ANGLE on D3D11 is what lets the GPU process come up at all on Windows;
  // being explicit avoids falling back to the basic render driver. There is
  // no D3D11 on macOS, where ANGLE's own default (Metal) is the right one.
  if (process.platform === 'win32') app.commandLine.appendSwitch('use-angle', 'd3d11');

  // Suppress Chromium/WebRTC internal C++ error spam (e.g. WGC CreateForWindow on invisible/tray windows)
  app.commandLine.appendSwitch('log-level', '3');

  // Windows Graphics Capture is deliberately left ENABLED (it is the default).
  // It hands frames over as D3D11 textures that can go straight into the
  // hardware encoder; the older GDI/DXGI capturer produces CPU-side frames,
  // and forcing that path was measured to leave WebRTC encoding in software
  // (encoderImplementation: OpenH264) on a machine whose chrome://gpu reports
  // "Video Encode: Hardware accelerated". The WGC "Source is not capturable"
  // errors in the log come from enumerating thumbnails for windows that
  // cannot be grabbed, not from the live broadcast, which kept running.
}

requestHardwareEncoding();

let gpuStatus: GpuStatus = {
  hardwareEncoder: false,
  windowCapture: false,
  encoderReason: null,
  adapter: 'unknown',
  gpuVendor: 'unknown',
  gpuEncoder: 'none',
};

/**
 * Reports what the GPU actually ended up doing, rather than assuming. The
 * adapter name is the part that matters most when encoding is unexpectedly
 * software: a real discrete GPU means a flag or blocklist problem, while
 * "Microsoft Basic Render Driver" means Chromium never reached the GPU at
 * all and no encoder flag will help.
 */
async function refreshGpuStatus(): Promise<void> {
  let adapter: string;
  try {
    const info = (await app.getGPUInfo('complete')) as {
      gpuDevice?: Array<{ vendorId?: number; deviceId?: number; active?: boolean }>;
      auxAttributes?: Record<string, unknown>;
    };
    const aux = info.auxAttributes ?? {};
    const described = [aux.glRenderer, aux.glVendor, aux.driverVersion]
      .filter((v): v is string => typeof v === 'string' && v.length > 0)
      .join(' | ');
    const active = (info.gpuDevice ?? []).find((d) => d.active) ?? (info.gpuDevice ?? [])[0];
    const ids = active
      ? `vendor=0x${(active.vendorId ?? 0).toString(16)} device=0x${(active.deviceId ?? 0).toString(16)}`
      : 'no adapter reported';
    adapter = described ? `${ids} | ${described}` : ids;
  } catch (err) {
    adapter = `lookup failed: ${err instanceof Error ? err.message : String(err)}`;
  }

  // Read after getGPUInfo, not before: until the GPU process has answered,
  // every feature reports disabled_software, which is what this log used to
  // say on a machine whose GPU was working fine.
  const features = app.getGPUFeatureStatus();
  const videoEncode = features.video_encode ?? 'unknown';

  const caps = capture.capabilities();
  gpuStatus = {
    hardwareEncoder: caps.hardwareEncoder,
    windowCapture: caps.windowCapture,
    encoderReason: caps.reason,
    // The addon's own view of the adapter is the one that matters, since it is
    // the device the encoder will actually run on. Chromium's is kept because
    // it names the card in a way people recognise.
    adapter: caps.adapter || adapter,
    gpuVendor: caps.vendor,
    gpuEncoder: caps.encoder,
  };
  console.log('[gpu] encoder path:', caps.encoder, 'on', caps.vendor, caps.adapter);
  if (caps.reason) console.log('[gpu]', caps.reason);
  const outdated = capture.outdatedAddon();
  if (outdated) console.warn('[gpu]', outdated);

  console.log('[gpu] video_encode:', videoEncode);
  console.log('[gpu] video_decode:', features.video_decode ?? 'unknown');
  console.log('[gpu] gpu_compositing:', features.gpu_compositing ?? 'unknown');
  console.log('[gpu] adapter:', adapter);
}

/**
 * macOS gates every capture behind the Screen Recording permission. Without
 * it desktopCapturer still answers, but with windows that have no titles and
 * thumbnails of the wallpaper, and sharing looks broken rather than refused —
 * so the state is written to the log, where a report will carry it.
 */
function logScreenRecordingAccess(): void {
  const status = systemPreferences.getMediaAccessStatus('screen');
  console.log('[mac] screen recording permission:', status);
  if (status === 'denied' || status === 'restricted') {
    console.warn(
      '[mac] Screen Recording is not allowed. Enable Zoia in System Settings > ' +
        'Privacy & Security > Screen Recording, then restart it.',
    );
  }
}

/** window.open names that get the picture-in-picture player window. */
const PIP_FRAME_PREFIX = 'zoia-pip';

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#0b0c0e',
    // No menu at all, rather than one hidden until Alt is pressed: the app
    // has nothing to put in it, and what was appearing was Electron's own
    // default with its developer tools.
    autoHideMenuBar: true,
    icon: join(__dirname, '../../build/icon.png'),
    webPreferences: {
      // Must be CJS: see electron.vite.config.ts for why.
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // The per-window counterpart to the switches above: without it this
      // window still gets throttled once it loses focus, which is exactly
      // when a broadcast needs it running.
      backgroundThrottling: false,
    },
  });

  // In development the renderer's console goes to this terminal as well:
  // log-level 3 above silences Chromium's own copy of it, and the renderer is
  // where the WebRTC side of a broadcast runs.
  if (!app.isPackaged) {
    mainWindow.webContents.on('console-message', (event) => {
      console.log(`[renderer] ${event.message}`);
    });
  }

  // Anything the app doesn't render itself opens in the real browser instead
  // of a second Electron window. The one exception is the picture-in-picture
  // player: a blank window the renderer draws into itself (see Popout.tsx).
  // Electron has no Document Picture-in-Picture, and Chromium's own video
  // PiP has no volume control.
  mainWindow.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if (url === 'about:blank' && frameName.startsWith(PIP_FRAME_PREFIX)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 480,
          height: 270,
          minWidth: 240,
          minHeight: 135,
          frame: false,
          alwaysOnTop: true,
          fullscreenable: false,
          maximizable: false,
          backgroundColor: '#000000',
          autoHideMenuBar: true,
          icon: join(__dirname, '../../build/icon.png'),
        },
      };
    }
    // Only the web and mail: a chat link must never open a file or start
    // another app through its URL scheme.
    if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  const owner = mainWindow;
  owner.webContents.on('did-create-window', (child, { frameName }) => {
    if (!frameName.startsWith(PIP_FRAME_PREFIX)) return;
    // Above other windows, games in borderless mode included, and in the
    // bottom-right corner of the screen Zoia is on rather than its middle.
    child.setAlwaysOnTop(true, 'floating');
    const area = screen.getDisplayMatching(owner.getBounds()).workArea;
    const { width, height } = child.getBounds();
    child.setBounds({
      x: area.x + area.width - width - 24,
      y: area.y + area.height - height - 24,
      width,
      height,
    });
    child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    // Not owned by the main window, or it would minimize along with it; so
    // it has to be closed with it instead, or it alone keeps the app running.
    const closeChild = () => {
      if (!child.isDestroyed()) child.close();
    };
    owner.once('closed', closeChild);
    child.once('closed', () => owner.off('closed', closeChild));
  });

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const key = input.key.toLowerCase();
    if (
      input.key === 'F12' ||
      (input.control && input.shift && key === 'i') ||
      // Cmd+Option+I, the macOS spelling of the same shortcut.
      (input.meta && input.alt && key === 'i')
    ) {
      if (isDevToolsEnabled()) {
        mainWindow?.webContents.toggleDevTools();
        event.preventDefault();
      }
    }
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

/**
 * Bumped by every encoder start and stop request, so a start that waits (to
 * retry a failed WHIP connection) can tell it was replaced meanwhile.
 */
let encoderGeneration = 0;

/** A reply and mentions from the window, kept to the shapes the server takes. */
function sendExtras(value: unknown): ChatSendExtras {
  const extras = (value ?? {}) as Record<string, unknown>;
  return {
    ...(typeof extras.replyTo === 'string' ? { replyTo: extras.replyTo } : {}),
    ...(Array.isArray(extras.mentions)
      ? { mentions: extras.mentions.filter((id): id is string => typeof id === 'string') }
      : {}),
  };
}

/** A birthday from the renderer, as numbers; the server judges whether the day exists. */
function birthdayOf(value: unknown): Birthday {
  const { day, month } = (value ?? {}) as { day?: unknown; month?: unknown };
  return { day: Number(day), month: Number(month) };
}

function registerIpc(): void {
  ipcMain.handle(IPC.pairingStatus, () => pairing.getRestoredStatus());

  // ---- accounts (ADR 0031) ----
  // Passwords cross IPC once, on their way to the server, and are never kept.
  ipcMain.handle(IPC.accountSignIn, (_event, server: string, email: string, password: string) =>
    pairing.signIn(String(server), String(email), String(password)),
  );
  ipcMain.handle(
    IPC.accountSignUp,
    (_event, server: string, email: string, password: string, birthday: unknown) =>
      pairing.signUp(String(server), String(email), String(password), birthdayOf(birthday)),
  );
  // Then who this machine is, so the app stops asking for it (ADR 0055).
  ipcMain.handle(IPC.accountBirthday, async (_event, birthday: unknown) => {
    const result = await api.attempt(api.setBirthday(birthdayOf(birthday)));
    if (result.ok) await pairing.refresh();
    return result;
  });
  ipcMain.handle(IPC.accountRedeem, (_event, server: string, code: string, password: string) =>
    pairing.redeem(String(server), String(code), String(password)),
  );
  ipcMain.handle(IPC.accountRefresh, () => pairing.refresh());
  ipcMain.handle(IPC.accountSignOut, () => pairing.signOut());
  ipcMain.handle(IPC.accountPassword, (_event, current: string, next: string) =>
    api.attempt(api.changePassword(String(current), String(next))),
  );
  ipcMain.handle(IPC.accountDevices, () => api.attempt(api.devices().then((r) => r.devices)));
  ipcMain.handle(IPC.accountRemoveDevice, (_event, id: string) =>
    api.attempt(api.removeDevice(String(id))),
  );
  ipcMain.handle(IPC.adminAccounts, () => api.attempt(api.adminAccounts().then((r) => r.accounts)));
  ipcMain.handle(
    IPC.adminAction,
    (_event, id: string, action: string, options?: { role?: unknown; name?: unknown }) =>
      api.attempt(
        api.adminAction(String(id), String(action), {
          ...(options?.role === 'admin' || options?.role === 'user' ? { role: options.role } : {}),
          ...(typeof options?.name === 'string' ? { name: options.name } : {}),
        }),
      ),
  );
  ipcMain.handle(IPC.adminKickDevice, (_event, id: string) =>
    api.attempt(api.adminKickDevice(String(id))),
  );
  ipcMain.handle(IPC.adminMoveDevice, (_event, id: string, channel: string) =>
    api.attempt(api.adminMoveDevice(String(id), String(channel))),
  );

  ipcMain.handle(IPC.getToken, (_event, room?: string) =>
    api.getToken(typeof room === 'string' ? room : undefined),
  );
  ipcMain.handle(IPC.roomsList, () => api.roomsList());
  ipcMain.handle(IPC.roomsCreate, (_event, name: string) => api.roomsCreate(String(name)));
  ipcMain.handle(IPC.roomsRename, (_event, id: string, name: string) =>
    api.roomsRename(String(id), String(name)),
  );
  ipcMain.handle(IPC.roomsRemove, (_event, id: string) => api.roomsRemove(String(id)));
  ipcMain.handle(IPC.roomsSetLimit, (_event, max: unknown) => api.roomsSetLimit(Number(max)));
  ipcMain.handle(IPC.roomsSetAway, (_event, id: unknown) =>
    api.roomsSetAway(typeof id === 'string' ? id : null),
  );

  ipcMain.handle(IPC.gpuStatus, () => gpuStatus);

  ipcMain.handle(IPC.updaterConfigGet, () => getUpdaterConfig());
  ipcMain.handle(IPC.updaterConfigSave, (_event, next) => saveUpdaterConfig(next));
  ipcMain.handle(IPC.updaterConfigReset, () => resetUpdaterConfig());
  ipcMain.handle(IPC.updaterCheck, () => checkForUpdate(true));
  ipcMain.handle(IPC.updaterInstall, () => installCurrentUpdate());
  ipcMain.handle(IPC.updaterReleaseNotes, () => currentReleaseNotes());
  ipcMain.handle(IPC.updaterOpenInstaller, (_event, installerUrl: unknown) => {
    if (typeof installerUrl !== 'string') throw new Error('Installer URL is required');
    const url = new URL(installerUrl);
    if (url.protocol !== 'https:') throw new Error('Installer URL must use HTTPS');
    return shell.openExternal(url.toString());
  });
  ipcMain.handle(IPC.appVersion, () => app.getVersion());
  // Running as administrator, where Windows refuses window capture.
  ipcMain.handle(IPC.appElevated, () => isElevated());
  ipcMain.handle(IPC.appRestartUnelevated, async () => {
    // A development build has no Zoia.exe to reopen, only electron.exe.
    if (!app.isPackaged || !(await isElevated())) return false;
    restartUnelevated(() => app.quit());
    return true;
  });
  // The system's own emoji picker, typing into whatever field has focus.
  ipcMain.handle(IPC.appEmojiPanel, () => {
    if (app.isEmojiPanelSupported()) app.showEmojiPanel();
  });
  const languageState = () => ({
    preference: language.getPreference(),
    language: language.currentLanguage(),
    system: language.systemLanguage(),
  });
  ipcMain.handle(IPC.languageGet, () => languageState());
  ipcMain.handle(IPC.languageSet, (_event, next: unknown) => {
    if (isLanguagePreference(next)) language.setPreference(next);
    return languageState();
  });

  ipcMain.handle(IPC.trayCloseGet, () => getCloseToTray());
  ipcMain.handle(IPC.trayCloseSet, (_event, value: boolean) => setCloseToTray(value === true));
  ipcMain.handle(IPC.devToolsGet, () => isDevToolsEnabled());
  ipcMain.handle(IPC.devToolsSet, (_event, value: boolean) =>
    setDevToolsEnabled(value === true, mainWindow),
  );
  ipcMain.handle(IPC.devToolsOpen, () => {
    if (isDevToolsEnabled()) {
      openDevTools(mainWindow);
    }
  });

  ipcMain.handle(IPC.stageGet, () => api.stageGet());
  ipcMain.handle(IPC.stageClaim, () => api.stageClaim());
  ipcMain.handle(IPC.stageRelease, () => api.stageRelease());
  ipcMain.handle(IPC.voiceJoin, () => api.voiceJoin());
  ipcMain.handle(IPC.voiceLeave, () => api.voiceLeave());
  // Push to talk, mute, deafen and soundboard pads from anywhere (ADR
  // 0039, 0040). The main window is where voice lives, so it is the one told.
  shortcuts.initShortcuts((event) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IPC.shortcutsFire, event);
    }
  });
  ipcMain.handle(IPC.shortcutsGet, () => shortcuts.state());
  ipcMain.handle(IPC.shortcutsRecord, (_event, action: unknown) =>
    isShortcutAction(action) ? shortcuts.record(action) : null,
  );
  ipcMain.handle(IPC.shortcutsCancel, () => shortcuts.cancelRecording());
  ipcMain.handle(IPC.shortcutsClear, (_event, action: unknown) =>
    isShortcutAction(action) ? shortcuts.clear(action) : shortcuts.state(),
  );
  // The soundboard (ADR 0040): Myinstants is read from here, where a page's
  // CORS does not apply, and its files are kept on this machine.
  ipcMain.handle(IPC.soundboardSearch, (_event, query: unknown, page: unknown) =>
    soundboard.search(
      typeof query === 'string' ? query : '',
      typeof page === 'number' && Number.isInteger(page) && page > 0 ? page : 1,
    ),
  );
  ipcMain.handle(IPC.soundboardSound, (_event, url: unknown) => soundboard.sound(url));

  ipcMain.handle(IPC.sourcesList, (_event, fresh?: boolean) => sources.listSources(fresh === true));
  ipcMain.handle(IPC.sourcesInstant, () => sources.instantSources());
  ipcMain.handle(IPC.sourcesLeague, () => sources.findLeagueWindows());
  ipcMain.handle(IPC.sourcesWindows, () => sources.listWindows());
  ipcMain.handle(IPC.sourcesSoundApps, () => sources.listSoundApps());
  ipcMain.handle(IPC.browserVideoStatus, () => browserVideoStatus());
  ipcMain.handle(IPC.browserVideoFix, (_event, id: unknown, on: unknown) =>
    typeof id === 'string'
      ? setBrowserVideoFix(id, on !== false)
      : { ok: false, reason: 'not-found' },
  );
  ipcMain.handle(
    IPC.sourcesSelect,
    (_event, source: { id: string; name: string; processId: number | null }) => {
      sources.selectSource(source);
    },
  );

  ipcMain.handle(IPC.sourcesTitle, (_event, hwnd: number) =>
    typeof hwnd === 'number' ? sources.windowTitle(hwnd) : null,
  );

  ipcMain.handle(IPC.renameDevice, (_event, name: string) => api.renameDevice(name));
  ipcMain.handle(IPC.setAvatar, (_event, bytes: unknown) => {
    if (!(bytes instanceof Uint8Array)) throw new Error('expected image bytes');
    return api.setAvatar(bytes);
  });
  ipcMain.handle(IPC.removeAvatar, () => api.removeAvatar());
  // Admins only, which the server checks: a bot's picture (Settings › Addons).
  ipcMain.handle(IPC.adminBots, () => api.attempt(api.adminBots()));
  ipcMain.handle(IPC.adminSetBotAvatar, (_event, id: unknown, bytes: unknown) => {
    if (typeof id !== 'string' || !(bytes instanceof Uint8Array)) {
      throw new Error('expected a bot and image bytes');
    }
    return api.attempt(api.setBotAvatar(id, bytes));
  });
  ipcMain.handle(IPC.adminRemoveBotAvatar, (_event, id: unknown) =>
    api.attempt(api.removeBotAvatar(String(id))),
  );
  // Broadcast previews (ADR 0056): yours going up, others' coming down.
  ipcMain.handle(IPC.stagePreview, (_event, bytes: unknown) => {
    if (!(bytes instanceof Uint8Array)) throw new Error('expected image bytes');
    return api.stagePreview(bytes);
  });
  ipcMain.handle(IPC.roomsPreview, (_event, room: unknown, identity: unknown, version: unknown) =>
    typeof room === 'string' && typeof identity === 'string' && typeof version === 'string'
      ? api.fetchRoomPreview(room, identity, version)
      : null,
  );
  ipcMain.handle(IPC.avatarGet, (_event, identity: unknown, version: unknown) =>
    typeof identity === 'string' && typeof version === 'string'
      ? api.fetchAvatar(identity, version)
      : null,
  );

  // Whether this machine has gone untouched, which makes its person away
  // (ADR 0038). Watched while the chat's stream runs, since that stream is
  // what puts them on the server at all.
  const idleWatch = createIdleWatch({
    idleMs: () => powerMonitor.getSystemIdleTime() * 1000,
    report: (idle) => api.presenceIdle(idle),
    thresholdMs: IDLE_AWAY_MS,
  });
  powerMonitor.on('lock-screen', () => idleWatch.setLocked(true));
  powerMonitor.on('unlock-screen', () => idleWatch.setLocked(false));

  // Text chat (ADR 0036). The stream runs while the window asks for it; it
  // ends with the session, which signing out ends.
  const chatStream = createChatStream((event) => {
    if (event.type === 'stream' && event.connected) idleWatch.connected();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.chatEvent, event);
  });
  ipcMain.handle(IPC.chatList, () => api.chatList());
  ipcMain.handle(IPC.chatCreate, (_event, name: unknown) => api.chatCreate(String(name)));
  ipcMain.handle(IPC.chatRename, (_event, id: unknown, name: unknown) =>
    api.chatRename(String(id), String(name)),
  );
  ipcMain.handle(IPC.chatRemove, (_event, id: unknown) => api.chatRemove(String(id)));
  ipcMain.handle(IPC.chatSetLimit, (_event, max: unknown) => api.chatSetLimit(Number(max)));
  ipcMain.handle(IPC.chatMessages, (_event, chatId: unknown, before: unknown) =>
    api.chatMessages(String(chatId), typeof before === 'string' ? before : undefined),
  );
  ipcMain.handle(IPC.chatSend, (_event, chatId: unknown, body: unknown, extras: unknown) =>
    api.chatSend(String(chatId), String(body), sendExtras(extras)),
  );
  ipcMain.handle(IPC.chatPeople, () => api.chatPeople());
  ipcMain.handle(IPC.chatDirect, (_event, accountId: unknown) => api.chatDirect(String(accountId)));
  ipcMain.handle(IPC.chatTyping, (_event, chatId: unknown) => api.chatTyping(String(chatId)));
  // Scheduled events (ADR 0050): one channel, the action first, as addons do.
  ipcMain.handle(IPC.schedule, (_event, action: unknown, id: unknown, input: unknown) => {
    const fields = (input && typeof input === 'object' ? input : {}) as ScheduledEventInput;
    switch (action) {
      case 'list':
        return api.schedule.list();
      case 'birthdays':
        return api.schedule.birthdays();
      case 'create':
        return api.schedule.create(fields);
      case 'update':
        return api.schedule.update(String(id), fields);
      case 'remove':
        return api.schedule.remove(String(id));
      case 'rsvp': {
        const answer = (['going', 'maybe', 'no'] as const).find((a) => a === input) ?? null;
        return api.schedule.rsvp(String(id), answer);
      }
      default:
        return { ok: false, error: 'unknown_action' };
    }
  });
  ipcMain.handle(IPC.chatCommands, (_event, chatId: string) => api.chatCommands(String(chatId)));
  // The super admin's addons (ADR 0041). One channel, each action checked
  // here and again by the server, which decides who may.
  ipcMain.handle(IPC.addons, (_event, action: string, id?: unknown, payload?: unknown) => {
    const target = String(id ?? '');
    const record = (value: unknown) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
    switch (action) {
      case 'list':
        return api.addons.list();
      case 'preview':
        return api.addons.preview(target);
      case 'install':
        return api.addons.install(target, String(payload ?? ''));
      case 'enable':
        return api.addons.enable(target);
      case 'disable':
        return api.addons.disable(target);
      case 'update':
        return api.addons.update(target, payload === true);
      case 'uninstall':
        return api.addons.uninstall(target);
      case 'settings':
        return api.addons.settings(target, record(payload));
      case 'commands':
        return api.addons.commands(target, record(payload) as Record<string, string | null>);
      case 'chats':
        return api.addons.chats(
          target,
          Array.isArray(payload) ? payload.filter((c): c is string => typeof c === 'string') : [],
        );
      case 'logs':
        return api.addons.logs(target);
      default:
        return { ok: false, error: 'unknown_action' };
    }
  });
  ipcMain.handle(IPC.chatDeleteMessage, (_event, chatId: unknown, messageId: unknown) =>
    api.chatDeleteMessage(String(chatId), String(messageId)),
  );
  ipcMain.handle(
    IPC.chatEditMessage,
    (_event, chatId: unknown, messageId: unknown, body: unknown, mentions: unknown) =>
      api.chatEditMessage(
        String(chatId),
        String(messageId),
        String(body),
        sendExtras({ mentions }).mentions ?? [],
      ),
  );
  ipcMain.handle(
    IPC.chatReact,
    (_event, chatId: unknown, messageId: unknown, emoji: unknown, on: unknown) =>
      api.chatReact(String(chatId), String(messageId), String(emoji), on !== false),
  );
  ipcMain.handle(
    IPC.chatSendMedia,
    (_event, chatId: unknown, bytes: unknown, name: unknown, caption: unknown, extras: unknown) => {
      if (!(bytes instanceof Uint8Array) || bytes.length > CHAT_MEDIA_MAX_BYTES) {
        return { ok: false, error: 'media_too_large' };
      }
      return api.chatSendMedia(
        String(chatId),
        bytes,
        typeof name === 'string' ? name : '',
        typeof caption === 'string' ? caption : '',
        sendExtras(extras),
      );
    },
  );
  ipcMain.handle(
    IPC.chatSaveMedia,
    (_event, chatId: unknown, mediaId: unknown, name: unknown, type: unknown) =>
      saveMedia(
        mainWindow,
        String(chatId),
        String(mediaId),
        typeof name === 'string' ? name : null,
        String(type),
      ),
  );
  ipcMain.handle(IPC.chatGifs, (_event, query: unknown, page: unknown) =>
    api.chatGifs(
      typeof query === 'string' ? query : '',
      Math.max(1, Math.floor(Number(page) || 1)),
    ),
  );
  // This server's own emoji (ADR 0057).
  ipcMain.handle(IPC.emojiList, () => api.emojiList());
  ipcMain.handle(IPC.emojiAdd, (_event, name: unknown, bytes: unknown) => {
    if (!(bytes instanceof Uint8Array) || bytes.length > CUSTOM_EMOJI_MAX_BYTES) {
      return { ok: false, error: 'emoji_too_large' };
    }
    return api.emojiAdd(String(name), bytes);
  });
  ipcMain.handle(IPC.emojiRemove, (_event, name: unknown) => api.emojiRemove(String(name)));
  ipcMain.handle(IPC.emojiImage, (_event, name: unknown, version: unknown) =>
    typeof name === 'string' && typeof version === 'string'
      ? api.emojiImage(name, version).catch(() => null)
      : null,
  );
  ipcMain.handle(IPC.chatCopyMedia, (_event, chatId: unknown, mediaId: unknown) =>
    copyMedia(String(chatId), String(mediaId)),
  );
  ipcMain.handle(IPC.chatRead, (_event, chatId: unknown, messageId: unknown) =>
    api.chatRead(String(chatId), String(messageId)),
  );
  ipcMain.handle(IPC.chatListen, (_event, on: unknown) => {
    if (on) {
      chatStream.start();
      idleWatch.start();
    } else {
      chatStream.stop();
      idleWatch.stop();
    }
  });
  ipcMain.handle(IPC.presenceGet, () => api.presenceGet());
  ipcMain.handle(IPC.presenceSet, (_event, status: unknown) =>
    PRESENCES.find((p) => p === status)
      ? api.presenceSet(status as (typeof PRESENCES)[number])
      : { ok: false, error: 'invalid_presence' },
  );
  // Windows' own notifications (see renderer/notify/notify.ts). Silent: Zoia
  // plays its own sounds. A click brings the window forward and tells it which.
  ipcMain.handle(IPC.notifyShow, (_event, id: unknown, title: unknown, body: unknown) => {
    if (!Notification.isSupported()) return false;
    const shown = new Notification({
      title: String(title).slice(0, 200),
      body: String(body).slice(0, 400),
      silent: true,
      icon: join(__dirname, '../../build/icon.png'),
    });
    shown.on('click', () => {
      showWindow(mainWindow);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC.notifyClick, Number(id));
      }
    });
    shown.show();
    return true;
  });
  ipcMain.handle(IPC.chatAvatar, (_event, accountId: unknown, version: unknown) =>
    typeof accountId === 'string' && typeof version === 'string'
      ? api.fetchAccountAvatar(accountId, version)
      : null,
  );
  pairing.onStatusChange((status) => {
    if (!status.paired) {
      chatStream.stop();
      idleWatch.stop();
    }
  });

  ipcMain.handle(
    IPC.encoderStart,
    async (
      _event,
      options: Omit<encoder.EncoderOptions, 'frames' | 'whipUrl' | 'whipToken' | 'gpuVendor'> & {
        hwnd: number | null;
        displayId?: string | null;
        sourceName: string;
        sourceKind: string;
      },
    ) => {
      if (!mainWindow) return;
      const window = mainWindow;
      const generation = ++encoderGeneration;
      // Refreshing picker thumbnails while live competes with the encoder
      // for the main process.
      sources.stopWarming();

      const attemptStart = async () => {
        // Fetched here, not in the renderer: the WHIP token is a credential
        // to publish into the room, and the renderer never needs one. The
        // server only answers for a participant with a claimed broadcast slot.
        const whip = await api.whipGet({
          sourceName: options.sourceName,
          sourceKind: options.sourceKind,
        });
        return await startEncoding(window, {
          ...options,
          whipUrl: whip.url,
          whipToken: whip.token,
        });
      };

      try {
        try {
          return await attemptStart();
        } catch (err) {
          if (err instanceof encoder.SupersededError || !isWhipConnectFailure(err)) throw err;
          // The SFU answered and then the connection never came up: measured
          // a second after the previous broadcast ended. Every WHIP publisher
          // of a person shares one identity and release removes it *by
          // identity*, so a release still in flight from the last broadcast
          // removes the new one instead. Once more, after a release that is
          // waited for, so nothing stale is left to land on the retry.
          console.log('[gpu] WHIP connection failed, retrying once:', (err as Error).message);
          await new Promise((resolve) => setTimeout(resolve, 1000));
          await api.whipRelease().catch(() => {});
          // A start or stop that came in meanwhile owns the broadcast now.
          if (generation !== encoderGeneration) throw new encoder.SupersededError();
          return await attemptStart();
        }
      } catch (err) {
        // Replaced while still connecting — a second start (the League
        // client handing over to the game, a source picked again) or a stop.
        // The capture now belongs to whatever replaced it: stopping it here
        // took the new broadcast down, and reporting it was noise.
        if (err instanceof encoder.SupersededError) return;
        // Capture can refuse before ffmpeg is ever spawned — a window that has
        // gone, a minimised one, an adapter with no encoder. Those threw
        // straight back at the renderer and were never reported, so the only
        // record was whatever the person reading the dialog chose to retype.
        const error = err instanceof Error ? err : new Error(String(err));
        void api.report({
          kind: 'gpu-start-failed',
          message: error.message,
          stack: error.stack,
          context: attemptContext(options),
        });
        capture.stop();
        resumeWarming();
        throw error;
      }
    },
  );

  /** ffmpeg's WHIP muxer giving up on a connection the SFU had answered. */
  function isWhipConnectFailure(err: unknown): boolean {
    return err instanceof Error && /I\/O error/i.test(err.message);
  }

  function attemptContext(options: {
    hwnd: number | null;
    displayId?: string | null;
    framerate: number;
    bitrate: number;
    sound: ShareSound;
    sourceName?: string;
    sourceKind?: string;
  }): string {
    return [
      `vendor=${gpuStatus.gpuVendor} encoder=${gpuStatus.gpuEncoder}`,
      `adapter=${gpuStatus.adapter}`,
      `windowCapture=${gpuStatus.windowCapture} hwnd=${options.hwnd ?? 'screen'} displayId=${options.displayId ?? 'none'}`,
      `framerate=${options.framerate} bitrate=${options.bitrate} sound=${options.sound ?? 'none'}`,
    ].join('\n');
  }

  async function startEncoding(
    mainWindow: BrowserWindow,
    options: Omit<encoder.EncoderOptions, 'frames' | 'gpuVendor'> & {
      hwnd: number | null;
      displayId?: string | null;
    },
  ): Promise<void> {
    // Nobody picks a new source mid-broadcast, so refreshing the picker's
    // thumbnail cache from here on buys nothing and repeatedly logs WGC
    // "Source is not capturable" for windows it cannot grab.
    sources.stopWarming();
    unwatchWindow(MAIN_SHARE);

    const target = options.hwnd ?? screenPoint(options.displayId ?? null);

    if (target !== null) {
      // Native path: WGC captures the window or screen. On an NVIDIA adapter the addon
      // also encodes it, without the pixels ever leaving the GPU, and ffmpeg
      // only muxes. On a Radeon or an Intel GPU it hands back raw frames and
      // ffmpeg encodes them with AMF or Quick Sync — `info.output` says
      // which, and buildArgs follows it.
      let sampleFrames = 0;

      let info: ReturnType<typeof capture.start>;
      try {
        info = capture.start(
          MAIN_SHARE,
          target,
          options.framerate,
          options.bitrate,
          options.maxWidth && options.maxHeight
            ? { width: options.maxWidth, height: options.maxHeight }
            : null,
          options.showBorder ?? false,
          (packet) => {
            if (info.output !== 'h264') {
              if (sampleFrames < 5 || sampleFrames % 120 === 0) {
                let nonZero = 0;
                const step = Math.max(4, Math.floor(packet.length / 5000));
                for (let i = 0; i < packet.length - 4; i += step) {
                  if (packet[i] !== 0 || packet[i + 1] !== 0 || packet[i + 2] !== 0) {
                    nonZero++;
                  }
                }
                console.log(
                  `[gpu-diag] frame ${sampleFrames}: ${packet.length} bytes, nonZeroPixels=${nonZero}/5000 (${Math.round((nonZero / 5000) * 100)}%)`,
                );
              }
              sampleFrames++;
            }
            encoder.writeFrame(packet);
          },
          (message) =>
            mainWindow?.webContents.send(IPC.encoderStatus, {
              running: false,
              fps: 0,
              encoder: encoder.encoderInUse(),
              width: 0,
              height: 0,
              error: message,
            }),
        );
      } catch (err) {
        resumeWarming();
        throw err;
      }
      if (info.fallbackReason) {
        // NVENC was there and declined — almost always a driver older than
        // the headers this was built against. The broadcast carries on over
        // the readback path, but the reason belongs in the log rather than
        // being invisible.
        console.log('[gpu] NVENC declined, falling back to ffmpeg:', info.fallbackReason);
      }
      console.log(`[gpu] capturing ${info.adapter} -> ${info.output} (${info.vendor})`);
      if (info.fallbackReason) {
        void api.report({
          kind: 'gpu-nvenc-fallback',
          message: info.fallbackReason,
          context: attemptContext(options),
        });
      }
      await encoder.start(mainWindow, { ...options, frames: info });
      watchWindow(MAIN_SHARE, options.hwnd, () => {
        capture.stop();
        audioCapture.stopCapture(MAIN_SHARE);
        void encoder.shutdown().finally(() => {
          resumeWarming();
          void api.whipRelease().catch(() => {});
          if (!mainWindow.isDestroyed()) {
            mainWindow.webContents.send(IPC.encoderStatus, {
              running: false,
              fps: 0,
              encoder: encoder.encoderInUse(),
              width: 0,
              height: 0,
              error: null,
            });
          }
        });
      });
    } else {
      await encoder.start(mainWindow, { ...options, frames: null, gpuVendor: gpuStatus.gpuVendor });
    }

    if (options.sound !== null) {
      audioCapture.startCapture(MAIN_SHARE, mainWindow, options.sound, encoder.writeAudio);
    }
  }

  // ffmpeg can die on its own — a rejected argument, a broken WHIP endpoint —
  // and the capture has to come down with it or it keeps feeding a pipe that
  // is gone.
  encoder.setOnExit(() => {
    unwatchWindow(MAIN_SHARE);
    capture.stop();
    audioCapture.stopCapture(MAIN_SHARE);
    resumeWarming();
    void api.whipRelease().catch(() => {});
  });

  // WGC never reports the captured window closing; its frames just stop and
  // the broadcast would sit on the last one. Polled here instead, for both
  // native paths, and reported as the capture ending.
  const windowWatches = new Map<ShareSlot, NodeJS.Timeout>();
  function watchWindow(slot: ShareSlot, hwnd: number | null, onGone: () => void): void {
    unwatchWindow(slot);
    if (hwnd === null) return;
    windowWatches.set(
      slot,
      setInterval(() => {
        if (sources.windowExists(hwnd)) return;
        unwatchWindow(slot);
        onGone();
      }, 1000),
    );
  }
  function unwatchWindow(slot: ShareSlot): void {
    clearInterval(windowWatches.get(slot));
    windowWatches.delete(slot);
  }

  // The picker's pictures are refreshed again once nothing is captured: with
  // two screens shared (ADR 0058), the first to stop must not restart them
  // under the other.
  function resumeWarming(): void {
    if (!capture.isRunning() && !audioCapture.isRunning()) sources.startWarming();
  }

  // Frames go to the renderer's transform worker over this port, not over
  // ordinary IPC: IPC lands on the page's main thread, which also relays the
  // app's audio to its worklet, and 4K frames arriving there delayed audio
  // chunks enough to be heard as crackling.
  const nativePorts = new Map<ShareSlot, MessagePortMain>();

  /**
   * The middle of a display, in physical pixels, for the addon to find its
   * monitor with. Electron speaks in DIPs and Windows in pixels, and on a
   * mixed-DPI desktop the two differ per display, so it is converted here.
   */
  function screenPoint(displayId: string | null): { x: number; y: number } | null {
    const displays = screen.getAllDisplays();
    const display =
      (displayId ? displays.find((d) => String(d.id) === displayId) : null) ??
      screen.getPrimaryDisplay() ??
      displays[0];
    if (!display) return null;
    const { x, y, width, height } = display.bounds;
    const point = screen.dipToScreenPoint({
      x: Math.round(x + width / 2),
      y: Math.round(y + height / 2),
    });
    return { x: Math.round(point.x), y: Math.round(point.y) };
  }
  // NVIDIA and AMD: the window is captured and encoded in the addon — NVENC or
  // AMF — and each encoded frame goes to the renderer, which sends it on the
  // room's own WebRTC connection in place of a placeholder frame (see
  // native-video.ts). Audio and video then share one connection and one
  // clock, which is what the ffmpeg + WHIP route could not do. Intel keeps
  // that route, and so does a Radeon whose AMF declines.
  ipcMain.handle(
    IPC.nativeVideoStart,
    (
      _event,
      slot: ShareSlot,
      options: {
        hwnd: number | null;
        displayId: string | null;
        framerate: number;
        bitrate: number;
        maxWidth: number;
        maxHeight: number;
        showBorder: boolean;
      },
    ) => {
      const win = mainWindow;
      if (!win) throw new Error('The window is not ready.');
      const target = options.hwnd ?? screenPoint(options.displayId);
      if (target === null) throw new Error('That screen is no longer connected.');
      sources.stopWarming();
      unwatchWindow(slot);
      nativePorts.get(slot)?.close();
      const { port1, port2 } = new MessageChannelMain();
      nativePorts.set(slot, port1);
      port1.start();
      win.webContents.postMessage(IPC.nativeVideoPort, slot, [port2]);
      let info: ReturnType<typeof capture.start>;
      try {
        info = capture.start(
          slot,
          target,
          options.framerate,
          options.bitrate,
          { width: options.maxWidth, height: options.maxHeight },
          options.showBorder,
          (packet, keyframe) => {
            port1.postMessage({ data: packet, keyframe });
          },
          (message) => {
            if (!win.isDestroyed()) win.webContents.send(IPC.nativeVideoError, slot, message);
          },
        );
      } catch (err) {
        resumeWarming();
        throw err;
      }
      if (info.output !== 'h264') {
        // NVENC or AMF declined, and the addon fell back to raw frames, which
        // only the ffmpeg route can encode.
        capture.stop(slot);
        resumeWarming();
        throw new Error(
          capture.outdatedAddon() ??
            `Hardware encoding is unavailable: ${info.fallbackReason || `no encoder for ${info.adapter}`}`,
        );
      }
      console.log(
        `[native-video ${slot}] ${info.adapter} -> ${info.width}x${info.height} (${info.encoder}), ` +
          `GPU priority ${info.gpuPriority ?? 'unknown'}`,
      );
      watchWindow(slot, options.hwnd, () => {
        if (!win.isDestroyed()) {
          win.webContents.send(IPC.nativeVideoError, slot, 'The shared window was closed.');
        }
      });
      return {
        width: info.width,
        height: info.height,
        encoder: info.encoder,
        gpuPriority: info.gpuPriority ?? 'unknown',
      };
    },
  );

  // The renderer's bandwidth estimate, applied to the running encoder.
  ipcMain.handle(IPC.nativeVideoBitrate, (_event, slot: ShareSlot, bitsPerSecond: unknown) => {
    if (
      typeof bitsPerSecond !== 'number' ||
      !Number.isFinite(bitsPerSecond) ||
      bitsPerSecond <= 0
    ) {
      throw new Error(`Not a bitrate: ${String(bitsPerSecond)}`);
    }
    capture.setBitrate(slot, bitsPerSecond);
  });

  // Read by the renderer for its periodic log line (native-video.ts): the
  // packaged app has no main-process console for a tester to copy from.
  ipcMain.handle(IPC.nativeVideoStats, (_event, slot: ShareSlot) => {
    const stats = capture.stats(slot);
    if (!stats) return null;
    return {
      framesOffered: stats.framesOffered,
      framesArrived: stats.framesArrived,
      encodeMs: stats.encodeMs,
      // An addon built before these existed reports neither; read as zero.
      maxEncodeMs: stats.maxEncodeMs ?? 0,
      maxGapMs: stats.maxGapMs ?? 0,
    };
  });

  ipcMain.handle(IPC.nativeVideoStop, (_event, slot: ShareSlot) => {
    unwatchWindow(slot);
    nativePorts.get(slot)?.close();
    nativePorts.delete(slot);
    const stats = capture.stop(slot);
    if (stats) {
      console.log(
        `[native-video ${slot}] stopped: ${stats.framesArrived} frames, ` +
          `${stats.averageEncodeMs.toFixed(1)}ms average encode`,
      );
    }
    resumeWarming();
  });

  ipcMain.handle(IPC.nativeVideoKeyframe, (_event, slot: ShareSlot) =>
    capture.requestKeyframe(slot),
  );

  ipcMain.handle(IPC.encoderStop, async () => {
    unwatchWindow(MAIN_SHARE);
    encoderGeneration++;
    capture.stop();
    await encoder.shutdown();
    audioCapture.stopCapture(MAIN_SHARE);
    resumeWarming();
    // ffmpeg's own WHIP teardown request does not reliably reach the SFU —
    // measured: "Failed to read response from DELETE". Removing the publisher
    // server-side makes stopping definite instead of waiting on a timeout.
    await api.whipRelease().catch(() => {});
  });

  ipcMain.handle(IPC.audioStart, (_event, slot: ShareSlot, sound: number | 'all') => {
    if (!mainWindow) return;
    // Nobody picks a new source mid-broadcast, so refreshing the picker's
    // thumbnail cache from here on buys nothing — and it is not free: each
    // refresh drives desktopCapturer across every window (repeatedly logging
    // WGC "Source is not capturable" for ones it cannot grab) on the same
    // process that relays captured audio to the renderer.
    sources.stopWarming();
    audioCapture.startCapture(slot, mainWindow, sound);
  });
  ipcMain.handle(IPC.audioStop, (_event, slot: ShareSlot) => {
    audioCapture.stopCapture(slot);
    resumeWarming();
  });
}

/**
 * Once this is set, Chromium's own screen-share picker never appears again —
 * for any getDisplayMedia() call, from any origin this session ever loads.
 * Our own SourcePicker UI *is* the picker; this handler just resolves
 * whatever the renderer chose immediately beforehand via sourcesSelect.
 */
function registerDisplayMediaHandler(): void {
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    const chosen = sources.getSelectedSource();
    if (!chosen) {
      // Nothing was chosen — refuse rather than let Chromium fall back to
      // whatever it feels like.
      console.warn('[display-media] getDisplayMedia() called with no source selected');
      callback({});
      return;
    }
    console.log(
      `[display-media] resolving with "${chosen.name}" (pid ${chosen.processId ?? 'unresolved'})`,
    );
    // macOS only, and only when the renderer asked: ScreenCaptureKit's system
    // loopback is the Mac's share audio (see useRoom's startBroadcast). The
    // typings still say loopback is Windows-only; measured working on macOS
    // 26 with Electron 44. Windows keeps its per-application WASAPI capture.
    const loopback = process.platform === 'darwin' && request.audioRequested;
    callback({
      video: { id: chosen.id, name: chosen.name },
      ...(loopback && { audio: 'loopback' as const }),
    });
  });
}

/**
 * Last line of defence.
 *
 * An unhandled error in the main process shows Windows' "A JavaScript error
 * occurred" dialog and takes the app with it — which is exactly how a broken
 * pipe to ffmpeg ended a broadcast. Reporting and carrying on is better than
 * dying: whatever failed, the room connection usually has not.
 */
function installCrashReporting(): void {
  process.on('uncaughtException', (err) => {
    console.error('[uncaught]', err);
    void api.report({
      kind: 'main-uncaught',
      message: err?.message ?? String(err),
      stack: err?.stack,
    });
  });

  process.on('unhandledRejection', (reason) => {
    const err = reason instanceof Error ? reason : new Error(String(reason));
    console.error('[unhandled-rejection]', err);
    void api.report({
      kind: 'main-unhandled-rejection',
      message: err.message,
      stack: err.stack,
    });
  });

  ipcMain.on(IPC.report, (_event, entry: { kind: string; message: string; stack?: string }) => {
    void api.report(entry);
  });
}

// One copy at a time: a second launch (the exe clicked again while this one
// sits in the tray) brings this window back instead of joining the room as the
// same device twice.
const isFirstInstance = app.requestSingleInstanceLock();
if (!isFirstInstance) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showWindow(mainWindow);
    void runUpdateCheck(false);
  });
}

// Windows shows notifications only from an app that names itself, and ties
// them to the Start menu shortcut the installer makes with the same id. The
// installed app only: a development build claiming the id taught Windows to
// show Electron's icon for the installed Zoia.
if (process.platform === 'win32' && app.isPackaged)
  app.setAppUserModelId('com.github.caiomcg.zoia');

app.whenReady().then(async () => {
  // The second copy is on its way out; it must not open a window first.
  if (!isFirstInstance) return;
  installCrashReporting();
  handleMediaScheme();
  // Created before the window, so its close handler is attached to it.
  installTray(() => mainWindow, join(__dirname, '../../build/tray.png'));
  // Removes the default menu outright, so Alt reveals nothing. macOS is the
  // exception: there the menu bar is where Cmd+Q, Cmd+H and — easy to miss —
  // copy and paste in every text field live, so it keeps the standard roles.
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]),
    );
    logScreenRecordingAccess();
  } else {
    Menu.setApplicationMenu(null);
  }
  await refreshGpuStatus();
  registerIpc();
  registerDisplayMediaHandler();
  createWindow();

  // Needs no auth, so it starts immediately rather than waiting on pairing —
  // every second before the user can reach the picker is a second the first,
  // expensive capture gets to finish in the background.
  sources.startWarming();

  // Resolve the address the sign-in screen starts with, before anything tries
  // to reach a server. A release build carries none (see src/main/config.ts).
  await config.init();

  // safeStorage needs the app to be ready on Windows, so this is the first
  // point at which restoring a stored credential can succeed.
  pairing.onStatusChange((status) => mainWindow?.webContents.send('zoia:pairing:changed', status));
  await pairing.restoreSession();
  void startUpdater();

  // Clicking the Dock icon. With close-to-tray on, the window still exists
  // but is hidden, and the Dock is the obvious way back to it.
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else showWindow(mainWindow);
  });
});

/** Stops everything that captures or encodes, before the window or the app goes. */
function stopBackgroundWork() {
  stopUpdater();
  sources.stopWarming();
  for (const slot of [MAIN_SHARE, SECOND_SHARE] as const) {
    audioCapture.stopCapture(slot);
    capture.stop(slot);
  }
  void encoder.shutdown();
}

app.on('window-all-closed', () => {
  stopBackgroundWork();
  if (process.platform !== 'darwin') app.quit();
});

// app.quit() (an update, Quit in the tray) skips window-all-closed. A
// loopback capture still running when Node tears down deadlocks its addon,
// and the process never exits: it keeps app.asar open, so the next update
// cannot replace it.
app.on('will-quit', stopBackgroundWork);
