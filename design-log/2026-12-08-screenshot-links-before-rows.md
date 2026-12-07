# Screenshot Links for Rows Scraped After the Screenshot

**Date:** 2026-12-08
**Status:** accepted
**Author:** collaborative

## Context

Revises "Which rows" in [screenshot links in results](2026-12-08-screenshot-links-in-results.md).
Links were written only on rows that existed when the screenshot was taken. In practice
the agent often screenshots a product page first and scrapes its variants afterwards,
so no row matched and the CSV had no `Screenshot` column. Feed columns are also named
like `Url` and `Variant_url`, and only exact names in `_URL_FIELDS` were matched.

## Decision

- The table keeps the turn's screenshot links (`ResultsTable.screenshot_links`, page
  URL → link). Each screenshot writes them on the rows that match now, and `run_turn`
  writes them again when the turn ends, so rows scraped later in the turn get the link.
- When several screenshots match one row (the product page and a variant's
  `?variant=` page), the later screenshot's link wins.
- URL columns for matching are any column whose name (underscores as spaces) is in
  `_URL_FIELDS` or ends in " url" (`Variant_url`, `Image URL`).

## Alternatives Considered

- **Tell the agent to scrape first, then screenshot:** relies on the agent's ordering,
  which is what failed.
- **Apply links on every `add`:** links would appear sooner during a turn, but every
  extraction path would need the URL-matching logic; the end of the turn is enough for
  the CSV.

## Consequences

- Rows added by a background job after the turn ends don't get links (unless the job
  shares the table and a later turn ends).
- An `Image URL`-style column holding the screenshotted page's URL would also match;
  harmless, since it only adds the link to that row.
