/**
 * Writes src/renderer/chat/emoji-data.ts from Unicode's emoji-test.txt:
 *
 *   curl -O https://unicode.org/Public/emoji/15.1/emoji-test.txt
 *   node scripts/emoji-data.mjs emoji-test.txt src/renderer/chat/emoji-data.ts
 *
 * Raise the version cut below only once Windows and macOS draw the newer emoji;
 * until then they show as empty boxes.
 */
/* global process, console */
import { readFileSync, writeFileSync } from 'node:fs';
const [src, out] = process.argv.slice(2);
const ids = {
  'Smileys & Emotion': 'smileys',
  'People & Body': 'people',
  'Animals & Nature': 'nature',
  'Food & Drink': 'food',
  'Travel & Places': 'travel',
  Activities: 'activities',
  Objects: 'objects',
  Symbols: 'symbols',
  Flags: 'flags',
};
const groups = new Map();
let group = null;
for (const line of readFileSync(src, 'utf8').split('\n')) {
  const g = /^# group: (.+)$/.exec(line);
  if (g) {
    group = ids[g[1]] ?? null;
    continue;
  }
  if (!group || line.startsWith('#') || !line.includes('; fully-qualified')) continue;
  const m = /^[0-9A-F ]+; fully-qualified\s+# (\S+) E(\d+\.\d+) (.+)$/.exec(line);
  if (!m) continue;
  const [, emoji, version, name] = m;
  if (Number(version) > 15.0) continue;
  if (/[\u{1F3FB}-\u{1F3FF}]/u.test(emoji)) continue;
  if (!groups.has(group)) groups.set(group, []);
  groups.get(group).push(`${emoji} ${name.toLowerCase().replace(/[\n`\\]/g, '')}`);
}
let ts = `/**
 * Every emoji, by Unicode's own groups, with its English name for search.
 * Generated from Unicode's emoji-test.txt (15.1): fully-qualified emoji up to
 * Emoji 15.0, the newest Windows 11 and macOS draw, without skin-tone variants.
 * Do not edit by hand: run scripts/emoji-data.mjs on a newer emoji-test.txt.
 */

export type EmojiGroup =
${[...groups.keys()].map((k) => `  | '${k}'`).join('\n')};

/** One line per emoji: the emoji, a space, its name. */
export const EMOJI_DATA: ReadonlyArray<{ id: EmojiGroup; lines: string }> = [
`;
for (const [k, list] of groups)
  ts += `  {\n    id: '${k}',\n    lines: \`${list.join('\n')}\`,\n  },\n`;
ts += '];\n';
writeFileSync(out, ts);
console.log([...groups].map(([k, l]) => `${k}:${l.length}`).join(' '));
