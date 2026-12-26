# 58. A second screen, encoded by whatever its owner chooses

- **Status:** proposed
- **Date:** 2026-12-25
- **Builds on** [ADR 0034](0034-camera-beside-the-screen.md)

## Context

A person could share one screen or window at a time. Someone with a film and a game open had to
pick one, or share the whole monitor and with it everything else on it.

Nothing on the server stands in the way. `canPublish` is granted to a participant, not to a
track, so whoever holds a slot can publish any number of tracks, as the camera already does.
The limits were the app's: one capture in the native addon, one audio capture, one label.

Encoding was a setting for the whole app. With two screens that is too coarse: a game that is
already using the graphics card and a film that is not may want different encoders.

## Decision

A person may share **two** screens, from the desktop app alone; the server is unchanged. The
second starts from a button on the live card, and each is switched, stopped, given a quality and
a send volume on its own. The stage is released only when both, and the camera, have stopped.

**GPU or CPU is chosen in the picker**, for that screen, each time it is shared. The setting is
what a screen starts as; the last choice for each holds until the app closes. Both may use the
GPU. The live card says which each was put on.

NVENC and AMF run in the app's own addon, which now holds two captures, told apart by a *slot*
(0 and 1) in every call between the addon, main and the renderer. Any other encoder goes through
ffmpeg and WHIP, which is one ingress participant and so one screen: there the second uses the
CPU and the picker says why. If the GPU refuses the second screen it goes out on the CPU, with a
notice, rather than not at all.

**Telling them apart.** The second screen's tracks are named `second-screen`, and the name
alone says what they are. Its picture is published as a `Camera`, for the sake of versions
before this one. They expect one screen from each person: sent a second `ScreenShare`, they
would show one of the two, offer no way to the other, and download both. A camera beside the
screen they already open on its own (ADR 0034). So a camera is now a `Camera` track *not* named
`second-screen` (`isCameraTrack`), never the source alone. Its sound is `ScreenShareAudio`. Its
label goes in the participant's metadata under `second`; the top level stays the first
screen's, which is what older versions and the channel list read. When the second is all that
is left, the top level carries it.

**Watching.** It is a picture of its own, `<identity>#second`, paused and given a quality alone.
Someone's row opens their first screen, and a button beside it puts the second on the stage or
takes it off. Hovering the row shows both. The second screen has its own volume, because
lowering a film under a game is the reason to have two; the camera and microphone still share
the person's.

**The uplink.** WebRTC's estimate is for the whole connection. Two hardware encoders each fitting
themselves to all of it would send twice what it carries, so each takes a part in proportion to
its ceiling. A screen nobody watches takes no part.

## Consequences

- Upload adds up: two 1080p60 screens cost twice one, and the server sends each on to everyone
  who watches it. Viewers choosing only one download only one.
- Someone on an older version opens the second screen with the camera button and sees it called a
  camera. They hear only the first of the two sounds to be published. With a real camera on as
  well, that button opens whichever of the two came first.
- The SFU may treat the second screen as it does a camera, and so favour the first when a
  viewer's connection is short.
- The channel list, seen from outside, names one screen.
- Windows captures sound by process. Two windows of one program are one sound, so the second goes
  out silent and says so. If the first then stops, the second stays silent until shared again.
  macOS captures the system's sound, so there only one screen carries it.
- There is no third screen. Two is what the interface was made for, and consumer graphics cards
  limit how many encodes run at once.
- The League of Legends hand-off from client to game follows the first screen only.
