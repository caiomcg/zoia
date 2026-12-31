import type { ZoiaBridge } from '@desktop/preload/index.d';
import type { AccountDevice, AccountInfo, Birthday, PairingStatus } from '@desktop/shared/ipc';
import type { Vars } from '@desktop/shared/i18n/core';
import { ApiError, errorCode, type Http } from './http.ts';

/** What `/api/session`, and a login, say about who is signed in. */
interface SessionInfo {
  name: string;
  id: string;
  avatar?: string | null;
  accountId: string;
  email: string;
  role: AccountInfo['role'];
  status: AccountInfo['status'];
  pendingApprovals?: number;
  birthday?: string | null;
}

type RefusalKey = 'pair.error.removed' | 'pair.error.disabled' | 'pair.error.unreachable';

export interface SessionDeps extends Http {
  /** The page's own origin, which is the only server there is. */
  origin: string;
  /** What to call this browser in the list of machines. */
  deviceName(): string;
  /** A refusal in the words of the language in use. */
  say(key: RefusalKey, vars?: Vars): string;
}

const accountOf = (info: SessionInfo): AccountInfo => ({
  id: info.accountId,
  email: info.email,
  role: info.role,
  status: info.status,
  ...(info.pendingApprovals !== undefined ? { pendingApprovals: info.pendingApprovals } : {}),
  ...(info.birthday !== undefined ? { birthday: info.birthday } : {}),
});

const refused = (err: unknown) =>
  err instanceof ApiError && (err.status === 401 || err.status === 403);

/**
 * Who this browser is signed in as (ADR 0031), the web host's side of
 * `pairing` and `account`.
 *
 * It differs from the desktop's in one way that matters: there is no device
 * credential to keep. The server's session cookie is the whole of it, set by
 * the login and unreadable to script (ADR 0061), so "restoring" a session is
 * only asking the server whether the cookie still stands.
 *
 * The `server` argument the sign-in screen passes is ignored: the page can
 * only ever talk to the origin it came from, so a typed address can never
 * receive a password.
 */
export function createSession(deps: SessionDeps) {
  const { call, attempt, origin } = deps;
  const listeners = new Set<(status: PairingStatus) => void>();

  const signedOut = (error: string | null): PairingStatus => ({
    paired: false,
    deviceName: null,
    error,
    serverUrl: origin,
  });

  const signedIn = (info: SessionInfo): PairingStatus => ({
    paired: true,
    deviceName: info.name,
    error: null,
    serverUrl: origin,
    deviceId: info.id,
    avatar: info.avatar ?? null,
    account: accountOf(info),
  });

  let status: PairingStatus = signedOut(null);
  function setStatus(next: PairingStatus): PairingStatus {
    status = next;
    for (const listener of listeners) listener(status);
    return status;
  }

  // Settled once the cookie has been checked. Until then `status` is a
  // placeholder, and answering with it flashed the sign-in screen at everyone
  // who was already signed in.
  const restored = (async () => {
    try {
      setStatus(signedIn(await call<SessionInfo>('/api/session')));
    } catch (err) {
      // No cookie, or one the server no longer honours: simply signed out. Any
      // other failure is the network, which is not a reason to look signed out.
      setStatus(
        refused(err)
          ? signedOut(null)
          : {
              ...signedOut(
                deps.say('pair.error.unreachable', { error: (err as Error).message ?? '' }),
              ),
              offline: true,
            },
      );
    }
  })();

  async function signIn(email: string, password: string) {
    try {
      const info = await call<SessionInfo>('/api/login', {
        method: 'POST',
        // `credential: false`: a browser has no keychain, and gets the session alone.
        body: JSON.stringify({
          email,
          password,
          deviceName: deps.deviceName(),
          credential: false,
        }),
      });
      return { ok: true, status: setStatus(signedIn(info)) } as const;
    } catch (err) {
      return { ok: false, error: errorCode(err) } as const;
    }
  }

  async function refresh(): Promise<PairingStatus> {
    if (!status.paired) return status;
    try {
      return setStatus(signedIn(await call<SessionInfo>('/api/session')));
    } catch (err) {
      return refused(err) ? setStatus(signedOut(deps.say('pair.error.removed'))) : status;
    }
  }

  const pairing: ZoiaBridge['pairing'] = {
    status: async () => {
      await restored;
      return status;
    },
    onChange(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
  };

  const account: ZoiaBridge['account'] = {
    signIn: (_server, email, password) => signIn(email, password),

    async signUp(_server, email, password, birthday: Birthday) {
      try {
        await call('/api/signup', {
          method: 'POST',
          body: JSON.stringify({ email, password, birthday }),
        });
      } catch (err) {
        return { ok: false, error: errorCode(err) };
      }
      return signIn(email, password);
    },

    async redeem(_server, code, password) {
      let email: string;
      try {
        ({ email } = await call<{ ok: boolean; email: string }>('/api/reset', {
          method: 'POST',
          body: JSON.stringify({ code: code.trim(), password }),
        }));
      } catch (err) {
        return { ok: false, error: errorCode(err) };
      }
      return signIn(email, password);
    },

    refresh,

    async signOut() {
      // Forgetting the machine frees its seat and clears the cookie; each step
      // is tried either way, since being unable to reach the server is no
      // reason to stay signed in against someone's wishes.
      await call('/api/device/forget', { method: 'POST' }).catch(() => undefined);
      await call('/api/logout', { method: 'POST' }).catch(() => undefined);
      return setStatus(signedOut(null));
    },

    async setBirthday(birthday: Birthday) {
      const result = await attempt(
        call<{ ok: boolean; birthday: string }>('/api/birthday', {
          method: 'PUT',
          body: JSON.stringify({ birthday }),
        }),
      );
      if (result.ok) await refresh();
      return result;
    },

    changePassword: (current, next) =>
      attempt(
        call<{ ok: boolean; signedOut: number }>('/api/password', {
          method: 'POST',
          body: JSON.stringify({ currentPassword: current, newPassword: next }),
        }),
      ),

    devices: () =>
      attempt(call<{ devices: AccountDevice[] }>('/api/devices').then((r) => r.devices)),

    removeDevice: (id) =>
      attempt(
        call<{ ok: boolean }>(`/api/devices/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      ),
  };

  return { pairing, account };
}
