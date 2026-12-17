/**
 * This server's own emoji (ADR 0057): a picture or an animated GIF anyone
 * approved may add under a name, which everyone then types as :name: in a
 * message or uses as a reaction.
 *
 * The list is in the database, beside the accounts; each picture is a file
 * under server/data, named by a hash of its bytes, so it shares deploy.sh's
 * exclude and never bloats the database every request reads. What a file is
 * gets decided by its bytes, as for chat photos: whatever is stored here is
 * shown to everyone.
 */

import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { createTableStore } from './database.js';
import { mediaType } from './chat-media.js';
import { replaceFile } from './store.js';

/**
 * The most one emoji may be. The app shrinks a still picture to 128 px, a few
 * KB; an animated GIF goes as it is, and 256 KB holds a typical one at that size.
 */
export const EMOJI_MAX_BYTES = 256 * 1024;

/** The most emoji a server may have: enough for any group, few enough to list at once. */
export const EMOJI_MAX_COUNT = 500;

/**
 * A name as typed between colons: lower-case letters, digits, _ and -, two to
 * 32, starting with a letter or digit. Must match CUSTOM_NAME in
 * desktop/src/renderer/chat/custom-emoji.ts.
 */
const NAME = /^[a-z0-9][a-z0-9_-]{1,31}$/;
const VERSION = /^[0-9a-f]{16}$/;

export const isEmojiName = (name) => typeof name === 'string' && NAME.test(name);

/** A custom emoji's name from a reaction written as :name:, or null. */
export function customReactionName(emoji) {
  if (typeof emoji !== 'string' || !emoji.startsWith(':') || !emoji.endsWith(':')) return null;
  const name = emoji.slice(1, -1);
  return isEmojiName(name) ? name : null;
}

/** The picture type of these bytes, or null when they are not a picture accepted here. */
export function emojiType(bytes) {
  const kind = mediaType(bytes);
  return kind?.kind === 'image' ? kind.type : null;
}

/** An emoji as the app sees it: never the path of its file. */
const shown = (e) => ({
  name: e.id,
  type: e.type,
  version: e.version,
  createdBy: e.createdBy,
  createdAt: e.createdAt,
});

export function createCustomEmojiStore({ db, dir, max = EMOJI_MAX_COUNT, logger = console }) {
  const table = createTableStore({ db, table: 'custom_emoji' });
  // Absolute, as res.sendFile needs.
  const root = resolve(dir);
  const fileOf = (version) => {
    if (!VERSION.test(version)) throw new Error('not an emoji version');
    return join(root, version);
  };
  const usesVersion = async (version) => (await table.all()).some((e) => e.version === version);

  // Adds and removes run one at a time, so a removal never deletes a file an
  // add with the same bytes has just written.
  let queue = Promise.resolve();
  const serially = (task) => {
    const run = queue.then(task);
    queue = run.catch(() => {});
    return run;
  };

  async function add({ name, bytes, by }) {
    if (!isEmojiName(name)) return { ok: false, reason: 'invalid_name' };
    if (!bytes?.length) return { ok: false, reason: 'invalid_image' };
    if (bytes.length > EMOJI_MAX_BYTES) return { ok: false, reason: 'emoji_too_large' };
    const type = emojiType(bytes);
    if (!type) return { ok: false, reason: 'invalid_image' };
    const all = await table.all();
    if (all.some((e) => e.id === name)) return { ok: false, reason: 'name_taken' };
    if (all.length >= max) return { ok: false, reason: 'emoji_limit' };

    // The file first, so a listed emoji always has its picture.
    const version = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    await mkdir(root, { recursive: true });
    const file = fileOf(version);
    const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
    await writeFile(tmp, bytes, { mode: 0o600 });
    await replaceFile(tmp, file);

    const emoji = {
      id: name,
      type,
      version,
      size: bytes.length,
      createdBy: by ?? null,
      createdAt: new Date().toISOString(),
    };
    await table.mutate((records) => {
      records.push(emoji);
    });
    logger.info(`[emoji] :${name}: added by ${by}`);
    return { ok: true, emoji: shown(emoji) };
  }

  async function remove(name, by) {
    if (!isEmojiName(name)) return { ok: false, reason: 'not_found' };
    const found = await table.find(name);
    if (!found) return { ok: false, reason: 'not_found' };
    await table.mutate((records) => {
      records.splice(
        records.findIndex((e) => e.id === name),
        1,
      );
    });
    if (!(await usesVersion(found.version))) await rm(fileOf(found.version), { force: true });
    logger.info(`[emoji] :${name}: removed by ${by}`);
    return { ok: true, emoji: shown(found) };
  }

  return {
    max,

    /** Every emoji, in the order they were added. */
    async list() {
      return (await table.all()).map(shown);
    },

    async has(name) {
      return isEmojiName(name) && (await table.find(name)) !== null;
    },

    async get(name) {
      if (!isEmojiName(name)) return null;
      const found = await table.find(name);
      return found ? shown(found) : null;
    },

    /**
     * Adds an emoji. Resolves to `{ ok: true, emoji }` or `{ ok: false, reason }`:
     * invalid_name, invalid_image, emoji_too_large, name_taken or emoji_limit.
     */
    add: (options) => serially(() => add(options)),

    /** Removes an emoji, and its file unless another emoji has the same bytes. */
    remove: (name, { by } = {}) => serially(() => remove(name, by)),

    /** An emoji's picture and type, judged again by its bytes; null if there is none. */
    async read(name) {
      const emoji = await this.get(name);
      if (!emoji) return null;
      try {
        const bytes = await readFile(fileOf(emoji.version));
        const type = emojiType(bytes);
        return type ? { bytes, type, version: emoji.version } : null;
      } catch (err) {
        if (err.code === 'ENOENT') return null;
        throw err;
      }
    },
  };
}
