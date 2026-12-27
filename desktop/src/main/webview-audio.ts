/**
 * The sound of an app whose window is a WebView2 (Tauri, and many others).
 *
 * Its audio is played by msedgewebview2.exe, a child of the app's process, so
 * capturing the app's process tree should include it. Windows does not count
 * it: measured on Windows 11 26300 with a Tauri app playing sound, capturing
 * the app's tree delivered 0ms in 4s, capturing the WebView2 child delivered
 * all of it, and capturing everything *except* the app's tree delivered it
 * too. Viewers got a window with no sound. So the child is captured as well.
 */

import { execFile } from 'node:child_process';

export interface ProcessRow {
  pid: number;
  parentPid: number;
  name: string;
  /** Creation time, in ms. */
  created: number;
}

const WEBVIEW = 'msedgewebview2.exe';

/**
 * The WebView2 browser processes `processId` started.
 *
 * Windows reuses process ids and never clears a dead parent's from its
 * children, so a WebView2 older than the app belongs to some other one, whose
 * sound must not go out with this window.
 */
export function webviewsOf(processId: number, rows: ProcessRow[]): number[] {
  const app = rows.find((r) => r.pid === processId);
  if (!app || app.name.toLowerCase() === WEBVIEW) return [];
  return rows
    .filter(
      (r) =>
        r.parentPid === processId && r.name.toLowerCase() === WEBVIEW && r.created >= app.created,
    )
    .map((r) => r.pid);
}

/** Asks WMI, about 300ms: once as a share starts, never in a loop. */
export function findWebviews(processId: number): Promise<number[]> {
  const pid = Math.trunc(processId);
  const script =
    `Get-CimInstance Win32_Process -Filter "ProcessId=${pid} OR (ParentProcessId=${pid} AND Name='${WEBVIEW}')" | ` +
    `ForEach-Object { '{0}|{1}|{2}|{3}' -f $_.ProcessId, $_.ParentProcessId, $_.CreationDate.ToFileTimeUtc(), $_.Name }`;
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 20_000 },
      (err, stdout) => (err ? reject(err) : resolve(webviewsOf(pid, parseRows(stdout)))),
    );
  });
}

export function parseRows(stdout: string): ProcessRow[] {
  return stdout.split(/\r?\n/).flatMap((line) => {
    const [pid, parentPid, created, name] = line.trim().split('|');
    if (!name) return [];
    return [
      {
        pid: Number(pid),
        parentPid: Number(parentPid),
        // FILETIME counts 100ns.
        created: Number(created) / 10_000,
        name,
      },
    ];
  });
}

/** Longer than any pause between packets while something is playing. */
export const HOLD_MS = 500;

/**
 * Which of several captures of one window is heard: the earliest in the list
 * that is playing, the app itself being first. One at a time, not mixed: a
 * packet from each would be twice the audio real time holds, and on a Windows
 * that does count the WebView2 in the app's tree both carry the same sound.
 * loopback-capture sends nothing while a process is silent, so an app that
 * only plays through its WebView2 never holds the turn.
 */
export function createTurns(): (source: number, now: number) => boolean {
  let holder = Infinity;
  let heardAt = -Infinity;
  return (source, now) => {
    if (source > holder && now - heardAt < HOLD_MS) return false;
    holder = source;
    heardAt = now;
    return true;
  };
}
