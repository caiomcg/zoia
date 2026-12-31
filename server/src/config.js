/** Environment parsing. Validates once at startup so misconfiguration fails loudly. */

import { storePaths } from './stores.js';
import { isKeyspaceName } from './scylla.js';
import { DEFAULT_MAX_CHANNELS } from './channels.js';
import { DEFAULT_BIRTHDAY_TZ, isTimeZone } from './birthdays.js';

const required = ['SESSION_SECRET', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET', 'LIVEKIT_WS_URL'];

export function loadConfig(env = process.env) {
  const missing = required.filter((name) => !env[name]);
  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables: ${missing.join(', ')}. ` +
        'Copy .env.example to .env and fill them in.',
    );
  }

  if (env.SESSION_SECRET.length < 16) {
    throw new Error('SESSION_SECRET is too short; generate one with: openssl rand -base64 48');
  }

  if (env.ADDON_HOST_URL && (env.ADDON_HOST_SECRET ?? '').length < 32) {
    throw new Error(
      'ADDON_HOST_SECRET must be at least 32 characters; generate one with: openssl rand -hex 32',
    );
  }

  if (env.SCYLLA_KEYSPACE !== undefined && !isKeyspaceName(env.SCYLLA_KEYSPACE)) {
    throw new Error(
      'SCYLLA_KEYSPACE must be lowercase letters, digits and underscores, starting with a letter',
    );
  }

  if (env.BIRTHDAY_TZ !== undefined && !isTimeZone(env.BIRTHDAY_TZ)) {
    throw new Error('BIRTHDAY_TZ must be an IANA time zone, such as America/Sao_Paulo');
  }

  return {
    port: Number(env.PORT ?? 3000),
    publicHost: env.PUBLIC_HOST ?? 'localhost:3000',
    sessionSecret: env.SESSION_SECRET,
    // The default channel's id and LiveKit room: where a request naming no
    // channel lands. Kept from the single-room days so that room carries on.
    roomName: env.ROOM_NAME ?? 'zoia',
    channels: {
      defaultName: env.DEFAULT_CHANNEL_NAME ?? 'Geral',
      // The most channels the server holds, the default included.
      max: Number(env.MAX_CHANNELS ?? DEFAULT_MAX_CHANNELS),
      file: env.CHANNEL_STORE_FILE ?? 'server/data/channels.json',
    },
    // Number of proxy hops to trust. Behind the caddy front end this is 1; if it
    // stays 0, every request looks like it came from the proxy and the rate
    // limiter throttles all users as a single client.
    trustProxy: Number(env.TRUST_PROXY ?? 0),
    livekit: {
      apiKey: env.LIVEKIT_API_KEY,
      apiSecret: env.LIVEKIT_API_SECRET,
      wsUrl: env.LIVEKIT_WS_URL,
      // Server-side API endpoint, used only to create the room.
      apiUrl: env.LIVEKIT_API_URL ?? 'http://127.0.0.1:7880',
    },
    // The web client's build (ADR 0061): index.html and its assets.
    // Absent in a checkout that has not built it, and /app/ is then not served.
    web: { dir: env.WEB_DIR ?? 'server/web' },
    // Accounts and their devices, in one SQLite file; see ADR 0032.
    ...storePaths(env),
    // See ADR 0031. Machines one person may have signed in at once, how long
    // one may sit unused before it stops counting, and how many sign-ups may
    // wait for an admin before sign-up closes until someone works the queue.
    accounts: {
      deviceCap: Number(env.ACCOUNT_DEVICE_CAP ?? 5),
      deviceIdleDays: Number(env.ACCOUNT_DEVICE_IDLE_DAYS ?? 60),
      maxPending: Number(env.ACCOUNT_MAX_PENDING ?? 20),
    },
    // Text chats (ADR 0036). The list is in the database above; messages are
    // in ScyllaDB, and without SCYLLA_CONTACT_POINTS chat is off.
    chat: {
      defaultName: env.DEFAULT_CHAT_NAME ?? 'Geral',
      // Photos and videos sent in chats, up to 10 MB each. Under server/data
      // so it shares the store's volume and deploy.sh's exclude.
      mediaDir: env.CHAT_MEDIA_DIR ?? 'server/data/chat-media',
      // All chats' photos and videos together; past it the oldest go first.
      mediaCapBytes: Number(env.CHAT_MEDIA_CAP_GB ?? 5) * 1024 ** 3,
      scylla: env.SCYLLA_CONTACT_POINTS
        ? {
            contactPoints: env.SCYLLA_CONTACT_POINTS.split(',')
              .map((p) => p.trim())
              .filter(Boolean),
            localDataCenter: env.SCYLLA_LOCAL_DC ?? 'datacenter1',
            keyspace: env.SCYLLA_KEYSPACE ?? 'zoia',
          }
        : null,
    },
    // Addons (ADR 0041): the host that runs their containers. Without it,
    // addons cannot be installed, and those installed are not run.
    addons: {
      host: env.ADDON_HOST_URL ? { url: env.ADDON_HOST_URL, secret: env.ADDON_HOST_SECRET } : null,
      // Where addon releases are read from; a test points it elsewhere.
      githubApi: env.ADDON_GITHUB_API ?? 'https://api.github.com',
    },
    // What addons are told the server is called.
    serverName: env.SERVER_NAME ?? null,
    // KLIPY's app key for GIF search (ADR 0051); unset turns GIFs off.
    gifs: { apiKey: env.KLIPY_API_KEY || undefined },
    // The time zone a birthday's day runs midnight to midnight in (ADR 0055).
    birthdayZone: env.BIRTHDAY_TZ ?? DEFAULT_BIRTHDAY_TZ,
    // Minutes someone may sit in a channel away from their computer, neither
    // sharing nor watching, before the server moves them to the away channel,
    // or disconnects them without one (ADR 0037, 0044). 0 turns it off.
    idleKickMinutes: Number(env.IDLE_KICK_MINUTES ?? 30),
    // The same in the away channel, where nobody talks or shares (ADR 0044).
    awayKickMinutes: Number(env.AWAY_KICK_MINUTES ?? 60),
    // Profile pictures, one file per device. Under server/data so it shares the
    // store's volume and deploy.sh's exclude.
    avatarDir: env.AVATAR_DIR ?? 'server/data/avatars',
    // This server's own emoji (ADR 0057), one file per picture, likewise.
    emojiDir: env.EMOJI_DIR ?? 'server/data/emoji',
    // Broadcast quality. Tunable without a code change because the right
    // values depend entirely on the uplink: the server sends one copy of the
    // stream per remote viewer, so upload = bitrate x viewers.

    quality: {
      maxBitrate: Number(env.MAX_BITRATE ?? 12_000_000),
      maxFramerate: Number(env.MAX_FRAMERATE ?? 60),
      width: Number(env.CAPTURE_WIDTH ?? 1920),
      height: Number(env.CAPTURE_HEIGHT ?? 1080),
      codec: env.VIDEO_CODEC ?? 'h264',
    },
    // Cookies must be Secure in production; local development over plain HTTP
    // would otherwise never receive one back.
    secureCookies: (env.SECURE_COOKIES ?? 'true') !== 'false',
  };
}
