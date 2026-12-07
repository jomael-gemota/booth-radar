# Screenshot Links in the Results Table

**Date:** 2026-12-08
**Status:** accepted
**Author:** collaborative

## Context

Screenshots ([screenshot tool](2026-11-24-screenshot-tool.md),
[session images](2026-11-24-screenshot-session-images.md)) are stored in the `files`
collection and shown in the chat, but nothing ties them to the results table, so the
exported CSV has no link to them. Users want a column in the CSV with each page's
screenshot link, and they share the CSV, so the link must open without signing in.

`GET /api/files/:id` only serves the conversation owner, downloads instead of
displaying, and the worker doesn't know the file id (the server creates it) or the
app's public URL.

## Decision

- **Which rows:** only pages the user asks to screenshot (no automatic screenshots of
  every scraped page). After a screenshot, the worker writes its link into a
  `Screenshot` column on every row whose URL column (`URL`, `Link`, `Product URL`, …)
  is the screenshotted page (case, trailing slash and `#fragment` ignored), so every
  variant row of a product page gets the link. A later screenshot of the same page
  replaces the link. With no matching row the column isn't added, and the tool result
  tells the agent the link isn't in the table.
- **Public link:** the worker generates a random token (`secrets.token_urlsafe(24)`) and
  sends it with the screenshot's `file` frame. The server stores it as
  `FileDoc.publicToken` (unique, sparse index), only for `image/png` files with a
  32-character URL-safe token. `GET /api/shots/:token` serves the PNG inline with no
  sign-in; it is mounted before the routers that require auth.
- **Public URL:** on connect, the server sends the worker `{ type: "config", publicUrl }`
  with `BASE_URL` (already the canonical app URL for the Google callback). Links are
  `<publicUrl>/api/shots/<token>`. A worker that hasn't received a config (older server)
  still shows the screenshot in the chat but doesn't write the column.
- Tool docs, the `site-scraping` skill and the README tell the agent to screenshot the
  page using the exact URL from the table, so the link lands on the right rows.

## Alternatives Considered

- **Signed-in links only** (`/api/files/:id`): links in a shared CSV would fail for
  anyone but the owner.
- **Relative links rewritten in `buildCsv`:** no config frame, but cells would differ
  between the chat table and the CSV, and the export would have to recognise link cells.
- **`PUBLIC_URL` env on the worker:** one more setting to keep in sync with `BASE_URL`.
- **Server-generated token:** the worker would need a reply from the server before it
  could write the cell; a token from the worker (trusted, authenticated by the socket)
  avoids the round trip.

## Consequences

- Anyone with a CSV can open its screenshots, and the links keep working after the
  conversation is deleted (files are never deleted). Tokens are unguessable but can't be
  revoked yet.
- Pages screenshotted before this change have no link; screenshot them again.
- Screenshots of pages that aren't in the table only appear in the chat.
