# Architecture decision records

One file per decision that would otherwise be re-litigated, or re-discovered the hard way.
Each records the context at the time, what was chosen, and what it cost — including the
options that were tried and abandoned, which is usually the part worth reading.

They are not updated as the system changes. A decision that stops being true gets a new
record that supersedes it, so the history stays legible.

| #                                                        | Decision                                                      | Status                                                                             |
| -------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [0001](0001-livekit-sfu.md)                              | Use a self-hosted LiveKit SFU                                 | accepted                                                                           |
| [0002](0002-invite-keys-over-shared-password.md)         | Per-person invite keys, not a shared password                 | superseded by [0031](0031-accounts-with-admin-approval.md) |
| [0003](0003-npm-as-front-door.md)                        | Reuse an existing reverse proxy as the front door             | superseded by [0004](0004-isolated-caddy-front-end.md)                             |
| [0004](0004-isolated-caddy-front-end.md)                 | An isolated Caddy front end on the VM                         | accepted                                                                           |
| [0005](0005-one-tier-claimable-stage.md)                 | One tier of user, with a claimable stage                      | accepted, stage superseded by [0013](0013-multiple-broadcast-slots.md)             |
| [0006](0006-native-desktop-client.md)                    | A native desktop client, for per-application audio            | accepted                                                                           |
| [0007](0007-device-pairing.md)                           | Device pairing, not a key in the binary                       | superseded by [0031](0031-accounts-with-admin-approval.md) |
| [0008](0008-retire-the-browser-client.md)                | Retire the browser client                                     | accepted                                                                           |
| [0009](0009-hardware-encoding.md)                        | Hardware encoding via WGC and NVENC                           | accepted, partly superseded by [0011](0011-hardware-encoding-over-the-internet.md) |
| [0010](0010-invites-outside-the-binary.md)               | The invitation lives outside the binary                       | superseded by [0031](0031-accounts-with-admin-approval.md) |
| [0011](0011-hardware-encoding-over-the-internet.md)      | Hardware encoding over the internet, on any GPU               | accepted                                                                           |
| [0013](0013-multiple-broadcast-slots.md)                 | Multiple independent broadcast slots                          | accepted                                                                           |
| [0014](0014-browser-viewer.md)                           | Restore a viewer-only browser client                          | superseded by 0021                                                                 |
| [0015](0015-channels.md)                                 | Channels                                                      | accepted                                                                           |
| [0016](0016-desktop-ota-updates.md)                      | OTA updates for desktop application code                      | accepted                                                                           |
| [0017](0017-desktop-preferences-and-update-discovery.md) | Desktop preferences and update discovery                      | accepted                                                                           |
| [0018](0018-local-audio-controls.md)                     | Local audio controls for camera and remote broadcasts         | accepted                                                                           |
| [0019](0019-league-window-handoff.md)                    | Automatic League window handoff                               | superseded by 0022                                                                 |
| [0020](0020-sender-audio-controls.md)                    | Sender-side audio controls replace the monitor                | accepted                                                                           |
| [0021](0021-retire-the-browser-viewer.md)                | Retire the browser viewer                                     | superseded by 0061                                                                           |
| [0022](0022-unified-league-streaming.md)                 | Unified League of Legends streaming and bidirectional handoff | accepted                                                                           |
| [0023](0023-interface-languages.md)                      | Interface languages                                           | accepted                                                                           |
| [0024](0024-resilient-gpu-broadcasting-pipeline.md)      | Resilient GPU broadcasting pipeline with opt-in fallback      | accepted                                                                           |
| [0024](0024-activation-cap-counts-seats.md) | The activation cap counts seats | superseded by [0031](0031-accounts-with-admin-approval.md) |
| [0025](0025-macos-client.md)                             | A macOS desktop client with system audio                      | accepted                                                                           |
| [0026](0026-nvenc-over-the-room-connection.md)           | NVENC frames over the room's own WebRTC connection            | accepted                                                                           |
| [0027](0027-profile-pictures.md)                         | Profile pictures kept by the app server                       | proposed                                                                           |
| [0028](0028-updates-from-releases.md)                    | Updates found from the latest GitHub release                  | accepted                                                                           |
| [0030](0030-amf-over-the-room-connection.md)             | AMF frames over the room connection, at an adaptive bitrate   | accepted                                                                           |
| [0031](0031-accounts-with-admin-approval.md) | Accounts with an email and password, approved by an admin | proposed |
| [0032](0032-sqlite-for-credentials.md) | Credentials and identities in SQLite | proposed |
| [0033](0033-admins-move-people-between-channels.md) | Admins move people between channels | accepted |
| [0034](0034-camera-beside-the-screen.md) | A camera beside the screen | accepted |
| [0035](0035-homolog-environment.md) | A homolog environment on a VM of its own | accepted |
| [0036](0036-text-chat-in-scylladb.md) | Text chat, with its messages in ScyllaDB | proposed |
| [0037](0037-kicks-and-idle-removal.md) | Kicking someone off the server, and removing the idle | accepted |
| [0038](0038-presence.md) | Who is on the server, and their status | proposed |
| [0039](0039-voice-channels.md) | Voice in every channel | proposed |
| [0040](0040-soundboard.md) | A soundboard from Myinstants, played by each listener | proposed |
| [0041](0041-addons.md) | Addons: containers the super admin installs, behind an API of permissions | proposed |
| [0042](0042-deleted-messages-leave-the-disk.md) | Deleted messages leave the disk an hour later, not ten days | proposed |
| [0043](0043-editing-messages.md) | Its author edits a message, in place, and everyone sees it was edited | proposed |
| [0046](0046-entrance-sounds.md) | Entrance sounds, chosen on each machine and named by the arriving app | proposed |
| [0047](0047-direct-messages.md) | Direct messages, private to the two people in them | proposed |
| [0048](0048-threads.md) | Threads, kept as chats of their own | proposed |
| [0049](0049-typing-indicator.md) | Typing indicator, said and forgotten | proposed |
| [0050](0050-scheduled-events.md) | Scheduled events, with answers and a call when they start | proposed |
| [0051](0051-gifs-from-klipy.md) | GIFs from KLIPY, searched through the server | proposed |
| [0052](0052-admins-rename-people.md) | Admins rename people | proposed |
| [0053](0053-camera-background-effects.md) | Blurring or replacing what is behind you on camera | proposed |
| [0054](0054-no-switch-to-a-new-audio-device.md) | Not moving to an audio device just plugged in | proposed |
| [0055](0055-birthdays.md) | Birthdays on the calendar, with a party | proposed |
| [0056](0056-seeing-a-channel-from-outside.md) | Seeing a channel from outside: voice state and broadcast previews | proposed |
| [0057](0057-custom-emoji.md) | Every emoji, for reactions too, and a server's own | proposed |
| [0058](0058-a-second-screen.md) | A second screen, encoded by whatever its owner chooses | proposed |
| [0059](0059-myinstants-search-page.md) | Searching Myinstants through its page, not its JSON | proposed |
| [0060](0060-sound-with-a-screen.md) | A shared screen's sound is chosen, and starts as none | proposed |
| [0061](0061-web-client.md) | A web client, built from the desktop app's renderer | accepted |
| [0062](0062-web-client-integrity.md) | Keeping the web client's code what we built: CSP, SRI, no machinery against someone who can write to the server | accepted |

## The two that explain the most

If you read only two: [0006](0006-native-desktop-client.md) is why this is a desktop app at
all rather than a web page, and [0009](0009-hardware-encoding.md) is why encoding on a GPU
turned out to require bypassing the browser's video stack entirely.

## Adding one

Copy the shape of an existing file: a title, `Status`, `Date`, then **Context**,
**Decision**, **Consequences**. Number sequentially. If it replaces an earlier decision, say
so in the header of both and leave the old one in place.

The consequences section is the one that earns its keep — write the costs down, including
the ones that make the decision look bad.
