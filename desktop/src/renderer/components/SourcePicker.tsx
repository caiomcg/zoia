import { useCallback, useEffect, useMemo, useState } from 'react';
import { QUALITY_PRESETS, type SourceInfo } from '../../shared/ipc';
import { findLeagueSources, isLeagueClient, isLeagueGame } from '../../shared/league';
import { currentSound, type ScreenSound, type SoundApp } from '../../shared/share-sound';
import type { BrowserVideoStatus } from '../../shared/browser-video';
import { useT } from '../i18n';
import { useConfirm } from './ConfirmDialog';

/**
 * Quality lives here rather than in the top bar because this is the moment it
 * is decided. In the bar it spent almost all of its time disabled — it cannot
 * be changed mid-share — and was read, if at all, long after the choice had
 * been made. What encodes it is chosen here too, for this screen alone (ADR
 * 0058); Settings only says what it starts as.
 */
export default function SourcePicker({
  onPick,
  onCancel,
  presetId,
  onPresetChange,
  second = false,
  encoder,
  sound,
  closing = false,
}: {
  onPick: (source: SourceInfo) => void;
  onCancel: () => void;
  presetId: string;
  onPresetChange: (id: string) => void;
  /** Choosing the second screen, beside one already shared (ADR 0058). */
  second?: boolean;
  /** GPU or CPU for this screen. Absent on a machine with only one of them. */
  encoder?: {
    gpu: boolean;
    onChange: (gpu: boolean) => void;
    /** The other screen has the one GPU encoder there is, so this uses the CPU. */
    gpuTaken: boolean;
  };
  /**
   * What is heard with a whole screen (ADR 0060); a window always sends its own
   * application's. Absent on a Mac, where every share carries the system's.
   */
  sound?: {
    value: ScreenSound;
    onChange: (sound: ScreenSound) => void;
  };
  /** Fading out: it stays on screen for that, and ignores clicks. */
  closing?: boolean;
}) {
  const t = useT();
  const [sources, setSources] = useState<SourceInfo[] | null>(null);
  const [soundApps, setSoundApps] = useState<SoundApp[]>([]);
  const [query, setQuery] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  // The web client on a phone or tablet: the browser has no getDisplayMedia, so
  // there is nothing to list. Absent in the desktop app (browserCapture is unset).
  const cannotShare =
    window.zoia.app.browserCapture === true &&
    typeof navigator.mediaDevices?.getDisplayMedia !== 'function';

  const handleRefresh = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      const list = await window.zoia.sources.list(true);
      setSources(list);
      setLoadError(null);
    } catch (err) {
      const message = (err instanceof Error ? err.message : String(err)).replace(
        /^Error invoking remote method '[^']+': (Error: )?/,
        '',
      );
      setSources((current) => {
        if (!current) setLoadError(message);
        return current;
      });
    } finally {
      setIsRefreshing(false);
    }
  };

  // Thumbnails came from a single call when the picker opened, so they were
  // a photograph of the moment it appeared — a window that changed, or was
  // opened afterwards, never showed it. The list is polled while the picker
  // is on screen instead.
  //
  // What is polled is `instant()`, not `list()`. Measured on this machine,
  // `desktopCapturer.getSources` with thumbnails takes 3.3 seconds, because a
  // thumbnail is a real capture of each window — about 630ms apiece. Naming
  // the same windows natively takes 8ms. So the list that arrives is the one
  // that is current, and `list()` is called alongside it only to keep the
  // thumbnail refresh turning over; its pictures are merged in by id as they
  // land, and a tile without one renders the blank placeholder meanwhile.
  //
  // That ordering is the point: when someone clicks Share they are waiting to
  // find a window, not to look at it.
  useEffect(() => {
    let cancelled = false;

    const load = () => {
      // Returns the warm cache immediately; refreshes behind it when stale.
      void window.zoia.sources.list().catch(() => {});
      void window.zoia.sources
        .soundApps()
        .then((apps) => !cancelled && setSoundApps(apps))
        .catch(() => {});
      return window.zoia.sources
        .instant()
        .then((list) => {
          if (!cancelled) {
            setSources(list);
            setLoadError(null);
          }
        })
        .catch((err) => {
          // Only surface a failure if there is nothing to show at all; a
          // refresh that fails while a good list is on screen is not worth
          // replacing it with an error.
          if (!cancelled) {
            setSources((current) => {
              // Electron prefixes errors thrown in main with the IPC channel
              // name, which means nothing to the person reading it.
              const message = (err instanceof Error ? err.message : String(err)).replace(
                /^Error invoking remote method '[^']+': (Error: )?/,
                '',
              );
              if (!current) setLoadError(message);
              return current;
            });
          }
        });
    };

    void load();
    const timer = setInterval(() => void load(), 1500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  const league = useMemo(() => findLeagueSources(sources ?? []), [sources]);
  const hasLeague = Boolean(league.game || league.client);

  const filtered = useMemo(() => {
    if (!sources) return [];
    const q = query.trim().toLowerCase();
    return q ? sources.filter((s) => s.name.toLowerCase().includes(q)) : sources;
  }, [sources, query]);

  const screens = filtered.filter((s) => s.kind === 'screen');
  const windows = filtered.filter((s) => s.kind === 'window');

  const heard = currentSound(sound?.value ?? null, soundApps);
  const pickScreen = (screen: SourceInfo) =>
    onPick({
      ...screen,
      sound: heard === null || heard === 'all' ? heard : heard.processId,
    });

  return (
    <div className={`picker-backdrop${closing ? ' closing' : ''}`} onClick={onCancel}>
      <div className="picker" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>{t(second ? 'picker.titleSecond' : 'picker.title')}</h2>
          <div className="picker-header-actions">
            <input
              autoFocus
              placeholder={t('picker.search')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button
              type="button"
              className={`picker-refresh-btn${isRefreshing ? ' refreshing' : ''}`}
              onClick={() => void handleRefresh()}
              title={t('picker.refresh')}
              aria-label={t('picker.refresh')}
              disabled={isRefreshing}
            >
              <IconRefresh />
            </button>
          </div>
        </header>

        {cannotShare && <p className="muted">{t('picker.cannotShare')}</p>}
        {loadError && <p className="error">{loadError}</p>}
        {!cannotShare && !sources && !loadError && <p className="muted">{t('picker.loading')}</p>}

        {sources && !cannotShare && (
          <div className="picker-body">
            {hasLeague && (
              <section className="picker-league-section">
                <div className="picker-league-banner">
                  <div className="picker-league-info">
                    <div className="picker-league-badge">
                      <span className="picker-league-icon">🎮</span>
                      <strong>League of Legends</strong>
                    </div>
                    <p className="picker-league-status">
                      {league.game ? t('picker.leagueInGame') : t('picker.leagueInClient')}
                    </p>
                    <span className="picker-league-tip">
                      💡 {t('picker.leagueTip').split('{mode}')[0]}
                      <strong>{t('picker.leagueBorderless')}</strong>
                      {t('picker.leagueTip').split('{mode}')[1]}
                    </span>
                  </div>
                  <button
                    className="picker-league-button"
                    onClick={() => onPick((league.game ?? league.client)!)}
                  >
                    {t('picker.leagueShare')}
                  </button>
                </div>
              </section>
            )}

            {screens.length > 0 && (
              <section>
                <div className="picker-screens-header">
                  <h3>{t('picker.screens')}</h3>
                  {sound && (
                    <SoundChoice value={heard} apps={soundApps} onChange={sound.onChange} />
                  )}
                </div>
                {sound && heard === 'all' && (
                  <p className="picker-sound-hint">{t('picker.soundAllHint')}</p>
                )}
                <div className="picker-grid">
                  {screens.map((s) => (
                    <SourceTile key={s.id} source={s} onClick={() => pickScreen(s)} />
                  ))}
                </div>
              </section>
            )}
            {windows.length > 0 && (
              <section>
                <h3>{t('picker.windows')}</h3>
                <div className="picker-grid">
                  {windows.map((s) => (
                    <SourceTile key={s.id} source={s} onClick={() => onPick(s)} />
                  ))}
                </div>
              </section>
            )}
            {filtered.length === 0 && <p className="muted">{t('picker.none')}</p>}

            <BrowserVideoNotice />

            <div className="picker-game-tip">
              <span className="picker-game-tip-icon">💡</span>
              <p className="picker-game-tip-text">
                {t('picker.gameTip')
                  .split(/({borderless}|{screen})/)
                  .map((part, i) => {
                    if (part === '{borderless}') {
                      return <strong key={i}>{t('picker.borderlessMode')}</strong>;
                    }
                    if (part === '{screen}') {
                      return <strong key={i}>{t('picker.screenMode')}</strong>;
                    }
                    return part;
                  })}
              </p>
            </div>
          </div>
        )}

        <footer className="picker-footer">
          <div className="picker-options">
            <label className="picker-option">
              <span>{t('picker.quality')}</span>
              <select value={presetId} onChange={(e) => onPresetChange(e.target.value)}>
                {QUALITY_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            {encoder && (
              <label
                className="picker-option"
                title={encoder.gpuTaken ? t('picker.encoderOneOnly') : undefined}
              >
                <span>{t('picker.encoder')}</span>
                <select
                  value={encoder.gpu && !encoder.gpuTaken ? 'gpu' : 'cpu'}
                  disabled={encoder.gpuTaken}
                  onChange={(e) => encoder.onChange(e.target.value === 'gpu')}
                >
                  <option value="gpu">{t('picker.encoderGpu')}</option>
                  <option value="cpu">{t('picker.encoderCpu')}</option>
                </select>
              </label>
            )}
          </div>

          <button onClick={onCancel}>{t('common.cancel')}</button>
        </footer>
      </div>
    </div>
  );
}

/**
 * Whether the open browsers will show their videos in the broadcast, with a
 * way to restart one that will not (src/shared/browser-video.ts). Checked
 * once when the picker opens, since reading the browsers' command lines
 * takes about a second, and again on request.
 */
function BrowserVideoNotice() {
  const t = useT();
  const { confirm, dialog } = useConfirm();
  const [statuses, setStatuses] = useState<BrowserVideoStatus[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [fixing, setFixing] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const supported = window.zoia.app.platform === 'win32';

  const check = useCallback(async () => {
    setChecking(true);
    try {
      setStatuses(await window.zoia.browserVideo.status());
    } catch (err) {
      console.warn('[browser-video] status failed:', err);
      setStatuses([]);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    if (supported) void check();
  }, [supported, check]);

  /** Turns the fix on, or with `on` false takes it away again; both restart the browser. */
  const fix = async (status: BrowserVideoStatus, on: boolean) => {
    const browser = status.name;
    const firefox = status.kind === 'firefox';
    const question = on
      ? firefox
        ? 'picker.browserVideoConfirmFirefox'
        : 'picker.browserVideoConfirm'
      : firefox
        ? 'picker.browserVideoUndoConfirmFirefox'
        : 'picker.browserVideoUndoConfirm';
    const yes = await confirm(
      t(question, { browser }),
      t('picker.browserVideoConfirmButton', { browser }),
    );
    if (!yes) return;
    setFixing(status.id);
    setMessage(null);
    try {
      const result = on
        ? await window.zoia.browserVideo.fix(status.id)
        : await window.zoia.browserVideo.undo(status.id);
      if (result.ok) {
        // The browser takes a moment to come back; check once it has.
        await new Promise((r) => setTimeout(r, 3000));
        await check();
      } else if (result.reason === 'still-running') {
        setMessage(t('picker.browserVideoStillRunning', { browser }));
      } else {
        setMessage(
          t('picker.browserVideoFailed', { browser, error: result.error ?? result.reason }),
        );
      }
    } finally {
      setFixing(null);
    }
  };

  if (!supported) return null;
  const running = (statuses ?? []).filter((s) => s.running);
  if (!checking && running.length === 0 && !message) return dialog;

  return (
    <div className="picker-browser-video">
      {checking && !statuses && <p className="muted">{t('picker.browserVideoChecking')}</p>}
      {running.map((s) =>
        s.ready ? (
          <div key={s.id} className="picker-browser-video-ready">
            <p>✓ {t('picker.browserVideoReady', { browser: s.name })}</p>
            <button
              type="button"
              className="picker-browser-video-undo"
              disabled={fixing !== null}
              onClick={() => void fix(s, false)}
            >
              {fixing === s.id
                ? t('picker.browserVideoFixing', { browser: s.name })
                : t('picker.browserVideoUndo')}
            </button>
          </div>
        ) : (
          <div key={s.id} className="picker-browser-video-warn">
            <p>⚠ {t('picker.browserVideoWarn', { browser: s.name })}</p>
            <div className="picker-browser-video-actions">
              <button type="button" disabled={fixing !== null} onClick={() => void fix(s, true)}>
                {fixing === s.id
                  ? t('picker.browserVideoFixing', { browser: s.name })
                  : t('picker.browserVideoFix', { browser: s.name })}
              </button>
              <button
                type="button"
                disabled={checking || fixing !== null}
                onClick={() => void check()}
              >
                {t('picker.browserVideoCheck')}
              </button>
            </div>
          </div>
        ),
      )}
      {message && <p className="error">{message}</p>}
      {dialog}
    </div>
  );
}

/** Longer titles are cut: the list opens as wide as its longest line. */
const MAX_TITLE = 48;

/** What is heard with a whole screen: nothing, everything but Zoia, or one application. */
function SoundChoice({
  value,
  apps,
  onChange,
}: {
  value: ScreenSound;
  apps: SoundApp[];
  onChange: (sound: ScreenSound) => void;
}) {
  const t = useT();
  const pick = (chosen: string) => {
    if (chosen === 'none') onChange(null);
    else if (chosen === 'all') onChange('all');
    else onChange(apps.find((a) => String(a.processId) === chosen) ?? null);
  };
  return (
    <label className="picker-option">
      <span>{t('picker.sound')}</span>
      <select
        value={value === null ? 'none' : value === 'all' ? 'all' : String(value.processId)}
        onChange={(e) => pick(e.target.value)}
      >
        <option value="none">{t('picker.soundNone')}</option>
        <option value="all">{t('picker.soundAll')}</option>
        {apps.length > 0 && (
          <optgroup label={t('picker.soundApps')}>
            {apps.map((app) => (
              <option key={app.processId} value={String(app.processId)}>
                {app.name} –{' '}
                {app.title.length > MAX_TITLE ? `${app.title.slice(0, MAX_TITLE)}…` : app.title}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </label>
  );
}

function SourceTile({ source, onClick }: { source: SourceInfo; onClick: () => void }) {
  const t = useT();
  const isGame = isLeagueGame(source);
  const isClient = isLeagueClient(source);

  return (
    <button className="picker-tile" onClick={onClick} title={source.name}>
      {source.thumbnailDataUrl ? (
        <img src={source.thumbnailDataUrl} alt="" />
      ) : (
        <div className="picker-tile-blank">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden="true"
          >
            <rect x="2" y="3" width="20" height="14" rx="2" />
            <line x1="8" y1="21" x2="16" y2="21" />
            <line x1="12" y1="17" x2="12" y2="21" />
          </svg>
        </div>
      )}
      <span>{source.name}</span>
      {isGame && <em className="picker-tile-badge">{t('picker.leagueGameBadge')}</em>}
      {isClient && <em className="picker-tile-badge">{t('picker.leagueClientBadge')}</em>}
      {/* On macOS no window has a PID here, yet every share carries system audio. */}
      {source.kind === 'window' &&
        source.processId === null &&
        window.zoia.app.platform === 'win32' && (
          <em className="picker-tile-warn">{t('picker.audioUnavailable')}</em>
        )}
    </button>
  );
}

function IconRefresh() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none">
      <path
        d="M20 12a8 8 0 1 1-2.34-5.66L20 8.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M20 3.5v5h-5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
