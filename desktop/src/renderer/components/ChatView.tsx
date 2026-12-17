import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import {
  CHAT_MEDIA_MAX_BYTES,
  chatMediaUrl,
  type ChatAttachment,
  type ChatAuthor,
  type ChatMention,
  type ChatMessage,
  type ChatPerson,
  type ChatReaction,
  type ChatReply,
  type ChatCommand,
  type GifResult,
} from '../../shared/ipc';
import type { ChatController } from '../chat/useChat';
import { notifyTyping, typingSent, useTypers } from '../chat/typing';
import { useAccountAvatar } from '../chat/avatars';
import { continues, lastOwnMessage, newMessagesIndex, sameDay, seenBy } from '../chat/model';
import {
  applyMention,
  matchPeople,
  mentionQuery,
  mentionedIn,
  type MentionQuery,
} from '../chat/mentions';
import { applyCommand, commandQuery, matchCommands } from '../chat/commands';
import { composerHighlights, splitHighlights } from '../chat/highlight';
import { QUICK_REACTIONS, insertText, pushRecent } from '../chat/emoji';
import { EmojiText } from '../chat/useCustomEmoji';
import Avatar from './Avatar';
import EmojiPicker from './EmojiPicker';
import GifPicker from './GifPicker';
import { isGifMessage } from '../chat/gif';
import MediaViewer from './MediaViewer';
import MessageText, { ExcerptText } from './MessageText';
import { shortcutAction } from '../chat/format';
import FormatBar, { formatBox } from './FormatBar';
import { IconTrash } from './Sidebar';
import { useConfirm } from './ConfirmDialog';
import { useFloatingMenu } from './useFloatingMenu';
import { useLanguage, useT } from '../i18n';

/** Must match MESSAGE_MAX in server/src/messages.js. */
const MESSAGE_MAX = 4000;

/** The emoji you put in messages or reacted with last; a convenience, kept per machine. */
const RECENT_EMOJI_KEY = 'zoia.chat.recentEmoji';

function readRecentEmoji(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(RECENT_EMOJI_KEY) ?? '[]');
    return Array.isArray(stored) ? stored.filter((e): e is string => typeof e === 'string') : [];
  } catch {
    return [];
  }
}

/** Whether the formatting bar is open over the message box; kept per machine. */
const FORMAT_BAR_KEY = 'zoia.chat.formatBar';

function readFormatBar(): boolean {
  try {
    return localStorage.getItem(FORMAT_BAR_KEY) === '1';
  } catch {
    return false;
  }
}

/** Within this many pixels of the bottom counts as reading the latest. */
const STICK_PX = 80;

/** Scrolled back more than this many screens, a button offers the way back down. */
const JUMP_SCREENS = 1.5;

/** How long a failed reaction says so. */
const REACT_ERROR_MS = 4_000;

/** What the server accepts; it checks the bytes again whatever this says. */
const ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,video/mp4,video/webm';

/** Why a file cannot be sent, judged before it is uploaded; null when it can. */
function fileProblem(file: File): 'tooLarge' | 'unsupported' | null {
  if (!ACCEPT.split(',').includes(file.type)) return 'unsupported';
  if (file.size > CHAT_MEDIA_MAX_BYTES) return 'tooLarge';
  return null;
}

/**
 * What ChatView needs of a chat: the open chat's useChat, or an open thread's
 * useThread (ADR 0048), which answers the same calls for the thread's replies.
 */
export type ChatViewController = Pick<
  ChatController,
  | 'available'
  | 'openChat'
  | 'openId'
  | 'thread'
  | 'authors'
  | 'readers'
  | 'people'
  | 'readWhenOpened'
  | 'send'
  | 'deleteMessage'
  | 'editMessage'
  | 'react'
  | 'loadOlder'
> & {
  /** Who can be @mentioned here, when not everyone: a direct chat's two. */
  mentionable?: ChatPerson[];
};

/**
 * The open chat (ADR 0036): its messages, newest at the bottom, and a box to
 * write in. Enter sends and Shift+Enter starts a new line. A photo or video
 * goes in by the clip button, by pasting or by dropping it on the chat, and is
 * sent with whatever is typed as its caption. A message is answered from
 * its Reply button, and typing @ offers people to mention, by name. The smiley beside it
 * reacts with an emoji, and a reaction under a message is added to or taken back by
 * clicking it. Scrolling to the top loads
 * older messages; a new one scrolls into view only when you were already at
 * the bottom, so reading back is not interrupted.
 */
export default function ChatView({
  chat,
  me,
  canModerate = false,
  visible = true,
  variant = 'main',
  header,
  placeholder,
  aside,
  onOpenThread,
  openThreadRootId = null,
}: {
  chat: ChatViewController;
  me: string | null;
  /** An admin, who may delete anyone's messages; the server checks it again. */
  canModerate?: boolean;
  visible?: boolean;
  /** A thread's replies, in the panel beside its chat (ADR 0048), or the chat itself. */
  variant?: 'main' | 'thread';
  /** In place of the chat's name at the top. */
  header?: ReactNode;
  /** In place of "Message #chat" in the box. */
  placeholder?: string;
  /** Beside the messages, such as an open thread. */
  aside?: ReactNode;
  /** Opens a message's thread; absent where threads are not offered. */
  onOpenThread?: (message: ChatMessage) => void;
  /** The message whose thread is open, marked in the list. */
  openThreadRootId?: string | null;
}) {
  const t = useT();
  const { language } = useLanguage();
  const [drafts, setDrafts] = useState<Record<string, { text: string; picked: ChatMention[] }>>({});
  const draftId = chat.openId ?? '';
  const draft = drafts[draftId]?.text ?? '';
  const picked = drafts[draftId]?.picked ?? [];
  function setDraft(text: string) {
    setDrafts((all) => ({ ...all, [draftId]: { text, picked: all[draftId]?.picked ?? [] } }));
  }
  function setPicked(next: ChatMention[] | ((list: ChatMention[]) => ChatMention[])) {
    setDrafts((all) => ({
      ...all,
      [draftId]: {
        text: all[draftId]?.text ?? '',
        picked: typeof next === 'function' ? next(all[draftId]?.picked ?? []) : next,
      },
    }));
  }
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  // The photo or video open on the whole window.
  const [viewing, setViewing] = useState<ChatAttachment | null>(null);
  // Scrolled far back: the way down to the newest is offered.
  const [far, setFar] = useState(false);
  // What the message being written answers, and who was picked to mention.
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  // The message of yours being edited in place (ADR 0043), if any.
  const [editingId, setEditingId] = useState<string | null>(null);
  const { confirm, dialog } = useConfirm();
  // The @query at the caret, and which suggestion is highlighted.
  const [mention, setMention] = useState<{ query: MentionQuery; index: number } | null>(null);
  // The ! commands this chat offers (ADR 0041), and the one highlighted while
  // the first word of a message is being typed after a !.
  const [commands, setCommands] = useState<ChatCommand[]>([]);
  const [command, setCommand] = useState<{ query: string; index: number } | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  // Paints the accents behind the message box, scrolled along with it.
  const backdropRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // The emoji beside the message box, and the button that opens them.
  const [picking, setPicking] = useState(false);
  const [gifPicking, setGifPicking] = useState(false);
  const gifButtonRef = useRef<HTMLButtonElement>(null);
  const gifsOn = useGifsOn();
  const [recentEmoji, setRecentEmoji] = useState(readRecentEmoji);
  // The formatting bar over the message box, as Teams has, opened by its button.
  const [formatting, setFormatting] = useState(readFormatBar);
  function toggleFormatting() {
    const open = !formatting;
    setFormatting(open);
    try {
      localStorage.setItem(FORMAT_BAR_KEY, open ? '1' : '0');
    } catch {
      // Remembering is a convenience; the bar opens all the same.
    }
  }
  const emojiButtonRef = useRef<HTMLButtonElement>(null);
  const stickRef = useRef(true);
  // Clears a failed reaction's message; set while one is showing.
  const reactErrorRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(reactErrorRef.current), []);
  // The scroll height before older messages were added above, to keep your place.
  const anchorRef = useRef<number | null>(null);

  const thread = chat.thread;
  const messages = thread?.messages ?? [];
  // Who else is writing here now (ADR 0049).
  const typers = useTypers(chat.available ? chat.openId : null, me);
  const lastId = messages.at(-1)?.id;
  const firstId = messages[0]?.id;

  // A different chat starts at its bottom, whatever the last one was scrolled to.
  const shownChatRef = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (shownChatRef.current !== thread?.chatId) {
      shownChatRef.current = thread?.chatId;
      stickRef.current = true;
      anchorRef.current = null;
    }
    if (anchorRef.current !== null) {
      el.scrollTop = el.scrollHeight - anchorRef.current;
      anchorRef.current = null;
    } else if (stickRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [lastId, firstId, thread?.chatId, visible]);

  // Opening a chat lands on its newest message, and stays there while what is
  // above it settles: pictures, GIFs, link cards and fonts grow the list after
  // the first paint, which otherwise left a chat opened in its middle.
  const loaded = Boolean(thread && !thread.loading);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const keep = () => {
      if (anchorRef.current === null && stickRef.current) el.scrollTop = el.scrollHeight;
    };
    const observer = new ResizeObserver(keep);
    observer.observe(el);
    const list = el.querySelector('.chat-messages');
    if (list) observer.observe(list);
    return () => observer.disconnect();
  }, [thread?.chatId, loaded]);

  // Each chat keeps its draft; files, replies and edits belong to the active view.
  useLayoutEffect(() => {
    stickRef.current = true;
    setFar(false);
    setError(null);
    setFile(null);
    setReplyingTo(null);
    setEditingId(null);
    setMention(null);
  }, [chat.openId]);

  // The chosen file, shown before it is sent.
  useEffect(() => {
    if (!file) {
      setPreview(null);
      return undefined;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  /** A picture that loaded late grew the list: keep the newest in view. */
  function onMediaLoad() {
    const el = scrollRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }

  function onScroll() {
    const el = scrollRef.current;
    if (!el) return;
    const below = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickRef.current = below < STICK_PX;
    setFar(below > el.clientHeight * JUMP_SCREENS);
    if (el.scrollTop < 40 && thread?.hasMore && !thread.loadingOlder) {
      anchorRef.current = el.scrollHeight;
      void chat.loadOlder();
    }
  }

  /** Back down to the newest message, where new ones keep it in view again. */
  function jumpToLatest() {
    const el = scrollRef.current;
    if (!el) return;
    stickRef.current = true;
    setFar(false);
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }

  function choose(next: File | undefined | null) {
    if (!next) return;
    const problem = fileProblem(next);
    if (problem) {
      setError(t(problem === 'tooLarge' ? 'chat.error.tooLarge' : 'chat.error.unsupported'));
      return;
    }
    setError(null);
    setFile(next);
  }

  /** Sends a GIF as its own message, keeping whatever is typed (ADR 0051). */
  async function sendGif(gif: GifResult) {
    if (sending) return;
    setGifPicking(false);
    setSending(true);
    setError(null);
    const refused = await chat.send(gif.url, undefined, {
      ...(replyingTo ? { replyTo: replyingTo.id } : {}),
      mentions: [],
    });
    setSending(false);
    if (refused) {
      setError(errorText(refused));
      return;
    }
    stickRef.current = true;
    setReplyingTo(null);
  }

  async function submit() {
    const body = draft.trim();
    if ((!body && !file) || sending) return;
    setSending(true);
    setError(null);
    const refused = await chat.send(body, file ?? undefined, {
      ...(replyingTo ? { replyTo: replyingTo.id } : {}),
      mentions: mentionedIn(body, picked).map((p) => p.id),
    });
    setSending(false);
    if (refused) {
      setError(errorText(refused));
      return;
    }
    if (chat.openId) typingSent(chat.openId);
    stickRef.current = true;
    setDraft('');
    setFile(null);
    setReplyingTo(null);
    setPicked([]);
    setMention(null);
    setPicking(false);
  }

  /** Puts an emoji first among the recent ones, here and for next time. */
  function rememberEmoji(emoji: string) {
    const recent = pushRecent(recentEmoji, emoji);
    setRecentEmoji(recent);
    try {
      localStorage.setItem(RECENT_EMOJI_KEY, JSON.stringify(recent));
    } catch {
      // Remembering is a convenience; the emoji was used all the same.
    }
  }

  /** Puts an emoji where the caret is, replacing any selection, and remembers it. */
  function addEmoji(emoji: string) {
    const box = textRef.current;
    const start = box?.selectionStart ?? draft.length;
    // A :name: right after a word would read as part of it, and stay text.
    const spaced = emoji.startsWith(':') && /[\p{L}\p{N}:]/u.test(draft[start - 1] ?? '');
    const next = insertText(
      draft,
      spaced ? ` ${emoji}` : emoji,
      start,
      box?.selectionEnd ?? draft.length,
      MESSAGE_MAX,
    );
    if (!next) return;
    setDraft(next.text);
    rememberEmoji(emoji);
    requestAnimationFrame(() => {
      box?.focus();
      box?.setSelectionRange(next.caret, next.caret);
    });
  }

  // Who the @query at the caret may mean; none shown, none to pick.
  const suggestions = mention
    ? matchPeople(chat.mentionable ?? chat.people, mention.query.query)
    : [];
  const commandSuggestions = command ? matchCommands(commands, command.query) : [];
  // The mentions and command being written, accented as they will be once
  // sent. Only people picked from the suggestions go out as mentions, so only
  // they are accented; a name typed out by hand stays plain, as it will stay.
  const accents = composerHighlights(draft, picked, commands);

  // A new backdrop, or new text in it, starts where the box is scrolled to.
  useLayoutEffect(() => {
    if (backdropRef.current && textRef.current) {
      backdropRef.current.scrollTop = textRef.current.scrollTop;
    }
  });
  // Who among the authors is an addon's bot, to say so beside their name.
  const bots = new Set(chat.people.filter((p) => p.bot).map((p) => p.id));

  // Each chat has its own commands, from the addons bound to it.
  const chatId = thread?.chatId;
  useEffect(() => {
    setCommands([]);
    setCommand(null);
    if (!chatId) return;
    let live = true;
    void window.zoia.chat.commands(chatId).then((outcome) => {
      if (live && outcome.ok) setCommands(outcome.value);
    });
    return () => {
      live = false;
    };
  }, [chatId]);

  /** Looks for an @query or a !command at the caret, after typing or moving it. */
  function findMention(text: string, caret: number) {
    const typed = commands.length > 0 ? commandQuery(text, caret) : null;
    setCommand((current) =>
      typed ? { query: typed.query, index: current ? current.index : 0 } : null,
    );
    const query = typed ? null : mentionQuery(text, caret);
    setMention((current) =>
      query ? { query, index: current?.query.start === query.start ? current.index : 0 } : null,
    );
  }

  /** Puts the chosen command in place of the message's first word. */
  function pickCommand(chosen: ChatCommand) {
    const next = applyCommand(draft, chosen.name);
    setDraft(next.text);
    setCommand(null);
    requestAnimationFrame(() => {
      textRef.current?.focus();
      textRef.current?.setSelectionRange(next.caret, next.caret);
    });
  }

  /** Puts the chosen person's name in place of the @query. */
  function pick(person: ChatPerson) {
    if (!mention) return;
    const next = applyMention(draft, mention.query, person.name);
    setDraft(next.text);
    setPicked((list) => [...list, { id: person.id, name: person.name }]);
    setMention(null);
    requestAnimationFrame(() => {
      textRef.current?.focus();
      textRef.current?.setSelectionRange(next.caret, next.caret);
    });
  }

  /** Deletes a message, yours or, as an admin, anyone's, after asking. */
  async function remove(message: ChatMessage) {
    const mine = message.authorId === me;
    const name = chat.authors[message.authorId]?.name ?? t('chat.someone');
    const question = mine ? t('chat.deleteMine') : t('chat.deleteTheirs', { name });
    if (!(await confirm(question, t('chat.deleteMessage')))) return;
    const refused = await chat.deleteMessage(message.id);
    if (refused) setError(t('chat.error.deleteFailed'));
    else if (replyingTo?.id === message.id) setReplyingTo(null);
  }

  /** Opens a message of yours for editing in place. */
  function startEdit(message: ChatMessage) {
    setError(null);
    setEditingId(message.id);
  }

  /** Back to the message box, as after sending. */
  function stopEdit() {
    setEditingId(null);
    textRef.current?.focus();
  }

  /**
   * Saves an edit (ADR 0043). The mentions still written in the text are
   * kept; the server checks them again. Emptying a message that is only
   * text offers to delete it instead. A refusal keeps the editor open.
   */
  async function saveEdit(message: ChatMessage, text: string) {
    const body = text.trim();
    if (body === message.body.trim()) return stopEdit();
    if (!body && !message.attachment) {
      stopEdit();
      return remove(message);
    }
    const mentions = mentionedIn(body, message.mentions ?? []).map((p) => p.id);
    const refused = await chat.editMessage(message.id, body, mentions);
    if (refused) {
      setError(
        refused === 'invalid_message'
          ? t('chat.error.invalid')
          : refused === 'too_many_messages'
            ? t('chat.error.tooMany')
            : t('chat.error.editFailed'),
      );
      return;
    }
    setError(null);
    stopEdit();
  }

  /**
   * Adds your emoji to a message, or takes it back. A refusal says so for a
   * moment and goes: nothing typed is waiting on it, unlike a failed send.
   */
  async function react(message: ChatMessage, emoji: string, on: boolean) {
    const refused = await chat.react(message.id, emoji, on);
    clearTimeout(reactErrorRef.current);
    if (!refused) {
      if (reactErrorRef.current !== undefined) setError(null);
      reactErrorRef.current = undefined;
      return;
    }
    const text =
      refused === 'too_many_reactions'
        ? t('chat.error.tooManyReactions')
        : t('chat.error.reactFailed');
    setError(text);
    reactErrorRef.current = setTimeout(() => {
      setError((current) => (current === text ? null : current));
      reactErrorRef.current = undefined;
    }, REACT_ERROR_MS);
  }

  /** Answers a message: shown above the box until sent or cancelled. */
  function reply(message: ChatMessage) {
    setReplyingTo(message);
    textRef.current?.focus();
  }

  /** Scrolls to the message a reply answers, if it is loaded, and flashes it. */
  function jumpTo(id: string) {
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-message-id="${id}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (formatShortcut(event, setDraft)) return;
    if (command && commandSuggestions.length > 0) {
      const count = commandSuggestions.length;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const by = event.key === 'ArrowDown' ? 1 : -1;
        setCommand({ ...command, index: (command.index + by + count) % count });
        return;
      }
      // Enter sends a command typed out in full, as it would any message.
      const chosen = commandSuggestions[Math.min(command.index, count - 1)]!;
      const complete = chosen.name === command.query;
      if (event.key === 'Tab' || (event.key === 'Enter' && !complete && !event.shiftKey)) {
        event.preventDefault();
        pickCommand(chosen);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setCommand(null);
        return;
      }
    }
    if (mention && suggestions.length > 0) {
      const move = (by: number) =>
        setMention({
          ...mention,
          index: (mention.index + by + suggestions.length) % suggestions.length,
        });
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        move(event.key === 'ArrowDown' ? 1 : -1);
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        pick(suggestions[Math.min(mention.index, suggestions.length - 1)]!);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setMention(null);
        return;
      }
    }
    // Up in an empty box edits your last message, as in most chat apps.
    if (event.key === 'ArrowUp' && !draft && !file && me && chat.available) {
      const own = lastOwnMessage(messages, me);
      if (own) {
        event.preventDefault();
        startEdit(own);
        return;
      }
    }
    if (event.key === 'Escape' && replyingTo) {
      event.preventDefault();
      setReplyingTo(null);
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  }

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const pasted = [...event.clipboardData.files][0];
    if (pasted) {
      event.preventDefault();
      choose(pasted);
    }
  }

  function onDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    // A thread's panel sits inside its chat's view: one drop, one box.
    event.stopPropagation();
    setDragging(false);
    if (chat.available) choose(event.dataTransfer.files[0]);
  }

  function errorText(code: string): string {
    if (code === 'too_many_messages') return t('chat.error.tooMany');
    if (code === 'chat_unavailable') return t('chat.unavailable');
    if (code === 'invalid_message') return t('chat.error.invalid');
    if (code === 'media_too_large') return t('chat.error.tooLarge');
    if (code === 'unsupported_media') return t('chat.error.unsupported');
    if (code === 'invalid_reply') return t('chat.error.replyGone');
    return t('chat.error.generic');
  }

  const time = new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' });
  const day = new Intl.DateTimeFormat(language, { weekday: 'long', day: 'numeric', month: 'long' });
  const moment = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' });
  const dayLabel = (iso: string) => {
    const now = new Date().toISOString();
    if (sameDay(iso, now)) return t('chat.today');
    if (sameDay(iso, new Date(Date.now() - 86_400_000).toISOString())) return t('chat.yesterday');
    return day.format(new Date(iso));
  };

  const divider =
    me && chat.readWhenOpened !== undefined
      ? newMessagesIndex(messages, chat.readWhenOpened, me)
      : -1;
  const last = messages.at(-1);
  // Others only: that you have seen what is on your screen goes without saying.
  const seen = last ? seenBy(last, chat.readers).filter((id) => id !== me) : [];
  const nameOf = (id: string) => chat.authors[id]?.name ?? t('chat.someone');

  const kind = variant === 'thread' ? ' thread-view' : '';
  if (!chat.openChat) {
    return (
      <section className={`chat-view${kind}${visible ? '' : ' chat-hidden'}`}>
        <p className="chat-empty muted">{t('chat.chooseChat')}</p>
      </section>
    );
  }
  const peer = chat.openChat.peer;

  return (
    <section
      className={`chat-view${kind}${aside ? ' with-aside' : ''}${dragging ? ' dragging' : ''}${visible ? '' : ' chat-hidden'}`}
      aria-label={chat.openChat?.name}
    >
      <div
        className="chat-main"
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          event.stopPropagation();
          setDragging(true);
        }}
        onDragLeave={(event) => {
          if (event.currentTarget === event.target) setDragging(false);
        }}
        onDrop={onDrop}
      >
        {header ?? (
          <header className="chat-header">
            <span className="chat-hash" aria-hidden="true">
              {peer ? '@' : '#'}
            </span>
            <h2>{chat.openChat?.name}</h2>
          </header>
        )}

        <div className="chat-scroll" ref={scrollRef} onScroll={onScroll}>
          {!chat.available ? (
            <p className="chat-empty muted">{t('chat.unavailable')}</p>
          ) : thread?.loading ? (
            <p className="chat-empty muted">{t('common.loading')}</p>
          ) : thread?.error ? (
            <p className="chat-empty muted">{t('chat.error.load')}</p>
          ) : messages.length === 0 ? (
            <p className="chat-empty muted">{t('chat.empty')}</p>
          ) : (
            <ol className="chat-messages">
              {thread?.loadingOlder && <li className="chat-older muted">{t('common.loading')}</li>}
              {messages.map((m, i) => {
                const previous = messages[i - 1];
                const newDay = !previous || !sameDay(previous.sentAt, m.sentAt);
                return (
                  <MessageRow
                    key={m.id}
                    message={m}
                    author={chat.authors[m.authorId] ?? null}
                    grouped={!newDay && i !== divider && continues(previous, m)}
                    dayLabel={newDay ? dayLabel(m.sentAt) : null}
                    newMessages={i === divider}
                    time={time.format(new Date(m.sentAt))}
                    mine={m.authorId === me}
                    bot={bots.has(m.authorId) || Boolean(chat.authors[m.authorId]?.bot)}
                    mentionsMe={Boolean(me && m.mentions?.some((x) => x.id === me))}
                    me={me}
                    onMediaLoad={onMediaLoad}
                    onView={setViewing}
                    onReply={chat.available ? () => reply(m) : undefined}
                    onReact={
                      chat.available && me ? (emoji, on) => void react(m, emoji, on) : undefined
                    }
                    recentEmoji={recentEmoji}
                    onRememberEmoji={rememberEmoji}
                    canModerate={canModerate}
                    nameOf={nameOf}
                    onDelete={
                      chat.available && (m.authorId === me || canModerate)
                        ? () => void remove(m)
                        : undefined
                    }
                    editedAt={m.editedAt ? moment.format(new Date(m.editedAt)) : null}
                    onEdit={chat.available && m.authorId === me ? () => startEdit(m) : undefined}
                    editing={editingId === m.id && chat.available}
                    onSaveEdit={(text) => saveEdit(m, text)}
                    onCancelEdit={stopEdit}
                    onJump={jumpTo}
                    onThread={onOpenThread && chat.available ? () => onOpenThread(m) : undefined}
                    threadOpen={openThreadRootId === m.id}
                    threadLabel={
                      m.thread
                        ? {
                            count: m.thread.count,
                            last: m.thread.lastReplyAt
                              ? time.format(new Date(m.thread.lastReplyAt))
                              : null,
                          }
                        : null
                    }
                  />
                );
              })}
            </ol>
          )}
          {seen.length > 0 && (
            <p className="chat-seen muted">
              {t('chat.seenBy', { names: seen.map(nameOf).join(', ') })}
            </p>
          )}
        </div>

        {dragging && (
          <div className="chat-drop" aria-hidden="true">
            {t('chat.drop')}
          </div>
        )}

        <form
          className="chat-composer"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          {far && (
            <button type="button" className="chat-jump" onClick={jumpToLatest}>
              <svg
                viewBox="0 0 24 24"
                width="16"
                height="16"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 5v14M6 13l6 6 6-6" />
              </svg>
              {t('chat.jumpToLatest')}
            </button>
          )}
          {command && commandSuggestions.length > 0 && (
            <ul className="chat-suggest commands" role="listbox" aria-label={t('chat.commandList')}>
              {commandSuggestions.map((c, i) => (
                <li
                  key={`${c.addon}:${c.name}`}
                  role="option"
                  aria-selected={i === command.index}
                  className={i === command.index ? 'active' : undefined}
                  onMouseEnter={() => setCommand({ ...command, index: i })}
                  // Before the box's blur, which would close the list first.
                  onMouseDown={(event) => {
                    event.preventDefault();
                    pickCommand(c);
                  }}
                >
                  <span className="chat-command-name">
                    !{c.name}
                    {c.usage && <span className="chat-command-usage"> {c.usage}</span>}
                  </span>
                  <span className="chat-command-about">
                    {c.description} · {c.addon}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {mention && suggestions.length > 0 && (
            <ul className="chat-suggest" role="listbox" aria-label={t('chat.mentionList')}>
              {suggestions.map((person, i) => (
                <Suggestion
                  key={person.id}
                  person={person}
                  active={i === mention.index}
                  onHover={() => setMention({ ...mention, index: i })}
                  onPick={() => pick(person)}
                />
              ))}
            </ul>
          )}
          {replyingTo && (
            <div className="chat-replying">
              <ReplyQuote
                reply={{
                  id: replyingTo.id,
                  authorId: replyingTo.authorId,
                  authorName: chat.authors[replyingTo.authorId]?.name ?? null,
                  body: replyingTo.body,
                  kind: replyingTo.attachment?.kind ?? null,
                }}
                label={t('chat.replyingTo', {
                  name: chat.authors[replyingTo.authorId]?.name ?? t('chat.someone'),
                })}
              />
              <button
                type="button"
                className="channel-action"
                onClick={() => setReplyingTo(null)}
                aria-label={t('chat.cancelReply')}
                title={t('chat.cancelReply')}
              >
                ×
              </button>
            </div>
          )}
          {file && preview && (
            <div className="chat-pending">
              {file.type.startsWith('video/') ? (
                <video src={preview} muted />
              ) : (
                <img src={preview} alt="" />
              )}
              <span className="chat-pending-name">{file.name}</span>
              <button
                type="button"
                className="channel-action"
                onClick={() => setFile(null)}
                aria-label={t('chat.removeAttachment')}
                title={t('chat.removeAttachment')}
              >
                ×
              </button>
            </div>
          )}
          {gifPicking && chat.available && (
            <GifPicker
              onPick={(gif) => void sendGif(gif)}
              onClose={() => setGifPicking(false)}
              toggle={gifButtonRef}
            />
          )}
          {picking && chat.available && (
            <EmojiPicker
              recent={recentEmoji}
              onPick={addEmoji}
              onMore={() => {
                setPicking(false);
                textRef.current?.focus();
                void window.zoia.app.emojiPanel();
              }}
              onClose={() => setPicking(false)}
              toggle={emojiButtonRef}
              me={me}
              canModerate={canModerate}
            />
          )}
          {formatting && (
            <FormatBar
              target={textRef}
              setText={setDraft}
              max={MESSAGE_MAX}
              disabled={!chat.available}
            />
          )}
          <div className="chat-composer-row">
            {/* A textarea cannot style part of its text, so the accents are
              painted by a copy of it laid out the same way behind it: its
              text is invisible, only the accents' backgrounds show, and the
              box's own text, caret, selection and IME stay untouched. */}
            <div className="chat-input">
              {accents.length > 0 && (
                <div className="chat-input-backdrop" ref={backdropRef} aria-hidden="true">
                  {splitHighlights(draft, accents).map((part, i) =>
                    part.kind ? (
                      <mark key={i} className={part.kind}>
                        {part.text}
                      </mark>
                    ) : (
                      part.text
                    ),
                  )}
                  {/* A last line break only takes up a line with something after it. */}
                  {String.fromCharCode(0x200b)}
                </div>
              )}
              <textarea
                ref={textRef}
                value={draft}
                rows={1}
                maxLength={MESSAGE_MAX}
                disabled={!chat.available}
                placeholder={
                  file
                    ? t('chat.caption')
                    : (placeholder ??
                      (peer
                        ? t('chat.placeholderDirect', { name: peer.name })
                        : t('chat.placeholder', { chat: chat.openChat.name })))
                }
                aria-label={
                  placeholder ??
                  (peer
                    ? t('chat.placeholderDirect', { name: peer.name })
                    : t('chat.placeholder', { chat: chat.openChat?.name ?? '' }))
                }
                onChange={(event) => {
                  setDraft(event.target.value);
                  findMention(event.target.value, event.target.selectionStart);
                  if (event.target.value.trim() && chat.openId) notifyTyping(chat.openId);
                }}
                onSelect={(event) =>
                  findMention(event.currentTarget.value, event.currentTarget.selectionStart)
                }
                onBlur={() => {
                  setMention(null);
                  setCommand(null);
                }}
                onKeyDown={onKeyDown}
                onPaste={onPaste}
                onScroll={(event) => {
                  if (backdropRef.current)
                    backdropRef.current.scrollTop = event.currentTarget.scrollTop;
                }}
              />
            </div>
            {/* Kept from taking the focus, so the selection stays for the bar to style. */}
            <button
              type="button"
              className={`chat-attach chat-format-toggle${formatting ? ' active' : ''}`}
              disabled={!chat.available}
              onMouseDown={(event) => event.preventDefault()}
              onClick={toggleFormatting}
              aria-pressed={formatting}
              aria-label={t('chat.format')}
              title={formatting ? t('chat.format.hide') : t('chat.format.show')}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                <path
                  d="M4 17L9 5l5 12M5.7 13h6.6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M14 20l6.5-6.5a1.4 1.4 0 00-2-2L12 18l-.5 2.5z"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
            {/* Kept from taking the focus, so the emoji goes where the caret is. */}
            <button
              ref={emojiButtonRef}
              type="button"
              className={`chat-attach chat-emoji${picking ? ' active' : ''}`}
              disabled={!chat.available}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setPicking((open) => !open)}
              aria-expanded={picking}
              aria-label={t('chat.emoji')}
              title={t('chat.emoji')}
            >
              <svg
                viewBox="0 0 24 24"
                width="18"
                height="18"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M8.5 14.5a4.5 4.5 0 007 0M9 9.5h.01M15 9.5h.01" />
              </svg>
            </button>
            {gifsOn && (
              <button
                ref={gifButtonRef}
                type="button"
                className={`chat-attach chat-gif-button${gifPicking ? ' active' : ''}`}
                disabled={!chat.available || sending}
                onClick={() => {
                  setPicking(false);
                  setGifPicking((open) => !open);
                }}
                aria-expanded={gifPicking}
                aria-label={t('chat.gif')}
                title={t('chat.gif')}
              >
                GIF
              </button>
            )}
            {/* Beside send, where the eye ends up after typing. */}
            <button
              type="button"
              className="chat-attach"
              disabled={!chat.available || sending}
              onClick={() => fileInputRef.current?.click()}
              aria-label={t('chat.attach')}
              title={t('chat.attach')}
            >
              <svg
                viewBox="0 0 24 24"
                width="18"
                height="18"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 11.5l-8.5 8.5a5 5 0 01-7-7L14 4.5a3.5 3.5 0 015 5l-8.5 8.5a2 2 0 01-3-3L15 7.5" />
              </svg>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept={ACCEPT}
              hidden
              onChange={(event) => {
                choose(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
            <button
              type="submit"
              className="chat-send"
              disabled={!chat.available || sending || (!draft.trim() && !file)}
              aria-label={sending ? t('chat.sending') : t('chat.send')}
              title={sending ? t('chat.sending') : t('chat.send')}
            >
              <svg
                viewBox="0 0 24 24"
                width="18"
                height="18"
                aria-hidden="true"
                fill="currentColor"
              >
                <path d="M3.4 20.4l17.45-7.48a1 1 0 000-1.84L3.4 3.6a.99.99 0 00-1.39.91L2 9.12c0 .5.37.93.87.99L17 12 2.87 13.88c-.5.07-.87.5-.87 1l.01 4.61c0 .71.73 1.2 1.39.91z" />
              </svg>
            </button>
          </div>
          {error && <p className="chat-error">{error}</p>}
          <p className="chat-typing" aria-live="polite">
            {typers.length > 0 && (
              <>
                <TypingDots />
                {typers.length === 1
                  ? t('chat.typingOne', { name: typers[0]! })
                  : typers.length === 2
                    ? t('chat.typingTwo', { first: typers[0]!, second: typers[1]! })
                    : t('chat.typingMany')}
              </>
            )}
          </p>
        </form>
      </div>
      {aside}

      {viewing && thread && (
        <MediaViewer chatId={thread.chatId} attachment={viewing} onClose={() => setViewing(null)} />
      )}
      {dialog}
    </section>
  );
}

/** Three dots that rise in turn, beside who is typing. */
function TypingDots() {
  return (
    <span className="typing-dots" aria-hidden="true">
      <span />
      <span />
      <span />
    </span>
  );
}

/** "3 replies · last at 10:42" under a message with a thread, which opens it. */
function ThreadLink({
  count,
  last,
  open,
  onOpen,
}: {
  count: number;
  last: string | null;
  open: boolean;
  onOpen?: () => void;
}) {
  const t = useT();
  const replies =
    count === 1
      ? t('chat.thread.repliesOne')
      : t('chat.thread.replies', { count: count >= 1000 ? '999+' : count });
  return (
    <button
      type="button"
      className={`chat-thread-link${open ? ' open' : ''}`}
      onClick={onOpen}
      disabled={!onOpen}
    >
      <IconThread />
      <span className="chat-thread-count">{replies}</span>
      {last && (
        <span className="chat-thread-last">{t('chat.thread.lastReply', { time: last })}</span>
      )}
    </button>
  );
}

/** Two speech bubbles: a conversation of its own. */
export function IconThread() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 5h11a1 1 0 011 1v7a1 1 0 01-1 1H9l-4 3v-3H4a1 1 0 01-1-1V6a1 1 0 011-1z" />
      <path d="M16 9h4a1 1 0 011 1v7a1 1 0 01-1 1h-1v3l-4-3h-4a1 1 0 01-1-1v-1" />
    </svg>
  );
}

function MessageRow({
  message,
  author,
  grouped,
  dayLabel,
  newMessages,
  time,
  mine,
  bot = false,
  mentionsMe,
  me,
  onMediaLoad,
  onView,
  onReply,
  onReact,
  recentEmoji,
  onRememberEmoji,
  canModerate,
  nameOf,
  onDelete,
  editedAt,
  onEdit,
  editing,
  onSaveEdit,
  onCancelEdit,
  onJump,
  onThread,
  threadOpen = false,
  threadLabel = null,
}: {
  message: ChatMessage;
  author: ChatAuthor;
  grouped: boolean;
  dayLabel: string | null;
  newMessages: boolean;
  time: string;
  mine: boolean;
  /** Written by an addon's bot (ADR 0041). */
  bot?: boolean;
  /** It @mentions you: it stands out from the rest. */
  mentionsMe: boolean;
  me: string | null;
  onMediaLoad: () => void;
  onView: (attachment: ChatAttachment) => void;
  /** Absent while messages cannot be sent. */
  onReply?: () => void;
  /** Adds your emoji, or takes it back with `on` false; absent while chat is down. */
  onReact?: (emoji: string, on: boolean) => void;
  /** The emoji used last, offered first in the full picker. */
  recentEmoji: readonly string[];
  onRememberEmoji: (emoji: string) => void;
  /** An admin, who may remove anyone's custom emoji from the picker. */
  canModerate: boolean;
  /** Who an account is, for saying who reacted. */
  nameOf: (id: string) => string;
  /** Yours, or anyone's for an admin; absent otherwise. */
  onDelete?: () => void;
  /** When it was last edited, formatted, or null if never (ADR 0043). */
  editedAt: string | null;
  /** Yours alone, never an admin's on someone else's; absent otherwise. */
  onEdit?: () => void;
  /** Open for editing in place. */
  editing: boolean;
  onSaveEdit: (text: string) => Promise<void>;
  onCancelEdit: () => void;
  /** Scrolls to the message a reply answers. */
  onJump: (id: string) => void;
  /** Opens its thread (ADR 0048); absent where threads are not offered. */
  onThread?: () => void;
  /** Its thread is the one open beside the chat. */
  threadOpen?: boolean;
  /** Its thread's replies, as shown under it; null without any. */
  threadLabel?: { count: number; last: string | null } | null;
}) {
  const t = useT();
  const name = author?.name ?? t('chat.someone');
  const image = useAccountAvatar(message.authorId, author?.avatar);
  const [picking, setPicking] = useState(false);
  // Every emoji, opened from the quick ones, where the react button is.
  const [fullAt, setFullAt] = useState<DOMRect | null>(null);
  const reactButtonRef = useRef<HTMLButtonElement>(null);
  // Right-clicked, where, and the link under the pointer if there was one.
  const [menu, setMenu] = useState<{ x: number; y: number; link: string | null } | null>(null);
  const actionsRef = useRef<HTMLSpanElement>(null);
  // A click anywhere else, or Escape, puts the emoji away again.
  useEffect(() => {
    if (!picking) return undefined;
    const away = (event: MouseEvent) => {
      if (!actionsRef.current?.contains(event.target as Node)) setPicking(false);
    };
    const escape = (event: globalThis.KeyboardEvent) => event.key === 'Escape' && setPicking(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', escape);
    };
  }, [picking]);
  const reactions = message.reactions ?? [];
  const mineOn = (r: ChatReaction) => Boolean(me && r.accountIds.includes(me));
  return (
    <>
      {dayLabel && (
        <li className="chat-day" role="separator">
          <span>{dayLabel}</span>
        </li>
      )}
      {newMessages && (
        <li className="chat-new" role="separator">
          <span>{t('chat.newMessages')}</span>
        </li>
      )}
      <li
        className={`chat-message${grouped && !message.replyTo ? ' grouped' : ''}${mine ? ' mine' : ''}${mentionsMe ? ' mentions-me' : ''}${bot ? ' bot' : ''}`}
        data-message-id={message.id}
        onContextMenu={(event) => {
          // Editing, the box keeps the system's own menu for its text.
          if (editing) return;
          const link =
            (event.target as Element).closest<HTMLAnchorElement>('a.chat-link')?.href ?? null;
          // Every message can be copied: its words, or its photo.
          event.preventDefault();
          setMenu({ x: event.clientX, y: event.clientY, link });
        }}
      >
        {(onReply || onReact || onDelete || onEdit || onThread) && !editing && (
          <span className={`chat-actions${picking ? ' open' : ''}`} ref={actionsRef}>
            {picking && onReact && (
              <span className="chat-react-pick" role="menu" aria-label={t('chat.react')}>
                {QUICK_REACTIONS.map((emoji) => {
                  const on = reactions.some((r) => r.emoji === emoji && mineOn(r));
                  return (
                    <button
                      key={emoji}
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={on}
                      className={on ? 'on' : undefined}
                      onClick={() => {
                        setPicking(false);
                        onReact(emoji, !on);
                      }}
                    >
                      {emoji}
                    </button>
                  );
                })}
                <button
                  type="button"
                  role="menuitem"
                  className="chat-react-more"
                  aria-label={t('emoji.allReactions')}
                  title={t('emoji.allReactions')}
                  onClick={() => {
                    setPicking(false);
                    setFullAt(reactButtonRef.current?.getBoundingClientRect() ?? null);
                  }}
                >
                  +
                </button>
              </span>
            )}
            {onReact && (
              <button
                type="button"
                ref={reactButtonRef}
                onClick={() => {
                  setFullAt(null);
                  setPicking((p) => !p);
                }}
                aria-label={t('chat.react')}
                aria-expanded={picking}
                title={t('chat.react')}
              >
                <IconSmile />
              </button>
            )}
            {onReply && (
              <button
                type="button"
                onClick={onReply}
                aria-label={t('chat.reply')}
                title={t('chat.reply')}
              >
                <IconReply />
              </button>
            )}
            {onThread && (
              <button
                type="button"
                onClick={onThread}
                aria-label={t('chat.thread.open')}
                title={t('chat.thread.open')}
              >
                <IconThread />
              </button>
            )}
            {onEdit && (
              <button
                type="button"
                onClick={onEdit}
                aria-label={t('chat.editMessage')}
                title={t('chat.editMessage')}
              >
                <IconPencil />
              </button>
            )}
            {onDelete && (
              <button
                type="button"
                className="danger"
                onClick={onDelete}
                aria-label={t('chat.deleteMessage')}
                title={t('chat.deleteMessage')}
              >
                <IconTrash />
              </button>
            )}
          </span>
        )}
        {grouped && !message.replyTo ? (
          <time className="chat-time-side" dateTime={message.sentAt}>
            {time}
          </time>
        ) : (
          <Avatar name={name} live={false} image={image} bot={bot} />
        )}
        <div className="chat-content">
          {message.replyTo && (
            <button
              type="button"
              className="chat-reply-link"
              onClick={() => onJump(message.replyTo!.id)}
            >
              <ReplyQuote reply={message.replyTo} />
            </button>
          )}
          {(!grouped || message.replyTo) && (
            <div className="chat-meta">
              <span className="chat-author">{name}</span>
              {bot && <span className="bot-tag">{t('member.bot')}</span>}
              <time dateTime={message.sentAt}>{time}</time>
            </div>
          )}
          {message.attachment && (
            <Attachment
              chatId={message.chatId}
              attachment={message.attachment}
              onLoad={onMediaLoad}
              onView={onView}
            />
          )}
          {editing ? (
            <EditBox initial={message.body} onSave={onSaveEdit} onCancel={onCancelEdit} />
          ) : isGifMessage(message.body) ? (
            <img
              className="chat-gif"
              src={message.body.trim()}
              alt={t('chat.gif')}
              loading="lazy"
              draggable={false}
              onLoad={onMediaLoad}
            />
          ) : message.body ? (
            <MessageText
              body={message.body}
              mentions={message.mentions}
              me={me}
              tail={editedAt && <EditedMark when={editedAt} />}
            />
          ) : (
            editedAt && (
              <div className="chat-body">
                <EditedMark when={editedAt} />
              </div>
            )
          )}
          {threadLabel && (
            <ThreadLink
              count={threadLabel.count}
              last={threadLabel.last}
              open={threadOpen}
              onOpen={onThread}
            />
          )}
          {fullAt &&
            onReact &&
            createPortal(
              <EmojiPicker
                className="floating"
                style={floatingPickerStyle(fullAt)}
                recent={recentEmoji}
                keepFocus={false}
                me={me}
                canModerate={canModerate}
                toggle={reactButtonRef}
                onClose={() => setFullAt(null)}
                onPick={(emoji) => {
                  setFullAt(null);
                  onRememberEmoji(emoji);
                  const on = reactions.some((r) => r.emoji === emoji && mineOn(r));
                  onReact(emoji, !on);
                }}
              />,
              document.body,
            )}
          {reactions.length > 0 && (
            <div className="chat-reactions">
              {reactions.map((r) => {
                const on = mineOn(r);
                const who = t('chat.reactedWith', {
                  names: r.accountIds.map(nameOf).join(', '),
                  emoji: r.emoji,
                });
                return (
                  <ReactionChip
                    key={r.emoji}
                    reaction={r}
                    on={on}
                    label={who}
                    me={me}
                    nameOf={nameOf}
                    onToggle={onReact ? () => onReact(r.emoji, !on) : undefined}
                  />
                );
              })}
            </div>
          )}
        </div>
      </li>
      {menu && (
        <MessageMenu
          name={name}
          link={menu.link}
          text={message.body || null}
          onCopyImage={
            message.attachment?.type.startsWith('image/')
              ? () => void copyImage(message.chatId, message.attachment!.id)
              : undefined
          }
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          onReply={onReply}
          onThread={onThread}
          onDelete={onDelete}
        />
      )}
    </>
  );
}

/**
 * What a right-click on a message offers: replying to it and deleting it,
 * as its buttons do, and, on a link in it, what a browser offers for one.
 */
function MessageMenu({
  name,
  link,
  text,
  onCopyImage,
  x,
  y,
  onClose,
  onReply,
  onThread,
  onDelete,
}: {
  /** Who wrote it, naming the menu. */
  name: string;
  link: string | null;
  /** The message's words, for Copy message; null for a photo alone. */
  text: string | null;
  onCopyImage?: () => void;
  x: number;
  y: number;
  onClose: () => void;
  onReply?: () => void;
  onThread?: () => void;
  onDelete?: () => void;
}) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const place = useFloatingMenu(ref, x, y, onClose);
  const item = (label: string, icon: ReactNode, act: () => void, danger = false) => (
    <button
      type="button"
      role="menuitem"
      className={`person-menu-item${danger ? ' danger' : ''}`}
      onClick={() => {
        onClose();
        act();
      }}
    >
      {icon}
      {label}
    </button>
  );
  return createPortal(
    <div
      ref={ref}
      className="member-menu person-menu chat-menu"
      role="menu"
      aria-label={name}
      style={place}
      onContextMenu={(event) => event.preventDefault()}
    >
      {link && (
        <>
          {item(t('chat.openLink'), <IconExternal />, () =>
            window.open(link, '_blank', 'noreferrer'),
          )}
          {item(t('chat.copyLink'), <IconCopy />, () => void navigator.clipboard.writeText(link))}
          <hr className="person-menu-divider" />
        </>
      )}
      {text &&
        item(t('chat.copyMessage'), <IconCopy />, () => void navigator.clipboard.writeText(text))}
      {onCopyImage && item(t('chat.copyImage'), <IconCopy />, onCopyImage)}
      {(text || onCopyImage) && (onReply || onDelete || onThread) && (
        <hr className="person-menu-divider" />
      )}
      {onReply && item(t('chat.reply'), <IconReply />, onReply)}
      {onThread && item(t('chat.thread.open'), <IconThread />, onThread)}
      {onDelete && item(t('chat.deleteMessage'), <IconTrash />, onDelete, true)}
    </div>,
    document.body,
  );
}

/** "(edited)" after a message's words, with when on hover (ADR 0043). */
function EditedMark({ when }: { when: string }) {
  const t = useT();
  return (
    <span className="chat-edited" title={t('chat.editedAt', { when })}>
      {' '}
      {t('chat.edited')}
    </span>
  );
}

/**
 * Ctrl+B, Ctrl+I, Ctrl+U and Ctrl+Shift+X in a message box: put the markers
 * for bold, italics, underline or strikethrough around the selection, or take
 * them off. True when the key was one of them.
 */
function formatShortcut(
  event: KeyboardEvent<HTMLTextAreaElement>,
  setText: (text: string) => void,
): boolean {
  const action = shortcutAction(event);
  if (!action) return false;
  event.preventDefault();
  formatBox(event.currentTarget, action, setText, MESSAGE_MAX);
  return true;
}

/**
 * A message of yours opened for editing in place: Enter saves, Shift+Enter
 * starts a new line, Escape puts it back as it was.
 */
function EditBox({
  initial,
  onSave,
  onCancel,
}: {
  initial: string;
  onSave: (text: string) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useT();
  const [text, setText] = useState(initial);
  const [saving, setSaving] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);

  // Opened with the caret at the end, in view, as Up from the box expects.
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
    box.scrollIntoView({ block: 'nearest' });
  }, []);

  async function save() {
    if (saving) return;
    setSaving(true);
    await onSave(text);
    setSaving(false);
  }

  return (
    <div className="chat-edit">
      <textarea
        ref={ref}
        value={text}
        rows={1}
        maxLength={MESSAGE_MAX}
        readOnly={saving}
        aria-label={t('chat.editMessage')}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (formatShortcut(event, setText)) return;
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          } else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void save();
          }
        }}
      />
      <span className="chat-edit-hint muted">
        {t('chat.editHint')}
        <button type="button" onClick={onCancel}>
          {t('common.cancel')}
        </button>
        <button type="button" className="primary" disabled={saving} onClick={() => void save()}>
          {t('chat.save')}
        </button>
      </span>
    </div>
  );
}

function Attachment({
  chatId,
  attachment,
  onLoad,
  onView,
}: {
  chatId: string;
  attachment: ChatAttachment;
  onLoad: () => void;
  onView: (attachment: ChatAttachment) => void;
}) {
  const t = useT();
  const src = chatMediaUrl(chatId, attachment.id);
  // The server keeps photos and videos under one cap, dropping the oldest;
  // one that is gone says so rather than showing a broken picture.
  const [gone, setGone] = useState(false);
  if (gone) {
    return (
      <p className="chat-media-gone">
        {t(attachment.kind === 'video' ? 'chat.videoGone' : 'chat.photoGone')}
      </p>
    );
  }
  if (attachment.kind === 'video') {
    // Played where it is; the corner button opens it on the whole window.
    return (
      <span className="chat-video">
        <video
          className="chat-media"
          src={src}
          controls
          preload="metadata"
          onLoadedMetadata={onLoad}
          onError={() => setGone(true)}
          aria-label={attachment.name ?? t('chat.video')}
        />
        <button
          type="button"
          className="chat-media-open"
          onClick={() => onView(attachment)}
          aria-label={t('chat.viewer.open')}
          title={t('chat.viewer.open')}
        >
          <svg
            viewBox="0 0 24 24"
            width="16"
            height="16"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" />
          </svg>
        </button>
      </span>
    );
  }
  return (
    <button type="button" className="chat-media-button" onClick={() => onView(attachment)}>
      <img
        className="chat-media"
        src={src}
        alt={attachment.name ?? t('chat.photo')}
        loading="lazy"
        onLoad={onLoad}
        onError={() => setGone(true)}
      />
    </button>
  );
}

/** The message a reply answers: who wrote it, and its opening words. */
function ReplyQuote({ reply, label }: { reply: ChatReply; label?: string }) {
  const t = useT();
  if (reply.deleted) {
    return (
      <span className="chat-quote deleted">
        <span className="chat-quote-body">{t('chat.messageDeleted')}</span>
      </span>
    );
  }
  const what = isGifMessage(reply.body) ? (
    t('chat.gif')
  ) : reply.body ? (
    <ExcerptText body={reply.body} />
  ) : reply.kind === 'video' ? (
    t('chat.video')
  ) : reply.kind === 'image' ? (
    t('chat.photo')
  ) : (
    ''
  );
  return (
    <span className="chat-quote">
      <span className="chat-quote-author">{label ?? reply.authorName ?? t('chat.someone')}</span>
      <span className="chat-quote-body">{what}</span>
    </span>
  );
}

/** Someone offered while typing an @: picked by click, Enter or Tab. */
function Suggestion({
  person,
  active,
  onHover,
  onPick,
}: {
  person: ChatPerson;
  active: boolean;
  onHover: () => void;
  onPick: () => void;
}) {
  const image = useAccountAvatar(person.id, person.avatar);
  return (
    <li
      role="option"
      aria-selected={active}
      className={active ? 'active' : undefined}
      onMouseEnter={onHover}
      // Before the box's blur, which would close the list first.
      onMouseDown={(event) => {
        event.preventDefault();
        onPick();
      }}
    >
      <Avatar name={person.name} live={false} image={image} />
      <span>{person.name}</span>
    </li>
  );
}

/** Names past this in a reaction's card are counted, not listed. */
const REACTORS_SHOWN = 8;

/** Room the card needs above its reaction; with less, it opens below. */
const CARD_ROOM_PX = 96;

/**
 * One emoji under a message, and how many reacted with it. Hovering or
 * focusing it shows a card with the emoji large and who reacted, you first
 * named as such. The card is put on the body, so the chat's scrolling never
 * cuts it off, and goes when the chat scrolls under it.
 */
function ReactionChip({
  reaction,
  on,
  label,
  me,
  nameOf,
  onToggle,
}: {
  reaction: ChatReaction;
  on: boolean;
  label: string;
  me: string | null;
  nameOf: (id: string) => string;
  /** Absent while chat is down. */
  onToggle?: () => void;
}) {
  const t = useT();
  const { language } = useLanguage();
  const [at, setAt] = useState<DOMRect | null>(null);
  useEffect(() => {
    if (!at) return undefined;
    const hide = () => setAt(null);
    document.addEventListener('scroll', hide, true);
    return () => document.removeEventListener('scroll', hide, true);
  }, [at]);

  const show = (element: HTMLElement) => setAt(element.getBoundingClientRect());
  const names = reaction.accountIds.map((id) => (id === me ? t('common.youTag') : nameOf(id)));
  const shown = names.slice(0, REACTORS_SHOWN);
  const more = names.length - shown.length;
  const list = new Intl.ListFormat(language, { type: 'conjunction' }).format(
    more > 0 ? [...shown, t('chat.reactorsMore', { count: more })] : shown,
  );
  const below = at !== null && at.top < CARD_ROOM_PX;

  return (
    <>
      <button
        type="button"
        className={`chat-reaction${on ? ' on' : ''}`}
        aria-pressed={on}
        disabled={!onToggle}
        onClick={onToggle}
        aria-label={label}
        onMouseEnter={(event) => show(event.currentTarget)}
        onMouseLeave={() => setAt(null)}
        onFocus={(event) => show(event.currentTarget)}
        onBlur={() => setAt(null)}
      >
        <span className="chat-reaction-emoji">
          <EmojiText emoji={reaction.emoji} />
        </span>
        <span className="chat-reaction-count">{reaction.accountIds.length}</span>
      </button>
      {at &&
        createPortal(
          <div
            className={`chat-reaction-card${below ? ' below' : ''}`}
            role="tooltip"
            style={{
              left: at.left + at.width / 2,
              top: below ? at.bottom + 8 : at.top - 8,
            }}
          >
            <span className="chat-reaction-card-emoji" aria-hidden="true">
              <EmojiText emoji={reaction.emoji} />
            </span>
            <span className="chat-reaction-card-names">{list}</span>
          </div>,
          document.body,
        )}
    </>
  );
}

/** How big the full picker is, to keep it on screen; must match .chat-emoji-picker. */
const PICKER_WIDTH = 352;
const PICKER_HEIGHT = 380;

/**
 * Where the full picker goes for a message's react button at `at`: above it
 * when there is room, below otherwise, its right edge at the button's, and
 * inside the window either way.
 */
function floatingPickerStyle(at: DOMRect): CSSProperties {
  const margin = 8;
  const left = Math.min(
    Math.max(margin, at.right - PICKER_WIDTH),
    window.innerWidth - PICKER_WIDTH - margin,
  );
  const above = at.top - PICKER_HEIGHT - margin >= margin;
  const top = above
    ? at.top - PICKER_HEIGHT - margin
    : Math.min(at.bottom + margin, window.innerHeight - PICKER_HEIGHT - margin);
  return { left, top: Math.max(margin, top) };
}

/** A smiling face: react to this. */
function IconSmile() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 14.5a4.5 4.5 0 007 0" />
      <path d="M9 9.5h.01M15 9.5h.01" />
    </svg>
  );
}

/** An arrow curving back: answer this. */
function IconExternal() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="14"
      height="14"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5" />
    </svg>
  );
}

function IconCopy() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="14"
      height="14"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V5a1 1 0 011-1h10" />
    </svg>
  );
}

function IconReply() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 14L4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 010 11H11" />
    </svg>
  );
}

function IconPencil() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 013 3L7 19l-4 1 1-4z" />
    </svg>
  );
}

/** Copies a chat photo, as the picture, through main (see chat-media.ts). */
export async function copyImage(chatId: string, mediaId: string): Promise<boolean> {
  const result = await window.zoia.chat.copyMedia(chatId, mediaId).catch(() => ({ ok: false }));
  return result.ok;
}

// Whether this server has GIFs (a KLIPY key): asked once, and the GIF button
// shows only if so (ADR 0051).
let gifsKnown: boolean | null = null;
let gifsAsking: Promise<boolean> | null = null;

function useGifsOn(): boolean {
  const [on, setOn] = useState(gifsKnown ?? false);
  useEffect(() => {
    if (gifsKnown !== null) return;
    gifsAsking ??= window.zoia.chat
      .gifs('', 1)
      .then((r) => r.ok)
      .catch(() => false)
      .then((ok) => {
        // A failure other than "off" may pass; ask again next time.
        if (ok) gifsKnown = true;
        else gifsAsking = null;
        return ok;
      });
    let live = true;
    void gifsAsking.then((ok) => live && setOn(ok));
    return () => {
      live = false;
    };
  }, []);
  return on;
}
