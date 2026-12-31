import type { ZoiaBridge } from '@desktop/preload/index.d';

/**
 * What the renderer gets for a part of `window.zoia` the web host has not
 * implemented yet. A call rejects with a name that says which, and a
 * subscription (`onChange`, `onChunk`, …) returns a no-op unsubscribe, so a
 * screen that listens still mounts and one that asks still fails loudly
 * instead of working by accident. It is how the bridge is built up one
 * namespace at a time; the goal is for nothing to be served by it.
 */
export class WebBridgeUnavailable extends Error {
  readonly path: string;

  constructor(path: string) {
    super(`not available in the web client yet: ${path}`);
    this.name = 'WebBridgeUnavailable';
    this.path = path;
  }
}

const noop = () => {};
const warned = new Set<string>();

function unavailable(path: string[]): unknown {
  const target = () => {};
  return new Proxy(target, {
    get(_target, key) {
      return typeof key === 'string' ? unavailable([...path, key]) : undefined;
    },
    apply() {
      const name = path.join('.');
      const last = path[path.length - 1] ?? '';
      // Once per name: a screen that retries would otherwise bury the console.
      if (import.meta.env?.DEV && !warned.has(name)) {
        warned.add(name);
        console.warn(`[web bridge] ${name} is not implemented`);
      }
      // `on<Event>(callback)` subscribes and hands back how to stop.
      return /^on[A-Z]/.test(last) ? noop : Promise.reject(new WebBridgeUnavailable(name));
    },
  });
}

/**
 * The bridge made of the parts the web host implements, and `unavailable` for
 * the rest. Nothing here decides what a part does: each lives in its own file.
 */
export function createBridge(parts: Partial<ZoiaBridge>): ZoiaBridge {
  return new Proxy(parts, {
    get(target, key) {
      if (typeof key !== 'string') return undefined;
      return key in target ? target[key as keyof ZoiaBridge] : unavailable(['zoia', key]);
    },
  }) as ZoiaBridge;
}
