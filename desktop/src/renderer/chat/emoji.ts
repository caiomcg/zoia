/**
 * The emoji offered in the picker, beside the message box and on a message's
 * react button alike: every emoji Unicode has, by its groups and searchable
 * by name, the ones you used last, and this server's own (ADR 0057).
 */

// With their extensions, so the tests can load them without a bundler.
import { EMOJI_DATA, type EmojiGroup } from './emoji-data.ts';

export type { EmojiGroup };

export interface EmojiEntry {
  emoji: string;
  /** Unicode's English name, lower case, which search reads. */
  name: string;
}

export const EMOJI_GROUPS: ReadonlyArray<{ id: EmojiGroup; emoji: readonly EmojiEntry[] }> =
  EMOJI_DATA.map(({ id, lines }) => ({
    id,
    emoji: lines.split('\n').map((line) => {
      const space = line.indexOf(' ');
      return { emoji: line.slice(0, space), name: line.slice(space + 1) };
    }),
  }));

const ALL: readonly EmojiEntry[] = EMOJI_GROUPS.flatMap((g) => g.emoji);

/**
 * Offered first on a message's react button; the rest are a click away.
 * Every one is in EMOJI_GROUPS.
 */
export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🎉', '🔥', '👀'];

/** How many search results are shown at once. */
export const SEARCH_MAX = 120;

/**
 * Emoji whose name has every word of `query` starting one of its words:
 * "hea" finds every heart, "red hea" the red one. Names that start with the
 * query come first.
 */
export function searchEmoji(query: string, max = SEARCH_MAX): EmojiEntry[] {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const found: EmojiEntry[] = [];
  const later: EmojiEntry[] = [];
  for (const entry of ALL) {
    const parts = entry.name.split(/[\s:,-]+/);
    if (!words.every((w) => parts.some((p) => p.startsWith(w)))) continue;
    (entry.name.startsWith(words[0]!) ? found : later).push(entry);
  }
  return [...found, ...later].slice(0, max);
}

/** How many recently used emoji are kept. */
export const RECENT_MAX = 16;

/** The recent list with `emoji` at its front, once, cut to `max`. */
export function pushRecent(recent: readonly string[], emoji: string, max = RECENT_MAX): string[] {
  return [emoji, ...recent.filter((e) => e !== emoji)].slice(0, max);
}

/**
 * `insert` put in place of the selection from `start` to `end` of `text`,
 * and where the caret goes after it; null when it would pass `max`.
 */
export function insertText(
  text: string,
  insert: string,
  start: number,
  end: number,
  max: number,
): { text: string; caret: number } | null {
  const next = text.slice(0, start) + insert + text.slice(end);
  if (next.length > max) return null;
  return { text: next, caret: start + insert.length };
}

/**
 * One emoji as it is drawn: a flag, a keycap, or a pictograph shown as an
 * emoji (by default or with FE0F), with its skin tone, tags and any ZWJ
 * joins. ©, ® and ™ without FE0F are text and stay out.
 */
const ONE_EMOJI =
  '(?:\\p{RI}\\p{RI}|[#*0-9]\\uFE0F?\\u20E3|(?:\\p{Emoji_Presentation}|\\p{Extended_Pictographic}\\uFE0F)\\p{EMod}?[\\u{E0020}-\\u{E007F}]*(?:\\u200D\\p{Extended_Pictographic}\\uFE0F?\\p{EMod}?)*)';
const EMOJI_RUN = new RegExp(`(?:${ONE_EMOJI})+`, 'gu');

/** `text` cut into its runs of emoji and the text between them, in order. */
export function splitEmoji(text: string): { text: string; emoji: boolean }[] {
  const parts: { text: string; emoji: boolean }[] = [];
  let last = 0;
  for (const match of text.matchAll(EMOJI_RUN)) {
    const at = match.index;
    if (at > last) parts.push({ text: text.slice(last, at), emoji: false });
    parts.push({ text: match[0], emoji: true });
    last = at + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), emoji: false });
  return parts;
}
