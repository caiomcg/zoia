/**
 * How a shared screen is captured by Chromium and published, whichever of the
 * two it is (ADR 0058).
 */

import { AudioPresets, ScreenSharePresets, Track, type TrackPublishOptions } from 'livekit-client';
import type { SourceInfo } from '../../shared/ipc';
import type { ShareSound } from '../../shared/share-sound';
import { tNow } from '../i18n';
import { captureProfile } from './capture-profile';

/** How this host captures a screen, decided once (see capture-profile.ts). */
export const hostCapture = captureProfile(window.zoia.app);

/** macOS: audio from ScreenCaptureKit's loopback, and a single video layer. */
export const isMac = hostCapture.name === 'mac';

export interface ScreenQuality {
  width: number;
  height: number;
  maxFramerate: number;
  maxBitrate: number;
  codec: string;
}

/** What viewers hear of a screen's sound, set by whoever shares it. */
export interface SendAudio {
  volume: number;
  muted: boolean;
}

export const DEFAULT_SEND_AUDIO: SendAudio = { volume: 1, muted: false };

/**
 * The one extra layer every in-app broadcast sends. Thumbnails and the "low"
 * quality setting take it; without it there is only the full stream, and
 * asking for a lower quality does nothing. Costs the broadcaster ~400 kbps.
 */
const LOW_LAYER = [ScreenSharePresets.h360fps15];

let capturing: Promise<unknown> = Promise.resolve();

/**
 * Captures exactly this source through Chromium. The main process answers
 * getDisplayMedia() with whatever was selected last, so naming the source and
 * asking for it are one step that nothing else may come between: two shares
 * starting together could otherwise send a window nobody chose.
 */
export function captureDisplay(
  source: SourceInfo,
  quality: ScreenQuality,
  { audio = null }: { audio?: MediaTrackConstraints | null } = {},
): Promise<MediaStream> {
  const capture = async () => {
    await window.zoia.sources.select({
      id: source.id,
      name: source.name,
      processId: source.processId,
    });
    // Resolved by the main-process display-media handler — no native picker
    // appears. Without explicit constraints Chromium picks its own (often
    // lower) resolution and frame rate for screen capture.
    return navigator.mediaDevices.getDisplayMedia({
      video: {
        width: { ideal: quality.width },
        height: { ideal: quality.height },
        frameRate: { ideal: quality.maxFramerate },
      },
      // Where audio rides on the display stream, the profile says what to ask
      // for. macOS has no per-application capture to lean on, so it comes as
      // ScreenCaptureKit's system loopback. Measured on macOS 26: without
      // these constraints it arrives mono, with echo cancellation, noise
      // suppression and AGC all on — wrong for music or a game — and it
      // includes Zoia's own playback (restrictOwnAudio removes that, peak
      // 0.80 -> 0.00). A browser has no loopback: it offers the tab's or the
      // system's sound in its own picker, if "share audio" is ticked.
      ...(audio && { audio }),
    });
  };
  const next = capturing.then(capture, capture);
  capturing = next.catch(() => {});
  return next;
}

/**
 * The window or screen as the native capture names it, or null when it can
 * only be captured by Chromium.
 */
export function nativeTargetOf(
  source: SourceInfo,
): { hwnd: number } | { displayId: string } | null {
  if (!hostCapture.gpuVideo) return null;
  if (source.kind === 'window') return source.hwnd !== null ? { hwnd: source.hwnd } : null;
  return source.displayId ? { displayId: source.displayId } : null;
}

export function screenVideoOptions(
  quality: ScreenQuality,
  native: boolean,
  /** The second screen goes out as a Camera, for older viewers' sake; see SECOND_TRACK. */
  source: Track.Source.ScreenShare | Track.Source.Camera = Track.Source.ScreenShare,
): TrackPublishOptions {
  // Without an explicit encoding, LiveKit falls back to a conservative
  // default bitrate meant for camera video — on a desktop/text-heavy
  // screen share that reads as laggy and blurry. maintain-resolution
  // sheds frame rate before resolution under pressure, the right
  // tradeoff for anything with text in it.
  const encoding = { maxBitrate: quality.maxBitrate, maxFramerate: quality.maxFramerate };
  // No simulcast on macOS. Measured there (Electron 44, M1): a single
  // H.264 layer is encoded by VideoToolbox, but the moment a second
  // layer is added Chromium moves *both* to OpenH264 in software, which
  // showed up as skipped frames and 25–50fps against a 58fps target.
  // Viewers lose the 360p layer and always get the full one.
  // One layer for native video: its frames are NVENC's, and a second
  // layer would be the placeholder's.
  const simulcast = hostCapture.simulcast && !native;
  return {
    source,
    simulcast,
    // LiveKit reads one or the other, by the source.
    ...(simulcast && { screenShareSimulcastLayers: LOW_LAYER, videoSimulcastLayers: LOW_LAYER }),
    degradationPreference: 'maintain-resolution',
    videoEncoding: encoding,
    screenShareEncoding: encoding,
    videoCodec: native ? 'h264' : (quality.codec as 'h264' | 'vp8' | 'vp9' | 'av1'),
  };
}

/**
 * Why a screen goes out silent beside one whose sound overlaps its own. Two
 * windows of one browser are one process and one sound, so the other already
 * sends all of it; everything beside one application is more than the other
 * sends, but would repeat that part.
 */
export function overlapWarning(sound: ShareSound, taken: ShareSound): string {
  return tNow(
    sound === 'all' && taken !== 'all' ? 'room.soundWouldRepeat' : 'room.secondSoundShared',
  );
}

/**
 * Published as music, not as a microphone. LiveKit's defaults are
 * for voice: 48kbps, stereo not negotiated, and DTX, which stops
 * sending when the signal goes quiet and has the receiver fill in
 * comfort noise — heard as crackle and cut-outs in a game's or a
 * song's quiet passages. Reported as crackling on a Radeon the day
 * it moved to this path; through ffmpeg its audio had gone out as
 * 128kbps stereo Opus with no DTX, which is what this restores.
 * RED stays on: redundant packets are what carry audio through loss.
 */
export const SCREEN_AUDIO_OPTIONS: TrackPublishOptions = {
  source: Track.Source.ScreenShareAudio,
  audioPreset: AudioPresets.musicHighQualityStereo,
  forceStereo: true,
  dtx: false,
};
