# 57. Every emoji, for reactions too, and a server's own

- **Status:** proposed
- **Date:** 2026-12-17

## Context

The picker beside the message box offered about 230 hand-picked emoji, and the rest only
through the system's own picker, which types into the box and so cannot react. A message's
react button offered eight. People wanted every emoji in both places, and, as Slack has,
emoji of their own server's: a picture or a GIF someone uploads, used by name.

## Decision

**One picker, everywhere.** Every fully-qualified emoji up to Emoji 15.0, about 1,870, in
Unicode's groups, generated into `desktop/src/renderer/chat/emoji-data.ts` from Unicode's
`emoji-test.txt` by `desktop/scripts/emoji-data.mjs`. Newer emoji are left out until Windows
and macOS draw them; skin-tone variants are left out to keep it small. A search reads
Unicode's English names. The same picker opens from the box and, from a "+" after the eight
quick reactions, on a message. The server already accepted any single emoji as a reaction.

**A server's own emoji are typed `:name:`.** A name is 2 to 32 lower-case letters, digits,
`_` and `-`, starting with a letter or digit. A message carries the text: the app shows the
picture for a name it knows and the text for one it does not, so older apps, and messages
after an emoji is removed, read `:name:`. The app reads `:name:` before formatting, so its
underscores never italicise, and not right after a letter or digit, so `10:30:00` stays text.

**As a reaction too.** A reaction is a single Unicode emoji, as before, or `:name:` for an
emoji the server has when it is put on. Taking one off is allowed whether or not it is still
there.

**Who may do what.** Anyone approved may add one, as in Slack, up to 60 changes an hour.
Only whoever added it, or an admin, may remove it; the role is read from the database on
every request. Every change goes out as `emoji` on the chat's stream, to everyone.

**What is stored.** The list is a table in the SQLite database (`custom_emoji`); each picture
is a file under `server/data/emoji` (`EMOJI_DIR`), named by a hash of its bytes, so the
database every request reads stays small and `deploy.sh`'s exclude covers the files. A
picture is judged by its bytes — PNG, JPEG, WebP or GIF, never SVG — when it is stored and
again when it is served, with `nosniff`. At most 500, each at most 256 KB. The app shrinks a
still picture to 128 px WebP before sending it; a GIF, or a WebP that may move, goes as it is.

**How the app gets them.** Main fetches each picture with the session and hands the window a
`data:` URL, as for profile pictures, once per version: the window's content security policy
gains nothing.

## Consequences

- Up to 500 × 256 KB, 125 MB, on the server's disk, outside the chat media cap.
- Anyone approved can add an emoji everyone sees, an offensive one included; an admin
  removes it. There is no approval step, as there is none for a message.
- A removed or renamed emoji leaves its old messages and reactions reading `:name:`. A new
  emoji given the same name later shows in those old messages.
- Search is in English, whatever the app's language; a translated search needs Unicode's
  annotations for each language, a few hundred KB more each.
- The emoji list adds about 40 KB to the renderer bundle.
- Android, on hold, shows `:name:` as text until it learns them.
- Addons cannot add, remove or react with a server's own emoji; that would be a new permission.
