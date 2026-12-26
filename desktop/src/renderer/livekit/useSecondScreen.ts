/**
 * The second screen one person may share beside the first (ADR 0058): a film
 * in one window while you play in another, each watched, heard and stopped on
 * its own.
 *
 * It goes out on the same connection as the first, from the same person, so
 * the server has nothing to grant or know. Encoded on the GPU or by Chromium,
 * as chosen for it when it started, whatever the first one uses.
 */

import { useCallback, useRef, useState, type RefObject } from 'react';
import { LocalAudioTrack, LocalVideoTrack, Track, type Room } from 'livekit-client';
import { SECOND_SHARE, type SourceInfo } from '../../shared/ipc';
import { createCaptureAudioTrack, type CaptureTrackHandle } from '../audio/capture-track';
import { tNow } from '../i18n';
import { createNativeVideo } from './native-video';
import { replacementWindow } from './replacement-window';
import {
  DEFAULT_SEND_AUDIO,
  SCREEN_AUDIO_OPTIONS,
  captureDisplay,
  isMac,
  nativeTargetOf,
  screenVideoOptions,
  type ScreenQuality,
  type SendAudio,
} from './screen-publish';
import { isSending, setUplinkUser } from './uplink-share';
import { SECOND_TRACK, type SourceLabel } from './views';

/** Groups the picture and its sound, so receivers keep the two in step. */
const STREAM = 'second-screen';
/** A connection already gone may never answer an unpublish; do not wait for it. */
const UNPUBLISH_TIMEOUT_MS = 3000;

export type SecondScreenState = 'idle' | 'starting' | 'live';

/** What is being shared: for its row in the live card. */
export interface SecondScreenInfo {
  source: SourceInfo;
  since: number;
  /** Encoded by NVENC or AMF rather than by Chromium. */
  gpu: boolean;
}

interface OpenScreen {
  source: SourceInfo;
  gpu: boolean;
  /** What the sharer sees of it. */
  preview: LocalVideoTrack;
  audio: { track: LocalAudioTrack; capture: CaptureTrackHandle } | null;
  /** Something worth telling the sharer about its sound. */
  warning: string | null;
  close(): Promise<void>;
}

/** Captures and publishes one screen. On failure nothing is left running. */
async function openScreen(
  room: Room,
  source: SourceInfo,
  quality: ScreenQuality,
  options: {
    gpu: boolean;
    sendAudio: SendAudio;
    /** The process whose sound the first screen already sends, if any. */
    soundTaken: number | null;
    onEnded: () => void;
  },
): Promise<OpenScreen> {
  const undo: (() => Promise<unknown> | void)[] = [];
  const close = async () => {
    // Together, and the unpublishing first: the capture must be gone before
    // this slot is used again, whatever the room answers.
    await Promise.all(
      undo
        .splice(0)
        .map(async (step) => step())
        .map((p) => p.catch(() => {})),
    );
  };
  const publish = async (
    track: LocalVideoTrack | LocalAudioTrack,
    publishOptions: Parameters<typeof room.localParticipant.publishTrack>[1],
  ) => {
    undo.unshift(() =>
      Promise.race([
        room.localParticipant.unpublishTrack(track, true),
        new Promise((resolve) => setTimeout(resolve, UNPUBLISH_TIMEOUT_MS)),
      ]),
    );
    await room.localParticipant.publishTrack(track, {
      ...publishOptions,
      name: SECOND_TRACK,
      stream: STREAM,
    });
  };

  try {
    const target = options.gpu ? nativeTargetOf(source) : null;
    const native = target
      ? createNativeVideo(SECOND_SHARE, target, quality, (message) => {
          console.warn('[second-screen] capture failed:', message);
          options.onEnded();
        })
      : null;
    let mediaTrack: MediaStreamTrack;
    if (native) {
      undo.push(() => native.stop());
      mediaTrack = native.track;
    } else {
      const stream = await captureDisplay(source, quality);
      undo.push(() => stream.getTracks().forEach((track) => track.stop()));
      const [displayTrack] = stream.getVideoTracks();
      if (!displayTrack) throw new Error(tNow('room.noVideoTrack'));
      mediaTrack = displayTrack;
      // Keeps a hardware encoder in play where there is one; see startBroadcast.
      mediaTrack.contentHint = 'motion';
      // Only when it ends by itself: stopping the track here says nothing.
      mediaTrack.addEventListener('ended', options.onEnded);
    }

    const track = new LocalVideoTrack(mediaTrack, undefined, false);
    track.source = Track.Source.Camera;
    await publish(track, screenVideoOptions(quality, native !== null, Track.Source.Camera));
    if (native) {
      // Before any frame exists, so none goes out as the placeholder.
      if (!track.sender) throw new Error('The published track has no sender.');
      native.attach(track.sender);
      await native.start();
    } else {
      // The first screen's hardware encoder leaves room for this one.
      setUplinkUser(SECOND_SHARE, {
        max: quality.maxBitrate,
        active: () => isSending(track.sender),
      });
      undo.push(() => setUplinkUser(SECOND_SHARE, null));
    }

    // Its sound is a step of its own: a window with no audio to capture must
    // not take down a picture that is already live.
    let audio: OpenScreen['audio'] = null;
    let warning: string | null = null;
    if (isMac || (source.processId !== null && source.processId === options.soundTaken)) {
      // A Mac has only the system's sound, which the first screen sends; and
      // two windows of one browser share a single process, so its sound would
      // be heard twice by anyone watching both.
      warning = tNow('room.secondSoundShared');
    } else if (source.kind !== 'window' || source.processId === null) {
      warning = tNow(source.kind === 'window' ? 'room.windowNoAudio' : 'room.screenNoAudio');
    } else {
      try {
        const capture = await createCaptureAudioTrack(SECOND_SHARE, source.processId);
        undo.push(() => capture.stop());
        const audioTrack = new LocalAudioTrack(capture.track, undefined, false);
        audioTrack.source = Track.Source.ScreenShareAudio;
        capture.setSendGain(options.sendAudio.volume);
        await publish(audioTrack, SCREEN_AUDIO_OPTIONS);
        if (options.sendAudio.muted) await audioTrack.mute();
        audio = { track: audioTrack, capture };
      } catch (err) {
        warning = tNow('room.audioFailed', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return {
      source,
      gpu: native !== null,
      // The native path publishes a placeholder; its picture is the encoder's
      // own output, decoded.
      preview: native ? new LocalVideoTrack(native.preview, undefined, false) : track,
      audio,
      warning,
      close,
    };
  } catch (err) {
    await close();
    throw err;
  }
}

export function useSecondScreen({
  roomRef,
  onLabel,
  soundTaken,
  releaseStage,
}: {
  roomRef: RefObject<Room | null>;
  /** What it shows changed: viewers read its name from the room. Null once it stops. */
  onLabel: (label: SourceLabel | null) => Promise<void>;
  /** The process whose sound the first screen sends now, if any. */
  soundTaken: () => number | null;
  /** Gives the stage back, unless something else this person shares needs it. */
  releaseStage: () => Promise<void>;
}) {
  const [state, setState] = useState<SecondScreenState>('idle');
  const [info, setInfo] = useState<SecondScreenInfo | null>(null);
  const [track, setTrack] = useState<LocalVideoTrack | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [sendingAudio, setSendingAudio] = useState(false);
  const [sendAudio, setSendAudioState] = useState(DEFAULT_SEND_AUDIO);
  const sendAudioRef = useRef(DEFAULT_SEND_AUDIO);

  const openRef = useRef<OpenScreen | null>(null);
  // From the moment it is asked for until it is stopped: the stage is held.
  const activeRef = useRef(false);
  // Bumped by every start and stop, so one that was overtaken knows it.
  const attemptRef = useRef(0);
  // Starts and stops run one at a time: they share one capture slot, and a
  // stop still closing the old capture would close the new one with it.
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const titleTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startRef = useRef<typeof start | null>(null);

  const enqueue = useCallback(<T>(work: () => Promise<T>): Promise<T> => {
    const next = queueRef.current.then(work, work);
    queueRef.current = next.catch(() => {});
    return next;
  }, []);

  const closeOpen = useCallback(async () => {
    if (titleTimerRef.current) clearInterval(titleTimerRef.current);
    titleTimerRef.current = null;
    const open = openRef.current;
    openRef.current = null;
    await open?.close();
  }, []);

  const stop = useCallback((): Promise<void> => {
    const attempt = ++attemptRef.current;
    activeRef.current = false;
    setState('idle');
    setInfo(null);
    setTrack(null);
    setWarning(null);
    setSendingAudio(false);
    sendAudioRef.current = DEFAULT_SEND_AUDIO;
    setSendAudioState(DEFAULT_SEND_AUDIO);
    return enqueue(async () => {
      await closeOpen();
      if (attempt !== attemptRef.current) return;
      await onLabel(null).catch(() => {});
      await releaseStage();
    });
  }, [enqueue, closeOpen, onLabel, releaseStage]);

  /** Shares this, in place of what the second screen showed before, if anything. */
  const start = useCallback(
    (source: SourceInfo, quality: ScreenQuality, gpu: boolean): Promise<boolean> => {
      const attempt = ++attemptRef.current;
      const current = () => attempt === attemptRef.current;
      activeRef.current = true;
      setError(null);
      setWarning(null);
      setState('starting');

      return enqueue(async () => {
        if (!current()) return false;
        try {
          const claim = await window.zoia.stage.claim();
          if (!claim.ok) throw new Error(tNow('room.couldNotStart'));
          await closeOpen();
          setTrack(null);
          setSendingAudio(false);
          const room = roomRef.current;
          if (!room) throw new Error(tNow('room.notConnected'));

          // Windows open now are not replacements for this one, should it close.
          const known = new Set(
            (await window.zoia.sources.windows().catch(() => [])).map((w) => w.id),
          );
          const label = { sourceName: source.name, sourceKind: source.kind };
          await onLabel(label);

          let open: OpenScreen | null = null;
          // It can end while still opening, before there is anything to compare.
          let ended = false;
          const onEnded = () => {
            ended = true;
            if (open && openRef.current === open) void follow();
          };
          const follow = async () => {
            const next = source.kind === 'window' ? await replacementWindow(source, known) : null;
            if (!current()) return;
            if (next) await startRef.current?.(next, quality, gpu);
            else await stop();
          };
          const attemptOpen = (onGpu: boolean) =>
            openScreen(room, source, quality, {
              gpu: onGpu,
              sendAudio: sendAudioRef.current,
              soundTaken: soundTaken(),
              onEnded,
            });
          let fellBack = false;
          try {
            open = await attemptOpen(gpu);
          } catch (err) {
            if (!gpu || !current()) throw err;
            console.warn('[second-screen] GPU failed, encoding on the CPU:', err);
            fellBack = true;
            ended = false;
            open = await attemptOpen(false);
          }
          if (!current()) {
            await open.close();
            return false;
          }

          const opened = open;
          openRef.current = opened;
          setTrack(opened.preview);
          setSendingAudio(opened.audio !== null);
          setWarning(fellBack ? tNow('room.secondOnCpu') : opened.warning);
          setInfo((previous) => ({
            source,
            since: previous?.since ?? Date.now(),
            gpu: opened.gpu,
          }));
          setState('live');

          // A window's title moves on, as the first screen's does.
          const hwnd = source.kind === 'window' ? source.hwnd : null;
          if (hwnd !== null) {
            let name = source.name;
            titleTimerRef.current = setInterval(() => {
              void window.zoia.sources.title(hwnd).then((title) => {
                if (!title || title === name || openRef.current !== opened) return;
                name = title;
                setInfo((now) => now && { ...now, source: { ...now.source, name: title } });
                void onLabel({ sourceName: title, sourceKind: source.kind }).catch(() => {});
              });
            }, 3000);
          }
          if (ended) void follow();
          return true;
        } catch (err) {
          if (!current()) return false;
          void stop();
          setError(err instanceof Error ? err.message : String(err));
          return false;
        }
      });
    },
    [enqueue, closeOpen, stop, onLabel, roomRef, soundTaken],
  );
  startRef.current = start;

  /** Sets what viewers hear of it. Kept across a switch, reset by a stop. */
  const setSendAudio = useCallback(async (next: SendAudio) => {
    const previous = sendAudioRef.current;
    sendAudioRef.current = next;
    setSendAudioState(next);
    const audio = openRef.current?.audio;
    if (!audio) return;
    audio.capture.setSendGain(next.volume);
    if (next.muted !== previous.muted) {
      await (next.muted ? audio.track.mute() : audio.track.unmute());
    }
  }, []);

  /** The process whose sound it sends now, so the first screen does not send it too. */
  const audioProcess = useCallback(() => {
    const open = openRef.current;
    return open?.audio ? open.source.processId : null;
  }, []);

  return {
    state,
    info,
    track,
    error,
    warning,
    sendingAudio,
    sendAudio,
    setSendAudio,
    start,
    stop,
    isActive: useCallback(() => activeRef.current, []),
    audioProcess,
  };
}
