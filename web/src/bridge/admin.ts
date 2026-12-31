import type { ZoiaBridge } from '@desktop/preload/index.d';
import type {
  AccountRole,
  AddonInfo,
  AddonOutcome,
  AddonPermission,
  AddonPreview,
  AdminAccount,
  BotInfo,
  IssuedCode,
  PersonBirthday,
  RsvpAnswer,
  ScheduledEvent,
  ScheduledEventInput,
} from '@desktop/shared/ipc';
import { ApiError, type Http } from './http.ts';

const nothing = () => undefined;

/**
 * The web host's side of `admin`, `addons` and `schedule`: what an admin does
 * to accounts and bots, what the super admin does to addons (ADR 0041), and
 * the calendar (ADR 0050). Each is the same request the desktop's main
 * process makes. None of them is enforced here: the server re-reads the
 * caller's role on every one (invariants 4 and 7), so a call from someone who
 * may not make it is refused there, whatever this file sends.
 */
export function createAdmin({ call, attempt }: Http) {
  const admin: ZoiaBridge['admin'] = {
    accounts: () =>
      attempt(call<{ accounts: AdminAccount[] }>('/api/admin/accounts').then((r) => r.accounts)),
    act: (id, action, options) => {
      // Only what the server understands: a role is admin or user, a name a string.
      const body: { role?: AccountRole; name?: string } = {};
      if (options?.role === 'admin' || options?.role === 'user') body.role = options.role;
      if (typeof options?.name === 'string') body.name = options.name;
      return attempt(
        call<{ account?: AdminAccount } & Partial<IssuedCode>>(
          `/api/admin/accounts/${encodeURIComponent(id)}/${encodeURIComponent(action)}`,
          { method: 'POST', body: JSON.stringify(body) },
        ),
      );
    },
    moveDevice: (id, channel) =>
      attempt(
        call<{ moved: boolean }>(`/api/admin/devices/${encodeURIComponent(id)}/move`, {
          method: 'POST',
          body: JSON.stringify({ channel }),
        }),
      ),
    kickDevice: (id) =>
      attempt(
        call<{ kicked: boolean }>(`/api/admin/devices/${encodeURIComponent(id)}/kick`, {
          method: 'POST',
        }),
      ),
    bots: () => attempt(call<{ bots: BotInfo[] }>('/api/admin/bots').then((r) => r.bots)),
    setBotAvatar: (id, bytes) =>
      attempt(
        call<{ ok: boolean; avatar: string }>(`/api/admin/bots/${encodeURIComponent(id)}/avatar`, {
          method: 'PUT',
          body: bytes as BodyInit,
          headers: { 'content-type': 'application/octet-stream' },
        }),
      ),
    removeBotAvatar: (id) =>
      attempt(
        call<{ ok: boolean }>(`/api/admin/bots/${encodeURIComponent(id)}/avatar`, {
          method: 'DELETE',
        }),
      ),
  };

  /** As `attempt`, keeping what a refusal said besides its code. */
  async function attemptAddon<T>(request: Promise<T>): Promise<AddonOutcome<T>> {
    try {
      return { ok: true, value: await request };
    } catch (err) {
      if (!(err instanceof ApiError)) return { ok: false, error: 'unreachable' };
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
  }

  const addonPath = (id: string, rest = '') => `/api/admin/addons/${encodeURIComponent(id)}${rest}`;
  const send = (method: string, body?: unknown): RequestInit => ({
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const changed = (path: string, init: RequestInit) =>
    attemptAddon(call<{ addon: AddonInfo }>(path, init).then((r) => r.addon));

  const addons: ZoiaBridge['addons'] = {
    list: () =>
      attemptAddon(call<{ addons: AddonInfo[]; available: boolean }>('/api/admin/addons')),
    preview: (repo) =>
      attemptAddon(call<AddonPreview>('/api/admin/addons/preview', send('POST', { repo }))),
    install: (repo, version) => changed('/api/admin/addons', send('POST', { repo, version })),
    enable: (id) => changed(addonPath(id, '/enable'), send('POST')),
    disable: (id) => changed(addonPath(id, '/disable'), send('POST')),
    update: (id, grant) => changed(addonPath(id, '/update'), send('POST', { grant })),
    uninstall: (id) => attemptAddon(call<{ ok: boolean }>(addonPath(id), send('DELETE'))),
    settings: (id, values) => changed(addonPath(id, '/settings'), send('PUT', { values })),
    commands: (id, names) => changed(addonPath(id, '/commands'), send('PUT', { names })),
    chats: (id, chats) => changed(addonPath(id, '/chats'), send('PUT', { chats })),
    logs: (id) =>
      attemptAddon(call<{ logs: string }>(addonPath(id, '/logs?tail=300')).then((r) => r.logs)),
  };

  const eventPath = (id: string, rest = '') => `/api/schedule/${encodeURIComponent(id)}${rest}`;
  const one = (path: string, init: RequestInit) =>
    attempt(call<{ event: ScheduledEvent }>(path, init).then((r) => r.event));

  const schedule: ZoiaBridge['schedule'] = {
    list: () => attempt(call<{ events: ScheduledEvent[] }>('/api/schedule').then((r) => r.events)),
    birthdays: () =>
      attempt(
        call<{ birthdays: PersonBirthday[] }>('/api/schedule/birthdays').then((r) => r.birthdays),
      ),
    create: (input: ScheduledEventInput) => one('/api/schedule', send('POST', input)),
    update: (id, input: ScheduledEventInput) => one(eventPath(id), send('PATCH', input)),
    remove: (id) => attempt(call(eventPath(id), { method: 'DELETE' }).then(nothing)),
    rsvp: (id, answer: RsvpAnswer | null) => one(eventPath(id, '/rsvp'), send('PUT', { answer })),
  };

  return { admin, addons, schedule };
}
