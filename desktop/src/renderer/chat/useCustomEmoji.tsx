import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { CustomEmoji } from '../../shared/ipc';
import { customName } from './custom-emoji';

/**
 * This server's own emoji (ADR 0057), for every part of the window that
 * shows or offers them: read once, and again whenever the server says they
 * changed or the chat's stream comes back.
 */
interface CustomEmojiState {
  list: readonly CustomEmoji[];
  byName: ReadonlyMap<string, CustomEmoji>;
  refresh: () => Promise<void>;
}

const Context = createContext<CustomEmojiState>({
  list: [],
  byName: new Map(),
  refresh: async () => {},
});

export function CustomEmojiProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<readonly CustomEmoji[]>([]);
  const refresh = useCallback(async () => {
    const result = await window.zoia.emoji.list().catch(() => null);
    // Signed out, or a server from before custom emoji: there are none.
    if (result?.ok) setList(result.value);
  }, []);

  useEffect(() => {
    void refresh();
    return window.zoia.chat.onEvent((event) => {
      if (event.type === 'emoji' || (event.type === 'stream' && event.connected)) void refresh();
    });
  }, [refresh]);

  const value = useMemo(
    () => ({ list, byName: new Map(list.map((e) => [e.name, e])), refresh }),
    [list, refresh],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export const useCustomEmoji = () => useContext(Context);

/** Each picture as a data: URL, fetched once per version and kept while the window is open. */
const images = new Map<string, Promise<string | null>>();

function imageOf(emoji: CustomEmoji): Promise<string | null> {
  const key = `${emoji.name}@${emoji.version}`;
  let found = images.get(key);
  if (!found) {
    found = window.zoia.emoji.image(emoji.name, emoji.version).catch(() => null);
    images.set(key, found);
  }
  return found;
}

/**
 * One of this server's emoji, by name, as a picture the size of the text
 * around it; `:name:` as written while it loads or once it is gone.
 */
export function CustomEmojiImage({ name, className }: { name: string; className?: string }) {
  const { byName } = useCustomEmoji();
  const emoji = byName.get(name);
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    setSrc(null);
    if (!emoji) return undefined;
    let live = true;
    void imageOf(emoji).then((url) => live && setSrc(url));
    return () => {
      live = false;
    };
  }, [emoji]);

  if (!src) return <>{`:${name}:`}</>;
  return (
    <img
      className={`custom-emoji${className ? ` ${className}` : ''}`}
      src={src}
      alt={`:${name}:`}
      title={`:${name}:`}
      draggable={false}
    />
  );
}

/** A reaction's emoji: a Unicode one as itself, one of this server's as its picture. */
export function EmojiText({ emoji }: { emoji: string }) {
  const name = customName(emoji);
  return name ? <CustomEmojiImage name={name} /> : <>{emoji}</>;
}
