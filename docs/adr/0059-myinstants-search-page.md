# 59. Searching Myinstants through its page, not its JSON

- **Status:** proposed
- **Date:** 2026-12-29
- **Amends** [ADR 0040](0040-soundboard.md)

## Context

The soundboard searched Myinstants through `/api/v1/instants/`, which was never documented or
promised (ADR 0040). By 2026-12-29 it answered every request with `401`, "Authentication
credentials were not provided", so the search failed for everyone, on every version. The sound
files are still served to anyone, so pads, recent sounds and plays from others kept working.

Two ways to have a search again:

- **A token.** Myinstants would have to give one. It could not ship inside the app, where
  anyone could read it, so the search would have to go through our server.
- **The search page**, `/en/search/?name=…&page=…`, which any browser gets without signing in.
  It has all the app needs: name, slug, file and colour. `robots.txt` does not exclude it.

## Decision

**Main reads the search page.** `parseSoundPage` takes each sound from its HTML, and every one
goes through the same checks as before (`parseSound`, `isSoundUrl`): what may be played is
unchanged. The page is read as text and never rendered, so nothing in it runs.

- The page has no link to the next. It holds 36 sounds, so a full page is taken to have another
  after it.
- Nothing found is a `404` with a heading that says so, and past the last page is a bare `404`.
  Both are an empty page, not a failure.
- Anything else without a readable sound is a failure, so a change to the page shows as
  "couldn't reach Myinstants" and a line in the log, not as nothing found.

## Consequences

- A change to Myinstants' HTML breaks the search, which is likelier than a change to its JSON
  was, and only an app update mends it.
- When the results end exactly on a full page, the next one is there to open and is empty.
- A page is about 80 KB before compression, most of it not sounds.
- Closing the JSON may mean Myinstants would rather not be searched from elsewhere. Their terms
  were not reviewed for this. If they object, or offer a token, the search goes through the
  server or goes away.
- Versions before this one stay without a search. Android still asks for the JSON, and is on
  hold.
