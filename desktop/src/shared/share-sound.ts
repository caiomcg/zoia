/**
 * Which sound goes out with a shared screen (ADR 0060).
 *
 * A window sends its own application's. A whole screen has no application
 * behind it, so whoever shares it chooses: nothing, one application, or
 * everything the computer plays except Zoia.
 *
 * Kept free of runtime imports so `node --test` can load it directly.
 */

import type { SourceInfo } from './ipc';

/** One application's process, everything but Zoia, or no sound at all. */
export type ShareSound = number | 'all' | null;

/** An application whose sound can be sent beside a screen. */
export interface SoundApp {
  processId: number;
  /** The program's own name, from its executable. */
  name: string;
  /** Its frontmost window's title, which tells two copies of one program apart. */
  title: string;
}

/** What the picker has chosen for a screen. */
export type ScreenSound = SoundApp | 'all' | null;

/** The sound that goes out with this source. */
export function soundOf(source: SourceInfo): ShareSound {
  return source.kind === 'window' ? source.processId : (source.sound ?? null);
}

/**
 * Whether two screens would send the same sound, which anyone watching both
 * would hear twice. Everything includes whatever the other one sends.
 */
export function soundsOverlap(a: ShareSound, b: ShareSound): boolean {
  if (a === null || b === null) return false;
  return a === 'all' || b === 'all' || a === b;
}

/**
 * The choice, if it can still be honoured. An application that closed since is
 * no sound: Windows reuses process ids, so its number may be another's by now.
 */
export function currentSound(choice: ScreenSound, apps: readonly SoundApp[]): ScreenSound {
  if (choice === null || choice === 'all') return choice;
  return apps.find((a) => a.processId === choice.processId && a.name === choice.name) ?? null;
}
