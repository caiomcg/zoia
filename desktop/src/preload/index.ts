/**
 * The renderer's entire surface onto the outside world. Everything here is
 * narrow and typed on purpose: no raw ipcRenderer, no filesystem, no network —
 * the renderer asks for a token or a stage change and gets exactly that back.
 */

import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from '../shared/ipc';
import type {
  EncoderStatus,
  PairingStatus,
  UpdaterConfig,
  UpdaterCheckResult,
  ReleaseInfo,
  ChatEvent,
  ShareSlot,
} from '../shared/ipc';
import type { ZoiaBridge } from './index.d';
import type { ShortcutEvent } from '../shared/shortcuts';

// The native video frame channel. contextBridge cannot carry a MessagePort,
// so it is handed to the page with window.postMessage, which can; the page
// passes it straight on to its transform worker (livekit/native-video.ts).
ipcRenderer.on(IPC.nativeVideoPort, (event, slot: ShareSlot) => {
  // The preload is typed without the DOM, but runs with the page's window.
  (
    globalThis as unknown as {
      postMessage(message: unknown, targetOrigin: string, transfer: unknown[]): void;
    }
  ).postMessage({ type: 'zoia:native-video-port', slot }, '*', event.ports);
});

const bridge: ZoiaBridge = {
  pairing: {
    status: () => ipcRenderer.invoke(IPC.pairingStatus),
    onChange: (cb) => {
      const listener = (_event: Electron.IpcRendererEvent, status: PairingStatus) => cb(status);
      ipcRenderer.on('zoia:pairing:changed', listener);
      return () => ipcRenderer.removeListener('zoia:pairing:changed', listener);
    },
  },
  account: {
    signIn: (server, email, password) =>
      ipcRenderer.invoke(IPC.accountSignIn, server, email, password),
    signUp: (server, email, password, birthday) =>
      ipcRenderer.invoke(IPC.accountSignUp, server, email, password, birthday),
    setBirthday: (birthday) => ipcRenderer.invoke(IPC.accountBirthday, birthday),
    redeem: (server, code, password) =>
      ipcRenderer.invoke(IPC.accountRedeem, server, code, password),
    refresh: () => ipcRenderer.invoke(IPC.accountRefresh),
    signOut: () => ipcRenderer.invoke(IPC.accountSignOut),
    changePassword: (current, next) => ipcRenderer.invoke(IPC.accountPassword, current, next),
    devices: () => ipcRenderer.invoke(IPC.accountDevices),
    removeDevice: (id) => ipcRenderer.invoke(IPC.accountRemoveDevice, id),
  },
  addons: {
    list: () => ipcRenderer.invoke(IPC.addons, 'list'),
    preview: (repo) => ipcRenderer.invoke(IPC.addons, 'preview', repo),
    install: (repo, version) => ipcRenderer.invoke(IPC.addons, 'install', repo, version),
    enable: (id) => ipcRenderer.invoke(IPC.addons, 'enable', id),
    disable: (id) => ipcRenderer.invoke(IPC.addons, 'disable', id),
    update: (id, grant) => ipcRenderer.invoke(IPC.addons, 'update', id, grant),
    uninstall: (id) => ipcRenderer.invoke(IPC.addons, 'uninstall', id),
    settings: (id, values) => ipcRenderer.invoke(IPC.addons, 'settings', id, values),
    commands: (id, names) => ipcRenderer.invoke(IPC.addons, 'commands', id, names),
    chats: (id, chats) => ipcRenderer.invoke(IPC.addons, 'chats', id, chats),
    logs: (id) => ipcRenderer.invoke(IPC.addons, 'logs', id),
  },
  admin: {
    accounts: () => ipcRenderer.invoke(IPC.adminAccounts),
    act: (id, action, options) => ipcRenderer.invoke(IPC.adminAction, id, action, options),
    moveDevice: (id, channel) => ipcRenderer.invoke(IPC.adminMoveDevice, id, channel),
    kickDevice: (id) => ipcRenderer.invoke(IPC.adminKickDevice, id),
    bots: () => ipcRenderer.invoke(IPC.adminBots),
    setBotAvatar: (id, bytes) => ipcRenderer.invoke(IPC.adminSetBotAvatar, id, bytes),
    removeBotAvatar: (id) => ipcRenderer.invoke(IPC.adminRemoveBotAvatar, id),
  },
  token: {
    get: (room) => ipcRenderer.invoke(IPC.getToken, room),
  },
  rooms: {
    list: () => ipcRenderer.invoke(IPC.roomsList),
    create: (name) => ipcRenderer.invoke(IPC.roomsCreate, name),
    rename: (id, name) => ipcRenderer.invoke(IPC.roomsRename, id, name),
    remove: (id) => ipcRenderer.invoke(IPC.roomsRemove, id),
    setLimit: (max) => ipcRenderer.invoke(IPC.roomsSetLimit, max),
    setAway: (id) => ipcRenderer.invoke(IPC.roomsSetAway, id),
    preview: (room, identity, version) =>
      ipcRenderer.invoke(IPC.roomsPreview, room, identity, version),
  },
  stage: {
    get: () => ipcRenderer.invoke(IPC.stageGet),
    claim: () => ipcRenderer.invoke(IPC.stageClaim),
    release: () => ipcRenderer.invoke(IPC.stageRelease),
    preview: (bytes) => ipcRenderer.invoke(IPC.stagePreview, bytes),
  },
  voice: {
    join: () => ipcRenderer.invoke(IPC.voiceJoin),
    leave: () => ipcRenderer.invoke(IPC.voiceLeave),
  },
  shortcuts: {
    get: () => ipcRenderer.invoke(IPC.shortcutsGet),
    record: (action) => ipcRenderer.invoke(IPC.shortcutsRecord, action),
    cancel: () => ipcRenderer.invoke(IPC.shortcutsCancel),
    clear: (action) => ipcRenderer.invoke(IPC.shortcutsClear, action),
    onFire: (cb) => {
      const listener = (_event: unknown, event: ShortcutEvent) => cb(event);
      ipcRenderer.on(IPC.shortcutsFire, listener);
      return () => ipcRenderer.removeListener(IPC.shortcutsFire, listener);
    },
  },
  soundboard: {
    search: (query, page) => ipcRenderer.invoke(IPC.soundboardSearch, query, page),
    sound: (url) => ipcRenderer.invoke(IPC.soundboardSound, url),
  },
  sources: {
    list: (fresh?: boolean) => ipcRenderer.invoke(IPC.sourcesList, fresh),
    instant: () => ipcRenderer.invoke(IPC.sourcesInstant),
    select: (source) => ipcRenderer.invoke(IPC.sourcesSelect, source),
    title: (hwnd) => ipcRenderer.invoke(IPC.sourcesTitle, hwnd),
    league: () => ipcRenderer.invoke(IPC.sourcesLeague),
    windows: () => ipcRenderer.invoke(IPC.sourcesWindows),
    soundApps: () => ipcRenderer.invoke(IPC.sourcesSoundApps),
  },
  browserVideo: {
    status: () => ipcRenderer.invoke(IPC.browserVideoStatus),
    fix: (id) => ipcRenderer.invoke(IPC.browserVideoFix, id, true),
    undo: (id) => ipcRenderer.invoke(IPC.browserVideoFix, id, false),
  },
  encoder: {
    start: (options) => ipcRenderer.invoke(IPC.encoderStart, options),
    stop: () => ipcRenderer.invoke(IPC.encoderStop),
    onStatus: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, status: EncoderStatus) => cb(status);
      ipcRenderer.on(IPC.encoderStatus, listener);
      return () => ipcRenderer.removeListener(IPC.encoderStatus, listener);
    },
  },
  nativeVideo: {
    start: (slot, options) => ipcRenderer.invoke(IPC.nativeVideoStart, slot, options),
    stop: (slot) => ipcRenderer.invoke(IPC.nativeVideoStop, slot),
    requestKeyframe: (slot) => ipcRenderer.invoke(IPC.nativeVideoKeyframe, slot),
    setBitrate: (slot, bitsPerSecond) =>
      ipcRenderer.invoke(IPC.nativeVideoBitrate, slot, bitsPerSecond),
    stats: (slot) => ipcRenderer.invoke(IPC.nativeVideoStats, slot),
    onError: (slot, cb) => {
      const listener = (_e: Electron.IpcRendererEvent, from: ShareSlot, message: string) => {
        if (from === slot) cb(message);
      };
      ipcRenderer.on(IPC.nativeVideoError, listener);
      return () => ipcRenderer.removeListener(IPC.nativeVideoError, listener);
    },
  },
  device: {
    rename: (name) => ipcRenderer.invoke(IPC.renameDevice, name),
    setAvatar: (bytes) => ipcRenderer.invoke(IPC.setAvatar, bytes),
    removeAvatar: () => ipcRenderer.invoke(IPC.removeAvatar),
  },
  avatars: {
    get: (identity, version) => ipcRenderer.invoke(IPC.avatarGet, identity, version),
  },
  chat: {
    list: () => ipcRenderer.invoke(IPC.chatList),
    create: (name) => ipcRenderer.invoke(IPC.chatCreate, name),
    rename: (id, name) => ipcRenderer.invoke(IPC.chatRename, id, name),
    remove: (id) => ipcRenderer.invoke(IPC.chatRemove, id),
    setLimit: (max) => ipcRenderer.invoke(IPC.chatSetLimit, max),
    messages: (chatId, before) => ipcRenderer.invoke(IPC.chatMessages, chatId, before),
    send: (chatId, body, extras) => ipcRenderer.invoke(IPC.chatSend, chatId, body, extras),
    sendMedia: (chatId, bytes, name, caption, extras) =>
      ipcRenderer.invoke(IPC.chatSendMedia, chatId, bytes, name, caption, extras),
    people: () => ipcRenderer.invoke(IPC.chatPeople),
    commands: (chatId) => ipcRenderer.invoke(IPC.chatCommands, chatId),
    direct: (accountId) => ipcRenderer.invoke(IPC.chatDirect, accountId),
    typing: (chatId) => ipcRenderer.invoke(IPC.chatTyping, chatId),
    deleteMessage: (chatId, messageId) =>
      ipcRenderer.invoke(IPC.chatDeleteMessage, chatId, messageId),
    editMessage: (chatId, messageId, body, mentions) =>
      ipcRenderer.invoke(IPC.chatEditMessage, chatId, messageId, body, mentions),
    saveMedia: (chatId, mediaId, name, type) =>
      ipcRenderer.invoke(IPC.chatSaveMedia, chatId, mediaId, name, type),
    copyMedia: (chatId, mediaId) => ipcRenderer.invoke(IPC.chatCopyMedia, chatId, mediaId),
    gifs: (query, page) => ipcRenderer.invoke(IPC.chatGifs, query, page),
    react: (chatId, messageId, emoji, on) =>
      ipcRenderer.invoke(IPC.chatReact, chatId, messageId, emoji, on),
    read: (chatId, messageId) => ipcRenderer.invoke(IPC.chatRead, chatId, messageId),
    listen: (on) => ipcRenderer.invoke(IPC.chatListen, on),
    onEvent: (cb) => {
      const listener = (_event: Electron.IpcRendererEvent, event: ChatEvent) => cb(event);
      ipcRenderer.on(IPC.chatEvent, listener);
      return () => ipcRenderer.removeListener(IPC.chatEvent, listener);
    },
    avatar: (accountId, version) => ipcRenderer.invoke(IPC.chatAvatar, accountId, version),
  },
  emoji: {
    list: () => ipcRenderer.invoke(IPC.emojiList),
    add: (name, bytes) => ipcRenderer.invoke(IPC.emojiAdd, name, bytes),
    remove: (name) => ipcRenderer.invoke(IPC.emojiRemove, name),
    image: (name, version) => ipcRenderer.invoke(IPC.emojiImage, name, version),
  },
  notify: {
    show: (id, title, body) => ipcRenderer.invoke(IPC.notifyShow, id, title, body),
    onClick: (cb) => {
      const listener = (_event: unknown, id: number) => cb(id);
      ipcRenderer.on(IPC.notifyClick, listener);
      return () => ipcRenderer.removeListener(IPC.notifyClick, listener);
    },
  },
  schedule: {
    list: () => ipcRenderer.invoke(IPC.schedule, 'list'),
    birthdays: () => ipcRenderer.invoke(IPC.schedule, 'birthdays'),
    create: (input) => ipcRenderer.invoke(IPC.schedule, 'create', null, input),
    update: (id, input) => ipcRenderer.invoke(IPC.schedule, 'update', id, input),
    remove: (id) => ipcRenderer.invoke(IPC.schedule, 'remove', id),
    rsvp: (id, answer) => ipcRenderer.invoke(IPC.schedule, 'rsvp', id, answer),
  },
  presence: {
    get: () => ipcRenderer.invoke(IPC.presenceGet),
    set: (status) => ipcRenderer.invoke(IPC.presenceSet, status),
  },
  report: (entry) => ipcRenderer.send(IPC.report, entry),
  gpu: {
    status: () => ipcRenderer.invoke(IPC.gpuStatus),
  },
  updater: {
    config: () => ipcRenderer.invoke(IPC.updaterConfigGet) as Promise<UpdaterConfig>,
    save: (config: UpdaterConfig) => ipcRenderer.invoke(IPC.updaterConfigSave, config),
    reset: () => ipcRenderer.invoke(IPC.updaterConfigReset),
    check: () => ipcRenderer.invoke(IPC.updaterCheck) as Promise<UpdaterCheckResult>,
    install: () => ipcRenderer.invoke(IPC.updaterInstall) as Promise<void>,
    openInstaller: (url: string) => ipcRenderer.invoke(IPC.updaterOpenInstaller, url),
    releaseNotes: () => ipcRenderer.invoke(IPC.updaterReleaseNotes) as Promise<ReleaseInfo | null>,
  },
  app: {
    version: () => ipcRenderer.invoke(IPC.appVersion) as Promise<string>,
    elevated: () => ipcRenderer.invoke(IPC.appElevated) as Promise<boolean>,
    restartUnelevated: () => ipcRenderer.invoke(IPC.appRestartUnelevated) as Promise<boolean>,
    emojiPanel: () => ipcRenderer.invoke(IPC.appEmojiPanel) as Promise<void>,
    platform: process.platform,
  },
  language: {
    get: () => ipcRenderer.invoke(IPC.languageGet),
    set: (preference) => ipcRenderer.invoke(IPC.languageSet, preference),
  },
  tray: {
    closeToTray: () => ipcRenderer.invoke(IPC.trayCloseGet),
    setCloseToTray: (value) => ipcRenderer.invoke(IPC.trayCloseSet, value),
  },
  devTools: {
    isEnabled: () => ipcRenderer.invoke(IPC.devToolsGet),
    setEnabled: (value) => ipcRenderer.invoke(IPC.devToolsSet, value),
    open: () => ipcRenderer.invoke(IPC.devToolsOpen),
  },
  audio: {
    start: (slot, sound) => ipcRenderer.invoke(IPC.audioStart, slot, sound),
    stop: (slot) => ipcRenderer.invoke(IPC.audioStop, slot),
    onChunk: (slot, cb) => {
      const listener = (_e: Electron.IpcRendererEvent, from: ShareSlot, chunk: Uint8Array) => {
        if (from === slot) cb(chunk);
      };
      ipcRenderer.on(IPC.audioChunk, listener);
      return () => ipcRenderer.removeListener(IPC.audioChunk, listener);
    },
  },
};

contextBridge.exposeInMainWorld('zoia', bridge);
