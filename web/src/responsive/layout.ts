/**
 * What the layout is, from the width of the viewport alone (ADR 0061): never
 * the user agent or the platform. The breakpoints are the CSS's too
 * (responsive.css); the two must agree.
 */
export type Layout = 'compact' | 'medium' | 'full';

export const COMPACT_MAX = 599;
export const MEDIUM_MAX = 959;

export function layoutFor(width: number): Layout {
  if (width <= COMPACT_MAX) return 'compact';
  if (width <= MEDIUM_MAX) return 'medium';
  return 'full';
}

/** Compact shows one thing at a time: the list of channels and chats, or one pane. */
export type View = 'list' | 'pane';

/**
 * Whether a click in the list opens a pane: a channel, a chat or someone to
 * watch, and not the small actions inside a row (rename, mute, camera).
 */
export const OPENS_PANE = [
  '.sidebar .channel-row > .channel',
  '.sidebar .member',
  '.sidebar .direct-picker button',
].join(',');

export const NOT_A_PANE = '.channel-action, .channel-actions, .person-menu';
