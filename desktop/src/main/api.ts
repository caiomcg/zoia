/**
 * All HTTP communication with the Zoia server lives here, in the main
 * process, using Electron's `net.fetch` on the default session. That session
 * owns the cookie jar, so the session cookie `POST /api/device/session` sets
 * is stored and replayed automatically on every later request, with no
 * cookie handling of our own to get wrong.
 *
 * The renderer never sees the device credential or the session cookie, and a
 * password only passes through on its way to the server. It receives what it
 * needs: who is signed in, a LiveKit token, a stage result.
 */

import { net } from 'electron';
import type {
  BotInfo,
  TokenResult,
  StageState,
  ClaimResult,
  WhipEndpoint,
  RoomsList,
  ChannelOutcome,
  AccountDevice,
  AccountRole,
  AccountState,
  Birthday,
  AdminAccount,
  IssuedCode,
  ChatList,
  ChatPage,
  ChatMessage,
  ChatAuthor,
  ChatPerson,
  ChatCommand,
  ChatSendExtras,
  DirectChatInfo,
  RsvpAnswer,
  PersonBirthday,
  ScheduledEvent,
  ScheduledEventInput,
  AddonInfo,
  AddonOutcome,
  AddonPermission,
  AddonPreview,
  Presence,
  PresenceState,
  GifResult,
  CustomEmoji,
} from '../shared/ipc';
import { getServerUrl } from './config';

class ApiError extends Error {
  constructor(
    public status: number,
    public body: unknown,
  ) {
    super(`request failed: ${status}`);
  }
}

/**
 * Thrown when nothing has told this copy of Zoia which server to talk to. It
 * is a state the app can be in from launch — a release build carries no URL —
 * so it is a first-class outcome here rather than a crash somewhere downstream.
 */
export class NoServerError extends Error {
  override name = 'NoServerError';
  constructor() {
    super('No server is configured. Sign in to connect.');
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  // Read per request, not once at module load. The URL is resolved at startup
  // from the build or what was typed, and can change again when a stored credential names the
  // server it was paired against — a module constant captured whichever value
  // happened to exist when this file was first imported.
  const base = getServerUrl();
  if (!base) throw new NoServerError();

  const res = await net.fetch(`${base}${path}`, {
    ...init,
    credentials: 'include',
    headers: { 'content-type': 'application/json', ...init.headers },
  });

  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body);
  return body as T;
}

export { ApiError };

/**
 * A request's result, or the server's refusal code, for the renderer. An
 * error crossing IPC arrives as a message string without the server's body,
 * so refusals worth showing are turned into codes here; `unreachable` is
 * what no answer at all becomes.
 */
export async function attempt<T>(
  request: Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  try {
    return { ok: true, value: await request };
  } catch (err) {
    if (err instanceof ApiError) {
      const code = (err.body as { error?: string } | null)?.error;
      return { ok: false, error: code ?? `http_${err.status}` };
    }
    if (err instanceof NoServerError) return { ok: false, error: 'invalid_server' };
    return { ok: false, error: 'unreachable' };
  }
}

/**
 * Who a session is, as `/api/session`, `/api/device/session` and a login all
 * describe it: a machine (`id`) and the account it is signed in to.
 */
export interface SessionInfo {
  name: string;
  id: string;
  avatar?: string | null;
  accountId: string;
  email: string;
  role: AccountRole;
  status: AccountState;
  /** Sign-ups waiting for approval; only sent to admins. */
  pendingApprovals?: number;
  /** `MM-DD`, or null until given (ADR 0055); absent from an older server. */
  birthday?: string | null;
}

export function deviceSession(deviceCredential: string) {
  return call<SessionInfo>('/api/device/session', {
    method: 'POST',
    body: JSON.stringify({ deviceCredential }),
  });
}

export function session() {
  return call<SessionInfo>('/api/session');
}

// ---- accounts ----------------------------------------------------------
// The password goes to the server and nowhere else: it is not stored, and a
// login answers with the same kind of device credential pairing did.

export function signup(email: string, password: string, birthday: Birthday) {
  return call<{ status: AccountState }>('/api/signup', {
    method: 'POST',
    body: JSON.stringify({ email, password, birthday }),
  });
}

/** Your birthday, day and month (ADR 0055). */
export function setBirthday(birthday: Birthday) {
  return call<{ ok: boolean; birthday: string }>('/api/birthday', {
    method: 'PUT',
    body: JSON.stringify({ birthday }),
  });
}

export function login(email: string, password: string, deviceName: string) {
  return call<SessionInfo & { deviceCredential: string; deviceId: string }>('/api/login', {
    method: 'POST',
    body: JSON.stringify({ email, password, deviceName }),
  });
}

/** Spends a reset code. The app signs in afterwards, with the new password. */
export function redeemCode(code: string, password: string) {
  return call<{ ok: boolean; email: string }>('/api/reset', {
    method: 'POST',
    body: JSON.stringify({ code, password }),
  });
}

/** Signs this machine out for good, so it stops holding one of the account's seats. */
export function forgetDevice() {
  return call<{ ok: boolean }>('/api/device/forget', { method: 'POST' });
}

export function changePassword(currentPassword: string, newPassword: string) {
  return call<{ ok: boolean; signedOut: number }>('/api/password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

export function devices() {
  return call<{ devices: AccountDevice[] }>('/api/devices');
}

export function removeDevice(id: string) {
  return call<{ ok: boolean }>(`/api/devices/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function adminAccounts() {
  return call<{ accounts: AdminAccount[] }>('/api/admin/accounts');
}

/** One admin action on one account. `reset` answers with the code to hand on. */
export function adminAction(
  id: string,
  action: string,
  options: { role?: AccountRole; name?: string } = {},
) {
  return call<{ account?: AdminAccount } & Partial<IssuedCode>>(
    `/api/admin/accounts/${encodeURIComponent(id)}/${encodeURIComponent(action)}`,
    { method: 'POST', body: JSON.stringify(options) },
  );
}

/** Asks a machine in a channel to switch to another; what dragging someone does. */
/** Takes one machine off the server: its app leaves everything, chat too. Admins only. */
export function adminKickDevice(id: string) {
  return call<{ kicked: boolean }>(`/api/admin/devices/${encodeURIComponent(id)}/kick`, {
    method: 'POST',
  });
}

export function adminMoveDevice(id: string, channel: string) {
  return call<{ moved: boolean }>(`/api/admin/devices/${encodeURIComponent(id)}/move`, {
    method: 'POST',
    body: JSON.stringify({ channel }),
  });
}

/**
 * The channel this device last joined. Stage and WHIP calls are always about
 * it, which is what keeps the hardware path (whose WHIP token main fetches
 * itself) publishing into the channel the renderer is actually in.
 */
let currentRoom: string | undefined;

export async function getToken(room?: string) {
  const result = await call<TokenResult>('/api/token', {
    method: 'POST',
    body: JSON.stringify(room ? { room } : {}),
  });
  currentRoom = result.room;
  return result;
}

export function roomsList() {
  return call<RoomsList>('/api/rooms');
}

/**
 * A refusal the user should hear about (the channel limit, an occupied
 * channel) comes back as its error code rather than thrown: an error crossing
 * IPC arrives in the renderer as a message string, without the server's body.
 */
async function outcome(request: Promise<unknown>): Promise<ChannelOutcome> {
  try {
    await request;
    return { ok: true };
  } catch (err) {
    if (err instanceof ApiError && err.status < 500) {
      const code = (err.body as { error?: string } | null)?.error;
      return { ok: false, error: code ?? `http_${err.status}` };
    }
    throw err;
  }
}

export function roomsCreate(name: string) {
  return outcome(call('/api/rooms', { method: 'POST', body: JSON.stringify({ name }) }));
}

export function roomsRename(id: string, name: string) {
  return outcome(
    call(`/api/rooms/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    }),
  );
}

/** How many channels there may be; admins only, which the server checks. */
export function roomsSetLimit(max: number) {
  return outcome(call('/api/rooms/limit', { method: 'PUT', body: JSON.stringify({ max }) }));
}

/** Which channel is the away channel, or none; admins only, which the server checks. */
export function roomsSetAway(id: string | null) {
  return outcome(call('/api/rooms/away', { method: 'PUT', body: JSON.stringify({ channel: id }) }));
}

export function roomsRemove(id: string) {
  return outcome(call(`/api/rooms/${encodeURIComponent(id)}`, { method: 'DELETE' }));
}

/**
 * Where to publish a hardware-encoded broadcast, and a token to do it with.
 * The server only answers for a participant with its own broadcast slot.
 */
export function whipGet(source?: { sourceName?: string; sourceKind?: string }) {
  return call<WhipEndpoint>('/api/whip', {
    method: 'POST',
    body: JSON.stringify({ ...source, room: currentRoom }),
  });
}

/** Removes this device's WHIP publisher from the room, if it is still there. */
export function whipRelease() {
  return call<{ ok: boolean; released: boolean }>('/api/whip/release', {
    method: 'POST',
    body: JSON.stringify({ room: currentRoom }),
  });
}

/**
 * Ships a crash to the server.
 *
 * Failures kept arriving as screenshots of a dialog, relayed from someone
 * else's machine, hours later. Swallows its own errors: a reporter that
 * throws would be one more crash nobody can see.
 */
export function report(entry: { kind: string; message: string; stack?: string; context?: string }) {
  return call<{ ok: boolean }>('/api/report', {
    method: 'POST',
    body: JSON.stringify({ ...entry, appVersion: process.env.npm_package_version ?? 'dev' }),
    headers: { 'content-type': 'application/json' },
  }).catch(() => undefined);
}

/**
 * A refusal (the name is taken, or too long) comes back as its code, like a
 * channel change does: an error crossing IPC keeps only its message.
 */
export async function renameDevice(
  name: string,
): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
  try {
    const result = await call<{ ok: boolean; name: string }>('/api/name', {
      method: 'POST',
      body: JSON.stringify({ name }),
      headers: { 'content-type': 'application/json' },
    });
    return { ok: true, name: result.name };
  } catch (err) {
    if (err instanceof ApiError && err.status < 500) {
      const code = (err.body as { error?: string } | null)?.error;
      return { ok: false, error: code ?? `http_${err.status}` };
    }
    throw err;
  }
}

/** Stores this device's picture; the server answers with its new version. */
export function setAvatar(bytes: Uint8Array) {
  return call<{ ok: boolean; avatar: string }>('/api/avatar', {
    method: 'PUT',
    body: Buffer.from(bytes),
    // The server judges the type by the bytes; this only gets them past the
    // JSON parser, which would otherwise claim the body.
    headers: { 'content-type': 'application/octet-stream' },
  });
}

export function removeAvatar() {
  return call<{ ok: boolean }>('/api/avatar', { method: 'DELETE' });
}

/** Every addon's bot, for an admin to give a picture (Settings › Addons). */
export function adminBots() {
  return call<{ bots: BotInfo[] }>('/api/admin/bots').then((r) => r.bots);
}

/** A bot's picture, which an admin sets for everyone; the server answers its version. */
export function setBotAvatar(id: string, bytes: Uint8Array) {
  return call<{ ok: boolean; avatar: string }>(`/api/admin/bots/${encodeURIComponent(id)}/avatar`, {
    method: 'PUT',
    body: Buffer.from(bytes),
    headers: { 'content-type': 'application/octet-stream' },
  });
}

export function removeBotAvatar(id: string) {
  return call<{ ok: boolean }>(`/api/admin/bots/${encodeURIComponent(id)}/avatar`, {
    method: 'DELETE',
  });
}

/** Device ids and picture versions are hex; anything else is not asked for. */
// An addon's bot is in a room as bot-<its account> (ADR 0041).
const AVATAR_ID = /^(bot-)?[0-9a-f]{8}$/;
const AVATAR_VERSION = /^[0-9a-f]{1,64}$/;

/**
 * Someone's picture as a data: URL, or null when they have none. Fetched here
 * because the session cookie lives in this process, and handed over as data
 * because the page's CSP already allows data: images and nothing more is needed.
 */
export async function fetchAvatar(identity: string, version: string): Promise<string | null> {
  if (!AVATAR_ID.test(identity) || !AVATAR_VERSION.test(version)) return null;
  const base = getServerUrl();
  if (!base) throw new NoServerError();

  const res = await net.fetch(`${base}/api/avatar/${identity}?v=${version}`, {
    credentials: 'include',
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new ApiError(res.status, null);

  const type = res.headers.get('content-type') ?? '';
  if (!/^image\/(webp|png|jpeg)$/.test(type)) return null;
  const bytes = Buffer.from(await res.arrayBuffer());
  return `data:${type};base64,${bytes.toString('base64')}`;
}

/**
 * Your broadcast's latest picture, for people outside the channel (ADR 0056).
 * Refusals (no longer live, too soon after the last) are expected around a
 * broadcast's start and end and say nothing worth showing: false, not thrown.
 */
export async function stagePreview(bytes: Uint8Array): Promise<boolean> {
  const query = currentRoom ? `?room=${encodeURIComponent(currentRoom)}` : '';
  try {
    await call(`/api/stage/preview${query}`, {
      method: 'PUT',
      body: Buffer.from(bytes),
      headers: { 'content-type': 'application/octet-stream' },
    });
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.status < 500) return false;
    throw err;
  }
}

/** Channel ids are the room name and a hex suffix; previews' versions base 36. */
const ROOM_ID = /^[A-Za-z0-9_-]{1,64}$/;
const PREVIEW_VERSION = /^[0-9a-z]{1,32}$/;

/**
 * Someone's broadcast preview in another channel as a data: URL, or null
 * when there is none now. Fetched here for the cookie, as fetchAvatar is.
 */
export async function fetchRoomPreview(
  room: string,
  identity: string,
  version: string,
): Promise<string | null> {
  if (!ROOM_ID.test(room) || !AVATAR_ID.test(identity) || !PREVIEW_VERSION.test(version)) {
    return null;
  }
  const base = getServerUrl();
  if (!base) throw new NoServerError();

  const res = await net.fetch(`${base}/api/rooms/${room}/preview/${identity}?v=${version}`, {
    credentials: 'include',
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new ApiError(res.status, null);
  if (!(res.headers.get('content-type') ?? '').startsWith('image/jpeg')) return null;
  const bytes = Buffer.from(await res.arrayBuffer());
  return `data:image/jpeg;base64,${bytes.toString('base64')}`;
}

export function stageGet() {
  const query = currentRoom ? `?room=${encodeURIComponent(currentRoom)}` : '';
  return call<StageState>(`/api/stage${query}`);
}

export async function stageClaim(): Promise<ClaimResult> {
  try {
    const result = await call<{ ok: true; broadcaster: NonNullable<ClaimResult['broadcaster']> }>(
      '/api/stage/claim',
      {
        method: 'POST',
        body: JSON.stringify({ room: currentRoom }),
        headers: { 'content-type': 'application/json' },
      },
    );
    return { ok: true, broadcaster: result.broadcaster };
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) {
      return { ok: false };
    }
    throw err;
  }
}

export function stageRelease() {
  return call<{ ok: boolean; released?: boolean }>('/api/stage/release', {
    method: 'POST',
    body: JSON.stringify({ room: currentRoom }),
  });
}

// ---- voice (ADR 0039) -----------------------------------------------------

/** The microphone alone, granted at runtime like the stage. False: not in the room yet. */
export async function voiceJoin(): Promise<boolean> {
  try {
    await call('/api/voice/join', { method: 'POST', body: JSON.stringify({ room: currentRoom }) });
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) return false;
    throw err;
  }
}

export function voiceLeave() {
  return call<{ ok: boolean }>('/api/voice/leave', {
    method: 'POST',
    body: JSON.stringify({ room: currentRoom }),
  });
}

// ---- text chat (ADR 0036) -------------------------------------------------

const chatPath = (id: string, rest = '') => `/api/chats/${encodeURIComponent(id)}${rest}`;

export function chatList() {
  return attempt(call<ChatList>('/api/chats'));
}

export function chatCreate(name: string) {
  return attempt(
    call('/api/chats', { method: 'POST', body: JSON.stringify({ name }) }).then(() => undefined),
  );
}

export function chatRename(id: string, name: string) {
  return attempt(
    call(chatPath(id), { method: 'PATCH', body: JSON.stringify({ name }) }).then(() => undefined),
  );
}

export function chatRemove(id: string) {
  return attempt(call(chatPath(id), { method: 'DELETE' }).then(() => undefined));
}

export function chatSetLimit(max: number) {
  return attempt(
    call('/api/chats/limit', { method: 'PUT', body: JSON.stringify({ max }) }).then(
      () => undefined,
    ),
  );
}

export function chatMessages(chatId: string, before?: string) {
  const query = before ? `?before=${encodeURIComponent(before)}` : '';
  return attempt(call<ChatPage>(chatPath(chatId, `/messages${query}`)));
}

export function chatSend(chatId: string, body: string, extras: ChatSendExtras = {}) {
  return attempt(
    call<{ message: ChatMessage; author: ChatAuthor }>(chatPath(chatId, '/messages'), {
      method: 'POST',
      body: JSON.stringify({ body, ...extras }),
    }),
  );
}

/** Deletes a message: your own, or anyone's as an admin. The server checks which. */
export function chatDeleteMessage(chatId: string, messageId: string) {
  return attempt(
    call(chatPath(chatId, `/messages/${encodeURIComponent(messageId)}`), {
      method: 'DELETE',
    }).then(() => undefined),
  );
}

/** Edits a message of your own (ADR 0043). The server checks it is yours. */
export function chatEditMessage(
  chatId: string,
  messageId: string,
  body: string,
  mentions: string[],
) {
  return attempt(
    call<{ message: ChatMessage }>(chatPath(chatId, `/messages/${encodeURIComponent(messageId)}`), {
      method: 'PATCH',
      body: JSON.stringify({ body, mentions }),
    }).then((r) => r.message),
  );
}

/** Adds your `emoji` to a message, or takes it off with `on` false. */
export function chatReact(chatId: string, messageId: string, emoji: string, on: boolean) {
  return attempt(
    call(
      chatPath(
        chatId,
        `/messages/${encodeURIComponent(messageId)}/reactions/${encodeURIComponent(emoji)}`,
      ),
      { method: on ? 'PUT' : 'DELETE' },
    ).then(() => undefined),
  );
}

/** Everyone who can be @mentioned: name and picture, never email. */
export function chatPeople() {
  return attempt(call<{ people: ChatPerson[] }>('/api/chats/people').then((r) => r.people));
}

/** The ! commands a chat offers, for autocomplete (ADR 0041). */
/** GIFs from KLIPY through the server (ADR 0051): trending, or a search. */
export function chatGifs(query: string, page: number) {
  const params = new URLSearchParams({ page: String(page) });
  if (query) params.set('q', query.slice(0, 100));
  return attempt(call<{ gifs: GifResult[]; more: boolean }>(`/api/gifs?${params}`));
}

// ---- this server's own emoji (ADR 0057) -----------------------------------

const EMOJI_NAME = /^[a-z0-9][a-z0-9_-]{1,31}$/;
const EMOJI_VERSION = /^[0-9a-f]{16}$/;

export function emojiList() {
  return attempt(call<{ emoji: CustomEmoji[] }>('/api/emoji').then((r) => r.emoji));
}

export function emojiAdd(name: string, bytes: Uint8Array) {
  if (!EMOJI_NAME.test(name)) return Promise.resolve({ ok: false as const, error: 'invalid_name' });
  return attempt(
    call<{ emoji: CustomEmoji }>(`/api/emoji/${name}`, {
      method: 'PUT',
      body: Buffer.from(bytes),
      headers: { 'content-type': 'application/octet-stream' },
    }).then((r) => r.emoji),
  );
}

export function emojiRemove(name: string) {
  if (!EMOJI_NAME.test(name)) return Promise.resolve({ ok: false as const, error: 'not_found' });
  return attempt(call<{ ok: boolean }>(`/api/emoji/${name}`, { method: 'DELETE' }).then(() => {}));
}

/**
 * An emoji's picture as a data: URL, or null when it is gone: fetched here,
 * with the session, as a profile picture is, for the page's CSP allows data:.
 */
export async function emojiImage(name: string, version: string): Promise<string | null> {
  if (!EMOJI_NAME.test(name) || !EMOJI_VERSION.test(version)) return null;
  const base = getServerUrl();
  if (!base) throw new NoServerError();
  const res = await net.fetch(`${base}/api/emoji/${name}?v=${version}`, {
    credentials: 'include',
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new ApiError(res.status, null);
  const type = res.headers.get('content-type') ?? '';
  if (!/^image\/(webp|png|jpeg|gif)$/.test(type)) return null;
  const bytes = Buffer.from(await res.arrayBuffer());
  return `data:${type};base64,${bytes.toString('base64')}`;
}

export function chatCommands(chatId: string) {
  return attempt(
    call<{ commands: ChatCommand[] }>(`/api/chats/${encodeURIComponent(chatId)}/commands`).then(
      (r) => r.commands,
    ),
  );
}

// ---- addons (ADR 0041), the super admin's ----------------------------------

/** As `attempt`, keeping what a refusal said besides its code. */
async function attemptAddon<T>(request: Promise<T>): Promise<AddonOutcome<T>> {
  try {
    return { ok: true, value: await request };
  } catch (err) {
    if (err instanceof ApiError) {
      const body = (err.body ?? {}) as {
        error?: string;
        added?: AddonPermission[];
        message?: string | null;
        field?: string;
      };
      return {
        ok: false,
        error: body.error ?? `http_${err.status}`,
        ...(body.added ? { added: body.added } : {}),
        ...(body.message !== undefined ? { message: body.message } : {}),
        ...(body.field ? { field: body.field } : {}),
      };
    }
    if (err instanceof NoServerError) return { ok: false, error: 'invalid_server' };
    return { ok: false, error: 'unreachable' };
  }
}

const addonPath = (id: string, rest = '') => `/api/admin/addons/${encodeURIComponent(id)}${rest}`;
const send = (method: string, body?: unknown): RequestInit => ({
  method,
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

export const addons = {
  list: () => attemptAddon(call<{ addons: AddonInfo[]; available: boolean }>('/api/admin/addons')),
  preview: (repo: string) =>
    attemptAddon(call<AddonPreview>('/api/admin/addons/preview', send('POST', { repo }))),
  install: (repo: string, version: string) =>
    attemptAddon(
      call<{ addon: AddonInfo }>('/api/admin/addons', send('POST', { repo, version })).then(
        (r) => r.addon,
      ),
    ),
  enable: (id: string) =>
    attemptAddon(
      call<{ addon: AddonInfo }>(addonPath(id, '/enable'), send('POST')).then((r) => r.addon),
    ),
  disable: (id: string) =>
    attemptAddon(
      call<{ addon: AddonInfo }>(addonPath(id, '/disable'), send('POST')).then((r) => r.addon),
    ),
  update: (id: string, grant: boolean) =>
    attemptAddon(
      call<{ addon: AddonInfo }>(addonPath(id, '/update'), send('POST', { grant })).then(
        (r) => r.addon,
      ),
    ),
  uninstall: (id: string) => attemptAddon(call<{ ok: boolean }>(addonPath(id), send('DELETE'))),
  settings: (id: string, values: Record<string, unknown>) =>
    attemptAddon(
      call<{ addon: AddonInfo }>(addonPath(id, '/settings'), send('PUT', { values })).then(
        (r) => r.addon,
      ),
    ),
  commands: (id: string, names: Record<string, string | null>) =>
    attemptAddon(
      call<{ addon: AddonInfo }>(addonPath(id, '/commands'), send('PUT', { names })).then(
        (r) => r.addon,
      ),
    ),
  chats: (id: string, chats: string[]) =>
    attemptAddon(
      call<{ addon: AddonInfo }>(addonPath(id, '/chats'), send('PUT', { chats })).then(
        (r) => r.addon,
      ),
    ),
  logs: (id: string) =>
    attemptAddon(call<{ logs: string }>(addonPath(id, '/logs?tail=300')).then((r) => r.logs)),
};

export function chatRead(chatId: string, messageId: string) {
  return attempt(
    call(chatPath(chatId, '/read'), {
      method: 'POST',
      body: JSON.stringify({ messageId }),
    }).then(() => undefined),
  );
}

/** Opens a direct chat with someone, or finds the one there is (ADR 0047). */
export function chatDirect(accountId: string) {
  return attempt(
    call<{ chat: DirectChatInfo }>('/api/chats/direct', {
      method: 'POST',
      body: JSON.stringify({ accountId }),
    }).then((r) => r.chat),
  );
}

/** Says you are writing in a chat (ADR 0049). */
export function chatTyping(chatId: string) {
  return attempt(call(chatPath(chatId, '/typing'), { method: 'POST' }).then(() => undefined));
}

// ---- scheduled events (ADR 0050) -------------------------------------------

const eventPath = (id: string, rest = '') => `/api/schedule/${encodeURIComponent(id)}${rest}`;

export const schedule = {
  list: () => attempt(call<{ events: ScheduledEvent[] }>('/api/schedule').then((r) => r.events)),
  create: (input: ScheduledEventInput) =>
    attempt(
      call<{ event: ScheduledEvent }>('/api/schedule', {
        method: 'POST',
        body: JSON.stringify(input),
      }).then((r) => r.event),
    ),
  update: (id: string, input: ScheduledEventInput) =>
    attempt(
      call<{ event: ScheduledEvent }>(eventPath(id), {
        method: 'PATCH',
        body: JSON.stringify(input),
      }).then((r) => r.event),
    ),
  remove: (id: string) => attempt(call(eventPath(id), { method: 'DELETE' }).then(() => undefined)),
  /** Everyone's birthday, all year, for the calendar (ADR 0056). */
  birthdays: () =>
    attempt(
      call<{ birthdays: PersonBirthday[] }>('/api/schedule/birthdays').then((r) => r.birthdays),
    ),
  rsvp: (id: string, answer: RsvpAnswer | null) =>
    attempt(
      call<{ event: ScheduledEvent }>(eventPath(id, '/rsvp'), {
        method: 'PUT',
        body: JSON.stringify({ answer }),
      }).then((r) => r.event),
    ),
};

// ---- presence (ADR 0038) ---------------------------------------------------

export function presenceGet() {
  return attempt(call<PresenceState>('/api/presence'));
}

export function presenceSet(status: Presence) {
  return attempt(
    call<{ status: Presence }>('/api/presence', {
      method: 'PUT',
      body: JSON.stringify({ status }),
    }),
  );
}

/** Whether this machine has gone untouched; thrown away if it cannot be said. */
export async function presenceIdle(idle: boolean): Promise<void> {
  await call('/api/presence/idle', { method: 'POST', body: JSON.stringify({ idle }) });
}

/** An author's picture by account, as fetchAvatar does it by device. */
export async function fetchAccountAvatar(
  accountId: string,
  version: string,
): Promise<string | null> {
  if (!AVATAR_ID.test(accountId) || !AVATAR_VERSION.test(version)) return null;
  const base = getServerUrl();
  if (!base) throw new NoServerError();

  const res = await net.fetch(`${base}/api/avatar/account/${accountId}?v=${version}`, {
    credentials: 'include',
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new ApiError(res.status, null);

  const type = res.headers.get('content-type') ?? '';
  if (!/^image\/(webp|png|jpeg)$/.test(type)) return null;
  const bytes = Buffer.from(await res.arrayBuffer());
  return `data:${type};base64,${bytes.toString('base64')}`;
}

/** Sends a photo or video as a message of its own, with an optional caption. */
export function chatSendMedia(
  chatId: string,
  bytes: Uint8Array,
  name: string,
  caption: string,
  extras: ChatSendExtras = {},
) {
  const query = new URLSearchParams();
  if (name) query.set('name', name);
  if (caption.trim()) query.set('caption', caption);
  if (extras.replyTo) query.set('replyTo', extras.replyTo);
  if (extras.mentions?.length) query.set('mentions', extras.mentions.join(','));
  return attempt(
    call<{ message: ChatMessage; author: ChatAuthor }>(chatPath(chatId, `/media?${query}`), {
      method: 'POST',
      body: Buffer.from(bytes),
      headers: { 'content-type': 'application/octet-stream' },
    }),
  );
}
