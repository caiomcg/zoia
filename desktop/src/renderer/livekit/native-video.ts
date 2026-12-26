/**
 * NVIDIA and AMD: a window captured and encoded by NVENC or AMF in the native
 * addon, sent on the room's own WebRTC connection.
 *
 * The ffmpeg + WHIP route put a muxer between audio and video, and it kept
 * stalling one on the other. This follows the shape Discord describes
 * instead: a hardware encoder, and audio and video as separate RTP streams on
 * one connection, synchronised by the receiver.
 *
 * Chromium has no way to accept an already-encoded frame directly, so a
 * placeholder track carries the timing: one tiny frame is written for every
 * frame NVENC produces, and native-transform.worker.ts replaces each encoded
 * placeholder with the NVENC frame before it is packetized.
 *
 * Intel stays on the ffmpeg route; macOS never gets here, because the native
 * addon is Windows-only.
 */

import { captureBorderEnabled } from '../capture-border';
import type { NativeVideoStats, ShareSlot } from '../../shared/ipc';
import { createSenderAdaptation, limitsFor } from './adaptive-bitrate';
import { isSending, setUplinkUser, uplinkShare } from './uplink-share';

interface TrackGenerator extends MediaStreamTrack {
  writable: WritableStream<VideoFrame>;
}

declare const MediaStreamTrackGenerator: {
  new (init: { kind: 'video' }): TrackGenerator;
};

/** The fields of an RTCIceCandidatePairStats this reads. */
interface CandidatePairStats {
  type: string;
  nominated?: boolean;
  state?: string;
  availableOutgoingBitrate?: number;
}

/** How often the capture's numbers go to the console. */
const REPORT_MS = 5000;

// The placeholder is never seen by anyone; it only has to be a valid frame.
const PLACEHOLDER_SIZE = 16;
const PLACEHOLDER_PIXELS = new Uint8Array(PLACEHOLDER_SIZE * PLACEHOLDER_SIZE * 4);

export interface NativeVideo {
  /** The placeholder track, to publish like any other video track. */
  track: MediaStreamTrack;
  /** What is actually being sent, decoded, for the sharer's own preview. Never published. */
  preview: MediaStreamTrack;
  /** Puts NVENC's frames in place of the placeholder's on this sender. */
  attach(sender: RTCRtpSender): void;
  /** Starts capture and encoding. Call after `attach`, so no frame goes out untransformed. */
  start(): Promise<{ width: number; height: number }>;
  /** The size being sent now: it follows the shared window when that is resized. */
  size(): { width: number; height: number };
  /** "nvenc" or "amf", once started. */
  encoder(): string;
  stop(): Promise<void>;
}

export function createNativeVideo(
  /** Which of the two screens this is: each has a capture of its own (ADR 0058). */
  slot: ShareSlot,
  /** A window by its handle, or a whole screen by its display id. */
  target: { hwnd: number } | { displayId: string },
  quality: { maxFramerate: number; maxBitrate: number; width: number; height: number },
  onError: (message: string) => void,
): NativeVideo {
  const generator = new MediaStreamTrackGenerator({ kind: 'video' });
  const writer = generator.writable.getWriter();
  const previewGenerator = new MediaStreamTrackGenerator({ kind: 'video' });
  const previewWriter = previewGenerator.writable.getWriter();
  const worker = new Worker(new URL('./native-transform.worker.ts', import.meta.url), {
    type: 'module',
  });
  let stopped = false;
  let started = false;
  let size = { width: 0, height: 0 };
  let encoderName = '';
  let sender: RTCRtpSender | null = null;
  let adaptTimer: ReturnType<typeof setInterval> | null = null;
  let reportTimer: ReturnType<typeof setInterval> | null = null;
  // Times the transform threw its queue away and waited for a keyframe (see
  // native-transform.worker.ts), and the frames that cost, since the last report.
  let queueResets = 0;
  let framesDiscarded = 0;

  worker.onmessage = (event: MessageEvent) => {
    const message = event.data as { type: string };
    if (message.type === 'tick') {
      writePlaceholder();
    } else if (message.type === 'preview') {
      const { frame } = event.data as { frame: VideoFrame };
      // Decoded from exactly what is sent, so its size is the stream's.
      size = { width: frame.displayWidth, height: frame.displayHeight };
      // A preview that cannot keep up skips frames rather than queue them.
      if (stopped || (previewWriter.desiredSize ?? 1) <= 0) frame.close();
      else previewWriter.write(frame).catch(() => frame.close());
    } else if (message.type === 'keyframe') {
      void window.zoia.nativeVideo.requestKeyframe(slot);
    } else if (message.type === 'reset') {
      queueResets += 1;
      framesDiscarded += (event.data as { frames: number }).frames;
    }
  };

  // A worker that fails to load leaves the transform doing nothing, which
  // looks like a black broadcast rather than an error.
  worker.onerror = (event) => {
    console.error('[native-video] transform worker failed:', event.message);
    if (!stopped) onError(`The video transform failed: ${event.message}`);
  };

  // NVENC frames go from the main process straight to the worker over a
  // MessagePort (see nativePort in main/index.ts); only this small tick per
  // frame comes back through the page, to write the placeholder.
  const writePlaceholder = () => {
    if (stopped) return;
    const placeholder = new VideoFrame(PLACEHOLDER_PIXELS, {
      format: 'RGBA',
      codedWidth: PLACEHOLDER_SIZE,
      codedHeight: PLACEHOLDER_SIZE,
      timestamp: Math.round(performance.now() * 1000),
    });
    writer.write(placeholder).catch(() => placeholder.close());
  };
  const onPort = (event: MessageEvent) => {
    const data = event.data as { type?: string; slot?: ShareSlot } | null;
    if (event.source !== window || data?.type !== 'zoia:native-video-port') return;
    if (data.slot !== slot) return;
    const [port] = event.ports;
    if (port) worker.postMessage({ type: 'port' }, [port]);
  };
  window.addEventListener('message', onPort);
  const offError = window.zoia.nativeVideo.onError(slot, (message) => {
    if (!stopped) onError(message);
  });

  let attached = false;
  const attachTo = (target: RTCRtpSender) => {
    if (attached) return;
    attached = true;
    sender = target;
    target.transform = new RTCRtpScriptTransform(worker, { role: 'sender' });
  };

  /**
   * Fits the hardware encoder to Chromium's estimate of the uplink, once a
   * second (see adaptive-bitrate.ts). Chromium paces and retransmits what goes
   * out but cannot slow an encoder it does not own, so without this the
   * preset's bitrate went out whatever the link could carry.
   */
  const startAdapting = () => {
    const controller = createSenderAdaptation(limitsFor(quality.maxBitrate), performance.now());
    let busy = false;
    setUplinkUser(slot, { max: quality.maxBitrate, active: () => isSending(sender ?? undefined) });
    adaptTimer = setInterval(() => {
      if (stopped || busy || !sender) return;
      busy = true;
      // Dynacast switches the layer off while nobody watches; the estimate
      // then measures nothing and must not steer the encoder.
      const sending = isSending(sender);
      void sender
        .getStats()
        .then(async (report) => {
          let available: number | undefined;
          report.forEach((stat: CandidatePairStats) => {
            if (
              stat.type === 'candidate-pair' &&
              (stat.nominated || stat.state === 'succeeded') &&
              typeof stat.availableOutgoingBitrate === 'number'
            ) {
              // The whole connection's; the other screen needs its part.
              available = stat.availableOutgoingBitrate * uplinkShare(slot);
            }
          });
          const current = controller.current;
          const next = controller.step(available, performance.now(), sending);
          if (next === current || stopped) return;
          await window.zoia.nativeVideo.setBitrate(slot, next);
          console.log(
            `[native-video ${slot}] bitrate ${(current / 1e6).toFixed(1)} -> ${(next / 1e6).toFixed(1)} Mbps ` +
              `(estimate ${((available ?? 0) / 1e6).toFixed(1)}, ceiling ${(controller.ceiling / 1e6).toFixed(1)})`,
          );
        })
        .catch((err: unknown) => {
          // An encoder that will not change rate keeps the preset's, as before.
          console.warn('[native-video] bitrate adaptation stopped:', err);
          if (adaptTimer) clearInterval(adaptTimer);
          adaptTimer = null;
        })
        .finally(() => {
          busy = false;
        });
    }, 1000);
  };

  /**
   * Where the frames went, every few seconds, into the console — the one log a
   * tester can open in the packaged app. A broadcast that hitches looks the
   * same from outside whatever the cause; these numbers tell them apart:
   * Windows delivering fewer frames than the preset asks for, the GPU keeping
   * the encoder waiting (a slow encode, a long gap), or Chromium dropping
   * placeholders until the transform has to start again from a keyframe.
   */
  const startReporting = () => {
    let previous: NativeVideoStats | null = null;
    let previousAt = performance.now();
    reportTimer = setInterval(() => {
      void window.zoia.nativeVideo
        .stats(slot)
        .then((current) => {
          const now = performance.now();
          if (stopped || !current) return;
          if (previous) {
            const seconds = (now - previousAt) / 1000;
            const encoded = current.framesArrived - previous.framesArrived;
            const average = encoded > 0 ? (current.encodeMs - previous.encodeMs) / encoded : 0;
            console.log(
              `[native-video ${slot}] windows delivered ` +
                `${((current.framesOffered - previous.framesOffered) / seconds).toFixed(1)} fps, ` +
                `encoded ${(encoded / seconds).toFixed(1)} fps, ` +
                `encode avg ${average.toFixed(1)}ms max ${current.maxEncodeMs.toFixed(1)}ms, ` +
                `longest gap ${current.maxGapMs.toFixed(0)}ms, ` +
                `${queueResets} queue resets (${framesDiscarded} frames discarded)`,
            );
          }
          previous = current;
          previousAt = now;
          queueResets = 0;
          framesDiscarded = 0;
        })
        .catch(() => {});
    }, REPORT_MS);
  };

  // Chromium only runs frames through a sender's transform if it is set
  // before the connection negotiates that sender; set afterwards, it is
  // created but never fed, and the placeholder itself goes out. LiveKit
  // creates the sender inside publishTrack and negotiates straight after, so
  // the transform is attached at the moment the transceiver is added.
  const originalAddTransceiver = RTCPeerConnection.prototype.addTransceiver;
  // Only its own wrapper: this one stopping must not take away one the other
  // screen has just put there and is about to need.
  const restoreAddTransceiver = () => {
    if (RTCPeerConnection.prototype.addTransceiver === waitForTransceiver) {
      RTCPeerConnection.prototype.addTransceiver = originalAddTransceiver;
    }
  };
  function waitForTransceiver(
    this: RTCPeerConnection,
    trackOrKind: MediaStreamTrack | string,
    init?: RTCRtpTransceiverInit,
  ) {
    const transceiver = originalAddTransceiver.call(this, trackOrKind, init);
    if (trackOrKind === generator) {
      restoreAddTransceiver();
      attachTo(transceiver.sender);
    }
    return transceiver;
  }
  RTCPeerConnection.prototype.addTransceiver = waitForTransceiver;

  return {
    track: generator,
    preview: previewGenerator,
    attach(sender) {
      // Only if the sender was not created through addTransceiver above.
      restoreAddTransceiver();
      attachTo(sender);
    },
    size: () => size,
    encoder: () => encoderName,
    async start() {
      started = true;
      const info = await window.zoia.nativeVideo.start(slot, {
        hwnd: 'hwnd' in target ? target.hwnd : null,
        displayId: 'displayId' in target ? target.displayId : null,
        framerate: quality.maxFramerate,
        bitrate: quality.maxBitrate,
        maxWidth: quality.width,
        maxHeight: quality.height,
        showBorder: captureBorderEnabled(),
      });
      size = { width: info.width, height: info.height };
      encoderName = info.encoder;
      console.log(
        `[native-video ${slot}] ${info.encoder} at ${info.width}x${info.height}, ` +
          `GPU priority ${info.gpuPriority}`,
      );
      startAdapting();
      startReporting();
      return size;
    },
    async stop() {
      if (stopped) return;
      stopped = true;
      if (adaptTimer) clearInterval(adaptTimer);
      adaptTimer = null;
      setUplinkUser(slot, null);
      if (reportTimer) clearInterval(reportTimer);
      reportTimer = null;
      restoreAddTransceiver();
      window.removeEventListener('message', onPort);
      offError();
      if (started) await window.zoia.nativeVideo.stop(slot).catch(() => {});
      await writer.close().catch(() => {});
      await previewWriter.close().catch(() => {});
      generator.stop();
      previewGenerator.stop();
      worker.terminate();
    },
  };
}
