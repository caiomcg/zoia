/**
 * Per-application audio, via real WASAPI process-loopback capture — proven
 * standalone against a live process before any of this plumbing was written
 * (see docs/adr; a raw PCM capture from a real Chrome PID, saved to a WAV
 * file and confirmed non-silent). This module is just the wiring: take what
 * loopback-capture hands us and get it to the renderer.
 *
 * PCM chunks are S16LE, stereo, 48kHz (loopback-capture's documented format)
 * and are sent to the renderer over the ordinary webContents.send channel —
 * not a MessagePort. At ~100 chunks/sec of a few KB each this is well within
 * what Electron's structured-clone IPC handles; a zero-copy transfer is not
 * worth the added complexity unless profiling says otherwise.
 */

import type { BrowserWindow } from 'electron';
import { createRequire } from 'node:module';
import { silenceToFillMs } from './audio-gaps';
import { BYTES_PER_MS } from './media-clock';
import { createTurns, findWebviews } from './webview-audio';
import { IPC, type ShareSlot } from '../shared/ipc';

interface LoopbackCaptureInstance {
  /** With `includeProcessTree` false: everything *except* that process and its children. */
  start(processId: number, includeProcessTree: boolean, callback: (chunk: Buffer) => void): void;
  stop(): void;
}

// `import * as loopbackCaptureModule from 'loopback-capture'` produced a
// LoopbackCaptureCtor that was `undefined` at runtime — "TypeError:
// LoopbackCaptureCtor is not a constructor" — even though the .d.ts (wrongly,
// as it turns out doubly wrong) suggested a value existed to cast. The real
// cause: loopback-capture ships a bundled, minified dist/index.cjs, and
// Node's ESM-importing-CJS interop only statically detects named exports
// from source simple enough for cjs-module-lexer to analyze; a minified
// bundle isn't, so only the namespace's `.default` (the real module.exports)
// comes through reliably.
//
// Rather than guess at the interop shape a second time, this uses
// createRequire to get a plain, real CommonJS `require` — the exact call a
// standalone script used to capture genuine, non-silent audio from a live
// process on this machine (verified: saved to a WAV file, confirmed
// non-silent — see the runbook). Same code path, not a new guess.
const requireNative = createRequire(import.meta.url);

type LoopbackCaptureCtor = new () => LoopbackCaptureInstance;

// Loaded on first use, not at import: loopback-capture is WASAPI and is an
// optional dependency that npm skips entirely on macOS. Requiring it at module
// scope took the whole main process down with it there.
let LoopbackCaptureCtor: LoopbackCaptureCtor | null = null;

function loadCtor(): LoopbackCaptureCtor {
  if (process.platform !== 'win32') {
    throw new Error('Application audio capture is only available on Windows.');
  }
  LoopbackCaptureCtor ??= (
    requireNative('loopback-capture') as { LoopbackCapture: LoopbackCaptureCtor }
  ).LoopbackCapture;
  return LoopbackCaptureCtor;
}

/** Whether a window share can carry its application's audio on this OS. */
export const perAppAudioSupported = process.platform === 'win32';

/** One capture for each screen shared: each carries its own application's sound (ADR 0058). */
const captures = new Map<
  ShareSlot,
  {
    capture: LoopbackCaptureInstance;
    /** The app's WebView2, captured beside it (see webview-audio.ts). */
    webviews: LoopbackCaptureInstance[];
    gapTimer: ReturnType<typeof setInterval> | null;
  }
>();

export function isRunning(): boolean {
  return captures.size > 0;
}

const GAP_CHECK_MS = 20;
const CAPTURE_STATS_MS = 5000;

/**
 * Starts capturing one process's audio, or with 'all' everything the computer
 * plays except Zoia. The slot's previous capture is stopped first; the other
 * slot's carries on.
 *
 * `sink` decides where the captured PCM goes. The Chromium path relays it to
 * the renderer over IPC; the NVENC path writes it straight into ffmpeg's
 * stdin, so ffmpeg timestamps audio and video off one clock instead of two.
 */
export function startCapture(
  slot: ShareSlot,
  win: BrowserWindow,
  sound: number | 'all',
  sink?: (chunk: Buffer) => void,
): void {
  stopCapture(slot);

  const Ctor = loadCtor();
  const capture = new Ctor();
  let gapTimer: ReturnType<typeof setInterval> | null = null;

  // Wall-clock time the audio relayed so far reaches (see audio-gaps.ts), and
  // what the log reports every few seconds: how much of real time arrived,
  // and how much had to be filled.
  let coveredUntil = 0;
  let receivedMs = 0;
  let filledMs = 0;
  let gaps = 0;
  let statsSince = performance.now();
  const relay = (chunk: Buffer) => {
    if (!win.isDestroyed()) win.webContents.send(IPC.audioChunk, slot, chunk);
  };

  const onChunk = (chunk: Buffer) => {
    if (sink) {
      sink(chunk);
      return;
    }
    coveredUntil = performance.now();
    receivedMs += chunk.length / BYTES_PER_MS;
    relay(chunk);
  };

  // The ffmpeg route has its own keepalive in encoder.ts; this is the relay's.
  if (!sink) {
    gapTimer = setInterval(() => {
      const now = performance.now();
      if (now - statsSince >= CAPTURE_STATS_MS) {
        const elapsed = now - statsSince;
        console.log(
          `[audio-capture ${slot}] ${(elapsed / 1000).toFixed(0)}s: ` +
            `${receivedMs.toFixed(0)}ms delivered (${((receivedMs / elapsed) * 100).toFixed(1)}% of real time), ` +
            `${filledMs.toFixed(0)}ms of gaps filled with silence in ${gaps} gaps`,
        );
        receivedMs = 0;
        filledMs = 0;
        gaps = 0;
        statsSince = now;
      }
      if (silenceToFillMs(coveredUntil, now) === 0) return;
      // Not yet: timers run before I/O in Node's loop, so after a main-thread
      // stall this fires while packets delayed by it are still queued. Filling
      // now would put silence where they belong — the same trap encoder.ts's
      // keepalive learned to step around. setImmediate runs after that I/O.
      setImmediate(() => {
        const fill = silenceToFillMs(coveredUntil, performance.now());
        if (fill === 0 || captures.get(slot)?.capture !== capture) return;
        // Whole sample frames only (4 bytes: two 16-bit channels).
        const bytes = Math.floor((fill * BYTES_PER_MS) / 4) * 4;
        relay(Buffer.alloc(bytes));
        coveredUntil += fill;
        filledMs += fill;
        gaps++;
      });
    }, GAP_CHECK_MS);
  }

  const webviews: LoopbackCaptureInstance[] = [];
  captures.set(slot, { capture, webviews, gapTimer });
  if (sound === 'all') {
    // Zoia is left out, or everyone in the channel would hear themselves come
    // back. Chromium plays from a child of this process, which the exclusion
    // covers: measured on Windows 11 26300 with Electron playing a tone, the
    // capture was the same with the tone on and off, while another program's
    // sound arrived at full level.
    capture.start(process.pid, false, onChunk);
    return;
  }
  const processId = sound;

  const heard = createTurns();
  const fromSource = (source: number) => (chunk: Buffer) => {
    if (heard(source, performance.now())) onChunk(chunk);
  };
  capture.start(processId, true, fromSource(0));

  // Not awaited: the app's own sound does not wait for the lookup, and failing
  // to find or capture a WebView2 leaves the share as it was without one.
  void findWebviews(processId)
    .then((pids) => {
      for (const [index, pid] of pids.entries()) {
        // The share may have stopped, or been replaced, during the lookup.
        if (captures.get(slot)?.capture !== capture) return;
        const webview = new Ctor();
        webview.start(pid, true, fromSource(index + 1));
        webviews.push(webview);
        console.log(`[audio-capture ${slot}] also capturing WebView2 ${pid} of ${processId}`);
      }
    })
    .catch((err: unknown) => {
      console.warn(
        `[audio-capture ${slot}] WebView2 audio unavailable: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
}

export function stopCapture(slot: ShareSlot): void {
  const current = captures.get(slot);
  if (!current) return;
  captures.delete(slot);
  if (current.gapTimer) clearInterval(current.gapTimer);
  for (const webview of current.webviews) webview.stop();
  current.capture.stop();
}
