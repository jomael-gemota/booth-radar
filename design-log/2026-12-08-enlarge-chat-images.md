# Enlarge Chat Images

**Date:** 2026-12-08
**Status:** accepted
**Author:** collaborative

## Context

Screenshots ([screenshot tool](2026-11-24-screenshot-tool.md)) show in the chat at most
480 px wide, which is too small to read a page. Users want to click an image to see it
larger. The client has no modal component yet.

## Decision

- The inline image is a button; clicking it opens `ImageLightbox`, a full-screen dark
  overlay rendered in a portal on `document.body`.
- The image opens fitted to the screen. Clicking it toggles full size: its own width
  (up to the screen) with the overlay scrolling, so tall full-page screenshots are
  readable. Clicking it again fits it back.
- Escape, the close button or a click outside the image closes it. Page scrolling is
  locked while it is open, and focus moves to the close button.

## Alternatives Considered

- **Open the image in a new tab:** `/api/files/:id` sends `Content-Disposition:
  attachment`, so the tab would download it; and it leaves the chat.
- **A lightbox library:** pinch-zoom and galleries aren't needed for one image at a time.

## Consequences

- Each image opens on its own; there is no next/previous between the screenshots of a
  reply.
