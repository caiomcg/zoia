# 60. A shared screen's sound is chosen, and starts as none

- **Status:** proposed
- **Date:** 2026-12-30
- **Amends** [ADR 0006](0006-native-desktop-client.md)

## Context

A window goes out with its application's sound. A whole screen went out silent on purpose
(ADR 0006): no process owns it, so the only sound it could carry was everything at once, with
every notification and call. In use, people shared a screen, expected sound, and had no way to
send any. A film or a game in exclusive fullscreen can often only be shared as a screen.

Sending everything had a second fault. The system's mix includes Zoia's own playback, so
everyone in the channel would hear themselves come back.

## Decision

**Whoever shares a screen chooses its sound, in the picker beside the screens:** none, one
application, or everything except Zoia. A window is unchanged and is not asked about.

- **It starts as none**, and a choice holds only until the app closes, for each of the two
  screens apart. Sending everything someone hears should be a choice made that day, not one
  stored weeks ago. With everything chosen, the picker says what that includes.
- **Everything except Zoia** is WASAPI's process loopback told to *exclude* our process tree,
  not the system's mix. Measured on Windows 11 26300 with Electron playing a tone: the capture
  was the same with the tone on and off, and another program's sound arrived at full level.
- **The applications offered** are those with an open window, minimized ones included: a music
  player is usually minimized. Each is one process, as WASAPI captures it.
- **Two screens never send one sound twice** (ADR 0058). Everything overlaps with any
  application, so whichever of the two is shared second goes out silent and says why.

macOS is unchanged: every share there carries the system's sound, without Zoia's.

## Consequences

- With everything chosen, notifications, other calls and music go out to everyone watching.
- An application that restarts while the screen is shared is a new process, and its sound does
  not come back until the source is switched. Before sharing, a choice whose application closed
  goes back to none, because Windows reuses process ids.
- An application with no window, such as one only in the tray, is not offered; everything
  includes it.
- Where `node-window-manager` cannot load (Smart App Control) no application can be offered,
  leaving none and everything.
- Changing the sound of a live screen means switching the source to the same screen again.
