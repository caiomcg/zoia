/** A `fetch` that answers from a table, and remembers what it was asked. */

export interface Asked {
  method: string;
  path: string;
  body: unknown;
  credentials: RequestCredentials | undefined;
}

type Answer = { status?: number; body?: unknown } | 'network';

export function fakeServer(routes: Record<string, Answer | (() => Answer)>) {
  const asked: Asked[] = [];
  const doFetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const path = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    asked.push({
      method,
      path,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      credentials: init.credentials,
    });
    const route = routes[`${method} ${path}`];
    const answer = typeof route === 'function' ? route() : route;
    if (!answer || answer === 'network') throw new TypeError('Failed to fetch');
    const status = answer.status ?? 200;
    return new Response(JSON.stringify(answer.body ?? {}), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  return { doFetch, asked };
}
