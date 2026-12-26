/**
 * The pictures one person can offer, and how each is named. A person sharing
 * one thing has one picture, under their own identity. A camera beside a
 * screen (ADR 0034) and a second screen beside the first (ADR 0058) are
 * pictures of their own, under that identity plus a suffix.
 *
 * Watching, pausing and quality are per picture. Subscription is per person,
 * and so is a microphone; what a screen sounds like belongs to that screen.
 *
 * Kept free of runtime imports so `node --test` can load it directly.
 */

const CAMERA_VIEW = '#camera';
const SECOND_VIEW = '#second';

/**
 * What the second screen's tracks are called in the room, and the only thing
 * that says what they are. Its picture is published as a Camera: versions
 * before ADR 0058 expect one screen each and could not reach another, but
 * they do open a camera beside the screen on its own (ADR 0034). So always
 * ask `isCameraTrack`, never the source alone.
 */
export const SECOND_TRACK = 'second-screen';

export function cameraView(owner: string): string {
  return `${owner}${CAMERA_VIEW}`;
}

export function secondView(owner: string): string {
  return `${owner}${SECOND_VIEW}`;
}

export function isSecondView(view: string): boolean {
  return view.endsWith(SECOND_VIEW);
}

/** The person a picture belongs to. */
export function viewOwner(view: string): string {
  for (const suffix of [CAMERA_VIEW, SECOND_VIEW]) {
    if (view.endsWith(suffix)) return view.slice(0, -suffix.length);
  }
  return view;
}

/**
 * Whose volume a picture answers to. A second screen has its own, so a film
 * can be turned down under a game; everything else is its person's.
 */
export function soundOf(view: string): string {
  return isSecondView(view) ? view : viewOwner(view);
}

/** Whether this track is the second screen's, picture or sound. */
export function isSecondTrack(publication: { trackName?: string }): boolean {
  return publication.trackName === SECOND_TRACK;
}

/** Whether this track is a camera's picture, and not a second screen sent as one. */
export function isCameraTrack(publication: { source?: string; trackName?: string }): boolean {
  return publication.source === 'camera' && !isSecondTrack(publication);
}

export type SourceKind = 'screen' | 'window' | 'camera';

export interface SourceLabel {
  sourceName: string | null;
  sourceKind: SourceKind | null;
}

const NO_LABEL: SourceLabel = { sourceName: null, sourceKind: null };

/**
 * The participant metadata that says what someone shares. The top level is
 * all that versions before ADR 0058, and the server's channel list, read: the
 * first screen, else the second, else the camera.
 */
export function writeLabels(shared: {
  main: SourceLabel | null;
  second: SourceLabel | null;
  camera: boolean;
}): string {
  const { main, second, camera } = shared;
  const top = main ?? second ?? (camera ? { sourceName: null, sourceKind: 'camera' } : null);
  if (!top) return '';
  // `alone`: the top level is the second screen's own label repeated, so a
  // first screen that arrives by another path (WHIP) must not take it as its.
  return JSON.stringify({ ...top, ...(second && { second: { ...second, alone: !main } }) });
}

function readLabel(value: unknown): SourceLabel {
  if (!value || typeof value !== 'object') return NO_LABEL;
  const { sourceName, sourceKind } = value as Record<string, unknown>;
  return {
    sourceName: typeof sourceName === 'string' && sourceName ? sourceName : null,
    sourceKind:
      sourceKind === 'screen' || sourceKind === 'window' || sourceKind === 'camera'
        ? sourceKind
        : null,
  };
}

/** The labels in someone's metadata, whoever wrote it. */
export function readLabels(metadata: string | undefined): {
  /** What the person shares, in one line: for a list with room for one. */
  top: SourceLabel;
  main: SourceLabel;
  second: SourceLabel;
} {
  try {
    const value = JSON.parse(metadata || '') as Record<string, unknown> | null;
    const top = readLabel(value);
    const second = value?.second as Record<string, unknown> | undefined;
    return { top, main: second?.alone === true ? NO_LABEL : top, second: readLabel(second) };
  } catch {
    return { top: NO_LABEL, main: NO_LABEL, second: NO_LABEL };
  }
}
