import type { SourceInfo } from '../../shared/ipc';
import { isLeagueSource } from '../../shared/league';

/**
 * A game launcher commonly destroys its client window and creates a second
 * window for the game. Chromium reports the first capture track as `ended`
 * even though sharing should continue. Give the replacement window time to
 * appear before treating that event as an actual stop.
 *
 * Only a window that appeared after the share started counts. Closing one
 * browser window used to hand the broadcast to another the same browser
 * already had open — same process — so closing what you shared never ended
 * the share.
 */
export async function replacementWindow(
  original: SourceInfo,
  known: ReadonlySet<string>,
): Promise<SourceInfo | null> {
  const originalName = original.name.trim().toLocaleLowerCase();
  const leagueSource = isLeagueSource(original) || /league|riot/.test(originalName);

  // Every close waits out this whole window unless a replacement turns up,
  // so it stays short: a launcher opens the game about as it closes itself.
  const deadline = Date.now() + 1500;
  while (Date.now() < deadline) {
    const sources = await window.zoia.sources.windows().catch(() => []);
    const replacement = sources.find((candidate) => {
      if (candidate.kind !== 'window' || candidate.id === original.id) return false;

      const name = candidate.name.trim().toLocaleLowerCase();
      // The HWND changes during the LoL client -> game handoff, and the game
      // can also have a different PID. Its window title still identifies it.
      if (leagueSource && (isLeagueSource(candidate) || /league|riot/.test(name))) return true;
      if (known.has(candidate.id)) return false;
      // For ordinary applications, prefer the same process or title. This
      // also handles apps that recreate their main window during an update.
      return (
        (original.processId !== null && candidate.processId === original.processId) ||
        name === originalName
      );
    });
    if (replacement) return replacement;

    await new Promise<void>((resolve) => setTimeout(resolve, 250));
  }
  return null;
}
