/**
 * The soundboard (ADR 0040). Whatever someone plays is fetched by everyone in
 * the channel, so what a message may point at is pinned down here, with what
 * is kept between sessions and how often one person may play.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeSoundMessage,
  encodeSoundMessage,
  isSoundUrl,
  parseSound,
  parseSoundList,
  parseSoundPage,
  addPad,
  clip,
  cutAt,
  cutShorter,
  MIN_SOUND_SECONDS,
  soundSeconds,
  MAX_PAD_NAME,
  MAX_PADS,
  padEmoji,
  padSound,
  parsePads,
  removePad,
  renamePad,
  searchUrl,
  SOUNDS_PER_PAGE,
  encodeEntranceAttribute,
  MAX_ENTRANCE_SECONDS,
  MAX_SOUND_SECONDS,
  parseEntranceAttribute,
  type Sound,
} from '../src/shared/soundboard.ts';
import {
  addRecent,
  audibleRange,
  removeRecent,
  effectsGain,
  entranceGain,
  ENTRANCE_COOLDOWN_MS,
  EntranceCooldown,
  hearsEntrance,
  MAX_RECENTS,
  parseSoundboardSettings,
  sendBlock,
  setEntranceMuted,
  setPersonMuted,
  SoundLock,
  lockMs,
  MAX_LOCK_MS,
  NETWORK_SLACK_MS,
  DEFAULT_SOUNDBOARD_SETTINGS,
  effectsCap,
  MAX_HEARD_SECONDS,
  MIN_HEARD_SECONDS,
  MIN_PLAY_SECONDS,
  playCut,
  playLength,
} from '../src/renderer/soundboard/model.ts';
import { MAX_SOUND_SHORTCUTS } from '../src/shared/shortcuts.ts';

const FILES = 'https://www.myinstants.com/media/sounds/';

const sound = (slug: string): Sound => ({
  slug,
  name: slug.toUpperCase(),
  url: `${FILES}${slug}.mp3`,
  color: null,
});

describe('isSoundUrl', () => {
  test("Myinstants' own files, as its search names them", () => {
    assert.ok(isSoundUrl(`${FILES}movie_1.mp3`));
    assert.ok(isSoundUrl(`${FILES}fbi-open-up_dwLhIFf.mp3`));
    // Some uploads have no extension where it should be.
    assert.ok(isSoundUrl(`${FILES}.mp3_J6zB5jX`));
  });

  test('nothing else: another host, another folder, a query, a way out', () => {
    assert.ok(!isSoundUrl('https://evil.example/media/sounds/a.mp3'));
    assert.ok(!isSoundUrl('http://www.myinstants.com/media/sounds/a.mp3'));
    assert.ok(!isSoundUrl('https://www.myinstants.com.evil.example/media/sounds/a.mp3'));
    assert.ok(!isSoundUrl('https://www.myinstants.com/api/v1/instants/'));
    assert.ok(!isSoundUrl(`${FILES}a.mp3?x=1`));
    assert.ok(!isSoundUrl(`${FILES}../../admin`));
    assert.ok(!isSoundUrl(`${FILES}..`));
    assert.ok(!isSoundUrl(`${FILES}a%2F..%2Fb.mp3`));
    assert.ok(!isSoundUrl(FILES));
    assert.ok(!isSoundUrl(42));
  });
});

describe('parseSound', () => {
  test('reads a sound, and what it read the same again', () => {
    const fromSearch = parseSound({
      name: ' BRUH ',
      slug: 'bruh',
      url: `${FILES}movie_1.mp3`,
      color: 'ffff33',
    });
    assert.deepEqual(fromSearch, {
      slug: 'bruh',
      name: 'BRUH',
      url: `${FILES}movie_1.mp3`,
      color: 'ffff33',
    });
    assert.deepEqual(parseSound(fromSearch), fromSearch);
  });

  test('a colour that is not six hex digits is no colour', () => {
    assert.equal(parseSound({ ...sound('a'), color: 'red' })?.color, null);
  });

  test('a bad slug, link or name is no sound', () => {
    assert.equal(parseSound({ ...sound('a'), slug: 'a b' }), null);
    assert.equal(parseSound({ ...sound('a'), url: 'https://evil.example/a.mp3' }), null);
    assert.equal(parseSound({ ...sound('a'), name: '   ' }), null);
    assert.equal(parseSound(null), null);
  });

  test('a long name is cut short', () => {
    assert.equal(parseSound({ ...sound('a'), name: 'x'.repeat(500) })?.name.length, 80);
  });
});

describe('search', () => {
  test('the query is trimmed and encoded, and only a later page is numbered', () => {
    const first = new URL(searchUrl(' faustão & cia ', 1));
    assert.equal(first.origin + first.pathname, 'https://www.myinstants.com/en/search/');
    assert.equal(first.searchParams.get('name'), 'faustão & cia');
    assert.equal(first.searchParams.get('page'), null);
    assert.equal(new URL(searchUrl('a', 3)).searchParams.get('page'), '3');
  });

  // A sound as Myinstants' search page has it, less the share buttons.
  const card = (slug: string, name: string, file = `/media/sounds/${slug}.mp3`) => `
<div class="instant">
<div class="circle small-button-background" style="background-color:#FFff33;"></div>
<button class="small-button" onclick="play('${file}', 'loader-1', '${slug}')" title="Play ${name} sound" type="button"></button>
<div class="small-button-shadow"></div>
<a href="/en/instant/${slug}/" class="instant-link link-secondary">${name}</a>
<button type="button" onclick="copyInstantLink('https://www.myinstants.com/en/instant/${slug}/', '${slug}')"></button>
</div>`;
  const results = (...cards: string[]) =>
    `<html><div id="instants_container">${cards.join('')}</div></html>`;

  test('a sound is read with its name, file and colour', () => {
    assert.deepEqual(
      parseSoundPage(results(card('bruh', 'BRUH', '/media/sounds/movie_1.mp3')), 1),
      {
        sounds: [{ slug: 'bruh', name: 'BRUH', url: `${FILES}movie_1.mp3`, color: 'FFff33' }],
        next: null,
      },
    );
  });

  test('a name is shown as written, not as HTML has it, and is unescaped once', () => {
    const names = parseSoundPage(
      results(
        card('a', 'Rock &#x27;n&#39; Roll &amp; &quot;café&quot;'),
        card('b', '&amp;lt;b&amp;gt;'),
        card('c', '&#xFFFFFF;'),
      ),
      1,
    )?.sounds.map((s) => s.name);
    assert.deepEqual(names, [`Rock 'n' Roll & "café"`, '&lt;b&gt;', '&#xFFFFFF;']);
  });

  test('a sound that cannot be played is left out, and does not take from its neighbour', () => {
    const page = parseSoundPage(
      results(
        card('a', 'A'),
        card('b', 'B', '//evil.example/b.mp3'),
        card('c', 'C', '@evil.example/media/sounds/c.mp3'),
        '<div class="instant"><a href="/en/instant/d/">D</a></div>',
        card('e', 'E'),
      ),
      1,
    );
    assert.deepEqual(
      page?.sounds.map((s) => [s.slug, s.url]),
      [
        ['a', `${FILES}a.mp3`],
        ['e', `${FILES}e.mp3`],
      ],
    );
  });

  test('a full page has another after it, even if a sound on it was left out', () => {
    const full = Array.from({ length: SOUNDS_PER_PAGE }, (_, i) => card(`s${i}`, `S${i}`));
    assert.equal(parseSoundPage(results(...full), 2)?.next, 3);
    assert.equal(parseSoundPage(results(...full.slice(1)), 2)?.next, null);
    full[0] = card('bad', 'Bad', '/elsewhere.mp3');
    assert.equal(parseSoundPage(results(...full), 1)?.next, 2);
  });

  test('nothing found, and a page past the last, are empty and not a failure', () => {
    const empty = { sounds: [], next: null };
    assert.deepEqual(parseSoundPage('<h2>No results for &quot;zzz&quot;</h2>', 1), empty);
    assert.deepEqual(parseSoundPage('<h1>Not Found</h1>', 8), empty);
  });

  test('a page this cannot read is a failure, not nothing found', () => {
    assert.equal(parseSoundPage('<h1>Not Found</h1>', 1), null);
    assert.equal(parseSoundPage('{"detail":"no"}', 1), null);
    assert.equal(parseSoundPage(results('<div class="instant">new markup</div>'), 1), null);
  });
});

describe('messages', () => {
  test('a sound survives the trip through the room, colour left behind', () => {
    const played = { ...sound('bruh'), color: 'ff0000' };
    assert.deepEqual(decodeSoundMessage(encodeSoundMessage(played)), { ...played, color: null });
  });

  test('where the player cut a sound goes with it; an uncut one carries no cut', () => {
    const cut = cutAt(sound('bruh'), 2.5);
    assert.equal(decodeSoundMessage(encodeSoundMessage(cut))?.seconds, 2.5);
    assert.equal('seconds' in decodeSoundMessage(encodeSoundMessage(sound('bruh')))!, false);
  });

  test("a cut from the room is held between half a second and every sound's limit", () => {
    const sent = (seconds: unknown) =>
      decodeSoundMessage(new TextEncoder().encode(JSON.stringify({ ...sound('a'), seconds })));
    assert.equal(sent(0.01)?.seconds, MIN_SOUND_SECONDS);
    assert.equal(sent(-3)?.seconds, MIN_SOUND_SECONDS);
    assert.equal(sent(3.14159)?.seconds, 3.1);
    // At or past the limit every sound is cut there anyway: no cut of its own.
    assert.equal(sent(MAX_SOUND_SECONDS)?.seconds, undefined);
    assert.equal(sent(1e9)?.seconds, undefined);
    // Anything not a number is no cut, and the sound still plays.
    for (const odd of ['2', null, NaN, {}]) assert.equal(sent(odd)?.seconds, undefined);
    assert.equal(soundSeconds(Infinity), undefined);
  });

  test('anything else from the room is nothing', () => {
    assert.equal(decodeSoundMessage(new TextEncoder().encode('{')), null);
    const elsewhere = { ...sound('a'), url: 'https://evil.example/a.mp3' };
    assert.equal(decodeSoundMessage(new TextEncoder().encode(JSON.stringify(elsewhere))), null);
  });
});

describe('the pad and recents', () => {
  test('as many pads as there may be shortcuts', () => {
    assert.equal(MAX_PADS, MAX_SOUND_SHORTCUTS);
  });

  test('a sound is added once, without an emoji, and not past the limit', () => {
    let list = addPad([], sound('a'));
    list = addPad(list, sound('a'));
    assert.deepEqual(list, [{ ...sound('a'), emoji: null }]);
    const full = Array.from({ length: MAX_PADS }, (_, i) => sound(`s${i}`));
    assert.equal(addPad(parsePads(JSON.stringify(full)), sound('more')).length, MAX_PADS);
    assert.deepEqual(removePad(list, 'a'), []);
  });

  test('a pad is renamed with emoji in its name, and given one of its own', () => {
    const list = renamePad(addPad([], sound('a')), 'a', { name: '  🎺 Toot 🎉 ', emoji: '📢' });
    assert.equal(list[0]?.name, '🎺 Toot 🎉');
    assert.equal(list[0]?.emoji, '📢');
    // What everyone else is told it is called.
    assert.equal(padSound(list[0]!).name, '📢 🎺 Toot 🎉');
    assert.equal(padSound({ ...list[0]!, emoji: null }).name, '🎺 Toot 🎉');
  });

  test('an empty name keeps the old one; a long one is cut by character, not through an emoji', () => {
    const list = addPad([], sound('a'));
    assert.equal(renamePad(list, 'a', { name: '   ', emoji: null })[0]?.name, 'A');
    const long = 'x'.repeat(MAX_PAD_NAME - 1) + '👍🏽👍🏽';
    assert.equal(renamePad(list, 'a', { name: long, emoji: null })[0]?.name, long.slice(0, -4));
    assert.equal(clip('👨‍👩‍👧 family', 1), '👨‍👩‍👧');
  });

  test('a pad is cut where you set it, for everyone, and played whole again on null', () => {
    let list = renamePad(addPad([], sound('a')), 'a', { name: 'A', emoji: null, seconds: 3 });
    assert.equal(list[0]?.seconds, 3);
    assert.equal(padSound(list[0]!).seconds, 3);
    // Renaming without a cut keeps the one it had.
    list = renamePad(list, 'a', { name: 'B', emoji: null });
    assert.equal(list[0]?.seconds, 3);
    // Kept between sessions.
    assert.equal(parsePads(JSON.stringify(list))[0]?.seconds, 3);
    list = renamePad(list, 'a', { name: 'B', emoji: null, seconds: null });
    assert.equal('seconds' in list[0]!, false);
    assert.equal('seconds' in padSound(list[0]!), false);
  });

  test("the panel's length cuts what you play, unless it is cut shorter already", () => {
    assert.equal(cutShorter(sound('a'), 3).seconds, 3);
    assert.equal(cutShorter(cutAt(sound('a'), 2), 3).seconds, 2);
    assert.equal(cutShorter(cutAt(sound('a'), 5), 3).seconds, 3);
    // Whole in the panel leaves a pad's own cut alone, and an uncut sound uncut.
    assert.equal(cutShorter(cutAt(sound('a'), 5), null).seconds, 5);
    assert.equal('seconds' in cutShorter(sound('a'), null), false);
  });

  test("a pad's emoji is one emoji, the last one given, or none", () => {
    assert.equal(padEmoji('🔥'), '🔥');
    assert.equal(padEmoji('🔥🚀'), '🚀');
    assert.equal(padEmoji('👍🏽'), '👍🏽');
    assert.equal(padEmoji('🇧🇷'), '🇧🇷');
    assert.equal(padEmoji('a'), null);
    assert.equal(padEmoji(''), null);
    assert.equal(padEmoji(7), null);
  });

  test('a kept pad is read back with its emoji, and anything wrong in it left out', () => {
    const raw = JSON.stringify([
      { ...sound('a'), emoji: '🐐' },
      { ...sound('b'), emoji: 'not one' },
      { slug: 'x' },
      sound('a'),
    ]);
    assert.deepEqual(parsePads(raw), [
      { ...sound('a'), emoji: '🐐' },
      { ...sound('b'), emoji: null },
    ]);
    assert.deepEqual(parsePads('{'), []);
    assert.deepEqual(parsePads(null), []);
  });

  test('the latest sound comes first, once, and only the last four are kept', () => {
    let list: Sound[] = [];
    for (let i = 0; i < 12; i++) list = addRecent(list, sound(`s${i}`));
    list = addRecent(list, sound('s5'));
    assert.equal(list.length, MAX_RECENTS);
    assert.equal(list[0]?.slug, 's5');
    assert.equal(list.filter((s) => s.slug === 's5').length, 1);
    assert.deepEqual(
      removeRecent(list, 's5').map((s) => s.slug),
      list.slice(1).map((s) => s.slug),
    );
  });

  test('a sound on your pad is not recent', () => {
    const list = addRecent([sound('a')], sound('b'), [{ slug: 'b' }]);
    assert.deepEqual(
      list.map((s) => s.slug),
      ['a'],
    );
  });

  test('a stored list is read back, and anything wrong in it left out', () => {
    const raw = JSON.stringify([sound('a'), { slug: 'x' }, sound('a'), sound('b')]);
    assert.deepEqual(
      parseSoundList(raw, 10).map((s) => s.slug),
      ['a', 'b'],
    );
    assert.equal(parseSoundList(raw, 1).length, 1);
    assert.deepEqual(parseSoundList('{', 10), []);
    assert.deepEqual(parseSoundList(null, 10), []);
  });
});

describe('settings', () => {
  test('unreadable is the default, and the volume stays between 0 and 1', () => {
    assert.deepEqual(parseSoundboardSettings(null), DEFAULT_SOUNDBOARD_SETTINGS);
    assert.deepEqual(parseSoundboardSettings('nonsense'), DEFAULT_SOUNDBOARD_SETTINGS);
    assert.equal(parseSoundboardSettings('{"volume":3}').volume, 1);
    assert.equal(parseSoundboardSettings('{"volume":-1}').volume, 0);
    assert.deepEqual(parseSoundboardSettings('{"mutedPeople":["ana",4,"ana",""]}').mutedPeople, [
      'ana',
    ]);
  });

  test('your cut of every effect is 1 to 10 seconds, by halves; 10 is none of your own', () => {
    assert.equal(DEFAULT_SOUNDBOARD_SETTINGS.maxSeconds, MAX_HEARD_SECONDS);
    assert.equal(MAX_HEARD_SECONDS, MAX_SOUND_SECONDS);
    assert.equal(parseSoundboardSettings('{"maxSeconds":0}').maxSeconds, MIN_HEARD_SECONDS);
    assert.equal(parseSoundboardSettings('{"maxSeconds":99}').maxSeconds, MAX_HEARD_SECONDS);
    assert.equal(parseSoundboardSettings('{"maxSeconds":2.7}').maxSeconds, 2.5);
    assert.equal(parseSoundboardSettings('{"maxSeconds":"3"}').maxSeconds, MAX_HEARD_SECONDS);
    assert.equal(effectsCap(DEFAULT_SOUNDBOARD_SETTINGS), undefined);
    assert.equal(MIN_PLAY_SECONDS, MIN_SOUND_SECONDS);
  });

  test('the length of what you play is half a second to 10, by halves; 10 is whole', () => {
    assert.equal(DEFAULT_SOUNDBOARD_SETTINGS.playSeconds, MAX_HEARD_SECONDS);
    assert.equal(parseSoundboardSettings('{"playSeconds":0}').playSeconds, MIN_PLAY_SECONDS);
    assert.equal(parseSoundboardSettings('{"playSeconds":99}').playSeconds, MAX_HEARD_SECONDS);
    assert.equal(parseSoundboardSettings('{"playSeconds":1.2}').playSeconds, 1);
    assert.equal(playCut(DEFAULT_SOUNDBOARD_SETTINGS), null);
    assert.equal(playCut({ ...DEFAULT_SOUNDBOARD_SETTINGS, playSeconds: 2.5 }), 2.5);
    assert.equal(effectsCap({ ...DEFAULT_SOUNDBOARD_SETTINGS, maxSeconds: 3 }), 3);
  });

  test('muted plays nothing, whatever the volume', () => {
    assert.equal(effectsGain({ ...DEFAULT_SOUNDBOARD_SETTINGS, volume: 0.8 }), 0.8);
    assert.equal(effectsGain({ ...DEFAULT_SOUNDBOARD_SETTINGS, volume: 0.8, muted: true }), 0);
  });

  test('muting someone once, and hearing them again', () => {
    let settings = setPersonMuted(DEFAULT_SOUNDBOARD_SETTINGS, 'ana', true);
    settings = setPersonMuted(settings, 'ana', true);
    assert.deepEqual(settings.mutedPeople, ['ana']);
    assert.deepEqual(setPersonMuted(settings, 'ana', false).mutedPeople, []);
  });
});

describe('entrance sounds', () => {
  const at = (raw: unknown) => parseEntranceAttribute(JSON.stringify(raw));

  test('an attribute is held to what a message is', () => {
    const { slug, name, url } = sound('boom');
    assert.equal(at({ slug, name, url })?.slug, 'boom');
    assert.equal(at({ slug, name, url: 'https://evil.example/a.mp3' }), null);
    assert.equal(parseEntranceAttribute('not json'), null);
    assert.equal(parseEntranceAttribute(''), null);
    assert.equal(parseEntranceAttribute(undefined), null);
  });

  test('an attribute names a sound and nothing else of what is kept', () => {
    const named = { ...sound('boom'), color: 'ff0000' };
    assert.deepEqual(Object.keys(JSON.parse(encodeEntranceAttribute(named))), [
      'slug',
      'name',
      'url',
    ]);
    assert.equal(parseEntranceAttribute(encodeEntranceAttribute(named))?.url, named.url);
  });

  test('a sound kept and then removed reads as none', () => {
    assert.equal(parseEntranceAttribute(JSON.stringify(null)), null);
  });

  test('they are cut sooner than any other sound', () => {
    assert.equal(MAX_ENTRANCE_SECONDS, 5);
    assert.ok(MAX_ENTRANCE_SECONDS < MAX_SOUND_SECONDS);
  });

  test('their settings are kept, and default to on, at half volume', () => {
    assert.equal(DEFAULT_SOUNDBOARD_SETTINGS.entranceVolume, 0.5);
    assert.equal(DEFAULT_SOUNDBOARD_SETTINGS.entrancesMuted, false);
    assert.equal(parseSoundboardSettings('{"entranceVolume":3}').entranceVolume, 1);
    assert.equal(parseSoundboardSettings('{"entrancesMuted":true}').entrancesMuted, true);
    assert.deepEqual(
      parseSoundboardSettings('{"mutedEntrances":["ana",4,"ana",""]}').mutedEntrances,
      ['ana'],
    );
  });

  test('settings from before them still read', () => {
    const settings = parseSoundboardSettings('{"volume":0.2,"muted":true,"mutedPeople":["ana"]}');
    assert.equal(settings.volume, 0.2);
    assert.equal(settings.entranceVolume, DEFAULT_SOUNDBOARD_SETTINGS.entranceVolume);
    assert.deepEqual(settings.mutedEntrances, []);
  });

  test('their volume and mute are their own, apart from the effects', () => {
    const on = { ...DEFAULT_SOUNDBOARD_SETTINGS, volume: 0.8, entranceVolume: 0.3 };
    assert.equal(entranceGain(on), 0.3);
    assert.equal(entranceGain({ ...on, muted: true }), 0.3);
    assert.equal(entranceGain({ ...on, entrancesMuted: true }), 0);
    assert.equal(effectsGain({ ...on, entrancesMuted: true }), 0.8);
  });

  test("muting someone's entrance leaves their effects, and the other way round", () => {
    const on = DEFAULT_SOUNDBOARD_SETTINGS;
    const entranceOff = setEntranceMuted(on, 'ana', true);
    assert.equal(hearsEntrance(entranceOff, 'ana'), false);
    assert.equal(hearsEntrance(entranceOff, 'bia'), true);
    assert.deepEqual(entranceOff.mutedPeople, []);
    assert.equal(hearsEntrance(setEntranceMuted(entranceOff, 'ana', false), 'ana'), true);

    assert.equal(hearsEntrance(setPersonMuted(on, 'ana', true), 'ana'), true);
    assert.equal(hearsEntrance({ ...on, muted: true }, 'ana'), true);
  });

  test('muting them all mutes everyone', () => {
    assert.equal(
      hearsEntrance({ ...DEFAULT_SOUNDBOARD_SETTINGS, entrancesMuted: true }, 'ana'),
      false,
    );
  });

  test('one per person per minute', () => {
    const cooldown = new EntranceCooldown();
    assert.ok(cooldown.ready('ana', 1000));
    cooldown.mark('ana', 1000);
    assert.equal(cooldown.ready('ana', 1000 + ENTRANCE_COOLDOWN_MS - 1), false);
    assert.ok(cooldown.ready('ana', 1000 + ENTRANCE_COOLDOWN_MS));
    assert.ok(cooldown.ready('bia', 1001));
  });
});

describe('who may play', () => {
  test('only in voice, with the microphone on and the effects heard', () => {
    const on = DEFAULT_SOUNDBOARD_SETTINGS;
    assert.equal(sendBlock({ inVoice: true, muted: false }, on), null);
    assert.equal(sendBlock({ inVoice: false, muted: false }, on), 'notInVoice');
    assert.equal(sendBlock({ inVoice: true, muted: true }, on), 'micMuted');
    assert.equal(
      sendBlock({ inVoice: true, muted: false }, { ...on, muted: true }),
      'effectsMuted',
    );
  });

  test('the lock lasts exactly as long as the sound played, no more, no less', () => {
    assert.equal(lockMs(3.2), 3200);
    assert.equal(lockMs(1.5), 1500);
    assert.equal(lockMs(0.05), 50);
  });

  test('the lock is never longer than a sound may play', () => {
    assert.equal(lockMs(60), MAX_LOCK_MS);
    assert.equal(MAX_LOCK_MS, MAX_SOUND_SECONDS * 1000);
  });

  test("a sound plays to its player's cut, or the limit, whichever comes first", () => {
    assert.deepEqual(playLength(7, 10), { seconds: 7, heard: 7 });
    assert.deepEqual(playLength(30, 10), { seconds: 10, heard: 10 });
    assert.deepEqual(playLength(7, 10, 2.5), { seconds: 2.5, heard: 2.5 });
    // A cut past the sound's end changes nothing.
    assert.deepEqual(playLength(2, 10, 5), { seconds: 2, heard: 2 });
  });

  test("a listener's own cut shortens what they hear, never the player's lock", () => {
    // Cut at 2 s for you: you hear 2 s, and the player stays held for all 7.
    assert.deepEqual(playLength(7, 10, undefined, 2), { seconds: 7, heard: 2 });
    assert.deepEqual(playLength(7, 10, 4, 2), { seconds: 4, heard: 2 });
    assert.deepEqual(playLength(1, 10, undefined, 2), { seconds: 1, heard: 1 });
  });

  test('a sound of no length locks for nothing', () => {
    for (const nothing of [NaN, Infinity, 0, -1]) assert.equal(lockMs(nothing), 0);
  });

  test('a sound is held from when it starts until it ends, each person apart', () => {
    const lock = new SoundLock();
    assert.ok(lock.take('ana', 0));
    // Loaded and started 800 ms later, 3 s long.
    lock.hold('ana', 0, 800 + 3000);
    assert.ok(!lock.take('ana', 3799));
    assert.ok(lock.take('bia', 1000));
    assert.ok(lock.take('ana', 3800));
  });

  test('until it starts, a newer sound from the same person may replace it', () => {
    const lock = new SoundLock();
    assert.ok(lock.take('ana', 0));
    assert.ok(lock.take('ana', 100));
    // The first one's end arrives late: it was replaced, so it holds nothing.
    lock.hold('ana', 0, 10_000);
    assert.ok(lock.take('ana', 200));
  });

  test("a listener forgives the network's slack of the sender's lock", () => {
    const lock = new SoundLock(NETWORK_SLACK_MS);
    assert.ok(lock.take('ana', 0));
    lock.hold('ana', 0, 3000);
    assert.ok(!lock.take('ana', 3000 - NETWORK_SLACK_MS - 1));
    assert.ok(lock.take('ana', 3000 - NETWORK_SLACK_MS));
  });
});

describe('audibleRange', () => {
  const rate = 10;
  test('skips the silence before and after the sound', () => {
    const samples = [0, 0, 0.005, 0.5, -0.3, 0.2, 0, 0, 0, 0];
    assert.deepEqual(audibleRange([samples], rate), { from: 0.3, to: 0.6 });
  });

  test('a sound on any channel counts', () => {
    const left = [0, 0, 0, 0, 0.4, 0, 0, 0];
    const right = [0, 0.4, 0, 0, 0, 0, 0, 0];
    assert.deepEqual(audibleRange([left, right], rate), { from: 0.1, to: 0.5 });
  });

  test('silence throughout plays whole', () => {
    assert.deepEqual(audibleRange([[0, 0, 0, 0]], rate), { from: 0, to: 0.4 });
  });
});
