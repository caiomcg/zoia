import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { EMOJI_GROUPS, searchEmoji, type EmojiGroup } from '../chat/emoji';
import { CustomEmojiImage, EmojiText, useCustomEmoji } from '../chat/useCustomEmoji';
import { useT } from '../i18n';
import AddEmojiDialog from './AddEmojiDialog';
import { useConfirm } from './ConfirmDialog';

/** The tab that jumps to each group, drawn with one of its emoji. */
const TAB_ICON: Record<EmojiGroup, string> = {
  smileys: '😀',
  people: '👋',
  nature: '🐶',
  food: '🍕',
  travel: '✈️',
  activities: '⚽',
  objects: '💡',
  symbols: '❤️',
  flags: '🏁',
};

type Section = 'recent' | 'custom' | EmojiGroup;

/** A drawn plus, which sits in the middle of its button whatever the font. */
function PlusIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d="M8 2v12M2 8h12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Every emoji, for a message and for a reaction alike: a search by name, the
 * ones you used last, this server's own (ADR 0057) with a way to add one,
 * then each of Unicode's groups. It stays open for picking several in a
 * message and closes on Escape or a click elsewhere. A custom emoji is
 * picked as :name:.
 */
export default function EmojiPicker({
  recent,
  onPick,
  onMore,
  onClose,
  toggle,
  me,
  canModerate = false,
  className,
  style,
  keepFocus = true,
}: {
  recent: readonly string[];
  onPick: (emoji: string) => void;
  /** Opens the system's own picker; absent where it cannot type anywhere. */
  onMore?: () => void;
  onClose: () => void;
  /** The button that opens it, whose own click must not count as elsewhere. */
  toggle?: RefObject<HTMLElement | null>;
  /** Your account, who may remove the emoji you added. */
  me?: string | null;
  /** An admin, who may remove anyone's; the server checks it again. */
  canModerate?: boolean;
  className?: string;
  style?: CSSProperties;
  /** Beside the message box, which keeps the focus so the emoji goes at its caret. */
  keepFocus?: boolean;
}) {
  const t = useT();
  const { list: custom } = useCustomEmoji();
  const ref = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [failed, setFailed] = useState(false);
  const { confirm, dialog } = useConfirm();
  // The dialogs over it count as inside: closing them must not close it.
  const busy = adding || dialog !== null;

  useEffect(() => {
    if (busy) return undefined;
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!ref.current?.contains(target) && !toggle?.current?.contains(target)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose, toggle, busy]);

  // The message box keeps the focus, so the emoji goes where its caret is.
  const holdFocus = (event: ReactMouseEvent) => {
    if (keepFocus) event.preventDefault();
  };

  const found = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    const words = q.replace(/:/g, '').split(/\s+/).filter(Boolean);
    return {
      custom: custom.filter((e) => words.every((w) => e.name.includes(w))),
      unicode: searchEmoji(q),
    };
  }, [query, custom]);

  const canRemove = (createdBy: string | null) => canModerate || (me != null && createdBy === me);

  async function remove(name: string) {
    const yes = await confirm(t('emoji.remove.confirm', { name: `:${name}:` }), t('emoji.remove'));
    if (!yes) return;
    const result = await window.zoia.emoji.remove(name);
    setFailed(!result.ok);
  }

  const jump = (section: Section) =>
    scrollRef.current
      ?.querySelector(`[data-section="${section}"]`)
      ?.scrollIntoView({ block: 'start' });

  const customButtons = (list: typeof custom) =>
    list.map((e) => (
      <button
        key={e.name}
        type="button"
        className="custom"
        onMouseDown={holdFocus}
        onClick={() => onPick(`:${e.name}:`)}
        onContextMenu={(event) => {
          if (!canRemove(e.createdBy)) return;
          event.preventDefault();
          void remove(e.name);
        }}
        aria-label={`:${e.name}:`}
        title={canRemove(e.createdBy) ? `:${e.name}: — ${t('emoji.removeHint')}` : `:${e.name}:`}
      >
        <CustomEmojiImage name={e.name} />
      </button>
    ));

  const unicodeButtons = (list: readonly { emoji: string; name: string }[]) =>
    list.map((e) => (
      <button
        key={e.emoji}
        type="button"
        onMouseDown={holdFocus}
        onClick={() => onPick(e.emoji)}
        aria-label={e.name}
        title={e.name}
      >
        {e.emoji}
      </button>
    ));

  return (
    <div
      ref={ref}
      className={`chat-emoji-picker${className ? ` ${className}` : ''}`}
      style={style}
      role="dialog"
      aria-label={t('chat.emoji')}
    >
      <div className="chat-emoji-top">
        <input
          type="search"
          className="chat-emoji-search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('emoji.search')}
          aria-label={t('emoji.search')}
          spellCheck={false}
          autoFocus={!keepFocus}
        />
        <button
          type="button"
          className="chat-emoji-add"
          onMouseDown={holdFocus}
          onClick={() => setAdding(true)}
          title={t('emoji.add.title')}
          aria-label={t('emoji.add.title')}
        >
          <PlusIcon />
        </button>
      </div>
      {!found && (
        <nav className="chat-emoji-tabs" aria-label={t('emoji.groups')}>
          {recent.length > 0 && (
            <button
              type="button"
              onMouseDown={holdFocus}
              onClick={() => jump('recent')}
              title={t('chat.emoji.recent')}
            >
              🕘
            </button>
          )}
          <button
            type="button"
            onMouseDown={holdFocus}
            onClick={() => jump('custom')}
            title={t('chat.emoji.custom')}
          >
            ⭐
          </button>
          {EMOJI_GROUPS.map((group) => (
            <button
              key={group.id}
              type="button"
              onMouseDown={holdFocus}
              onClick={() => jump(group.id)}
              title={t(`chat.emoji.${group.id}`)}
            >
              {TAB_ICON[group.id]}
            </button>
          ))}
        </nav>
      )}
      {failed && (
        <p className="chat-emoji-error" role="alert">
          {t('emoji.remove.failed')}
        </p>
      )}
      <div className="chat-emoji-scroll" ref={scrollRef}>
        {found ? (
          found.custom.length + found.unicode.length === 0 ? (
            <p className="chat-emoji-empty">{t('emoji.noResults')}</p>
          ) : (
            <section className="chat-emoji-group">
              <div className="emoji-grid">
                {customButtons(found.custom)}
                {unicodeButtons(found.unicode)}
              </div>
            </section>
          )
        ) : (
          <>
            {recent.length > 0 && (
              <section className="chat-emoji-group" data-section="recent">
                <h3>{t('chat.emoji.recent')}</h3>
                <div className="emoji-grid">
                  {recent.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onMouseDown={holdFocus}
                      onClick={() => onPick(emoji)}
                      aria-label={emoji}
                    >
                      <EmojiText emoji={emoji} />
                    </button>
                  ))}
                </div>
              </section>
            )}
            <section className="chat-emoji-group" data-section="custom">
              <h3>{t('chat.emoji.custom')}</h3>
              <div className="emoji-grid">
                {customButtons(custom)}
                <button
                  type="button"
                  className="emoji-more"
                  onMouseDown={holdFocus}
                  onClick={() => setAdding(true)}
                  title={t('emoji.add.title')}
                  aria-label={t('emoji.add.title')}
                >
                  <PlusIcon />
                </button>
              </div>
            </section>
            {EMOJI_GROUPS.map((group) => (
              <section key={group.id} className="chat-emoji-group" data-section={group.id}>
                <h3>{t(`chat.emoji.${group.id}`)}</h3>
                <div className="emoji-grid">{unicodeButtons(group.emoji)}</div>
              </section>
            ))}
          </>
        )}
      </div>
      {onMore && (
        <button type="button" className="chat-emoji-more" onMouseDown={holdFocus} onClick={onMore}>
          {t('sidebar.moreEmoji')}…
        </button>
      )}
      {/* On the page itself, so nothing the picker sits in can clip them. */}
      {adding && createPortal(<AddEmojiDialog onClose={() => setAdding(false)} />, document.body)}
      {dialog && createPortal(dialog, document.body)}
    </div>
  );
}
