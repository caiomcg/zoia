/**
 * HTTP layer.
 *
 * Two rules shape everything here:
 *   1. No secret — a password, a device credential, a reset code — survives
 *      past the request that presented it: not in a log line, not in the
 *      cookie. The log names accounts and devices by id.
 *   2. The session cookie holds only a device id, and that device and its
 *      account are re-read from the database on every request, so signing a
 *      machine out or disabling someone is immediate.
 */

import express from 'express';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { NotStageHolderError, WHIP_SUFFIX } from './whip.js';
import { fixedChannels } from './channels.js';
import { AVATAR_MAX_BYTES, imageType, isAvatarId } from './avatars.js';
import { canManage, isAdmin, isBot } from './accounts.js';
import { MAX_NAME_LENGTH } from './names.js';
import { chatRoutes, createChatHub } from './chat-routes.js';
import { gifRoutes } from './gif-routes.js';
import { emojiRoutes } from './emoji-routes.js';
import { scheduleRoutes } from './schedule-routes.js';
import { addonRoutes } from './addon-routes.js';
import { addonAdminRoutes } from './addon-admin.js';
import { createAddonHostClient } from './addon-host.js';
import { BOT_PREFIX, isBotIdentity } from './token.js';
import { KICK_GRACE_MS, MOVE_TOPIC, kick } from './idle.js';
import { createPresence } from './presence.js';
import { cspReportRoute } from './csp-report.js';
import { createWebClient } from './web-client.js';
import { createPreviews, isJpeg, PREVIEW_MAX_BYTES } from './previews.js';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const COOKIE_NAME = 'zoia_sid';
const COOKIE_MAX_AGE = 30 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function createApp({
  config,
  tokenIssuer,
  stage,
  whip = null,
  channels = null,
  reports = null,
  deviceStore = null,
  avatarStore = null,
  accountStore = null,
  chatStore = null,
  // Direct messages (ADR 0047) and scheduled events (ADR 0050).
  directChatStore = null,
  eventStore = null,
  messageStore = () => null,
  chatMediaStore = null,
  // This server's own emoji (ADR 0057); without it there are none.
  customEmojiStore = null,
  // Installed addons (ADR 0041); without it there is no addon API.
  addonStore = null,
  // The addon host's client; null when addons are off. Tests pass a fake.
  addonHost = config.addons?.host ? createAddonHostClient(config.addons.host) : null,
  // How GitHub is reached for addon releases. Tests pass a fake.
  githubFetch = fetch,
  // Everyone listening to the chat. Passed in so the server can tell them
  // when chat becomes available, once ScyllaDB answers after a start.
  chatHub = createChatHub(),
  kickGraceMs = KICK_GRACE_MS,
  logger = console,
  // Who is on the server, told on the chat's stream (ADR 0038).
  presence = createPresence({
    chosen: (id) => accountStore.get(id),
    publish: (event, data) => chatHub.publish(event, data),
    offlineGraceMs: config.presence?.offlineGraceMs,
    logger,
  }),
  // Each live broadcast's latest picture, for the channel list (ADR 0056).
  previews = createPreviews(),
}) {
  const app = express();

  // How many machines one person may have, and how long one may sit unused,
  // before it stops counting. See ADR 0031.
  const deviceCap = config.accounts?.deviceCap ?? 5;
  const deviceIdleMs = (config.accounts?.deviceIdleDays ?? 60) * DAY_MS;

  // Each channel is its own LiveKit room, with its own stage and WHIP
  // publisher; see src/channels.js. A single-room caller (the tests, mostly)
  // passes stage and whip, and gets one fixed channel made of them.
  const channelSet =
    channels ?? fixedChannels([{ id: config.roomName ?? 'zoia', name: 'Geral', stage, whip }]);

  /**
   * The channel a request is about: `room` in the body or query, or the
   * default channel when it names none, which is what a client from before
   * channels sends. Anything else is refused rather than guessed at.
   */
  async function channelOf(req, res) {
    const id = req.body?.room ?? req.query?.room ?? channelSet.defaultId;
    const channel = typeof id === 'string' ? await channelSet.get(id) : null;
    if (!channel) res.status(404).json({ error: 'unknown_room' });
    return channel;
  }

  const CHANNEL_ERRORS = {
    invalid_name: 400,
    invalid_limit: 400,
    unknown_room: 404,
    room_limit: 409,
    room_is_default: 409,
    room_not_empty: 409,
    channels_fixed: 501,
  };
  const refuse = (res, reason) => res.status(CHANNEL_ERRORS[reason] ?? 400).json({ error: reason });

  // Behind the caddy front end. Without this every request appears to come from
  // the proxy and the rate limiter throttles all users as one client.
  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');

  // 32kb rather than 16: a crash report now carries a tail of ffmpeg output,
  // and JSON escaping of 12k characters of log can pass 16kb on its own. Every
  // route that accepts a body still requires a session.
  app.use(express.json({ limit: '32kb' }));
  app.use(express.urlencoded({ extended: false, limit: '16kb' }));
  app.use(cookieParser(config.sessionSecret));

  const loginLimiter = rateLimit({
    windowMs: config.rateLimit?.windowMs ?? 60_000,
    limit: config.rateLimit?.limit ?? 20,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'too_many_attempts' },
    // Only failed attempts count. The point is to blunt guessing, not to
    // punish someone for reloading the page.
    skipSuccessfulRequests: true,
  });

  /** Sessions carry `device:<id>`, the machine signed in, and nothing secret. */
  function setSession(res, id) {
    res.cookie(COOKIE_NAME, `device:${id}`, {
      httpOnly: true,
      secure: config.secureCookies,
      sameSite: 'lax',
      signed: true,
      maxAge: COOKIE_MAX_AGE,
      path: '/',
    });
  }

  function clearSession(res) {
    res.clearCookie(COOKIE_NAME, { path: '/' });
  }

  /**
   * Resolves the session to a live record. Deliberately hits the store on
   * every request: trusting the cookie until it expires would mean `keytool
   * revoke` does nothing for up to a month.
   *
   * A device that belongs to an account is that account's person: the name,
   * picture, role and status come from the account, which is re-read too, so
   * disabling someone takes effect on their next request. The id stays the
   * device's, since it is the LiveKit identity and two machines of one person
   * must not share it.
   */
  async function currentUser(req, res) {
    const user = await sessionUser(req);
    if (!user) clearSession(res);
    return user;
  }

  /** The person the request's cookie names, as they stand now, or null. */
  async function sessionUser(req) {
    const value = req.signedCookies?.[COOKIE_NAME];
    if (typeof value !== 'string' || !value.startsWith('device:')) return null;

    const record = await deviceStore?.getActive(value.slice('device:'.length));
    return record ? deviceUser(record) : null;
  }

  /** The person a live device is, while its account is not disabled. */
  async function deviceUser(record) {
    const account = record.accountId ? await accountStore?.get(record.accountId) : null;
    if (!account || account.status === 'disabled') return null;
    return {
      ...record,
      name: account.name,
      avatar: account.avatar ?? null,
      accountId: account.id,
      email: account.email,
      role: account.role,
      status: account.status,
      birthday: account.birthday ?? null,
    };
  }

  /** Records activity: the machine, whose expiry moves forward with use, and its account. */
  function touchFor(user) {
    deviceStore.touch(user.id, { expiresAt: new Date(Date.now() + deviceIdleMs).toISOString() });
    accountStore.touch(user.accountId);
  }

  /** Any live session, pending accounts included. Only for what a pending account may do. */
  async function requireAnySession(req, res, next) {
    try {
      const user = await currentUser(req, res);
      if (!user) return res.status(401).json({ error: 'unauthenticated' });
      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  }

  /** A session that may use the server: not an account still waiting for approval. */
  function requireSession(req, res, next) {
    requireAnySession(req, res, (err) => {
      if (err) return next(err);
      if (req.user.status === 'pending') {
        return res.status(403).json({ error: 'pending_approval' });
      }
      next();
    });
  }

  /** Every admin action is checked here, on the server; the app hiding a button is not enough. */
  function requireAdmin(req, res, next) {
    requireSession(req, res, (err) => {
      if (err) return next(err);
      if (!isAdmin(req.user)) return res.status(403).json({ error: 'forbidden' });
      next();
    });
  }

  /**
   * Takes machines out of every channel at once. Their sessions are already
   * refused on the next request; this is for the LiveKit connection, which
   * would otherwise keep showing them the room until its token is renewed.
   */
  async function disconnect(deviceIds) {
    if (deviceIds.length === 0) return;
    for (const channel of await channelSet.list()) {
      await channel.stage.disconnect?.(deviceIds).catch(() => {});
    }
  }

  /** Every live machine of an account but `except`, out of every channel. */
  async function disconnectAccount(accountId, { except = null } = {}) {
    const devices = await deviceStore.listByAccount(accountId);
    await disconnect(devices.map((d) => d.id).filter((id) => id !== except));
  }

  /**
   * Who is in the People tab changed: approved, disabled, a new role or
   * picture. Every app reads the list again.
   */
  const peopleChanged = () => chatHub.publish('people', {});

  /** An account's new name, on each of its machines in every channel. */
  async function renameAccount(accountId, name) {
    const devices = (await deviceStore.listByAccount(accountId)).map((d) => d.id);
    if (devices.length === 0) return;
    for (const channel of await channelSet.list()) {
      await channel.stage.rename?.(devices, name).catch(() => {});
    }
  }

  /**
   * Gives an account a new display name and tells everyone: the chat stream,
   * for every app's lists, and LiveKit, for the name on every tile. The same
   * whoever asks, the person (/api/name) or an admin, so both are checked
   * alike. Answers the renamed account, or `null` once it has refused.
   */
  async function setName(accountId, raw, res) {
    const name = String(raw ?? '').trim();
    if (!name) return res.status(400).json({ error: 'name_required' }) && null;
    if (name.length > MAX_NAME_LENGTH) {
      return res.status(400).json({ error: 'name_too_long' }) && null;
    }

    // The account's name, so it is the person's on every machine of theirs.
    const result = await accountStore.rename(accountId, name);
    // One name per server, so nobody is mistaken for someone else.
    if (result.reason === 'name_taken') {
      return res.status(409).json({ error: 'name_taken' }) && null;
    }
    if (!result.ok) return res.status(404).json({ error: 'unknown_account' }) && null;

    // No separate session state to update: the name is read back out of the
    // store on every request, so the record *is* the source of truth and the
    // next token issued carries the new name. Everyone else's app shows names
    // it already has, so it is told; the renamed person's own app included.
    chatHub.publish('renamed', { accountId, name });
    // And LiveKit, for the name on every tile and in every channel's list.
    await renameAccount(accountId, name).catch((err) =>
      logger.warn(`[name] could not rename in the channels: ${err.message}`),
    );
    return result.account;
  }

  /** What a client is told about who it is signed in as. */
  async function describe(user) {
    return {
      name: user.name,
      id: user.id,
      avatar: user.avatar ?? null,
      accountId: user.accountId,
      email: user.email,
      role: user.role,
      status: user.status,
      // Null until given: the app then asks for it at every sign-in (ADR 0055).
      birthday: user.birthday ?? null,
      ...(isAdmin(user) ? { pendingApprovals: await accountStore.countPending() } : {}),
    };
  }

  app.get('/healthz', (_req, res) => res.json({ ok: true }));

  /**
   * What a browser gets: a static page saying where the app is.
   *
   * The browser client is retired. Sharing one window's own audio needs APIs
   * a page does not get, which is the whole reason the desktop app exists.
   * This host still serves that app's API — accounts, tokens, the stage,
   * WHIP publishing, crash reports — so only the human-facing half is gone.
   */
  app.get('/', (_req, res) => res.sendFile(join(PUBLIC_DIR, 'index.html')));

  app.post('/api/login', loginLimiter, async (req, res, next) => {
    try {
      await accountLogin(req, res);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/logout', (_req, res) => {
    clearSession(res);
    res.json({ ok: true });
  });

  // A pending account may ask this, so the app can tell when it is approved.
  app.get('/api/session', requireAnySession, async (req, res, next) => {
    try {
      res.json(await describe(req.user));
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/token', requireSession, async (req, res, next) => {
    try {
      const channel = await channelOf(req, res);
      if (!channel) return;
      const result = await tokenIssuer.issue(req.user, channel.id);
      // Here and not only at /api/device/session, which a machine calls once
      // per launch: one left running for weeks would otherwise look idle, and
      // expire, while in use every day.
      touchFor(req.user);
      res.json({ ...result, quality: config.quality });
      // One machine of an account in the channels at a time: joining from
      // this one takes any other out of its channel, told why. It stays
      // signed in, chats and all, and may join again, which takes this one
      // out in turn. After the answer, so the join is not kept waiting.
      void kickOtherMachines(req.user).catch((err) =>
        logger.warn(
          `[token] could not take ${req.user.accountId}'s other machines out: ${err.message}`,
        ),
      );
    } catch (err) {
      next(err);
    }
  });

  /** Kicks every other machine of `user`'s account out of whichever channel it is in. */
  async function kickOtherMachines(user) {
    if (!user.accountId) return;
    const others = (await deviceStore.listByAccount(user.accountId))
      .map((d) => d.id)
      .filter((id) => id !== user.id);
    if (others.length === 0) return;
    const where = await whereAll();
    await Promise.all(
      others
        .filter((id) => where.has(id))
        .map(async (id) => {
          await kick(where.get(id).stage, id, 'elsewhere', { graceMs: kickGraceMs });
          logger.info(`[token] ${id} (${user.accountId}) left its channel: joined on ${user.id}`);
        }),
    );
  }

  // Codes are guessed at harder than a login would be: one is worth an
  // account. Only failures count.
  const codeLimiter = rateLimit({
    windowMs: config.rateLimit?.windowMs ?? 60_000,
    limit: config.rateLimit?.codeLimit ?? 5,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'too_many_attempts' },
    skipSuccessfulRequests: true,
  });

  app.post('/api/device/session', loginLimiter, async (req, res, next) => {
    try {
      const record = await deviceStore.verify(req.body?.deviceCredential ?? '');
      if (!record) {
        logger.warn(`[device] rejected session from ${req.ip}`);
        return res.status(401).json({ error: 'invalid_credential' });
      }

      const user = await deviceUser(record);
      if (!user) {
        // A device whose account was disabled or removed.
        logger.warn(`[device] ${record.id} refused: its account is not active`);
        return res.status(403).json({ error: 'account_disabled' });
      }
      setSession(res, record.id);
      touchFor(user);
      logger.info(`[device] ${record.id} signed in`);
      res.json(await describe(user));
    } catch (err) {
      next(err);
    }
  });

  // ---- accounts ----------------------------------------------------------
  // See ADR 0031. Sign-up and login are reachable by anyone who knows the
  // host, so each has its own budget, and no route logs an email, a password
  // or a code: the account id is what identifies someone in the log.

  // Counts every attempt, successful or not: what this blunts is someone
  // filling the approval queue, and their sign-ups succeed.
  const signupLimiter = rateLimit({
    windowMs: config.rateLimit?.signupWindowMs ?? 60 * 60_000,
    limit: config.rateLimit?.signupLimit ?? 3,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'too_many_attempts' },
  });

  const LOGIN_ERRORS = {
    invalid_login: [401, 'invalid_login'],
    locked: [429, 'too_many_attempts'],
    disabled: [403, 'account_disabled'],
  };

  async function accountLogin(req, res) {
    const deviceName = String(req.body?.deviceName ?? '').trim();
    if (!deviceName) return res.status(400).json({ error: 'device_name_required' });

    const result = await accountStore.authenticate(req.body.email, req.body.password);
    if (!result.ok) {
      logger.warn(`[account] rejected login (${result.reason}) from ${req.ip}`);
      const [status, error] = LOGIN_ERRORS[result.reason] ?? [401, 'invalid_login'];
      return res.status(status).json({ error });
    }

    const { account } = result;
    const { record, raw, replaced } = await deviceStore.issueForAccount({
      name: deviceName,
      accountId: account.id,
      cap: deviceCap,
      idleMs: deviceIdleMs,
    });
    // A machine over the account's limit was signed out to make room.
    await disconnect(replaced);
    setSession(res, record.id);
    accountStore.touch(account.id);
    logger.info(`[account] ${account.id} signed in on device ${record.id}`);
    // The credential is returned exactly once; the app keeps it in the OS
    // keychain so the password is typed once per machine. A browser has no
    // keychain, and a credential held by page script is a long-lived secret
    // that one injected script could read where the httpOnly cookie cannot be
    // (ADR 0061), so it asks for none with `credential: false` and gets the
    // session alone. Only that exact value: anything else is the app's login.
    res.json({
      ...(req.body?.credential === false ? {} : { deviceCredential: raw }),
      deviceId: record.id,
      ...(await describe(await deviceUser(record))),
    });
  }

  app.post('/api/signup', signupLimiter, async (req, res, next) => {
    try {
      const result = await accountStore.signup({
        email: req.body?.email,
        password: req.body?.password,
        birthday: req.body?.birthday ?? null,
        ip: req.ip,
      });
      if (!result.ok) {
        const status = { email_taken: 409, signup_closed: 503 }[result.reason] ?? 400;
        return res.status(status).json({ error: result.reason });
      }
      res.status(201).json({ status: result.account.status });
    } catch (err) {
      next(err);
    }
  });

  // A reset code from an admin sets a forgotten password, and signs every
  // machine of the account out: whoever forgot it may not be the only one
  // who had it. The app signs in again afterwards, with the new password.
  app.post('/api/reset', codeLimiter, async (req, res, next) => {
    try {
      const result = await accountStore.redeemCode(req.body?.code, {
        password: req.body?.password,
      });
      if (!result.ok) {
        logger.warn(`[account] rejected code (${result.reason}) from ${req.ip}`);
        return res
          .status(result.reason === 'invalid_code' ? 401 : 400)
          .json({ error: result.reason });
      }
      await disconnectAccount(result.account.id);
      await deviceStore.revokeByAccount(result.account.id);
      res.json({ ok: true, email: result.account.email });
    } catch (err) {
      next(err);
    }
  });

  // Changing your password signs out every other machine of yours, which is
  // usually why someone changes it.
  app.post('/api/password', requireSession, async (req, res, next) => {
    try {
      if (!(await accountStore.checkPassword(req.user.accountId, req.body?.currentPassword))) {
        return res.status(401).json({ error: 'invalid_login' });
      }
      const result = await accountStore.setPassword(req.user.accountId, req.body?.newPassword);
      if (!result.ok) return res.status(400).json({ error: result.reason });
      await disconnectAccount(req.user.accountId, { except: req.user.id });
      const signedOut = await deviceStore.revokeByAccount(req.user.accountId, {
        except: req.user.id,
      });
      res.json({ ok: true, signedOut });
    } catch (err) {
      next(err);
    }
  });

  // Signing out of an account forgets this machine, so it stops holding one
  // of the account's seats. Open to a pending account too: someone who signed
  // up on the wrong machine can still leave it.
  app.post('/api/device/forget', requireAnySession, async (req, res, next) => {
    try {
      await deviceStore.revoke(req.user.id);
      await disconnect([req.user.id]);
      clearSession(res);
      logger.info(`[device] ${req.user.id} signed out`);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // Your own machines, so you can see what is signed in as you.
  app.get('/api/devices', requireSession, async (req, res, next) => {
    try {
      const devices = await deviceStore.listByAccount(req.user.accountId);
      res.json({
        devices: devices.map(({ id, name, createdAt, lastSeen }) => ({
          id,
          name,
          createdAt,
          lastSeen,
          current: id === req.user.id,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/devices/:id', requireSession, async (req, res, next) => {
    try {
      const mine = await deviceStore.listByAccount(req.user.accountId);
      if (!mine.some((d) => d.id === req.params.id)) {
        return res.status(404).json({ error: 'unknown_device' });
      }
      await deviceStore.revoke(req.params.id);
      await disconnect([req.params.id]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // ---- administration ----------------------------------------------------
  // Admins approve sign-ups and look after users; only the super admin makes
  // admins, and nothing here can touch the super admin. Which accounts are
  // admins is read from the store on every request, like everything else.

  const ADMIN_ERRORS = {
    unknown_account: 404,
    forbidden: 403,
    not_pending: 409,
    pending: 409,
    not_active: 409,
    invalid_role: 400,
    unknown_room: 404,
    not_connected: 409,
  };
  const adminRefuse = (res, reason) =>
    res.status(ADMIN_ERRORS[reason] ?? 400).json({ error: reason });

  /** The target account, if `req.user` may manage it; refuses otherwise. */
  async function manageable(req, res) {
    const target = await accountStore.get(req.params.id);
    if (!target) return adminRefuse(res, 'unknown_account') && null;
    if (!canManage(req.user, target)) return adminRefuse(res, 'forbidden') && null;
    return target;
  }

  /** Which channel each device is in right now, by device id. */
  async function whereAll() {
    const where = new Map();
    // All at once: one LiveKit call per channel, and a move waits on them.
    const channels = await channelSet.list();
    const lists = await Promise.all(channels.map((c) => c.stage.participants().catch(() => [])));
    channels.forEach((channel, i) => {
      for (const p of lists[i]) {
        if (!p.identity.endsWith(WHIP_SUFFIX)) where.set(p.identity, channel);
      }
    });
    return where;
  }

  app.get('/api/admin/accounts', requireAdmin, async (_req, res, next) => {
    try {
      // Bots are their addon's, managed from it (ADR 0041).
      const accounts = (await accountStore.list()).filter((a) => !a.addonId);
      const rows = await Promise.all(
        accounts.map(async (a) => {
          const devices = await deviceStore.listByAccount(a.id);
          return {
            id: a.id,
            email: a.email,
            name: a.name,
            role: a.role,
            status: a.status,
            createdAt: a.createdAt,
            lastSeen: a.lastSeen,
            signupIp: a.signupIp ?? null,
            devices: devices.length,
            // The picture is fetched by a device of the account, as in a room.
            avatar: a.avatar ?? null,
            avatarIdentity: devices[0]?.id ?? null,
          };
        }),
      );
      res.json({ accounts: rows });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/admin/accounts/:id/approve', requireAdmin, async (req, res, next) => {
    try {
      const result = await accountStore.approve(req.params.id, req.user.accountId);
      if (!result.ok) return adminRefuse(res, result.reason);
      peopleChanged();
      res.json({ account: result.account });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/admin/accounts/:id/reject', requireAdmin, async (req, res, next) => {
    try {
      const result = await accountStore.reject(req.params.id, req.user.accountId);
      if (!result.ok) return adminRefuse(res, result.reason);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  for (const [action, status] of [
    ['disable', 'disabled'],
    ['enable', 'active'],
  ]) {
    app.post(`/api/admin/accounts/:id/${action}`, requireAdmin, async (req, res, next) => {
      try {
        if (!(await manageable(req, res))) return;
        const result = await accountStore.setStatus(req.params.id, status, req.user.accountId);
        if (!result.ok) return adminRefuse(res, result.reason);
        if (status === 'disabled') await disconnectAccount(req.params.id);
        peopleChanged();
        res.json({ account: result.account });
      } catch (err) {
        next(err);
      }
    });
  }

  // Asks one machine in a channel to switch to another: what dragging
  // someone onto a channel does. The app does the switch itself, the way a
  // click would, so a broadcast stops cleanly first; the message can only
  // come from the server. Moving yourself needs none of this, and is a click.
  app.post('/api/admin/devices/:id/move', requireAdmin, async (req, res, next) => {
    try {
      const device = await deviceStore.getActive(req.params.id);
      const target = device?.accountId ? await accountStore.get(device.accountId) : null;
      if (!target) return adminRefuse(res, 'unknown_account');
      if (!canManage(req.user, target)) return adminRefuse(res, 'forbidden');
      const destination = await channelSet.get(String(req.body?.channel ?? ''));
      if (!destination) return adminRefuse(res, 'unknown_room');
      const from = (await whereAll()).get(device.id);
      if (!from) return adminRefuse(res, 'not_connected');
      if (from.id === destination.id) return res.json({ moved: false });
      await from.stage.send(device.id, MOVE_TOPIC, { channel: destination.id });
      logger.info(
        `[admin] ${req.user.accountId} moved ${device.id} (${target.id}) to ${destination.id}`,
      );
      res.json({ moved: true });
    } catch (err) {
      next(err);
    }
  });

  // Takes one machine out of the channel it is in. Unlike a move, this does
  // not rely on the app: LiveKit drops the connection, and its broadcast with
  // it. Any admin may disconnect anyone else, other admins and the super
  // admin included: keeping order in a channel is not about rank. It is not
  // a ban: the person can join a channel again.
  /**
   * An addon's bot is not a machine and has no app to tell: any admin may
   * take it out of its channel, as they may anyone. Its addon sees the room
   * close and stops playing there (ADR 0041). Answers whether it was a bot.
   */
  async function removeBot(req, res, answer) {
    const identity = req.params.id;
    if (!isBotIdentity(identity)) return false;
    const bot = await accountStore.get(identity.slice(BOT_PREFIX.length));
    if (!bot?.addonId) {
      adminRefuse(res, 'unknown_account');
      return true;
    }
    const from = (await whereAll()).get(identity);
    if (!from) {
      adminRefuse(res, 'not_connected');
      return true;
    }
    await from.stage.disconnect([identity]);
    logger.info(`[admin] ${req.user.accountId} removed bot ${bot.id} from ${from.id}`);
    res.json(answer);
    return true;
  }

  app.post('/api/admin/devices/:id/disconnect', requireAdmin, async (req, res, next) => {
    try {
      if (await removeBot(req, res, { disconnected: true })) return;
      const device = await deviceStore.getActive(req.params.id);
      const target = device?.accountId ? await accountStore.get(device.accountId) : null;
      if (!target) return adminRefuse(res, 'unknown_account');
      // Leaving is the person's own button, not this.
      if (target.id === req.user.accountId) return adminRefuse(res, 'forbidden');
      const from = (await whereAll()).get(device.id);
      if (!from) return adminRefuse(res, 'not_connected');
      await from.stage.disconnect([device.id]);
      logger.info(
        `[admin] ${req.user.accountId} disconnected ${device.id} (${target.id}) from ${from.id}`,
      );
      res.json({ disconnected: true });
    } catch (err) {
      next(err);
    }
  });

  // Takes one machine out of its channel, telling its app it was an admin, so
  // it says so rather than seeing a lost connection. The chats stay open to
  // it. The same rules as a disconnect; not a ban either. See ADR 0037.
  app.post('/api/admin/devices/:id/kick', requireAdmin, async (req, res, next) => {
    try {
      if (await removeBot(req, res, { kicked: true })) return;
      const device = await deviceStore.getActive(req.params.id);
      const target = device?.accountId ? await accountStore.get(device.accountId) : null;
      if (!target) return adminRefuse(res, 'unknown_account');
      if (target.id === req.user.accountId) return adminRefuse(res, 'forbidden');
      const from = (await whereAll()).get(device.id);
      if (!from) return adminRefuse(res, 'not_connected');
      await kick(from.stage, device.id, 'admin', { graceMs: kickGraceMs });
      logger.info(
        `[admin] ${req.user.accountId} kicked ${device.id} (${target.id}) from ${from.id}`,
      );
      res.json({ kicked: true });
    } catch (err) {
      next(err);
    }
  });

  // The code is shown once, to the admin, who passes it on. It is never logged.
  app.post('/api/admin/accounts/:id/reset', requireAdmin, async (req, res, next) => {
    try {
      const target = await manageable(req, res);
      if (!target) return;
      const issued = await accountStore.issueCode(target.id);
      if (!issued) return adminRefuse(res, 'unknown_account');
      logger.info(`[admin] ${req.user.accountId} issued a reset code for ${target.id}`);
      res.json(issued);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/admin/accounts/:id/role', requireAdmin, async (req, res, next) => {
    try {
      if (req.user.role !== 'super_admin') return adminRefuse(res, 'forbidden');
      if (req.params.id === req.user.accountId) return adminRefuse(res, 'forbidden');
      const result = await accountStore.setRole(req.params.id, req.body?.role, req.user.accountId);
      if (!result.ok) return adminRefuse(res, result.reason);
      peopleChanged();
      res.json({ account: result.account });
    } catch (err) {
      next(err);
    }
  });

  // Renames someone, by the same rules as the other account actions (an admin
  // renames users, only the super admin renames admins, nobody the super
  // admin) and with the same checks as renaming yourself, which is
  // /api/name. A bot's name is its addon's (ADR 0041).
  app.post('/api/admin/accounts/:id/name', requireAdmin, async (req, res, next) => {
    try {
      const target = await manageable(req, res);
      if (!target) return;
      if (isBot(target)) return adminRefuse(res, 'unknown_account');
      const account = await setName(target.id, req.body?.name, res);
      if (!account) return;
      logger.info(`[admin] ${req.user.accountId} renamed ${target.id}`);
      res.json({ account });
    } catch (err) {
      next(err);
    }
  });

  // ---- broadcast slots ---------------------------------------------------
  // Publishing is a runtime permission, granted independently per participant.

  // Every channel, who is in it and who is live, so a client can show where
  // people are before joining one.
  /**
   * The role of whoever a participant identity — a device — belongs to, when
   * it is more than a user. Read from the database, never from anything a
   * client set on itself: a room attribute could say anything.
   */
  async function roleOf(identity, cache) {
    if (!cache.has(identity)) {
      const device = await deviceStore.find(identity);
      const account = device ? await accountStore.get(device.accountId) : null;
      cache.set(identity, account && account.role !== 'user' ? account.role : null);
    }
    return cache.get(identity);
  }

  app.get('/api/rooms', requireSession, async (req, res, next) => {
    try {
      const roles = new Map();
      const rooms = await Promise.all(
        (await channelSet.list()).map(async ({ id, name, isDefault, away, stage: room }) => {
          // One shared LiveKit read per channel, however many apps poll.
          const { participants, broadcasters } = await room.overview();
          return {
            id,
            name,
            isDefault,
            // The away channel (ADR 0044): the app mutes everyone there.
            away: Boolean(away),
            // A WHIP publisher is its owner's broadcast, not another person.
            participants: await Promise.all(
              participants
                .filter((p) => !p.identity.endsWith(WHIP_SUFFIX))
                .map(async ({ identity, name: who, avatar, voice, audible, deafened }) => {
                  const role = await roleOf(identity, roles);
                  return {
                    identity,
                    name: who,
                    // Only a version to fetch the picture by; see src/avatars.js.
                    ...(avatar ? { avatar } : {}),
                    // So everyone can see who the admins are.
                    ...(role ? { role } : {}),
                    // An addon's bot, which has no device (ADR 0041).
                    ...(isBotIdentity(identity) ? { bot: true } : {}),
                    // Whether they can be heard, for people outside the
                    // channel, as those inside see it (ADR 0039).
                    ...(voice ? { voice: true, muted: !audible, deafened } : {}),
                  };
                }),
            ),
            broadcasters: broadcasters.map(({ identity, name: who, source }) => {
              const preview = previews.version(id, identity);
              return {
                identity,
                name: who,
                // What is on, in words and as a picture (ADR 0056).
                ...(source ? { source } : {}),
                ...(preview ? { preview } : {}),
              };
            }),
          };
        }),
      );
      // Who is asking, as it stands now: the app polls this every couple of
      // seconds, so a role given or taken away shows without waiting for its
      // slower account check. Only the asker's own, and only what it may know.
      const you = {
        role: req.user.role,
        ...(isAdmin(req.user) ? { pendingApprovals: await accountStore.countPending() } : {}),
      };
      res.json({ rooms, max: channelSet.max, ceiling: channelSet.ceiling, you });
    } catch (err) {
      next(err);
    }
  });

  // Admins add channels (up to the server's limit), rename any channel, and
  // remove an empty one that is not the default. Everyone else joins them.
  app.post('/api/rooms', requireAdmin, async (req, res, next) => {
    try {
      const result = await channelSet.create(req.body?.name, req.user);
      if (!result.ok) return refuse(res, result.reason);
      res.status(201).json({ room: result.channel });
    } catch (err) {
      next(err);
    }
  });

  // How many channels there may be: admins change it while the app runs.
  app.put('/api/rooms/limit', requireAdmin, async (req, res, next) => {
    try {
      const result = await channelSet.setMax(req.body?.max, req.user);
      if (!result.ok) return refuse(res, result.reason);
      res.json({ max: result.max });
    } catch (err) {
      next(err);
    }
  });

  // Which channel is the away channel, or none: `{ channel: id | null }`.
  app.put('/api/rooms/away', requireAdmin, async (req, res, next) => {
    try {
      const id = req.body?.channel ?? null;
      if (id !== null && typeof id !== 'string') return refuse(res, 'unknown_room');
      const result = await channelSet.setAway(id, req.user);
      if (!result.ok) return refuse(res, result.reason);
      res.json({ away: result.away });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/rooms/:id', requireAdmin, async (req, res, next) => {
    try {
      const result = await channelSet.rename(req.params.id, req.body?.name, req.user);
      if (!result.ok) return refuse(res, result.reason);
      res.json({ room: result.channel });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/rooms/:id', requireAdmin, async (req, res, next) => {
    try {
      const channel = await channelSet.get(req.params.id);
      if (!channel) return refuse(res, 'unknown_room');
      if (channel.isDefault) return refuse(res, 'room_is_default');
      // Nobody is thrown out of a channel by someone deleting it.
      if ((await channel.stage.participants()).length > 0) return refuse(res, 'room_not_empty');
      const result = await channelSet.remove(channel.id, req.user);
      if (!result.ok) return refuse(res, result.reason);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/stage', requireSession, async (req, res, next) => {
    try {
      const channel = await channelOf(req, res);
      if (!channel) return;
      res.json({
        broadcasters: await channel.stage.broadcasters(),
        participants: await channel.stage.participants(),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/stage/claim', requireSession, async (req, res, next) => {
    try {
      const channel = await channelOf(req, res);
      if (!channel) return;
      // One broadcast per person across all channels: a slot held elsewhere
      // (a client that switched channel without releasing) is released first.
      for (const other of await channelSet.list()) {
        if (other.id === channel.id) continue;
        if (await other.stage.isBroadcaster(req.user.id).catch(() => false)) {
          await other.stage.release(req.user);
        }
      }
      const result = await channel.stage.claim(req.user);
      if (!result.ok) {
        return res.status(409).json({ error: result.reason });
      }
      res.json({ ok: true, broadcaster: result.broadcaster });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/stage/release', requireSession, async (req, res, next) => {
    try {
      const channel = await channelOf(req, res);
      if (!channel) return;
      previews.drop(req.user.id);
      res.json(await channel.stage.release(req.user));
    } catch (err) {
      next(err);
    }
  });

  // ---- broadcast previews (ADR 0056) -------------------------------------
  // A broadcaster's app sends a small picture of what it shares now and then,
  // so people outside the channel see what is on. Only the one broadcasting
  // may set theirs, checked against LiveKit as a claim is; anyone signed in
  // may look, as anyone signed in may join the channel and watch it.

  const rawPreview = express.raw({ type: () => true, limit: PREVIEW_MAX_BYTES });
  const readPreviewBody = (req, res, next) =>
    rawPreview(req, res, (err) => {
      if (!err) return next();
      const tooLarge = err.type === 'entity.too.large';
      res
        .status(tooLarge ? 413 : 400)
        .json({ error: tooLarge ? 'preview_too_large' : 'invalid_image' });
    });

  app.put('/api/stage/preview', requireSession, readPreviewBody, async (req, res, next) => {
    try {
      if (!isJpeg(req.body)) return res.status(400).json({ error: 'invalid_image' });
      const channel = await channelOf(req, res);
      if (!channel) return;
      // Read live, never from the channel list's shared read: a slot given up
      // a moment ago must not keep its picture up.
      if (!(await channel.stage.isBroadcaster(req.user.id))) {
        return res.status(409).json({ error: 'not_stage_holder' });
      }
      const result = previews.put(channel.id, req.user.id, req.body);
      if (!result.ok) return res.status(429).json({ error: result.reason });
      res.json({ ok: true, preview: result.version });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/rooms/:id/preview/:identity', requireSession, async (req, res, next) => {
    try {
      const channel = await channelSet.get(req.params.id);
      const shot = channel ? previews.get(channel.id, req.params.identity) : null;
      if (!shot) return res.status(404).json({ error: 'no_preview' });
      // Still live there: a broadcast that ended without a release (a crash,
      // a kick) stops showing within a channel-list read, not at the TTL.
      const { broadcasters } = await channel.stage.overview();
      if (!broadcasters.some((b) => b.identity === req.params.identity)) {
        previews.drop(req.params.identity);
        return res.status(404).json({ error: 'no_preview' });
      }
      res
        .type('image/jpeg')
        // Each picture has its own version in the URL; this one never changes.
        .set('Cache-Control', 'private, max-age=60')
        .set('X-Content-Type-Options', 'nosniff')
        .send(shot.bytes);
    } catch (err) {
      next(err);
    }
  });

  // Voice grants the microphone alone, at runtime like the stage; the join
  // token still publishes nothing. See ADR 0039.
  app.post('/api/voice/join', requireSession, async (req, res, next) => {
    try {
      const channel = await channelOf(req, res);
      if (!channel) return;
      const result = await channel.stage.joinVoice(req.user);
      if (!result.ok) return res.status(409).json({ error: result.reason });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/voice/leave', requireSession, async (req, res, next) => {
    try {
      const channel = await channelOf(req, res);
      if (!channel) return;
      res.json(await channel.stage.leaveVoice(req.user));
    } catch (err) {
      next(err);
    }
  });

  // ---- hardware-encoded publishing ---------------------------------------
  // The desktop app asks for somewhere to push NVENC output, because
  // Chromium's own WebRTC encoder is software-only on Windows. Claiming the
  // stage still goes through /api/stage — this only hands out the endpoint.

  const requireWhip = async (_req, res, next) =>
    (await channelSet.get(channelSet.defaultId))?.whip
      ? next()
      : res.status(501).json({ error: 'whip_not_configured' });

  // Hardware-encoded broadcasts publish to the SFU over WHIP. The endpoint is
  // the SFU's own; what this hands out is permission, and only to whoever
  // has claimed their own broadcast slot. See src/whip.js.
  app.post('/api/whip', requireSession, requireWhip, async (req, res, next) => {
    try {
      const channel = await channelOf(req, res);
      if (!channel) return;
      res.json(await channel.whip.endpointFor(req.user, req.body));
    } catch (err) {
      if (err instanceof NotStageHolderError) {
        return res.status(409).json({ error: 'not_stage_holder' });
      }
      next(err);
    }
  });

  app.post('/api/whip/release', requireSession, requireWhip, async (req, res, next) => {
    try {
      const channel = await channelOf(req, res);
      if (!channel) return;
      res.json(await channel.whip.release(req.user));
    } catch (err) {
      next(err);
    }
  });

  // ---- client error reports ----------------------------------------------
  // Rate-limited like a login: a client stuck in a crash loop must not be
  // able to fill the log, and an unauthenticated one cannot report at all.

  app.post('/api/report', requireSession, (req, res) => {
    if (!reports) return res.status(501).json({ error: 'reports_not_configured' });
    reports.add(req.body, req.user);
    res.json({ ok: true });
  });

  // Other people's crashes name their machines and what they were doing:
  // admins only.
  app.get('/api/reports', requireAdmin, (_req, res) => {
    if (!reports) return res.status(501).json({ error: 'reports_not_configured' });
    res.json({ reports: reports.list() });
  });

  // ---- display name ------------------------------------------------------

  app.post('/api/name', requireSession, async (req, res, next) => {
    try {
      const account = await setName(req.user.accountId, req.body?.name, res);
      if (account) res.json({ ok: true, name: account.name });
    } catch (err) {
      next(err);
    }
  });

  // ---- birthday (ADR 0055) -----------------------------------------------
  // Day and month, set by the person alone. A birthday that is today goes on
  // the calendar at once rather than at the sweep's next turn.

  app.put('/api/birthday', requireSession, async (req, res, next) => {
    try {
      const result = await accountStore.setBirthday(req.user.accountId, req.body?.birthday);
      if (!result.ok) {
        const status = result.reason === 'invalid_birthday' ? 400 : 404;
        return res.status(status).json({ error: result.reason });
      }
      res.json({ ok: true, birthday: result.account.birthday });
      // The calendar shows every birthday all year (ADR 0056): apps read it again.
      chatHub.publish('schedule', {});
      void app.locals
        .scheduleSweep?.()
        .catch((err) => logger.warn(`[schedule] sweep after a birthday failed: ${err.message}`));
    } catch (err) {
      next(err);
    }
  });

  // ---- profile picture ---------------------------------------------------
  // The bytes arrive raw rather than as JSON, under their own limit: the
  // global JSON parser's 32kb is sized for crash reports, not pictures.

  const requireAvatars = (_req, res, next) =>
    avatarStore ? next() : res.status(501).json({ error: 'avatars_not_configured' });

  const rawAvatar = express.raw({ type: () => true, limit: AVATAR_MAX_BYTES });
  // Answered here rather than by the error handler below, which would call an
  // oversized picture an internal error.
  const readAvatarBody = (req, res, next) =>
    rawAvatar(req, res, (err) => {
      if (!err) return next();
      const tooLarge = err.type === 'entity.too.large';
      res
        .status(tooLarge ? 413 : 400)
        .json({ error: tooLarge ? 'avatar_too_large' : 'invalid_image' });
    });

  app.put('/api/avatar', requireSession, requireAvatars, readAvatarBody, async (req, res, next) => {
    try {
      // Like a rename, a picture belongs to the account: the person.
      if (!imageType(req.body)) return res.status(400).json({ error: 'invalid_image' });

      const owner = req.user.accountId;
      const avatar = await avatarStore.save(owner, req.body);
      const updated = await accountStore.setAvatar(owner, avatar);
      if (!updated) {
        await avatarStore.remove(owner);
        return res.status(404).json({ error: 'unknown_account' });
      }
      peopleChanged();
      res.json({ ok: true, avatar });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/avatar', requireSession, requireAvatars, async (req, res, next) => {
    try {
      const owner = req.user.accountId;
      const updated = await accountStore.setAvatar(owner, null);
      if (!updated) return res.status(404).json({ error: 'unknown_account' });
      await avatarStore.remove(owner);
      peopleChanged();
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // Anyone signed in may see anyone's picture, as they see their name. The
  // id is a participant identity — a device — checked against the device
  // store before anything goes near a path; it shows its account's picture.
  app.get('/api/avatar/:id', requireSession, requireAvatars, async (req, res, next) => {
    try {
      const { id } = req.params;
      // An addon's bot is in a room as bot-<its account>, with no device.
      if (isBotIdentity(id))
        return await sendAvatar(res, await botAccount(id.slice(BOT_PREFIX.length)));
      if (!isAvatarId(id)) return res.status(404).json({ error: 'no_avatar' });
      const record = await deviceStore.getActive(id);
      const holder = record ? await accountStore.get(record.accountId) : null;
      await sendAvatar(res, holder);
    } catch (err) {
      next(err);
    }
  });

  // An account's picture, for chat messages, whose authors are accounts
  // rather than machines in a room.
  app.get('/api/avatar/account/:id', requireSession, requireAvatars, async (req, res, next) => {
    try {
      const { id } = req.params;
      await sendAvatar(res, isAvatarId(id) ? await accountStore.get(id) : null);
    } catch (err) {
      next(err);
    }
  });

  /** A bot's account by its id, or null for anything that is not one. */
  async function botAccount(id) {
    if (!isAvatarId(id)) return null;
    const account = await accountStore.get(id);
    return account?.addonId ? account : null;
  }

  // ---- bots' pictures ------------------------------------------------------
  // A bot has no app to set its own picture: an admin sets it for everyone,
  // beside its addon in Settings › Addons. Only the picture: a bot's name and rights stay its
  // addon's (ADR 0041).

  app.get('/api/admin/bots', requireAdmin, async (_req, res, next) => {
    try {
      const addons = addonStore ? await addonStore.list() : [];
      const addonName = (id) => addons.find((a) => a.id === id)?.name ?? id;
      const bots = (await accountStore.list())
        .filter((a) => a.addonId)
        .map((a) => ({
          id: a.id,
          name: a.name,
          addonId: a.addonId,
          addon: addonName(a.addonId),
          avatar: a.avatar ?? null,
        }));
      res.json({ bots });
    } catch (err) {
      next(err);
    }
  });

  /** Shows a bot's new picture, or none, in every channel it is in now. */
  async function announceBotAvatar(bot, version) {
    for (const channel of await channelSet.list()) {
      await channel.stage.setAvatar?.(`${BOT_PREFIX}${bot.id}`, version);
    }
  }

  app.put(
    '/api/admin/bots/:id/avatar',
    requireAdmin,
    requireAvatars,
    readAvatarBody,
    async (req, res, next) => {
      try {
        const bot = await botAccount(req.params.id);
        if (!bot) return res.status(404).json({ error: 'unknown_bot' });
        if (!imageType(req.body)) return res.status(400).json({ error: 'invalid_image' });
        const avatar = await avatarStore.save(bot.id, req.body);
        await accountStore.setAvatar(bot.id, avatar);
        await announceBotAvatar(bot, avatar);
        peopleChanged();
        logger.info(`[admin] ${req.user.accountId} set a picture for bot ${bot.id}`);
        res.json({ ok: true, avatar });
      } catch (err) {
        next(err);
      }
    },
  );

  app.delete('/api/admin/bots/:id/avatar', requireAdmin, requireAvatars, async (req, res, next) => {
    try {
      const bot = await botAccount(req.params.id);
      if (!bot) return res.status(404).json({ error: 'unknown_bot' });
      await accountStore.setAvatar(bot.id, null);
      await avatarStore.remove(bot.id);
      await announceBotAvatar(bot, null);
      peopleChanged();
      logger.info(`[admin] ${req.user.accountId} removed bot ${bot.id}'s picture`);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  async function sendAvatar(res, holder) {
    const picture = holder?.avatar ? await avatarStore.read(holder.id) : null;
    if (!picture) return res.status(404).json({ error: 'no_avatar' });

    // The type is the one sniffed from the stored bytes, never one a client
    // supplied, and nosniff keeps anything from reading it as something else.
    res.set('Content-Type', picture.type);
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Content-Security-Policy', "default-src 'none'");
    // Clients ask with ?v=<version>, so a new picture is a new URL.
    res.set('Cache-Control', 'private, max-age=86400');
    res.send(picture.bytes);
  }

  // ---- presence (ADR 0038) ------------------------------------------------
  // Who is on the server is read from the chat's stream, so it is only there
  // with chat. What each person chose is theirs to set, and only theirs.

  app.get('/api/presence', requireSession, async (req, res, next) => {
    try {
      const account = await accountStore.get(req.user.accountId);
      res.json({ status: account?.presence ?? 'online', people: presence.snapshot() });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/presence', requireSession, async (req, res, next) => {
    try {
      const result = await accountStore.setPresence(req.user.accountId, req.body?.status);
      if (result.reason === 'invalid_presence')
        return res.status(400).json({ error: result.reason });
      if (!result.ok) return res.status(404).json({ error: 'unknown_account' });
      await presence.changed(req.user.accountId);
      res.json({ status: result.presence });
    } catch (err) {
      next(err);
    }
  });

  // The app says when its machine has gone untouched for a while, and when
  // it is used again. Per machine: someone is only away when all of theirs are.
  app.post('/api/presence/idle', requireSession, (req, res) => {
    if (typeof req.body?.idle !== 'boolean') return res.status(400).json({ error: 'invalid_idle' });
    presence.setIdle(req.user.accountId, req.user.id, req.body.idle);
    res.json({ ok: true });
  });

  // ---- addons (ADR 0041) ---------------------------------------------------

  const addonApi =
    addonStore && chatStore
      ? addonRoutes({
          addons: addonStore,
          accountStore,
          deviceStore,
          chats: chatStore,
          messages: messageStore,
          chatHub,
          channelSet,
          tokenIssuer,
          whereAll,
          disconnectAccount,
          serverName: config.serverName ?? config.publicHost ?? 'Zoia',
          heartbeatMs: config.addons?.heartbeatMs,
          limit: config.addons?.limit,
          logger,
        })
      : null;
  if (addonApi) {
    app.use('/api/addon/v1', addonApi.router);
    app.use(
      '/api/admin/addons',
      addonAdminRoutes({
        addons: addonStore,
        host: addonHost,
        hub: addonApi.hub,
        accountStore,
        channelSet,
        requireSession,
        githubApi: config.addons?.githubApi,
        fetchImpl: githubFetch,
        logger,
      }),
    );
  }

  // ---- text chat (ADR 0036) ------------------------------------------------

  if (chatStore) {
    app.use(
      '/api/chats',
      chatRoutes({
        chats: chatStore,
        directChats: directChatStore,
        messages: messageStore,
        media: chatMediaStore,
        accountStore,
        requireSession,
        requireAdmin,
        recheck: sessionUser,
        presence,
        hub: chatHub,
        // Addons hear what is written in the chats they are bound to.
        onMessage: addonApi?.onMessage,
        commandsIn: addonStore ? (chatId) => addonStore.commandsIn(chatId) : null,
        customEmoji: customEmojiStore,
        // Tests shorten these; undefined keeps the defaults.
        sendLimit: config.chat?.sendLimit,
        typingLimit: config.chat?.typingLimit,
        heartbeatMs: config.chat?.heartbeatMs,
        logger,
      }),
    );
  }

  // ---- scheduled events (ADR 0050) ----------------------------------------
  // Told on the chat's stream, like everything else that changes while the
  // app is open. The sweep that announces them is started by the server
  // (index.js); tests run it by hand from app.locals.

  if (eventStore && accountStore) {
    const schedule = scheduleRoutes({
      events: eventStore,
      channels: channelSet,
      accountStore,
      hub: chatHub,
      requireSession,
      writeLimit: config.schedule?.writeLimit,
      birthdayZone: config.birthdayZone,
    });
    app.use('/api/schedule', schedule.router);
    app.locals.scheduleSweep = schedule.sweep;
  }

  // Whose machine is in use, for the idle sweep that index.js starts (ADR 0037).
  app.locals.presence = presence;

  // This server's own emoji (ADR 0057), told on the chat's stream.
  if (customEmojiStore) {
    app.use(
      '/api/emoji',
      emojiRoutes({
        emoji: customEmojiStore,
        requireSession,
        hub: chatHub,
        limit: config.emoji?.limit,
      }),
    );
  }

  // GIFs from KLIPY (ADR 0051), searched here so the key stays on the server.
  app.use(
    '/api/gifs',
    gifRoutes({ apiKey: config.gifs?.apiKey, requireSession, limit: config.gifs?.limit }),
  );

  // Where browsers report Content-Security-Policy violations (ADR 0062).
  app.use('/api/csp-report', cspReportRoute({ logger }));

  // The web client under /app/ (ADR 0061): only the files of its build, with the
  // policy's headers. Absent in a checkout that has not built it.
  const webClient = createWebClient({
    dir: config.web?.dir,
    wsUrl: config.livekit?.wsUrl,
  });
  if (webClient) {
    // Express matches '/app' for '/app/' as well; only the bare path redirects.
    app.get('/app', (req, res, next) =>
      req.path === '/app' ? res.redirect(308, '/app/') : next(),
    );
    app.use('/app/', webClient.router);
  }

  // maxAge 0 with etags means the browser revalidates and gets a 304 when
  // nothing changed. An hour of caching meant a deploy did not reach anyone
  // already holding the page — they kept running the previous build.
  app.use(express.static(PUBLIC_DIR, { index: false, maxAge: 0, etag: true }));

  app.use((err, req, res, _next) => {
    logger.error(`[error] ${req.method} ${req.path}: ${err?.message ?? err}`);
    res.status(500).json({ error: 'internal_error' });
  });

  return app;
}
