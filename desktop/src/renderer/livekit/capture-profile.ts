/**
 * How a broadcast is captured on the machine it runs on, decided once instead
 * of asked about at every step of `startBroadcast`.
 *
 * Three machines capture a screen three different ways, and each way changes
 * what is true downstream: whether the GPU encoder may be used, whether a
 * second simulcast layer is affordable, what the display stream is asked for
 * in audio, and what to tell the person when there is none:
 *
 * - `windows`: WGC and NVENC/AMF, and per-application audio from WASAPI.
 * - `mac`: ScreenCaptureKit; system audio comes with the display stream.
 * - `browser`: the web client. `getDisplayMedia` opens the browser's own
 *   picker, and sound exists only if the person ticks "share audio".
 *
 * Kept free of React and of `window` so the rules can be tested. The hook
 * asks a profile; it does not compare platform names.
 */

import type { SourceInfo } from '../../shared/ipc';
import { soundOf } from '../../shared/share-sound.ts';
import type { MessageKey } from '../../shared/i18n/en';

export type CaptureProfileName = 'windows' | 'mac' | 'browser';

/** What the audio step does for a source, given whether the display stream brought audio. */
export type AudioPlan =
  { use: 'display-stream' } | { use: 'process-capture' } | { use: 'none'; warning: MessageKey };

export interface CaptureProfile {
  readonly name: CaptureProfileName;
  /** The GPU encoder (NVENC/AMF) can take the video instead of Chromium. */
  readonly gpuVideo: boolean;
  /** Publish a low layer beside the full one (see the macOS note in useRoom). */
  readonly simulcast: boolean;
  /** Audio to ask `getDisplayMedia` for, or none when it is captured another way. */
  readonly displayAudio: MediaTrackConstraints | null;
  audioPlan(
    source: Pick<SourceInfo, 'kind' | 'processId' | 'sound'>,
    displayAudio: boolean,
  ): AudioPlan;
}

/** Music, not a microphone: stereo, with none of the voice processing. */
const UNPROCESSED_STEREO = {
  channelCount: 2,
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
} as MediaTrackConstraints;

const windows: CaptureProfile = {
  name: 'windows',
  gpuVideo: true,
  simulcast: true,
  displayAudio: null,
  audioPlan(source) {
    // A window sends its own application's sound; a screen sends the one
    // chosen for it, if any (ADR 0060). Without either there is nothing to isolate.
    if (soundOf(source as SourceInfo) !== null) return { use: 'process-capture' };
    return {
      use: 'none',
      warning: source.kind === 'window' ? 'room.windowNoAudio' : 'room.screenNoAudio',
    };
  },
};

const mac: CaptureProfile = {
  name: 'mac',
  gpuVideo: false,
  simulcast: false,
  // restrictOwnAudio removes Zoia's own playback, or viewers hear themselves (ADR 0025).
  displayAudio: { ...UNPROCESSED_STEREO, restrictOwnAudio: true } as MediaTrackConstraints,
  audioPlan: (_source, displayAudio) =>
    displayAudio ? { use: 'display-stream' } : { use: 'none', warning: 'room.macNoAudio' },
};

const browser: CaptureProfile = {
  name: 'browser',
  gpuVideo: false,
  simulcast: true,
  displayAudio: UNPROCESSED_STEREO,
  audioPlan: (_source, displayAudio) =>
    displayAudio ? { use: 'display-stream' } : { use: 'none', warning: 'room.browserNoAudio' },
};

const PROFILES: Record<CaptureProfileName, CaptureProfile> = { windows, mac, browser };

/**
 * The profile for a host. The browser is told apart by what the host says it
 * does (`browserCapture`), never by the platform name it reports.
 */
export function captureProfile(app: {
  platform: string;
  browserCapture?: boolean;
}): CaptureProfile {
  if (app.browserCapture === true) return PROFILES.browser;
  return app.platform === 'darwin' ? PROFILES.mac : PROFILES.windows;
}
