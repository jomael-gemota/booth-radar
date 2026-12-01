# Admin Conversation Logs Page

**Date:** 2026-12-01
**Status:** accepted
**Author:** collaborative

## Context

The admin (jomael@outdoorequipped.com) wants to monitor how people use Booth Radar:
every user's conversations and the final replies Booth Radar gave them. It must be
a separate page that only the admin can open.

Builds on [User Logs Admin Page](2026-10-16-user-logs-admin-page.md) (admin guard,
profile-menu entry, page styling) and
[User Isolation and Account Profiles](2026-10-14-user-isolation-and-account.md)
(conversations are owned by `userId`; normal routes never cross users).

## Decision

### Server (`server/src/routes/admin.ts`, behind the existing `requireAdmin` guard)

- `GET /api/admin/conversations` — every user's conversations, newest activity
  first (limit 500), without message bodies. Each entry carries the owner's name,
  nickname, email and picture (joined from `userProfiles`), title, preview, the
  number of user/assistant messages, timestamps, and whether a turn is running.
- `GET /api/admin/conversations/:id` — one conversation's transcript, read-only.
  Only `user` and `assistant` messages are returned; `thinking` blocks are dropped
  because the page is about the final responses. Uploads are reduced to name + row
  count, attachments to name + size, results to row count + columns.
- Normal chat routes are unchanged: the admin reads other users' data only through
  these endpoints, and cannot post, rename, delete, or download files in them.

### Client

- New `AdminConversationsPage` component, opened by a new view value
  `'conversations'` in `ChatBox`, from a "Conversation Logs" item in the profile
  menu shown only to the admin email (next to "User Logs").
- Two-pane layout: a filterable list on the left (user drop-down + text search over
  title, preview, name and email), the selected transcript on the right, rendered
  with the chat's own bubble styles.
- List and open transcript auto-refresh every 30 s, plus a manual refresh button.
- `renderMarkdown` moves from `ChatBox.tsx` to `client/src/lib/markdown.ts` so both
  pages render replies identically.

## Alternatives Considered

- **Letting the admin open other users' conversations in the normal chat view** —
  would mean loosening `findOwnedConv`, which also guards writes. A separate
  read-only endpoint keeps the isolation rules intact.
- **Showing thinking blocks** — noisy for monitoring; can be added later as a toggle.

## Consequences

- The admin can read every conversation; users are not notified of this.
- The list is capped at 500 conversations; pagination is follow-up work if needed.
- The admin email is still hard-coded in `admin.ts` and `ChatBox.tsx`.
