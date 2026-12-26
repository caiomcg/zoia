/**
 * Splits Chromium's estimate of the uplink between the screens being sent.
 *
 * The estimate is for the whole connection, and adaptive-bitrate.ts fits one
 * hardware encoder to it. With two screens shared (ADR 0058) each encoder
 * would take the whole of it for itself, and the two together would overrun
 * the link that each thought it fitted. So each gets the part its preset is of
 * what all of them ask for, counting only those someone is watching: LiveKit
 * switches the rest off.
 *
 * Kept free of runtime imports so `node --test` can load it directly.
 */

import type { ShareSlot } from '../../shared/ipc';

export interface UplinkUser {
  /** The most it sends: its preset's bitrate. */
  max: number;
  /** Whether it is sending now. */
  active(): boolean;
}

const users = new Map<ShareSlot, UplinkUser>();

/** Says what this screen sends, or with null that it has stopped. */
export function setUplinkUser(slot: ShareSlot, user: UplinkUser | null): void {
  if (user) users.set(slot, user);
  else users.delete(slot);
}

/** This screen's part of the uplink, 0..1. All of it when nothing else is sending. */
export function uplinkShare(slot: ShareSlot): number {
  const mine = users.get(slot);
  if (!mine) return 1;
  let total = mine.max;
  for (const [other, user] of users) if (other !== slot && user.active()) total += user.max;
  return mine.max / total;
}

/** Whether any layer of this sender is on: dynacast turns them off while nobody watches. */
export function isSending(sender: RTCRtpSender | undefined): boolean {
  return Boolean(sender?.getParameters().encodings.some((encoding) => encoding.active !== false));
}
