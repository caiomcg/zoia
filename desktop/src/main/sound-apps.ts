/**
 * The applications offered as the sound of a shared screen (ADR 0060).
 *
 * Taken from the open windows, as WASAPI captures by process and a window is
 * what gives a process a name anyone knows. Minimized ones count, unlike in
 * the picker's own list: a music player is usually exactly that.
 *
 * Kept free of runtime imports so `node --test` can load it directly.
 */

import type { SoundApp } from '../shared/share-sound';
import { isParkedWindow, isShareableWindow, type Bounds } from './window-filter.ts';

export interface OpenWindow {
  processId: number;
  path: string;
  title: string;
  bounds: Bounds | null;
}

/**
 * Parts of Windows that always have a titled window and never anything to
 * hear. ApplicationFrameHost only draws the frame of a Store app, which has a
 * window and a process of its own in the list.
 */
const SHELL = new Set([
  'applicationframehost',
  'explorer',
  'searchhost',
  'shellexperiencehost',
  'startmenuexperiencehost',
  'textinputhost',
]);

function programName(path: string): string {
  const file = path.slice(Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')) + 1);
  return file.replace(/\.exe$/i, '');
}

/** One entry for each process, by name. `windows` comes frontmost first. */
export function soundApps(windows: readonly OpenWindow[], ownProcessId: number): SoundApp[] {
  const apps = new Map<number, SoundApp>();
  for (const { processId, path, title, bounds } of windows) {
    if (!processId || processId === ownProcessId || apps.has(processId)) continue;
    if (!title || !(isParkedWindow(bounds) || isShareableWindow(bounds))) continue;
    const program = programName(path);
    if (!program || SHELL.has(program.toLowerCase())) continue;
    apps.set(processId, {
      processId,
      name: program.charAt(0).toUpperCase() + program.slice(1),
      title,
    });
  }
  return [...apps.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.processId - b.processId,
  );
}
