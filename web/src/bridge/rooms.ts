import type { ZoiaBridge } from '@desktop/preload/index.d';
import type {
  ChannelOutcome,
  ClaimResult,
  PresenceState,
  RoomsList,
  StageState,
  TokenResult,
} from '@desktop/shared/ipc';
import { ApiError, type Http } from './http.ts';

/** Channel ids are the room name and a hex suffix; previews' versions base 36. */
const ROOM_ID = /^[A-Za-z0-9_-]{1,64}$/;
const IDENTITY = /^(bot-)?[0-9a-f]{8}$/;
const PREVIEW_VERSION = /^[0-9a-z]{1,32}$/;

/** A picture as a `data:` URL, which is what the renderer is handed. */
function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * The web host's side of `token`, `rooms`, `stage`, `voice` and `presence`:
 * which channel to be in, who may speak or broadcast in it, and whether this
 * person shows as online. The same calls the desktop's main process makes, over
 * the session cookie.
 *
 * Like the desktop, it remembers the channel last joined: stage and voice are
 * always about it, and the server decides what this device may do there
 * (invariant 1: a join token never carries `canPublish`).
 */
export function createRooms({ call, raw, attempt }: Http) {
  let currentRoom: string | undefined;
  const query = () => (currentRoom ? `?room=${encodeURIComponent(currentRoom)}` : '');
  const inRoom = () => JSON.stringify({ room: currentRoom });

  /** A refusal to hear about (the channel limit, an occupied channel) as its code. */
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

  const token: ZoiaBridge['token'] = {
    async get(room) {
      const result = await call<TokenResult>('/api/token', {
        method: 'POST',
        body: JSON.stringify(room ? { room } : {}),
      });
      currentRoom = result.room;
      return result;
    },
  };

  const rooms: ZoiaBridge['rooms'] = {
    list: () => call<RoomsList>('/api/rooms'),
    create: (name) =>
      outcome(call('/api/rooms', { method: 'POST', body: JSON.stringify({ name }) })),
    rename: (id, name) =>
      outcome(
        call(`/api/rooms/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ name }),
        }),
      ),
    remove: (id) => outcome(call(`/api/rooms/${encodeURIComponent(id)}`, { method: 'DELETE' })),
    setLimit: (max) =>
      outcome(call('/api/rooms/limit', { method: 'PUT', body: JSON.stringify({ max }) })),
    setAway: (id) =>
      outcome(call('/api/rooms/away', { method: 'PUT', body: JSON.stringify({ channel: id }) })),
    async preview(room, identity, version) {
      if (!ROOM_ID.test(room) || !IDENTITY.test(identity) || !PREVIEW_VERSION.test(version)) {
        return null;
      }
      const res = await raw(`/api/rooms/${room}/preview/${identity}?v=${version}`, {
        headers: { accept: 'image/jpeg' },
      });
      if (res.status === 404) return null;
      if (!res.ok) throw new ApiError(res.status, null);
      if (!(res.headers.get('content-type') ?? '').startsWith('image/jpeg')) return null;
      return dataUrl(await res.blob());
    },
  };

  const stage: ZoiaBridge['stage'] = {
    get: () => call<StageState>(`/api/stage${query()}`),
    async claim(): Promise<ClaimResult> {
      try {
        const result = await call<{
          ok: true;
          broadcaster: NonNullable<ClaimResult['broadcaster']>;
        }>('/api/stage/claim', { method: 'POST', body: inRoom() });
        return { ok: true, broadcaster: result.broadcaster };
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) return { ok: false };
        throw err;
      }
    },
    release: () =>
      call<{ ok: boolean; released?: boolean }>('/api/stage/release', {
        method: 'POST',
        body: inRoom(),
      }),
    /**
     * Refusals (no longer live, too soon after the last) are expected around a
     * broadcast's start and end and say nothing worth showing: false, not thrown.
     */
    async preview(bytes) {
      try {
        await call(`/api/stage/preview${query()}`, {
          method: 'PUT',
          body: bytes as BodyInit,
          headers: { 'content-type': 'application/octet-stream' },
        });
        return true;
      } catch (err) {
        if (err instanceof ApiError && err.status < 500) return false;
        throw err;
      }
    },
  };

  const voice: ZoiaBridge['voice'] = {
    /** The microphone alone, granted at runtime. False: not in the room yet. */
    async join() {
      try {
        await call('/api/voice/join', { method: 'POST', body: inRoom() });
        return true;
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) return false;
        throw err;
      }
    },
    leave: () => call<{ ok: boolean }>('/api/voice/leave', { method: 'POST', body: inRoom() }),
  };

  const presence: ZoiaBridge['presence'] = {
    get: () => attempt(call<PresenceState>('/api/presence')),
    set: (status) =>
      attempt(
        call<{ status: typeof status }>('/api/presence', {
          method: 'PUT',
          body: JSON.stringify({ status }),
        }),
      ),
  };

  return { token, rooms, stage, voice, presence };
}
