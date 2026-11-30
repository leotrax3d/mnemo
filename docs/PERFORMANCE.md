# Performance

Phase 21.6 baseline. This is measurement only: nothing has been tuned yet.

## Running the benchmark

```
pnpm bench                      # medium profile
pnpm bench --profile small      # smoke run, a few seconds
pnpm bench --regenerate         # rebuild the fixture
```

- The fixture generator is `apps/server/bench/fixture.ts`. It is seeded (`--seed` is fixed to 1 by
  default), so content, object IDs, review grades and transcripts are identical between runs. Subject
  IDs come from the store and are random. It builds the data root through the real `Store` and
  `ReviewService`, so files, SQLite state and FTS match the app. No network.
- The runner is `apps/server/bench/run.ts`. HTTP paths go through Fastify `inject` (routing,
  validation and JSON serialization included, network excluded). No new dependencies.
- Fixtures are cached in the OS temp folder (`mnemo-bench-<profile>`). Reports go to `bench-results/`
  (git-ignored) as `bench-<profile>.json` and `.md`.
- `pnpm bench` is not part of `pnpm check`.

| Profile  | Subjects | Objects | Review units | Reviews | Notes                                            |
| -------- | -------: | ------: | -----------: | ------: | ------------------------------------------------ |
| `small`  |        5 |      80 |        ~2.4k |    2.4k | Smoke test                                       |
| `medium` |       20 |     800 |         ~57k |     71k | Baseline below, about 35 s to generate           |
| `large`  |       40 |   3,200 |       ~400k+ |     n/a | Stress. Not baselined: did not finish in an hour |

The `large` profile is defined but its generation plus run did not complete within an hour on the
machine below. Its replay of review history is the suspected cost. Shrink it or speed up the
replay before relying on it.

## Baseline (medium, this machine)

Machine: AMD Ryzen 9 9950X (32 threads), 31 GiB, Windows 11, Node 26.13.1. Fixture: 20 subjects,
800 objects, 56,942 review units, 70,919 reviews, 160 chats, 88.5 MiB on disk. 30 iterations (startup 3-5).

| Path                                             | Median ms | p95 ms | Payload KiB |
| ------------------------------------------------ | --------: | -----: | ----------: |
| Startup, existing db (includes index rebuild)    |     3,136 |  3,294 |             |
| Startup, no db (full rebuild, no review history) |     2,894 |  3,035 |             |
| List objects, one subject (40 objects)           |       261 |    265 |         6.6 |
| List objects, all 20 subjects                    |     5,077 |  5,470 |             |
| Search, objects, global                          |       5.0 |     10 |             |
| Search, command palette                          |       6.7 |    8.3 |             |
| Search, one subject                              |       5.8 |    6.2 |         4.2 |
| Due, one subject (limit 100)                     |       3.1 |    4.1 |         9.8 |
| Due, one deck                                    |       1.2 |    2.5 |         9.9 |
| Due, all subjects (limit 200)                    |        59 |     71 |        24.9 |
| Stats overview                                   |       113 |    237 |         5.2 |
| Weak items, one subject                          |        31 |     65 |         3.1 |
| Get object, largest deck (195 units)             |      0.12 |   0.22 |        25.1 |
| Get object, quiz / vocab / sheet / mindmap       |   0.02-0.05 |  <0.25 |     3-18 |

Small profile for scale (80 objects): startup 128 ms, list one subject 11 ms, due all 1.6 ms.

## Findings

1. **Object list is the main hotspot.** `Store.listObjects` calls `lintObject` for every object on
   every request to compute `quality` (`apps/server/src/storage/store.ts`, `summarize`). It costs
   about 6.5 ms per object, so a 40-object subject takes 260 ms and the cost grows with item count.
   The quality score depends only on the object content, so it can be cached per object revision.
2. **Startup scales with the same cost.** `Store.load` re-reads and re-indexes every file at each
   start (about 3.1 s for 800 objects, roughly 3.5 ms per object). It is fine for a few hundred
   objects but will pass 10 s near 3,000. Incremental indexing keyed by file mtime and size would help.
3. **Due, stats and weak items scan all units.** `ReviewService.due` loads every live unit of the
   subject and `globalDue` repeats this per subject (59 ms for 20 subjects). The review state query
   is already indexed. The scan is in JavaScript and grows linearly with review units.
4. **Search and object load are cheap** (single-digit ms, sub-ms). No action needed.

## Proposed budgets

Measured on the machine above. These are targets for a mid-range laptop, with roughly 3x headroom
on the baseline where the baseline is already good. Rerun after the final shell and review paths land.

| Path                                  | Baseline | Budget (p95)          |
| ------------------------------------- | -------: | --------------------- |
| Startup to ready, 800 objects         |   3.3 s  | 1.5 s (was 3.3 s)     |
| Startup to ready, 100 objects         |  0.13 s  | 0.3 s                 |
| List objects, one subject (40)        |  265 ms  | 30 ms                 |
| List objects, one subject (200)       |   n/a    | 100 ms                |
| Search (objects, items, palette)      |   10 ms  | 30 ms                 |
| Due queue, one subject                |    4 ms  | 25 ms                 |
| Due queue, all subjects               |   71 ms  | 100 ms                |
| Stats overview                        |  237 ms  | 150 ms                |
| Get object, up to 500 items           |  0.2 ms  | 20 ms                 |
| Chat transcript load, 200 messages    | not measured | 50 ms             |

Rows marked "was" or with a budget below the baseline need tuning. Everything else already fits.

## Pagination and virtualization needed later

- **Object list** (`GET /workspaces/:id/objects`): returns every object and runs lint on each.
  Add a cached `quality` and, past about 200 objects, cursor pagination plus a virtualized sidebar list.
- **Global due queue** (`GET /due`): capped by `limit` already (max 1000). The client must not
  render more than a screenful at once.
- **Deck and vocab editors**: a 195-unit deck is 25 KiB, which is fine to load. Virtualize the card
  list in the editor above about 500 cards, and avoid re-rendering the whole list per keystroke.
- **Object history and op logs** (`ops/<id>.jsonl`): not measured. They grow without bound, so the
  history panel needs paging.
- **Chat transcripts** (`chats/<id>.jsonl`): the session list is capped at 50, but a transcript is
  loaded whole. Page or virtualize long chats.
- **Search results** are capped by `limit` (max 100 for objects, 20 for the palette): no change needed.
- **Stats heatmap and exams** are bounded by date ranges: no change needed.

## Not covered yet

Client-side metrics (first render, canvas frame rate, mind map layout with elkjs, bundle size),
file-watcher cost under sync bursts, ingest of large PDFs, and the large profile.
