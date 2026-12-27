import type { ZoiaBridge } from '@desktop/preload/index.d';
import type {
  ChatAuthor,
  ChatCommand,
  ChatEvent,
  ChatList,
  ChatMessage,
  ChatPage,
  ChatPerson,
  ChatSendExtras,
  DirectChatInfo,
  GifResult,
} from '@desktop/shared/ipc';
import { ApiError, type Http } from './http.ts';

const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 60_000;

/** Ids and versions are hex, as the server makes them; anything else is not asked for. */
const AVATAR_ID = /^(bot-)?[0-9a-f]{8}$/;
const AVATAR_VERSION = /^[0-9a-f]{1,64}$/;
const IMAGE = /^image\/(webp|png|jpeg)$/;
const CHAT = '(?:[0-9a-f]{8}|dm-[0-9a-f]{16})(?:~[0-9a-f-]{36})?';
const CHAT_ID = new RegExp(`^${CHAT}$`);
const MEDIA_ID = /^[0-9a-f]{16}$/;

const chatPath = (id: string, rest = '') => `/api/chats/${encodeURIComponent(id)}${rest}`;

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * The web host's side of `chat`, `avatars` and `device`: text chats and direct
 * messages (ADR 0036, 0047), pictures, and this browser's own name and picture.
 * The same requests the desktop's main process makes, over the session cookie.
 *
 * What a window does with the desktop's own file system, the browser does with
 * its own: a photo is saved by the browser's download, and copied to the
 * clipboard through the browser's clipboard.
 */
/**
 * How the stream's text becomes events: the desktop's own reader, which index.ts
 * passes in (it lives under the `@desktop` alias, which the node test runner
 * does not know).
 */
export interface Sse {
  parseSse(buffer: string): { events: Array<{ event: string; data: string }>; rest: string };
  toChatEvent(event: string, data: string): ChatEvent | null;
}

export function createChat({ call, raw, attempt }: Http, { parseSse, toChatEvent }: Sse) {
  const nothing = () => undefined;

  async function picture(path: string): Promise<string | null> {
    const res = await raw(path, { headers: { accept: 'image/*' } });
    if (res.status === 404) return null;
    if (!res.ok) throw new ApiError(res.status, null);
    const blob = await res.blob();
    return IMAGE.test(blob.type) ? dataUrl(blob) : null;
  }

  // The live stream: Server-Sent Events, read with fetch so a refusal is seen
  // as one, and reconnected with a back-off, as the desktop's stream is.
  const listeners = new Set<(event: ChatEvent) => void>();
  const emit = (event: ChatEvent) => {
    for (const listener of listeners) listener(event);
  };
  let controller: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let delay = FIRST_RETRY_MS;

  async function connect(): Promise<void> {
    if (!running) return;
    controller = new AbortController();
    let connected = false;
    try {
      const res = await raw('/api/chats/events', {
        signal: controller.signal,
        headers: { accept: 'text/event-stream' },
      });
      if (!res.ok || !res.body) throw new Error(`stream refused: ${res.status}`);
      connected = true;
      delay = FIRST_RETRY_MS;
      emit({ type: 'stream', connected: true });
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parsed = parseSse(buffer);
        buffer = parsed.rest;
        for (const { event, data } of parsed.events) {
          const chatEvent = toChatEvent(event, data);
          if (chatEvent) emit(chatEvent);
        }
      }
    } catch {
      // Refused, unreachable or aborted: all end the same way, below.
    }
    if (connected) emit({ type: 'stream', connected: false });
    if (!running) return;
    timer = setTimeout(() => void connect(), delay);
    delay = Math.min(delay * 2, MAX_RETRY_MS);
  }

  const chat: ZoiaBridge['chat'] = {
    list: () => attempt(call<ChatList>('/api/chats')),
    create: (name) =>
      attempt(call('/api/chats', { method: 'POST', body: JSON.stringify({ name }) }).then(nothing)),
    rename: (id, name) =>
      attempt(
        call(chatPath(id), { method: 'PATCH', body: JSON.stringify({ name }) }).then(nothing),
      ),
    remove: (id) => attempt(call(chatPath(id), { method: 'DELETE' }).then(nothing)),
    setLimit: (max) =>
      attempt(
        call('/api/chats/limit', { method: 'PUT', body: JSON.stringify({ max }) }).then(nothing),
      ),
    messages: (chatId, before) =>
      attempt(
        call<ChatPage>(
          chatPath(chatId, `/messages${before ? `?before=${encodeURIComponent(before)}` : ''}`),
        ),
      ),
    send: (chatId, body, extras: ChatSendExtras = {}) =>
      attempt(
        call<{ message: ChatMessage; author: ChatAuthor }>(chatPath(chatId, '/messages'), {
          method: 'POST',
          body: JSON.stringify({ body, ...extras }),
        }),
      ),
    sendMedia(chatId, bytes, name, caption, extras: ChatSendExtras = {}) {
      const query = new URLSearchParams();
      if (name) query.set('name', name);
      if (caption.trim()) query.set('caption', caption);
      if (extras.replyTo) query.set('replyTo', extras.replyTo);
      if (extras.mentions?.length) query.set('mentions', extras.mentions.join(','));
      return attempt(
        call<{ message: ChatMessage; author: ChatAuthor }>(chatPath(chatId, `/media?${query}`), {
          method: 'POST',
          body: bytes as BodyInit,
          headers: { 'content-type': 'application/octet-stream' },
        }),
      );
    },
    people: () =>
      attempt(call<{ people: ChatPerson[] }>('/api/chats/people').then((r) => r.people)),
    commands: (chatId) =>
      attempt(
        call<{ commands: ChatCommand[] }>(chatPath(chatId, '/commands')).then((r) => r.commands),
      ),
    direct: (accountId) =>
      attempt(
        call<{ chat: DirectChatInfo }>('/api/chats/direct', {
          method: 'POST',
          body: JSON.stringify({ accountId }),
        }).then((r) => r.chat),
      ),
    typing: (chatId) =>
      attempt(call(chatPath(chatId, '/typing'), { method: 'POST' }).then(nothing)),
    deleteMessage: (chatId, messageId) =>
      attempt(
        call(chatPath(chatId, `/messages/${encodeURIComponent(messageId)}`), {
          method: 'DELETE',
        }).then(nothing),
      ),
    editMessage: (chatId, messageId, body, mentions) =>
      attempt(
        call<{ message: ChatMessage }>(
          chatPath(chatId, `/messages/${encodeURIComponent(messageId)}`),
          {
            method: 'PATCH',
            body: JSON.stringify({ body, mentions }),
          },
        ).then((r) => r.message),
      ),
    async saveMedia(chatId, mediaId, name, type) {
      if (!CHAT_ID.test(chatId) || !MEDIA_ID.test(mediaId)) {
        return { ok: false, error: 'not_found' };
      }
      try {
        const res = await raw(chatPath(chatId, `/media/${mediaId}`));
        if (!res.ok) return { ok: false, error: `http_${res.status}` };
        const url = URL.createObjectURL(await res.blob());
        const link = document.createElement('a');
        link.href = url;
        link.download =
          name?.trim() || `zoia-${mediaId}${type.includes('/') ? `.${type.split('/')[1]}` : ''}`;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        return { ok: true, value: { saved: true } };
      } catch {
        return { ok: false, error: 'unreachable' };
      }
    },
    async copyMedia(chatId, mediaId) {
      if (!CHAT_ID.test(chatId) || !MEDIA_ID.test(mediaId))
        return { ok: false, error: 'not_found' };
      try {
        const res = await raw(chatPath(chatId, `/media/${mediaId}`));
        if (!res.ok) return { ok: false, error: `http_${res.status}` };
        const blob = await res.blob();
        // Browsers take a picture on the clipboard as PNG only.
        const png = blob.type === 'image/png' ? blob : await toPng(blob);
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
        return { ok: true, value: undefined };
      } catch {
        return { ok: false, error: 'copy_failed' };
      }
    },
    gifs: (query, page) => {
      const params = new URLSearchParams({ page: String(page) });
      if (query) params.set('q', query.slice(0, 100));
      return attempt(call<{ gifs: GifResult[]; more: boolean }>(`/api/gifs?${params}`));
    },
    react: (chatId, messageId, emoji, on) =>
      attempt(
        call(
          chatPath(
            chatId,
            `/messages/${encodeURIComponent(messageId)}/reactions/${encodeURIComponent(emoji)}`,
          ),
          { method: on ? 'PUT' : 'DELETE' },
        ).then(nothing),
      ),
    read: (chatId, messageId) =>
      attempt(
        call(chatPath(chatId, '/read'), {
          method: 'POST',
          body: JSON.stringify({ messageId }),
        }).then(nothing),
      ),
    async listen(on) {
      if (on) {
        if (running) return;
        running = true;
        delay = FIRST_RETRY_MS;
        void connect();
      } else {
        running = false;
        if (timer) clearTimeout(timer);
        timer = null;
        controller?.abort();
        controller = null;
      }
    },
    onEvent(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    async avatar(accountId, version) {
      if (!AVATAR_ID.test(accountId) || !AVATAR_VERSION.test(version)) return null;
      return picture(`/api/avatar/account/${accountId}?v=${version}`);
    },
  };

  const avatars: ZoiaBridge['avatars'] = {
    async get(identity, version) {
      if (!AVATAR_ID.test(identity) || !AVATAR_VERSION.test(version)) return null;
      return picture(`/api/avatar/${identity}?v=${version}`);
    },
  };

  const device: ZoiaBridge['device'] = {
    async rename(name) {
      try {
        const result = await call<{ ok: boolean; name: string }>('/api/name', {
          method: 'POST',
          body: JSON.stringify({ name }),
        });
        return { ok: true, name: result.name ?? name };
      } catch (err) {
        if (err instanceof ApiError && err.status < 500) {
          const code = (err.body as { error?: string } | null)?.error;
          return { ok: false, error: code ?? `http_${err.status}` };
        }
        throw err;
      }
    },
    setAvatar: (bytes) =>
      call<{ ok: boolean; avatar: string }>('/api/avatar', {
        method: 'PUT',
        body: bytes as BodyInit,
        headers: { 'content-type': 'application/octet-stream' },
      }),
    removeAvatar: () => call<{ ok: boolean }>('/api/avatar', { method: 'DELETE' }),
  };

  return { chat, avatars, device };
}

async function toPng(blob: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
  return new Promise((resolve, reject) =>
    canvas.toBlob((out) => (out ? resolve(out) : reject(new Error('no picture'))), 'image/png'),
  );
}
