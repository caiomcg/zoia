/**
 * This server's own emoji (ADR 0057), mounted at /api/emoji by app.js.
 *
 * Anyone approved sees them, and may add one, as in Slack. Removing one is
 * for whoever added it, or an admin: the role comes from the session, which
 * is read from the database on every request (AGENTS.md invariants 3 and 4).
 * Every change is told to everyone on the chat's stream, so open apps pick
 * the new list up at once.
 */

import express from 'express';
import rateLimit from 'express-rate-limit';

import { isAdmin } from './accounts.js';
import { EMOJI_MAX_BYTES, isEmojiName } from './custom-emoji.js';

const ERRORS = {
  invalid_name: 400,
  invalid_image: 400,
  forbidden: 403,
  not_found: 404,
  name_taken: 409,
  emoji_limit: 409,
  emoji_too_large: 413,
};

const refuse = (res, reason) => res.status(ERRORS[reason] ?? 400).json({ error: reason });

/**
 * @param {object} options
 * @param {ReturnType<import('./custom-emoji.js').createCustomEmojiStore>} options.emoji
 * @param {import('express').RequestHandler} options.requireSession
 * @param {{ publish: (event: string, data: object) => void }} options.hub the chat's stream
 * @param {object} [options.limit] express-rate-limit options for adding and removing, per account
 */
export function emojiRoutes({ emoji, requireSession, hub, limit }) {
  const router = express.Router();

  // Per person: adding a few dozen at once is fine, a flood is not.
  const writeLimiter = rateLimit({
    windowMs: 60 * 60_000,
    limit: 60,
    ...limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => req.user.accountId,
    message: { error: 'too_many_requests' },
  });

  // The bytes arrive raw, under their own limit, as a profile picture's do.
  const raw = express.raw({ type: () => true, limit: EMOJI_MAX_BYTES });
  const readBody = (req, res, next) =>
    raw(req, res, (err) => {
      if (!err) return next();
      refuse(res, err.type === 'entity.too.large' ? 'emoji_too_large' : 'invalid_image');
    });

  router.get('/', requireSession, async (_req, res, next) => {
    try {
      res.json({ emoji: await emoji.list(), max: emoji.max, maxBytes: EMOJI_MAX_BYTES });
    } catch (err) {
      next(err);
    }
  });

  // Fetched once per version (?v=), so it may be kept as long as it lasts.
  router.get('/:name', requireSession, async (req, res, next) => {
    try {
      const found = await emoji.read(req.params.name);
      if (!found) return refuse(res, 'not_found');
      if (req.query.v === found.version) res.set('cache-control', 'private, max-age=31536000');
      res.type(found.type).set('x-content-type-options', 'nosniff').send(found.bytes);
    } catch (err) {
      next(err);
    }
  });

  router.put('/:name', requireSession, writeLimiter, readBody, async (req, res, next) => {
    try {
      const { name } = req.params;
      if (!isEmojiName(name)) return refuse(res, 'invalid_name');
      if (!Buffer.isBuffer(req.body)) return refuse(res, 'invalid_image');
      const result = await emoji.add({ name, bytes: req.body, by: req.user.accountId });
      if (!result.ok) return refuse(res, result.reason);
      hub.publish('emoji', {});
      res.status(201).json({ emoji: result.emoji });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:name', requireSession, writeLimiter, async (req, res, next) => {
    try {
      const found = await emoji.get(req.params.name);
      if (!found) return refuse(res, 'not_found');
      if (found.createdBy !== req.user.accountId && !isAdmin(req.user)) {
        return refuse(res, 'forbidden');
      }
      const result = await emoji.remove(found.name, { by: req.user.accountId });
      if (!result.ok) return refuse(res, result.reason);
      hub.publish('emoji', {});
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
