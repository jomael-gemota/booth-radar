# Results Cards in Each Reply

**Date:** 2026-11-30
**Status:** accepted
**Author:** collaborative

## Context

A conversation has one results table (`ConversationDoc.results`), and the chat shows it
as a single card or inline table after all messages
([large results](2026-11-12-large-results-and-stream-resilience.md),
[download only](2026-11-28-product-results-download-only.md)). The card stays pinned
under the latest message, so after several requests it sits under replies that have
nothing to do with it, and earlier requests have no download of their own.

Turns keep building on the same table (the agent adds rows and columns to it), so a
reply's results are "the table as it was when that reply finished".

## Decision

Every reply whose turn changed the table gets its own results card, shown right under
that reply. The latest card is **live**: it shows and downloads the current table, so
a background job started by that reply keeps filling it. Older cards are **frozen**:
they show and download the table as it was before the next reply changed it.

**Server**

- A turn counts as changing the table when the worker sent a `results` frame during it
  (the worker always sends the first change immediately).
- The saved assistant message gets `results: { turnId, rowCount, columns }`.
- When a later turn changes the table, the previous live card is frozen with the table
  the new turn started from (`turn.request.results`, which includes any job rows): its
  rows go into a new `resultSnapshots` collection keyed by `{ conversationId, turnId }`,
  and its message's `rowCount`/`columns` are updated. Snapshots stay out of the
  conversation document because large product tables would approach MongoDB's 16 MB
  document limit.
- `GET /conversations/:id/export?turn=<turnId>` sends that turn's snapshot, or the
  current table when the turn has none (the live card, or old conversations).
- `GET /conversations/:id` adds the snapshot rows to frozen cards of at most 20 rows, so
  they can still render as an inline table.

**Client**

- The card for the last message with `results` uses the live table; other cards use
  their message's `results`. Product tables and tables over 20 rows stay download-only.
- During a turn, the first `results` event freezes the previous live card in memory and
  shows the live card at the bottom; on `done` it moves under the turn's reply.
- Conversations saved before this change have no `results` on any message: their table
  is shown under the last reply.
- The per-message "Export CSV" action is removed; each card has its own download.

## Alternatives Considered

- **Every card downloads the current table**: no new storage, but older cards' row
  counts wouldn't match what they download.
- **Only the rows each reply added**: follow-ups that fill in columns ("add prices")
  would export only changed rows.
- **A new table per request**: follow-ups would need the agent to choose a table.
- **Snapshot on every `done`**: one more write per turn; freezing only when the next
  change happens also keeps job rows in the earlier card.

## Consequences

- A cancelled or failed turn saves no reply, so rows it added before stopping are
  frozen into the previous card when the next turn changes the table.
- `clear_results` counts as a change: the reply gets an empty card (not shown) and the
  earlier card keeps its rows.
- Snapshots are not deleted with conversations (same as `files`).
