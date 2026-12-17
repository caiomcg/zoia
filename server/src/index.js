#!/usr/bin/env node
/** Entry point: wires config, the database and the token issuer into the HTTP app. */

import { RoomServiceClient } from 'livekit-server-sdk';

import { loadConfig } from './config.js';
import { createTokenIssuer } from './token.js';
import { createStage } from './stage.js';
import { createWhipPublisher } from './whip.js';
import { createReportStore } from './reports.js';
import { CHANNEL_CEILING, createChannelStore } from './channels.js';
import { createAvatarStore } from './avatars.js';
import { createCustomEmojiStore } from './custom-emoji.js';
import { openStores } from './stores.js';
import { createLimitSetting } from './settings.js';
import { connectInBackground } from './scylla.js';
import { createMessageStore } from './messages.js';
import { createMediaStore } from './chat-media.js';
import { createApp } from './app.js';
import { createChatHub } from './chat-routes.js';
import { startScheduleSweep } from './schedule-routes.js';
import { createIdleSweeper } from './idle.js';

try {
  process.loadEnvFile('.env');
} catch {
  // Container deployments inject the environment directly.
}

const config = loadConfig();

const {
  db,
  devices: deviceStore,
  accounts: accountStore,
  chats: chatStore,
  addons: addonStore,
  directChats: directChatStore,
  events: eventStore,
} = openStores({
  databaseFile: config.databaseFile,
  maxPending: config.accounts.maxPending,
  defaultChatName: config.chat.defaultName,
});
const avatarStore = createAvatarStore({ dir: config.avatarDir });
const tokenIssuer = createTokenIssuer({
  apiKey: config.livekit.apiKey,
  apiSecret: config.livekit.apiSecret,
  apiUrl: config.livekit.apiUrl,
  wsUrl: config.livekit.wsUrl,
  roomName: config.roomName,
});

const rooms = new RoomServiceClient(
  config.livekit.apiUrl,
  config.livekit.apiKey,
  config.livekit.apiSecret,
);
// One LiveKit room per channel, each with its own stage and WHIP publisher.
// The WHIP endpoint is derived from LIVEKIT_WS_URL: the SFU's own, on the host
// clients already connect to, so there is no separate address to configure.
const channels = createChannelStore({
  file: config.channels.file,
  defaultId: config.roomName,
  defaultName: config.channels.defaultName,
  max: config.channels.max,
  // Admins raise or lower it while the app runs; MAX_CHANNELS is where it starts.
  limit: createLimitSetting({
    db,
    key: 'channels.max',
    fallback: config.channels.max,
    max: CHANNEL_CEILING,
  }),
  makeRuntime: (id) => {
    const stage = createStage({ rooms, roomName: id });
    const whip = createWhipPublisher({
      apiKey: config.livekit.apiKey,
      apiSecret: config.livekit.apiSecret,
      wsUrl: config.livekit.wsUrl,
      roomName: id,
      rooms,
      stage,
    });
    return { stage, whip };
  },
});

const reports = createReportStore();

// Chat messages live in ScyllaDB (ADR 0036), which may take a minute to start.
// The app does not wait for it: until it answers, chat says it is unavailable
// and everything else works.
let messageStore = null;
const chatHub = createChatHub();
if (config.chat.scylla) {
  connectInBackground({
    ...config.chat.scylla,
    onConnected: (client) => {
      messageStore = createMessageStore({ client, keyspace: config.chat.scylla.keyspace });
      // Apps that reconnected while ScyllaDB was still starting were told chat
      // is unavailable, and nothing else would tell them it came back: a
      // change to the list has every app read it again, available this time.
      chatHub.publish('chats', {});
    },
  });
}

const app = createApp({
  chatHub,
  config,
  tokenIssuer,
  channels,
  reports,
  deviceStore,
  avatarStore,
  accountStore,
  chatStore,
  directChatStore,
  eventStore,
  addonStore,
  messageStore: () => messageStore,
  customEmojiStore: createCustomEmojiStore({ db, dir: config.emojiDir }),
  chatMediaStore: createMediaStore({
    dir: config.chat.mediaDir,
    capBytes: config.chat.mediaCapBytes,
  }),
});

// Scheduled events are announced as they start (ADR 0050).
if (app.locals.scheduleSweep) startScheduleSweep(app.locals.scheduleSweep);

// Nobody sits in a channel for long away from their computer, neither sharing
// nor watching: they go to the away channel, or out (ADR 0037, 0044).
if (config.idleKickMinutes > 0 || config.awayKickMinutes > 0) {
  const { presence } = app.locals;
  createIdleSweeper({
    channels,
    idleMs: config.idleKickMinutes * 60_000,
    awayIdleMs: config.awayKickMinutes * 60_000,
    inUse: (identity) => presence.inUse(identity),
  }).start();
}

app.listen(config.port, () => {
  console.log(`[zoia] listening on :${config.port}`);
  console.log(`[zoia] public host  ${config.publicHost}`);
  console.log(`[zoia] livekit ws   ${config.livekit.wsUrl}`);
  console.log(`[zoia] channels     default ${config.roomName}, up to ${channels.max}`);
  console.log(
    `[zoia] idle kick    ${config.idleKickMinutes > 0 ? `${config.idleKickMinutes} min` : 'off'}`,
  );
  console.log(
    `[zoia] away kick    ${config.awayKickMinutes > 0 ? `${config.awayKickMinutes} min` : 'off'}`,
  );
  const scylla = config.chat.scylla;
  console.log(
    `[zoia] chat         ${scylla ? `scylla at ${scylla.contactPoints.join(', ')}` : 'off (SCYLLA_CONTACT_POINTS not set)'}`,
  );
  if (config.trustProxy === 0) {
    console.warn('[zoia] TRUST_PROXY is 0 — behind a reverse proxy this breaks rate limiting');
  }
});
