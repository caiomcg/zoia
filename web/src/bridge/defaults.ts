/**
 * Settings the web client starts with differently from the desktop app. They
 * are only first values: once someone changes one, their choice is kept and
 * this never touches it again.
 */

/** Must match PREVIEW_STORAGE_KEY in the renderer's App.tsx. */
export const PREVIEW_KEY = 'zoia.showOwnPreview';

/**
 * Your own broadcast is shown to you from the start. The desktop hides it by
 * default because sharing a screen that holds Zoia itself makes a hall of
 * mirrors; in a browser, seeing that what you share is what you meant to is
 * worth more, and the eye button still hides it.
 */
export function applyWebDefaults(storage: Pick<Storage, 'getItem' | 'setItem'> | null): void {
  try {
    if (storage && storage.getItem(PREVIEW_KEY) === null) storage.setItem(PREVIEW_KEY, 'true');
  } catch {
    // Storage blocked (a private window): the renderer starts with its own default.
  }
}
