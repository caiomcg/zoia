/**
 * The emoji beside the message box: where one goes in what is being
 * written, and which were used last.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  EMOJI_GROUPS,
  QUICK_REACTIONS,
  insertText,
  pushRecent,
  splitEmoji,
  searchEmoji,
} from '../src/renderer/chat/emoji.ts';
import { customAt, customName, nameFromFile } from '../src/renderer/chat/custom-emoji.ts';

describe('insertText', () => {
  test('goes at the caret, which moves past it', () => {
    assert.deepEqual(insertText('oi tudo', '👋', 2, 2, 100), { text: 'oi👋 tudo', caret: 4 });
  });

  test('replaces what is selected', () => {
    assert.deepEqual(insertText('bom dia', '☀️', 4, 7, 100), { text: 'bom ☀️', caret: 6 });
  });

  test('not when the message would be too long', () => {
    assert.equal(insertText('abc', '🎉', 3, 3, 4), null);
  });
});

describe('pushRecent', () => {
  test('the newest first, each once, up to the most kept', () => {
    assert.deepEqual(pushRecent(['😂', '👍'], '👍'), ['👍', '😂']);
    assert.deepEqual(pushRecent(['a', 'b', 'c'], 'd', 3), ['d', 'a', 'b']);
  });
});

describe('EMOJI_GROUPS', () => {
  test('every emoji once, each with a name, and none of the skin-tone variants', () => {
    const all = EMOJI_GROUPS.flatMap((g) => g.emoji);
    assert.ok(all.length > 1500, `only ${all.length}`);
    assert.equal(new Set(all.map((e) => e.emoji)).size, all.length);
    for (const e of all) {
      assert.ok(e.emoji.length > 0 && e.name.length > 0, e.emoji);
      assert.doesNotMatch(e.emoji, /[\u{1F3FB}-\u{1F3FF}]/u, e.name);
    }
  });

  test('the quick reactions are among them', () => {
    const all = new Set(EMOJI_GROUPS.flatMap((g) => g.emoji.map((e) => e.emoji)));
    for (const quick of QUICK_REACTIONS) assert.ok(all.has(quick), quick);
  });
});

describe('searchEmoji', () => {
  test('finds by the start of any word of the name, every word typed', () => {
    const hearts = searchEmoji('heart').map((e) => e.emoji);
    assert.ok(hearts.includes('❤️') && hearts.includes('💔'));
    assert.deepEqual(
      searchEmoji('red heart').map((e) => e.emoji),
      ['❤️'],
    );
    assert.ok(searchEmoji('pizza').some((e) => e.emoji === '🍕'));
    assert.ok(searchEmoji('flag brazil').some((e) => e.emoji === '🇧🇷'));
  });

  test('nothing typed, or nothing that matches, finds nothing', () => {
    assert.deepEqual(searchEmoji('   '), []);
    assert.deepEqual(searchEmoji('zzzqqq'), []);
  });

  test('stops at the most it shows', () => {
    assert.equal(searchEmoji('a', 5).length, 5);
  });
});

describe('custom emoji as text', () => {
  test('a reaction written :name: is one, anything else is not', () => {
    assert.equal(customName(':party_parrot:'), 'party_parrot');
    for (const bad of ['👍', ':a:', 'parrot', ':Parrot:', ':../x:', '::']) {
      assert.equal(customName(bad), null, bad);
    }
  });

  test('a :name: in text ends past its colon, but not inside a word or a time', () => {
    assert.equal(customAt('oi :parrot: oi', 3), 11);
    assert.equal(customAt(':parrot:', 0), 8);
    assert.equal(customAt('10:30:00', 2), null);
    assert.equal(customAt('a:parrot:', 1), null);
    assert.equal(customAt(':no space:', 0), null);
    assert.equal(customAt(':parrot', 0), null);
  });

  test('a picked file suggests a name it may have', () => {
    assert.equal(nameFromFile('Party Parrot.gif'), 'party_parrot');
    assert.equal(nameFromFile('ação!!.png'), 'acao');
    assert.equal(nameFromFile('x.png'), '');
    assert.equal(nameFromFile(`${'a'.repeat(40)}.png`).length, 32);
  });
});

describe('splitEmoji', () => {
  const runs = (text: string) => splitEmoji(text).map((p) => (p.emoji ? `[${p.text}]` : p.text));

  test('cuts emoji runs out of the text around them', () => {
    assert.deepEqual(runs('oi 😀 tudo bem? 👍🏽🎉'), ['oi ', '[😀]', ' tudo bem? ', '[👍🏽🎉]']);
  });

  test('keeps ZWJ sequences, flags and keycaps whole', () => {
    assert.deepEqual(runs('a👩‍💻b🇧🇷c1️⃣'), ['a', '[👩‍💻]', 'b', '[🇧🇷]', 'c', '[1️⃣]']);
  });

  test('a text-style symbol is an emoji only with FE0F', () => {
    assert.deepEqual(runs('© 2026 ™ 10:30'), ['© 2026 ™ 10:30']);
    assert.deepEqual(runs('❤️ e ❤'), ['[❤️]', ' e ❤']);
  });

  test('text without emoji is one part, and empty text none', () => {
    assert.deepEqual(runs('só texto'), ['só texto']);
    assert.deepEqual(splitEmoji(''), []);
  });
});
