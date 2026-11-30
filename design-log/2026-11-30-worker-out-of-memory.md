# Worker Restarts When the VM Runs Out of Memory

**Date:** 2026-11-30
**Status:** accepted
**Author:** collaborative

## Context

A request for style 0045 on refrigiwear.com (the request behind
[surviving worker disconnects](2026-11-25-survive-worker-disconnects.md)) showed
"Lost the connection to the worker", then "The worker restarted. Starting your request
again…", then died again at the same step: Chromium loading the site's search page.

The VM's logs show why:

- `free -m`: 7.9 GB total, 284 MB available, no swap. Booth Radar's worker (116 MB) and
  Hermes (231 MB) are small; most memory is held by about a dozen xrdp desktop sessions
  (`Xorg` plus their desktops), some open for 67 days.
- The kernel killed 11 processes for memory in three hours: Chromium renderers
  (`oom_score_adj` 300) and once Hermes itself. The search page needs about 420 MB in
  Chromium.
- systemd's default `OOMPolicy=stop` stops a service when the kernel kills any of its
  processes. Chromium runs inside the worker's service, so every renderer kill restarted
  the whole worker and lost the turn; the server then ran the request again and it died
  at the same page.

## Decision

**On the VM (README, Worker Setup):**

- End stale xrdp sessions and set `KillDisconnected=true` in `/etc/xrdp/sesman.ini`
  so disconnected desktops don't pile up.
- Add a 4 GB swap file so short spikes slow down instead of killing processes.
- A drop-in for `booth-radar-worker` with `OOMPolicy=continue`: a killed renderer only
  fails that page; the worker already relaunches Chromium when it disconnects.

**In the worker (`browser.py`):**

- Chromium starts with lower-memory flags: at most `BROWSER_RENDERER_LIMIT` (default 2)
  renderer processes shared by all tabs, no GPU, extensions or background networking,
  and `/tmp` instead of `/dev/shm` for shared memory.
- Before opening a page, the worker reads `MemAvailable` from `/proc/meminfo`. Below
  `BROWSER_MIN_FREE_MB` (default 400; 0 turns it off) it fails that tool call with "The
  server is low on memory (N MB free)…", so the agent tells the user instead of the
  worker being killed. Platforms without `/proc/meminfo` skip the check.

## Alternatives Considered

- **Only the VM fixes:** they remove today's cause, but the next memory spike would
  restart the worker again without saying why.
- **Wait for memory instead of failing:** memory held by other users' sessions doesn't
  come back within a turn; waiting only delays the same failure.
- **A bigger VM:** the cost is real while most memory goes to idle desktops.

## Consequences

- Until the xrdp sessions are cleaned up, browser pages fail with the low-memory
  message (plain HTTP fetches and feeds still work).
- The flags don't shrink one page (the search page still peaks at about 420 MB); the
  renderer limit saves memory when several tabs are open (extract batches, jobs).
- With the renderer limit, tabs share processes: one page that crashes its renderer can
  fail the other tabs sharing it, which the worker reports as page errors.
- A restarted turn still shows the first attempt's opening message (unchanged).
