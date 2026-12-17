/**
 * This server's own emoji (ADR 0057), as text: written :name: in a message
 * and as a reaction. Kept free of React so it can be tested.
 */

/** Must match NAME in server/src/custom-emoji.js. */
export const CUSTOM_NAME = /^[a-z0-9][a-z0-9_-]{1,31}$/;

/** A reaction or a word written :name:, as its name; null for anything else. */
export function customName(text: string): string | null {
  if (text.length < 4 || !text.startsWith(':') || !text.endsWith(':')) return null;
  const name = text.slice(1, -1);
  return CUSTOM_NAME.test(name) ? name : null;
}

/**
 * Where a :name: starting at `at` ends, past its closing colon, or null. It
 * must not follow a letter or digit, so a time such as 10:30:00 stays text.
 */
export function customAt(text: string, at: number, end = text.length): number | null {
  if (text[at] !== ':') return null;
  if (at > 0 && /[\p{L}\p{N}]/u.test(text[at - 1]!)) return null;
  const close = text.indexOf(':', at + 1);
  if (close === -1 || close >= end) return null;
  return CUSTOM_NAME.test(text.slice(at + 1, close)) ? close + 1 : null;
}

/**
 * A name for a picture someone picked to add: its file name, lower case,
 * with anything a name may not hold turned into _, cut to the longest allowed.
 */
export function nameFromFile(file: string): string {
  const base = file.replace(/\.[^.]*$/, '');
  const clean = base
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, 32);
  return clean.length >= 2 ? clean : '';
}
