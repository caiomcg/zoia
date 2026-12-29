/**
 * The soundboard (ADR 0040): sounds found on Myinstants and played in a
 * channel. What goes through the room is a message naming the sound, never
 * its audio; each app fetches the file and plays it itself, at its own volume.
 *
 * Both processes use this: main to search and to fetch, the renderer to read
 * what arrives and to keep your pad. A link is checked by both, since it comes
 * from other people.
 *
 * Kept free of imports so `node --test` can load it directly.
 */

/** Everyone's soundboard plays arrive on this topic, from the person who played. */
export const SOUNDBOARD_TOPIC = 'zoia.soundboard';

/**
 * Myinstants' search page, read as anyone's browser gets it: its JSON answers
 * only to a token now (ADR 0059). In English, which parseSoundPage relies on.
 */
export const MYINSTANTS_SEARCH = 'https://www.myinstants.com/en/search/';

/** How many sounds Myinstants puts on a page. Only the last page has fewer. */
export const SOUNDS_PER_PAGE = 36;

/** Where Myinstants keeps its files: the only place a sound is fetched from. */
const SOUND_ORIGIN = 'https://www.myinstants.com';
const SOUND_PATH = '/media/sounds/';

/** A sound plays for this long at most, for everyone, then fades out. */
export const MAX_SOUND_SECONDS = 10;

/**
 * The shortest a sound may be cut to by the person who plays it. Shorter is a
 * click, not a sound.
 */
export const MIN_SOUND_SECONDS = 0.5;

/** Someone's entrance sound (ADR 0046), as JSON, set by their own app as they arrive. */
export const ENTRANCE_ATTRIBUTE = 'zoia.entrance';

/** An entrance sound plays for this long at most, for everyone, then fades out. */
export const MAX_ENTRANCE_SECONDS = 5;

/** The most a sound's file may be. Ten seconds of any sensible mp3 is far less. */
export const MAX_SOUND_BYTES = 5 * 1024 * 1024;

/** Longest name kept: past it a name is a paragraph, not a label. */
const MAX_NAME = 80;

export interface Sound {
  /** Myinstants' own id for it, which pads and shortcuts are kept by. */
  slug: string;
  name: string;
  /** The file, on Myinstants. */
  url: string;
  /** Its button colour on Myinstants, as six hex digits, when it has one. */
  color: string | null;
  /**
   * Where the person who plays it cut it, in seconds: everyone hears it stop
   * there, fading out. Absent, it plays whole, up to MAX_SOUND_SECONDS.
   */
  seconds?: number;
}

/** One page of a search. */
export interface SoundPage {
  sounds: Sound[];
  /** The page after this one, or null at the end. */
  next: number | null;
}

const SLUG = /^[A-Za-z0-9_-]{1,120}$/;
const FILE = /^[A-Za-z0-9._-]{1,200}$/;
const COLOR = /^[0-9a-f]{6}$/i;

export function isSoundSlug(value: unknown): value is string {
  return typeof value === 'string' && SLUG.test(value);
}

/**
 * A link to one of Myinstants' sound files, and nothing else: no other host,
 * no query, no way out of the folder. Anything played in a room is fetched by
 * everyone in it, so this is what keeps a message from sending them elsewhere.
 */
export function isSoundUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value.startsWith(SOUND_ORIGIN + SOUND_PATH)) return false;
  const file = value.slice(SOUND_ORIGIN.length + SOUND_PATH.length);
  return FILE.test(file) && !/^\.+$/.test(file);
}

/**
 * Where a sound is cut, from a pad or a message: MIN_SOUND_SECONDS to just
 * under MAX_SOUND_SECONDS, to a tenth. Anything else is no cut (undefined):
 * MAX_SOUND_SECONDS or more is where every sound is cut anyway.
 */
export function soundSeconds(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value >= MAX_SOUND_SECONDS) {
    return undefined;
  }
  return Math.max(MIN_SOUND_SECONDS, Math.round(value * 10) / 10);
}

/** A sound from Myinstants' page or from a message, or null if any of it is wrong. */
export function parseSound(value: unknown): Sound | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const { url } = raw;
  if (!isSoundSlug(raw.slug) || !isSoundUrl(url) || typeof raw.name !== 'string') return null;
  // By code points, so a name ending in an emoji is not cut through it.
  const name = [...raw.name.trim()].slice(0, MAX_NAME).join('').trim();
  if (!name) return null;
  const color = typeof raw.color === 'string' && COLOR.test(raw.color) ? raw.color : null;
  const seconds = soundSeconds(raw.seconds);
  return seconds === undefined
    ? { slug: raw.slug, name, url, color }
    : { slug: raw.slug, name, url, color, seconds };
}

/** A list of sounds as kept, each one once, at most `max`. Anything else is an empty list. */
export function parseSoundList(raw: string | null, max: number): Sound[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? '[]');
    if (!Array.isArray(parsed)) return [];
    const sounds: Sound[] = [];
    for (const item of parsed) {
      if (sounds.length >= max) break;
      const sound = parseSound(item);
      if (sound && !sounds.some((s) => s.slug === sound.slug)) sounds.push(sound);
    }
    return sounds;
  } catch {
    return [];
  }
}

/** The search link for `query`, page `page` (from 1). */
export function searchUrl(query: string, page: number): string {
  const params = new URLSearchParams({ name: query.trim() });
  if (page > 1) params.set('page', String(page));
  return `${MYINSTANTS_SEARCH}?${params}`;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"' };

/** Text as written in HTML, with the few escapes Myinstants uses undone, once. */
function unescapeHtml(text: string): string {
  return text.replace(
    /&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot));/gi,
    (all, hex, dec, name) => {
      if (name) return ENTITIES[name.toLowerCase()] ?? all;
      const code = hex ? parseInt(hex, 16) : Number(dec);
      return code <= 0x10ffff ? String.fromCodePoint(code) : all;
    },
  );
}

/**
 * Myinstants' search page, as sounds Zoia can play. A sound that cannot be
 * read is left out; null when the page is not one this knows how to read, so
 * a change to it shows as a search that failed and not as nothing found.
 */
export function parseSoundPage(html: string, page: number): SoundPage | null {
  const cards = html.split('<div class="instant">').slice(1);
  if (cards.length === 0) {
    // Past the last page it answers a bare "Not Found", which on the first
    // would mean the search has moved.
    const none = page > 1 || html.includes('<h2>No results for');
    return none ? { sounds: [], next: null } : null;
  }
  const sounds = cards.map(parseCard).filter((sound): sound is Sound => sound !== null);
  if (sounds.length === 0) return null;
  return { sounds, next: cards.length >= SOUNDS_PER_PAGE ? page + 1 : null };
}

/** One sound of the search page: its button, and the link with its name. */
function parseCard(card: string): Sound | null {
  const file = /\bonclick="play\('([^']+)'/.exec(card)?.[1];
  const link = /<a href="\/en\/instant\/([^"/]+)\/"[^>]*>([^<]*)<\/a>/.exec(card);
  if (!file || !link) return null;
  return parseSound({
    slug: link[1],
    name: unescapeHtml(link[2] ?? ''),
    url: SOUND_ORIGIN + file,
    color: /background-color:\s*#([0-9a-f]{6})\b/i.exec(card)?.[1],
  });
}

/** The message that plays `sound` for everyone in the room. */
export function encodeSoundMessage(sound: Sound): Uint8Array<ArrayBuffer> {
  const { slug, name, url } = sound;
  const seconds = soundSeconds(sound.seconds);
  return new TextEncoder().encode(JSON.stringify({ slug, name, url, seconds }));
}

/** A message from the room, as the sound it plays, or null for anything else. */
export function decodeSoundMessage(payload: Uint8Array): Sound | null {
  try {
    return parseSound(JSON.parse(new TextDecoder().decode(payload)));
  } catch {
    return null;
  }
}

/** The attribute that tells the room `sound` is yours to arrive with. */
export function encodeEntranceAttribute(sound: Sound): string {
  const { slug, name, url } = sound;
  return JSON.stringify({ slug, name, url });
}

/** The entrance sound an attribute names, or null for none or anything else. */
export function parseEntranceAttribute(raw: string | undefined): Sound | null {
  if (!raw) return null;
  try {
    return parseSound(JSON.parse(raw));
  } catch {
    return null;
  }
}

// ---- your soundpad: the sounds you keep, named as you like.

/**
 * Each pad may have a shortcut, so there are as many of one as of the
 * other. Must match MAX_SOUND_SHORTCUTS in shortcuts.ts.
 */
export const MAX_PADS = 10;

/** Longest name you may give a pad: it is a label on a button. */
export const MAX_PAD_NAME = 40;

/**
 * A sound kept on your soundpad: named as you like, emoji included, with an
 * emoji of its own to show on the pad, and cut where you like (`seconds`).
 * Myinstants' slug and file stay its.
 */
export interface Pad extends Sound {
  emoji: string | null;
}

export function onPad(pads: readonly Pad[], slug: string): boolean {
  return pads.some((p) => p.slug === slug);
}

/** Adds `sound` at the end, unless it is there already or there is no room left. */
export function addPad(pads: readonly Pad[], sound: Sound): Pad[] {
  if (onPad(pads, sound.slug) || pads.length >= MAX_PADS) return [...pads];
  const { slug, name, url, color } = sound;
  return [...pads, { slug, name: clip(name, MAX_PAD_NAME), url, color, emoji: null }];
}

export function removePad(pads: readonly Pad[], slug: string): Pad[] {
  return pads.filter((p) => p.slug !== slug);
}

/**
 * Names a pad, sets its emoji and, given `seconds`, where it is cut: null
 * plays it whole. An empty name keeps the one it had.
 */
export function renamePad(
  pads: readonly Pad[],
  slug: string,
  change: { name: string; emoji: string | null; seconds?: number | null },
): Pad[] {
  return pads.map((p) => {
    if (p.slug !== slug) return p;
    const name = clip(change.name.trim(), MAX_PAD_NAME) || p.name;
    const renamed: Pad = { ...p, name, emoji: padEmoji(change.emoji) };
    return change.seconds === undefined ? renamed : cutAt(renamed, change.seconds);
  });
}

/** `sound` cut at `seconds`, or whole for null or anything past every sound's limit. */
export function cutAt<T extends Sound>(sound: T, seconds: number | null): T {
  const cut = soundSeconds(seconds);
  const next = { ...sound };
  // Gone rather than undefined, so a pad played whole is kept and sent as before.
  if (cut === undefined) delete next.seconds;
  else next.seconds = cut;
  return next;
}

/**
 * `sound` cut at `seconds` too, unless it is cut shorter already: the
 * panel's length over a pad's own. Null leaves it as it is.
 */
export function cutShorter<T extends Sound>(sound: T, seconds: number | null): T {
  if (seconds === null || (sound.seconds !== undefined && sound.seconds <= seconds)) return sound;
  return cutAt(sound, seconds);
}

/** What a pad plays as, for everyone: its emoji, the name you gave it, where you cut it. */
export function padSound(pad: Pad): Sound {
  const { slug, url, color } = pad;
  const name = pad.emoji ? `${pad.emoji} ${pad.name}` : pad.name;
  return cutAt({ slug, url, color, name }, pad.seconds ?? null);
}

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** The first `max` characters, as a person counts them, so no emoji is cut in half. */
export function clip(text: string, max: number): string {
  const chars = [...GRAPHEMES.segment(text)].map((g) => g.segment);
  return chars.length <= max ? text : chars.slice(0, max).join('').trimEnd();
}

/** One emoji, or null for anything else: a pad shows a picture, not a word. */
export function padEmoji(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const chars = [...GRAPHEMES.segment(value.trim())].map((g) => g.segment);
  // The last one typed, so the system's picker replaces what was there.
  const last = chars[chars.length - 1];
  if (!last || last.length > 16) return null;
  return /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(last) ? last : null;
}

/** Your pad as kept, each sound once, at most MAX_PADS. Anything else is an empty pad. */
export function parsePads(raw: string | null): Pad[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? '[]');
    if (!Array.isArray(parsed)) return [];
    const pads: Pad[] = [];
    for (const item of parsed) {
      if (pads.length >= MAX_PADS) break;
      const sound = parseSound(item);
      if (!sound || onPad(pads, sound.slug)) continue;
      const emoji = padEmoji((item as Record<string, unknown>).emoji);
      pads.push({ ...sound, name: clip(sound.name, MAX_PAD_NAME), emoji });
    }
    return pads;
  } catch {
    return [];
  }
}
