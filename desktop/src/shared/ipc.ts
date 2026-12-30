/**
 * The channel names and payload shapes shared between preload and renderer.
 * Kept in one file so the two sides cannot silently drift apart.
 */

import type { ShareSound } from './share-sound';

export interface PairingStatus {
  paired: boolean;
  deviceName: string | null;
  /** Why this device is not signed in, or why the server could not be reached. */
  error: string | null;
  /**
   * The server this copy is pointed at, which the sign-in screen offers as
   * its address. Null until something supplies one: an earlier sign-in or
   * the build. Nothing secret is ever sent to the renderer.
   */
  serverUrl: string | null;
  /**
   * True when a stored credential is believed good but the server could not
   * be reached. Signing in again is not what fixes that; waiting is.
   */
  offline?: boolean;
  /** This device's id, which is also its identity in the room. */
  deviceId?: string | null;
  /** The version of this device's picture, or null without one. */
  avatar?: string | null;
  /** The account this machine is signed in to (ADR 0031); absent when signed out. */
  account?: AccountInfo;
}

export type AccountRole = 'user' | 'admin' | 'super_admin';
export type AccountState = 'pending' | 'active' | 'disabled';

/** Who a signed-in device is, as the server describes it. */
export interface AccountInfo {
  id: string;
  email: string;
  role: AccountRole;
  status: AccountState;
  /** Sign-ups waiting for an admin. Only sent to admins. */
  pendingApprovals?: number;
  /**
   * Your birthday as `MM-DD` (ADR 0055); null until given, when the app asks
   * for it at every sign-in. Absent from a server from before birthdays.
   */
  birthday?: string | null;
}

/** A birthday as it is entered: day and month, never a year (ADR 0055). */
export interface Birthday {
  day: number;
  month: number;
}

/** An account as an admin sees it. */
export interface AdminAccount {
  id: string;
  email: string;
  name: string;
  role: AccountRole;
  status: AccountState;
  createdAt: string;
  lastSeen: string | null;
  signupIp: string | null;
  devices: number;
  /** Their picture's version, and a machine of theirs to fetch it by. */
  avatar: string | null;
  avatarIdentity: string | null;
}

/** One of your own signed-in machines. */
export interface AccountDevice {
  id: string;
  name: string;
  createdAt: string;
  lastSeen: string | null;
  current: boolean;
}

export type AdminAction = 'approve' | 'reject' | 'disable' | 'enable' | 'reset' | 'role' | 'name';

/** What some admin actions need: `role` the new role, `name` the new display name. */
export interface AdminActionOptions {
  role?: 'admin' | 'user';
  name?: string;
}

/** A one-time code an admin hands on, to set a forgotten password. */
export interface IssuedCode {
  code: string;
  expiresAt: string;
}

/**
 * How an account request went. `error` is the server's code when it refused,
 * `unreachable` when there was no answer, or `invalid_server` for an address
 * that is not one; the renderer turns it into words.
 */
export type AuthOutcome = { ok: true; status: PairingStatus } | { ok: false; error: string };
/** A GIF from KLIPY, as the server trims it (ADR 0051). */
export interface GifResult {
  id: string;
  title: string;
  /** What is sent: a medium GIF. */
  url: string;
  /** What the picker shows: a small one. */
  preview: string;
  width: number;
  height: number;
}

/** One of this server's own emoji (ADR 0057), typed as :name:. */
export interface CustomEmoji {
  name: string;
  type: string;
  /** Changes with the picture; it is fetched once per version. */
  version: string;
  /** Who added it, who may remove it besides an admin; null once their account is gone. */
  createdBy: string | null;
  createdAt: string;
}

/** The most one custom emoji's picture may be; must match EMOJI_MAX_BYTES on the server. */
export const CUSTOM_EMOJI_MAX_BYTES = 256 * 1024;

export type ActionOutcome<T = undefined> = { ok: true; value: T } | { ok: false; error: string };

/** An addon's bot (ADR 0041), as an admin sees it to give it a picture. */
export interface BotInfo {
  id: string;
  name: string;
  addonId: string;
  /** Its addon's name. */
  addon: string;
  /** The version of its picture; null for none. */
  avatar: string | null;
}

/** A channel, who is in it, and who is live there. */
export interface RoomInfo {
  id: string;
  name: string;
  /** Where clients that name no channel land. Renamable, never removable. */
  isDefault: boolean;
  /**
   * The away channel (ADR 0044): nobody there talks or shares. Older servers
   * do not say.
   */
  away?: boolean;
  /**
   * `avatar` is the version of their picture, when they have one; `role` is
   * there for admins and the super admin, from the server's own records.
   */
  participants: Array<{
    identity: string;
    name: string;
    avatar?: string;
    role?: AccountRole;
    /** An addon's bot (ADR 0041). */
    bot?: boolean;
    /**
     * In voice (ADR 0039), and if so whether they can be heard: so people
     * outside the channel see it as those inside do. Older servers do not say.
     */
    voice?: boolean;
    muted?: boolean;
    deafened?: boolean;
  }>;
  broadcasters: Array<{
    identity: string;
    name: string;
    /** What they share, as their app labels it; older servers do not say. */
    source?: { name: string | null; kind: 'screen' | 'window' | 'camera' | null };
    /** The version of its latest picture (ADR 0056), when there is one. */
    preview?: string;
  }>;
}

/**
 * The channel list, the most channels the server holds, and who is asking as
 * the server sees them now — so a role given or taken away shows within one
 * poll rather than at the next account check.
 */
export interface RoomsList {
  rooms: RoomInfo[];
  max: number;
  /** The most channels an admin may allow; older servers do not say. */
  ceiling?: number;
  you?: { role: AccountRole; pendingApprovals?: number };
}

/** How a channel change went; `error` is the server's code when refused. */
export type ChannelOutcome = { ok: true } | { ok: false; error: string };

/** A text chat (ADR 0036). Not a room: everyone sees every chat. */
export interface ChatInfo {
  id: string;
  name: string;
  isDefault: boolean;
  /** Messages others wrote that you have not read, up to 100; null when unknown. */
  unread: number | null;
  /** How many of those @mention you; absent from a server before mentions were counted. */
  mentions?: number | null;
  /** Set for a direct chat (ADR 0047): who it is with. Its name is theirs. */
  peer?: { id: string; name: string; avatar: string | null };
}

/**
 * A direct chat (ADR 0047): yours and one other person's, seen by nobody
 * else. Its id starts with `dm-`.
 */
export interface DirectChatInfo {
  id: string;
  /** Who it is with. */
  peer: { id: string; name: string; avatar: string | null };
  unread: number | null;
  mentions?: number | null;
  /** When either of you last wrote in it; null when nobody has yet. */
  lastMessageAt: string | null;
}

/** The chats, how many there may be, and whether messages can be reached. */
export interface ChatList {
  chats: ChatInfo[];
  /** Your direct chats, newest conversation first; absent from older servers. */
  direct?: DirectChatInfo[];
  max: number;
  /** The most the super admin may allow. */
  ceiling: number;
  /** False while the server's message database is not reachable. */
  available: boolean;
}

export interface ChatMessage {
  /** A time-based uuid: orders the messages and is the paging cursor. */
  id: string;
  chatId: string;
  /** The author's account id. */
  authorId: string;
  /** Empty when a photo or video is the whole message. */
  body: string;
  sentAt: string;
  attachment?: ChatAttachment | null;
  /** What it answers; the server reads an edit since back into it (ADR 0043). */
  replyTo?: ChatReply | null;
  /** Who it @mentions, by the names written in it. */
  mentions?: ChatMention[];
  /** When its author last edited it (ADR 0043); null or absent if never. */
  editedAt?: string | null;
  /** Emoji people reacted with, in the order first used. */
  reactions?: ChatReaction[];
  /** The replies in its thread (ADR 0048), when it has any. */
  thread?: ThreadSummary;
}

/** How many replies a message's thread has, when the last came, and who wrote them. */
export interface ThreadSummary {
  count: number;
  lastReplyAt: string | null;
  /** Account ids, the latest to reply first, up to five. */
  participants: string[];
}

/** Whether a chat id is a direct chat's (ADR 0047). */
export const isDirectChatId = (id: string) => /^dm-[0-9a-f]{16}$/.test(id);

/** The chat id a thread's replies are kept under (ADR 0048): its chat and its message. */
export const threadIdOf = (chatId: string, rootId: string) => `${chatId}~${rootId}`;

/** A thread id's chat and message, or null for any other chat id. */
export function threadParts(id: string): { chatId: string; rootId: string } | null {
  const at = id.indexOf('~');
  return at === -1 ? null : { chatId: id.slice(0, at), rootId: id.slice(at + 1) };
}

/** One emoji on a message, and who reacted with it, in the order they did. */
export interface ChatReaction {
  emoji: string;
  accountIds: string[];
}

/** The message a reply answers, kept with the reply. */
export interface ChatReply {
  id: string;
  authorId: string;
  authorName?: string | null;
  /** Its opening words, up to 200 characters; empty for a bare photo or video. */
  body?: string;
  kind?: 'image' | 'video' | null;
  /** The message answered was deleted since: nothing of it is kept. */
  deleted?: boolean;
}

/** Someone @mentioned, by the name they had when it was written. */
export interface ChatMention {
  id: string;
  name: string;
}

/** Someone who can be @mentioned. */
export interface ChatPerson {
  id: string;
  name: string;
  avatar: string | null;
  /** Crowns admins in the People tab; absent from older servers. */
  role?: AccountRole;
  /** An addon's bot (ADR 0041). */
  bot?: boolean;
}

/** A ! command that may be typed in a chat, under this server's name for it. */
export interface ChatCommand {
  name: string;
  description: string;
  /** The addon that answers it. */
  addon: string;
  /** What goes after it, as the addon describes it: "<link or search>". */
  usage?: string;
}

// ---- addons (ADR 0041) ---------------------------------------------------

export interface AddonPermission {
  id: string;
  /** What it allows, as the super admin reads it before granting it. */
  description: string;
}

export type AddonSettingType =
  'string' | 'secret' | 'number' | 'boolean' | 'select' | 'chat' | 'channel';

/** One field of an addon's settings, as its manifest declares it. */
export interface AddonSetting {
  key: string;
  type: AddonSettingType;
  label: string;
  description?: string;
  required?: boolean;
  default?: string | number | boolean;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
}

/** A setting's value; a secret is only whether it is set. */
export type AddonSettingValue = string | number | boolean | { set: boolean };

export interface AddonCommandInfo {
  /** The name the addon gave it. */
  command: string;
  /** What it is typed as on this server. */
  name: string;
  description: string;
  usage?: string;
}

/** An installed addon, as the super admin manages it. */
export interface AddonInfo {
  id: string;
  key: string;
  repo: string;
  name: string;
  version: string;
  description: string | null;
  enabled: boolean;
  installedAt: string;
  updatedAt: string | null;
  permissions: AddonPermission[];
  commands: AddonCommandInfo[];
  settings: { schema: AddonSetting[]; values: Record<string, AddonSettingValue> };
  /** The chats it is bound to. */
  chats: string[];
  bots: { id: string; name: string }[];
  /** Its container, as the addon host sees it; null when addons are off. */
  state: { installed?: boolean; running?: boolean; status?: string } | null;
}

/** What installing a repository's latest release would mean. */
export interface AddonPreview {
  repo: string;
  release: { tag: string | null; url: string | null; publishedAt: string | null };
  addon: {
    key: string;
    name: string;
    version: string;
    description: string | null;
    image: string;
    permissions: AddonPermission[];
    commands: { name: string; description: string; usage?: string }[];
  };
}

/** An addon call's answer: a refusal may say more than its code. */
export type AddonOutcome<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      error: string;
      /** Permissions an update asks for that it does not have yet. */
      added?: AddonPermission[];
      /** What the addon host said went wrong. */
      message?: string | null;
      field?: string;
    };

/** What may go with a message beside its text. */
export interface ChatSendExtras {
  /** The id of the message it answers. */
  replyTo?: string;
  /** Account ids; the server keeps those whose @name is in the text. */
  mentions?: string[];
}

/** A photo or video sent in a chat, kept on the server's disk. */
export interface ChatAttachment {
  id: string;
  type: string;
  kind: 'image' | 'video';
  size: number;
  name: string | null;
}

/** The most a photo or video may be. Must match MEDIA_MAX_BYTES in server/src/chat-media.js. */
export const CHAT_MEDIA_MAX_BYTES = 10 * 1024 * 1024;

/** The scheme the window loads chat photos and videos from; see main/chat-media.ts. */
export const CHAT_MEDIA_SCHEME = 'zoia-media';

export const chatMediaUrl = (chatId: string, mediaId: string) =>
  `${CHAT_MEDIA_SCHEME}://file/${chatId}/${mediaId}`;

/** How an author is shown; null for an account that no longer exists. */
export type ChatAuthor = {
  name: string;
  avatar: string | null;
  /** An addon's bot (ADR 0041); absent for a person and from older servers. */
  bot?: boolean;
} | null;

/** A page of messages, newest first, with who wrote them and who read what. */
export interface ChatPage {
  messages: ChatMessage[];
  hasMore: boolean;
  /** Everyone the page mentions, as author or reader, by account id. */
  authors: Record<string, ChatAuthor>;
  /** Account id -> the last message id they have read. */
  readers: Record<string, string>;
  /** A thread's page comes with the message it answers (ADR 0048). */
  root?: ChatMessage;
}

/** How a scheduled event repeats (ADR 0050); null is once. */
export type Recurrence = 'daily' | 'weekly' | 'monthly';

/** An answer to a scheduled event (ADR 0050). */
export type RsvpAnswer = 'going' | 'maybe' | 'no';

/** Someone's birthday as the calendar shows it all year (ADR 0056). */
export interface PersonBirthday {
  accountId: string;
  name: string | null;
  /** `MM-DD`: a day and a month, never a year (ADR 0055). */
  birthday: string;
}

/** A scheduled event (ADR 0050). */
export interface ScheduledEvent {
  /**
   * `birthday` for the all-day event the server puts on the calendar on
   * someone's birthday (ADR 0055), which nobody changes or answers.
   */
  kind?: 'birthday' | null;
  /** Whose birthday it is, and their name now. */
  subjectId?: string | null;
  subjectName?: string | null;
  id: string;
  title: string;
  description: string | null;
  startsAt: string;
  /** How long it lasts; absent from a server before durations, which means two hours. */
  durationMinutes?: number;
  /** How it repeats: when one occurrence ends, it moves on to the next. */
  recurrence?: Recurrence | null;
  /** The channel it happens in, if it names one. */
  channelId: string | null;
  createdBy: string | null;
  creatorName: string | null;
  /** Account id -> answer. */
  rsvps: Record<string, RsvpAnswer>;
}

/** What may be set when scheduling an event or changing one. */
export interface ScheduledEventInput {
  title?: string;
  description?: string | null;
  startsAt?: string;
  durationMinutes?: number;
  recurrence?: Recurrence | null;
  channelId?: string | null;
}

/** What the server pushes while the app is listening. */
export type ChatEvent =
  | { type: 'message'; message: ChatMessage; author: ChatAuthor }
  | { type: 'read'; chatId: string; accountId: string; messageId: string; reader: ChatAuthor }
  | { type: 'chats' }
  /** A message deleted by its author or an admin. */
  | { type: 'deleted'; chatId: string; messageId: string }
  /** A message its author edited (ADR 0043): new body, mentions and editedAt. */
  | { type: 'edited'; chatId: string; message: ChatMessage }
  /** Someone's emoji added to a message, or taken off. */
  | {
      type: 'reaction';
      chatId: string;
      messageId: string;
      emoji: string;
      accountId: string;
      on: boolean;
      reactor: ChatAuthor;
    }
  /** Someone's status changed (ADR 0038). */
  | { type: 'presence'; accountId: string; status: ShownPresence }
  /** Who is in the People tab changed: someone approved, disabled, given a role or picture. */
  | { type: 'people' }
  /** Someone changed their display name. */
  | { type: 'renamed'; accountId: string; name: string }
  /** Someone is writing in a chat (ADR 0049); said every few seconds while they do. */
  | { type: 'typing'; chatId: string; accountId: string; name: string }
  /** A message's thread gained or lost a reply (ADR 0048); null when none is left. */
  | { type: 'thread'; chatId: string; rootId: string; thread: ThreadSummary | null }
  /** The scheduled events changed (ADR 0050). */
  | { type: 'schedule' }
  /** This server's own emoji changed (ADR 0057). */
  | { type: 'emoji' }
  /** An event you said you would come to has started. */
  | { type: 'event_starting'; event: ScheduledEvent }
  /** The stream itself: connected, or lost and retrying. */
  | { type: 'stream'; connected: boolean };

/**
 * The status a person chooses for themselves (ADR 0038). Must match
 * PRESENCES in server/src/accounts.js.
 */
export type Presence = 'online' | 'busy' | 'away' | 'invisible';
export const PRESENCES: readonly Presence[] = ['online', 'busy', 'away', 'invisible'];

/** How someone is shown to everyone else: invisible is offline. */
export type ShownPresence = 'online' | 'busy' | 'away' | 'offline';

/** Your chosen status, and everyone not offline, by account id. */
export interface PresenceState {
  status: Presence;
  people: Record<string, ShownPresence>;
}

/** How long the machine goes untouched before someone online shows as away. */
export const IDLE_AWAY_MS = 5 * 60_000;

export interface TokenResult {
  token: string;
  wsUrl: string;
  room: string;
  identity: string;
  name: string;
  quality?: {
    maxBitrate: number;
    maxFramerate: number;
    width: number;
    height: number;
    codec: string;
  };
}

export interface StageHolder {
  identity: string;
  name: string;
  publishing: boolean;
}

export interface StageState {
  broadcasters: StageHolder[];
  participants: Array<{
    identity: string;
    name: string;
    canPublish: boolean;
    publishing: boolean;
    joinedAt: number;
    /** In voice (ADR 0039); absent from servers before it. */
    voice?: boolean;
  }>;
}

export interface ClaimResult {
  ok: boolean;
  broadcaster?: StageHolder;
}

/**
 * What the broadcaster can pick from. Bitrates are chosen for screen content
 * (large flat areas, sharp text) rather than camera video, which is why they
 * run higher than typical camera ladders at the same resolution.
 */
export interface QualityPreset {
  id: string;
  label: string;
  width: number;
  height: number;
  maxFramerate: number;
  maxBitrate: number;
}

// Ordered best first, and 60fps before 30 at the same resolution, so the
// list reads downwards from "as good as it gets" rather than upwards from the
// fallback.
export const QUALITY_PRESETS: QualityPreset[] = [
  {
    id: '4k60',
    label: '4K · 60fps',
    width: 3840,
    height: 2160,
    maxFramerate: 60,
    maxBitrate: 40_000_000,
  },
  {
    id: '4k30',
    label: '4K · 30fps',
    width: 3840,
    height: 2160,
    maxFramerate: 30,
    maxBitrate: 30_000_000,
  },
  {
    id: '1440p60',
    label: '1440p · 60fps',
    width: 2560,
    height: 1440,
    maxFramerate: 60,
    maxBitrate: 20_000_000,
  },
  {
    id: '1440p30',
    label: '1440p · 30fps',
    width: 2560,
    height: 1440,
    maxFramerate: 30,
    maxBitrate: 14_000_000,
  },
  {
    id: '1080p60',
    label: '1080p · 60fps',
    width: 1920,
    height: 1080,
    maxFramerate: 60,
    maxBitrate: 12_000_000,
  },
  {
    id: '1080p30',
    label: '1080p · 30fps',
    width: 1920,
    height: 1080,
    maxFramerate: 30,
    maxBitrate: 8_000_000,
  },
  {
    id: '720p60',
    label: '720p · 60fps',
    width: 1280,
    height: 720,
    maxFramerate: 60,
    maxBitrate: 5_000_000,
  },
  {
    id: '720p30',
    label: '720p · 30fps',
    width: 1280,
    height: 720,
    maxFramerate: 30,
    maxBitrate: 3_000_000,
  },
];

export const DEFAULT_PRESET_ID = '1080p60';

/**
 * Which of the two screens one person may share at once a capture belongs to
 * (ADR 0058). Must stay the indices the native addon's captures have.
 */
export const MAIN_SHARE = 0;
export const SECOND_SHARE = 1;
export type ShareSlot = typeof MAIN_SHARE | typeof SECOND_SHARE;

/**
 * Where a hardware-encoded broadcast is published, and permission to do it.
 * Only ever held in the main process: the token is a credential to publish
 * into the room, and the renderer has no use for one.
 */
export interface WhipEndpoint {
  /** The SFU's own WHIP endpoint, derived server-side from LIVEKIT_WS_URL. */
  url: string;
  /** A short-lived LiveKit token allowing publish-only access. */
  token: string;
}

export interface EncoderStatus {
  running: boolean;
  fps: number;
  encoder: string;
  /** The real capture size: GPU mode encodes the desktop at its native size. */
  width: number;
  height: number;
  error: string | null;
}

export interface GpuStatus {
  /** False only when no hardware adapter was found at all. */
  hardwareEncoder: boolean;
  windowCapture: boolean;
  /** Why the hardware path is unavailable, if it is. */
  encoderReason: string | null;
  /** Human-readable active adapter, shown in the encoder tooltip. */
  adapter: string;
  /** nvidia / amd / intel — which encoder family this machine will use. */
  gpuVendor: string;
  /** nvenc, amf, qsv, or none. Shown rather than assuming every GPU is NVIDIA. */
  gpuEncoder: 'nvenc' | 'amf' | 'qsv' | 'none';
}

/**
 * Running totals from the native capture (NVENC or AMF), for the broadcast's
 * periodic log line. The counts only grow, so two readings give a rate; the
 * two maxima are since the reading before.
 */
export interface NativeVideoStats {
  /** Frames Windows delivered, before pacing. */
  framesOffered: number;
  /** Frames kept and encoded. */
  framesArrived: number;
  /** Total time spent encoding, in milliseconds. */
  encodeMs: number;
  /** The slowest single encode: how long the GPU kept the capture waiting. */
  maxEncodeMs: number;
  /** The longest wait between two encoded frames: a hitch at the source. */
  maxGapMs: number;
}

/** What the Language setting shows: the choice, and what it resolves to. */
export interface LanguageState {
  preference: 'system' | 'en' | 'es' | 'pt';
  /** The language in use now. */
  language: 'en' | 'es' | 'pt';
  /** What 'system' would resolve to, for the setting's label. */
  system: 'en' | 'es' | 'pt';
}

/** Updates come from the latest GitHub release of `repository`. */
export interface UpdaterConfig {
  repository: string;
  checkOnStartup?: boolean;
  autoInstall?: boolean;
}

export type UpdaterCheckResult =
  | { status: 'up-to-date' }
  | { status: 'available'; version: string; notes: string | null }
  | { status: 'full-required'; version: string; installerUrl: string; notes: string | null }
  | { status: 'disabled' }
  | { status: 'error'; message: string };

/** A published release: the notes shown after an update and from About. */
export interface ReleaseInfo {
  version: string;
  title: string;
  /** ISO 8601, or null for a release GitHub has not dated. */
  publishedAt: string | null;
  /** The release notes, as GitHub-flavoured Markdown. */
  notes: string;
  url: string;
}

export interface SourceInfo {
  id: string;
  name: string;
  kind: 'screen' | 'window';
  thumbnailDataUrl: string;
  processId: number | null;
  /** Full executable path of the window's owning process, when available. */
  processPath: string | null;
  /** Win32 window handle; the GPU path uses it to locate the window on screen. */
  hwnd: number | null;
  /** For a screen: Electron's display id, which the GPU path turns into a monitor. */
  displayId?: string | null;
  /** For a screen: the sound chosen to go with it (ADR 0060). A window sends its own. */
  sound?: ShareSound;
}

export const IPC = {
  pairingStatus: 'zoia:pairing:status',
  accountSignIn: 'zoia:account:sign-in',
  accountSignUp: 'zoia:account:sign-up',
  accountRedeem: 'zoia:account:redeem',
  accountRefresh: 'zoia:account:refresh',
  accountSignOut: 'zoia:account:sign-out',
  accountPassword: 'zoia:account:password',
  accountDevices: 'zoia:account:devices',
  accountRemoveDevice: 'zoia:account:devices:remove',
  adminAccounts: 'zoia:admin:accounts',
  adminAction: 'zoia:admin:action',
  adminMoveDevice: 'zoia:admin:moveDevice',
  adminKickDevice: 'zoia:admin:kickDevice',
  getToken: 'zoia:token:get',
  roomsList: 'zoia:rooms:list',
  roomsPreview: 'zoia:rooms:preview',
  stagePreview: 'zoia:stage:preview',
  roomsCreate: 'zoia:rooms:create',
  roomsRename: 'zoia:rooms:rename',
  roomsSetAway: 'zoia:rooms:set-away',
  roomsRemove: 'zoia:rooms:remove',
  roomsSetLimit: 'zoia:rooms:limit',
  chatList: 'zoia:chat:list',
  chatCreate: 'zoia:chat:create',
  chatRename: 'zoia:chat:rename',
  chatRemove: 'zoia:chat:remove',
  chatSetLimit: 'zoia:chat:limit',
  chatMessages: 'zoia:chat:messages',
  chatSend: 'zoia:chat:send',
  chatRead: 'zoia:chat:read',
  chatSendMedia: 'zoia:chat:media',
  chatListen: 'zoia:chat:listen',
  chatEvent: 'zoia:chat:event',
  chatAvatar: 'zoia:chat:avatar',
  chatPeople: 'zoia:chat:people',
  chatDeleteMessage: 'zoia:chat:deleteMessage',
  chatEditMessage: 'zoia:chat:editMessage',
  chatReact: 'zoia:chat:react',
  chatSaveMedia: 'zoia:chat:saveMedia',
  chatCopyMedia: 'zoia:chat:copyMedia',
  chatGifs: 'zoia:chat:gifs',
  chatCommands: 'zoia:chat:commands',
  chatDirect: 'zoia:chat:direct',
  chatTyping: 'zoia:chat:typing',
  emojiList: 'zoia:emoji:list',
  emojiAdd: 'zoia:emoji:add',
  emojiRemove: 'zoia:emoji:remove',
  emojiImage: 'zoia:emoji:image',
  schedule: 'zoia:schedule',
  notifyShow: 'zoia:notify:show',
  notifyClick: 'zoia:notify:click',
  addons: 'zoia:addons',
  presenceGet: 'zoia:presence:get',
  presenceSet: 'zoia:presence:set',
  stageGet: 'zoia:stage:get',
  stageClaim: 'zoia:stage:claim',
  stageRelease: 'zoia:stage:release',
  voiceJoin: 'zoia:voice:join',
  voiceLeave: 'zoia:voice:leave',
  shortcutsGet: 'zoia:shortcuts:get',
  shortcutsRecord: 'zoia:shortcuts:record',
  shortcutsCancel: 'zoia:shortcuts:cancel',
  shortcutsClear: 'zoia:shortcuts:clear',
  shortcutsFire: 'zoia:shortcuts:fire',
  soundboardSearch: 'zoia:soundboard:search',
  soundboardSound: 'zoia:soundboard:sound',
  sourcesList: 'zoia:sources:list',
  sourcesInstant: 'zoia:sources:instant',
  sourcesSelect: 'zoia:sources:select',
  sourcesTitle: 'zoia:sources:title',
  sourcesLeague: 'zoia:sources:league',
  sourcesWindows: 'zoia:sources:windows',
  sourcesSoundApps: 'zoia:sources:sound-apps',
  browserVideoStatus: 'zoia:browser-video:status',
  browserVideoFix: 'zoia:browser-video:fix',
  languageGet: 'zoia:language:get',
  languageSet: 'zoia:language:set',
  audioStart: 'zoia:audio:start',
  audioStop: 'zoia:audio:stop',
  audioChunk: 'zoia:audio:chunk',
  gpuStatus: 'zoia:gpu:status',
  report: 'zoia:report',
  encoderStart: 'zoia:encoder:start',
  encoderStop: 'zoia:encoder:stop',
  encoderStatus: 'zoia:encoder:status',
  nativeVideoStart: 'zoia:native-video:start',
  nativeVideoStop: 'zoia:native-video:stop',
  nativeVideoKeyframe: 'zoia:native-video:keyframe',
  nativeVideoBitrate: 'zoia:native-video:bitrate',
  nativeVideoStats: 'zoia:native-video:stats',
  nativeVideoPort: 'zoia:native-video:port',
  nativeVideoError: 'zoia:native-video:error',
  renameDevice: 'zoia:device:rename',
  accountBirthday: 'zoia:account:birthday',
  setAvatar: 'zoia:device:avatar:set',
  removeAvatar: 'zoia:device:avatar:remove',
  avatarGet: 'zoia:avatar:get',
  adminBots: 'zoia:admin:bots',
  adminSetBotAvatar: 'zoia:admin:bot-avatar:set',
  adminRemoveBotAvatar: 'zoia:admin:bot-avatar:remove',
  updaterConfigGet: 'zoia:updater:config:get',
  updaterConfigSave: 'zoia:updater:config:save',
  updaterConfigReset: 'zoia:updater:config:reset',
  updaterCheck: 'zoia:updater:check',
  updaterInstall: 'zoia:updater:install',
  updaterOpenInstaller: 'zoia:updater:installer:open',
  updaterReleaseNotes: 'zoia:updater:release-notes',
  appVersion: 'zoia:app:version',
  appElevated: 'zoia:app:elevated',
  appRestartUnelevated: 'zoia:app:restart-unelevated',
  appEmojiPanel: 'zoia:app:emojiPanel',
  trayCloseGet: 'zoia:tray:close:get',
  trayCloseSet: 'zoia:tray:close:set',
  devToolsGet: 'zoia:devtools:get',
  devToolsSet: 'zoia:devtools:set',
  devToolsOpen: 'zoia:devtools:open',
} as const;
