import type { ActionOutcome } from '@desktop/shared/ipc';

/** A refusal from the server: its status, and the JSON body it sent with it. */
export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, body: unknown) {
    super(`request failed: ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

/**
 * The server's refusal code, `http_<status>` when it sent none, or `unreachable`
 * when there was no answer at all. The renderer shows codes, never raw errors.
 */
export function errorCode(err: unknown): string {
  if (err instanceof ApiError) {
    const code = (err.body as { error?: unknown } | null)?.error;
    return typeof code === 'string' ? code : `http_${err.status}`;
  }
  return 'unreachable';
}

/**
 * The web host's only way to the server. Every path is the API's own, on the
 * page's own origin, so nothing typed or received can point it at another
 * host, and the session cookie goes nowhere else (ADR 0062). The cookie is the
 * browser's: page script never reads or sends it.
 */
export function createHttp(doFetch: typeof fetch) {
  /** The response itself, for the few that are not JSON (a picture). */
  function raw(path: string, init: RequestInit = {}): Promise<Response> {
    if (!path.startsWith('/api/')) throw new Error(`not an API path: ${path}`);
    return doFetch(path, {
      ...init,
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', ...init.headers },
    });
  }

  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await raw(path, init);
    const body: unknown = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, body);
    return body as T;
  }

  /** A request's result, or its refusal as a code, in the shape the renderer takes. */
  async function attempt<T>(request: Promise<T>): Promise<ActionOutcome<T>> {
    try {
      return { ok: true, value: await request };
    } catch (err) {
      return { ok: false, error: errorCode(err) };
    }
  }

  return { call, raw, attempt };
}

export type Http = ReturnType<typeof createHttp>;
