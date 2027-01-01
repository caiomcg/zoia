<div align="center">

<img src="server/public/logo.png" alt="Zoia" width="360" />

**Your friends hear the game. Not your notifications.**

[![CI](https://github.com/caiomcg/zoia/actions/workflows/ci.yml/badge.svg)](https://github.com/caiomcg/zoia/actions/workflows/ci.yml)
[![coverage](https://img.shields.io/badge/coverage-95%25-brightgreen)](scripts/coverage-check.js)
[![licence](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)
[![platform](https://img.shields.io/badge/platform-Windows%20x64%20%7C%20macOS-lightgrey)](#install)

</div>

---

Zoia is a place for your group to talk, chat and share screens, on a server you run. There are
no third-party accounts, no meeting links, and no company in the middle.

It is a desktop app for one reason: **it sends the audio of a single application**. On Windows,
Zoia captures one chosen process with WASAPI loopback, so your friends hear the game, and your
notifications, your music and your other calls stay out of the stream. A web page cannot do
that: it gets the tab it is in, or your whole desktop mix. Everything else grew around it.

## What it does

### Sharing

- **A window, a screen or a camera**, and up to two screens at once per person, each with its
  own quality and volume. Everyone in a channel can share at the same time, and each viewer
  chooses what to watch.
- **That application's audio, and only that** (Windows). With a whole screen you choose: no
  sound, one application's, or everything except Zoia.
- **Encoding on the graphics card** (Windows, beta), which leaves the processor to the game.
- **Switch what you share** without stopping, so the picture never drops for viewers.
- **Blur or replace what is behind you** on camera, and check it in a preview before anyone
  sees it.

### Talking

- **Voice channels**, with noise suppression, push-to-talk, a volume for each person, a
  soundboard and an entrance sound of your own. Admins add, rename and remove channels, and
  drag people from one to another.
- **Text chats**, beside the channels and independent of them: threads, replies, reactions,
  @mentions, photos, videos, GIFs and emoji of your server's own.
- **Direct messages** between two people. Nobody else can open them in Zoia, admins included.
- **Events and a calendar**, with RSVPs, repeating events, birthdays and a reminder when
  something starts.

### Running it

- **Accounts, approved by an admin.** Anyone can sign up with an email and password; an admin
  lets them in, and can disable someone, reset a password or sign out one machine.
- **Addons.** The super admin installs bots from GitHub, such as a music player for voice. Each
  runs in its own container, with only the permissions it was granted. Write your own:
  [docs/addons](docs/addons/README.md).
- **No stale people.** Someone away from their computer for a while is moved to the away
  channel, or disconnected if there is none. The chats stay open to them.
- **English, Spanish and Portuguese.**

## How it works

```
  desktop app (Windows, macOS)                your server
 ┌──────────────────────┐                ┌────────────────────────┐
 │  window / screen     │   WebRTC       │  Caddy  (TLS)          │
 │  camera, voice       │ ─────────────► │    ├── app   (Node)    │ ── accounts, tokens,
 │  app audio (WASAPI)  │                │    │     └── ScyllaDB  │    the stage, chat
 │  chat                │                │    ├── LiveKit (SFU)   │
 └──────────────────────┘                │    └── addon host      │ ── addon containers
                                         └────────────────────────┘
                                                   │  many streams in,
                                                   ▼  selected streams out
                                            viewers (desktop app)           
```

Each broadcaster uploads one stream; the SFU fans each stream out. A mesh would make every
broadcaster upload once per viewer, which a home connection cannot do past two or three people.
The ceiling moves to the server's upstream bandwidth — roughly `streams × viewers × 2.5 Mbps` — and that,
not CPU, is what limits the room.

Longer version, including what the hardware encoding path does: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Install

Zoia runs on **Windows x64** and **macOS 13+** (Apple Silicon and Intel), and there is an
[Android app](#known-limits) that does less. Neither desktop build is
signed with a paid certificate — SmartScreen will warn on first run on Windows, and on a Mac
the first open is right-click › **Open**.

1. Download the Windows installer or the Mac `.dmg` (`-mac-arm64` for Apple Silicon,
   `-mac-x64` for Intel) from [Releases](https://github.com/caiomcg/zoia/releases), or build
   it yourself (below).
2. Run Zoia, enter the address of the server you are joining, and create an account.
3. Wait for an admin of that server to approve it; the app moves on by itself.
4. Share something.

The download itself carries no server and no credentials, so it is the same file for
everybody and safe to link publicly. Access is your account, and an admin decides who gets
one.

### Watching

People watch in the same app, including those who never share. The web address serves only a
static page with a link to this repository; the browser viewer was retired
([ADR 0021](docs/adr/0021-retire-the-browser-viewer.md)).

The desktop app is required for sharing a screen, because capturing a window or an
application's audio uses native APIs. On macOS a share carries the whole system's audio
(except Zoia's own), and macOS asks for the Screen Recording permission the first time ([ADR 0025](docs/adr/0025-macos-client.md)).

## Run your own

You need a Linux box that can reach the internet, a domain, and Docker.

```bash
git clone https://github.com/caiomcg/zoia.git
cd zoia
./scripts/gen-env.sh zoia.your-domain.com sfu.your-domain.com > .env
chmod 600 .env              # then add your Cloudflare API token to it
docker compose up -d
bash scripts/preflight.sh   # checks DNS, ports and certificates
```

Then sign up from the app yourself, and make that account the super admin — the one who
makes other admins:

```bash
docker compose exec app node server/bin/keytool.js account:super you@example.com
```

Everyone else downloads a release, enters your server's address and signs up; you approve
them in Settings › Accounts. There is nothing to build unless you want to.

Full walkthrough, including DNS, TLS and the router ports that actually matter:
[docs/SELF_HOSTING.md](docs/SELF_HOSTING.md). Day-to-day operations — backups, locked-out
admins, reading crash reports, upgrading — are in [docs/RUNBOOK.md](docs/RUNBOOK.md).

## Hardware encoding (WHIP)

Chromium, which the app is built on, has **no hardware video encoder on Windows** (measured,
not assumed; see [ADR 0009](docs/adr/0009-hardware-encoding.md)). Left alone, a 4K share taxes
the CPU while the GPU sits idle. So Zoia captures and encodes on the graphics card itself.

It is on by default, and marked **Beta** in Settings → Broadcast, where you can turn it off.
The share picker also lets you choose the graphics card or the processor for each screen. A
machine with no hardware encoder uses the CPU.

| GPU | Encoder | How it reaches the room |
|---|---|---|
| NVIDIA | NVENC | The app's own connection ([ADR 0026](docs/adr/0026-nvenc-over-the-room-connection.md)) |
| AMD | AMF | The same ([ADR 0030](docs/adr/0030-amf-over-the-room-connection.md)) |
| Intel | Quick Sync (`h264_qsv`) | ffmpeg, over WHIP |

On NVIDIA and AMD, a C++ addon captures and encodes, and the frames take the place of
Chromium's own in the connection the app already has. Lost packets, keyframes for people who
join late and the bitrate are then handled as in any WebRTC call.

Intel cards, and AMD cards when AMF declines, go through ffmpeg. It publishes over **WHIP**,
the WebRTC-HTTP Ingestion Protocol, which LiveKit's SFU accepts natively:

```
 broadcaster                                  your server
┌─────────────────────────┐  HTTPS (WHIP)   ┌───────────────────────────────┐
│ window capture (WGC)    │ ──────────────► │ Caddy  sfu.<domain>/whip/v1   │
│ GPU encoder             │                 │   └─► LiveKit SFU  :7880      │
│ ffmpeg ──── WHIP ─────► │  UDP (media)    │                               │
│                         │ ──────────────► │ LiveKit SFU  :7882 ─► room    │
└─────────────────────────┘                 └───────────────────────────────┘
```

Either way there is no extra port, no extra service and no address to configure: the server
works out the WHIP endpoint from `LIVEKIT_WS_URL` (`wss://sfu.example.com` →
`https://sfu.example.com/whip/v1`).

### How publishing over WHIP is authorised

1. The broadcaster claims their broadcast slot, the same as any share.
2. The app asks `POST /api/whip`. The server replies **only to the participant who owns that slot**,
   with the endpoint and a five-minute, publish-only LiveKit token.
3. ffmpeg sends that token as a Bearer header. The SFU checks it and admits the stream as a
   participant named `<owner>-gpu`, which the stage and every viewer attribute to its
   owner.
4. When the broadcast stops, or the stage is released or taken, the server removes that
   participant.

The token is only ever held by the app's main process. It's redacted from logs and crash
reports.

### When it fails

A failed broadcast over WHIP documents itself:

- **On the server.** Every failure is reported with the reason, the exact (redacted)
  ffmpeg command, the GPU and encoder, and ffmpeg's own output:
  ```bash
  docker compose logs app | grep -A40 '\[report\]'
  ```
- **On the broadcaster's machine.** `%APPDATA%\Zoia\ffmpeg.log` holds the command and
  everything ffmpeg printed during the last run.

Ignore `Conversion failed!`: it's ffmpeg's generic last line, and the cause is printed
just above it. The [runbook](docs/RUNBOOK.md#hardware-encoding-fails-for-somebody) maps
the common messages to their causes.

## Distributing builds

Pushing a version tag builds the Windows and macOS binaries in CI and attaches them to a
GitHub Release with checksums. `desktop/make-exe.bat` builds the same installer locally; set
`ZOIA_SERVER_URL` first and its sign-in screen starts with your server's address filled in.
See [docs/DISTRIBUTING.md](docs/DISTRIBUTING.md) for both, and what SmartScreen will say.

## Known limits

Stated plainly, because finding these out later is worse:

- **Per-application audio is Windows-only.** The audio capture is WASAPI process loopback.
  On macOS, sharing sends the whole system's audio instead (except Zoia's own), and there is
  no GPU/WHIP path or OTA update there. Linux is not supported. There is no browser client, for
  watching or for sharing.
- **Hardware encoding is newer than the rest**, and still marked Beta. See
  [above](#hardware-encoding-whip).
- **A handful of friends, not a platform.** Every viewer of every stream costs the server upload
  bandwidth, and a second screen costs as much as the first. Channels start at a limit of ten.
- **Two windows of one program share one sound** on Windows, so the second goes out silent, and
  the app says so.
- **Chat photos and videos share a 5 GB cap** on the server's disk. Past it the oldest are
  deleted first; their messages stay and say the file is gone. Messages themselves are kept.
- **The Android app cannot share a screen.** It has voice, chat, events and the camera, and is an
  `.apk` in the releases.
- **Unsigned binaries.** Code signing costs money this project does not have.

## Documentation

| | |
|---|---|
| [Self-hosting](docs/SELF_HOSTING.md) | Run your own server, start to finish |
| [Distributing](docs/DISTRIBUTING.md) | Build an `.exe`, hand it out, revoke it |
| [Architecture](docs/ARCHITECTURE.md) | How the pieces fit, and the audio path in detail |
| [Runbook](docs/RUNBOOK.md) | Day-to-day operation, and a long list of symptoms with their real causes |
| [Security](docs/SECURITY.md) | What this protects against, and what it does not |
| [Addons](docs/addons/README.md) | Write, publish and install an addon |
| [Decision records](docs/adr/README.md) | Why it is built this way, including what was tried and abandoned |
| [Contributing](CONTRIBUTING.md) | Development setup and what CI enforces |

## Contributing

Issues and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers the
development setup, the conventions the repository enforces in CI, and the one rule worth
knowing up front: changes to how permissions are granted need a test proving they cannot be
widened.

## Support

If Zoia is useful to you, the Sponsor button at the top of the repository is the way to say
so. It is a hobby project, and it will stay free either way.

## Licence

[MIT](LICENSE).
