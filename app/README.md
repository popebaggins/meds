# Meds graph

A Cloudflare Worker and static page for searching drug names and viewing effects listed on labels. The graph is built from the full US OnSIDES v3.1.1 + RxNorm dataset in `../prototype/data-raw/csv/`; this application does not use the prototype at runtime.

Unknown node IDs return HTTP 200 with empty `nodes` and `edges` arrays.

## Build data

From `app/`, with the OnSIDES v3.1.1 CSVs present in `../prototype/data-raw/csv/`:

```sh
python3 scripts/build_seed.py
```

This writes:

- `db/schema.sql` — the table definitions.
- `db/seed.sql` (gitignored) — every node and edge in one file, for local development. Drug = RxNorm ingredient, effect = MedDRA term, edge weight = count of distinct US labels mentioning that effect for that drug.
- `db/import/day-NN.sql` + `db/import/manifest.json` (gitignored) — the same rows split into per-day batches of at most 100,000 estimated D1 writes each, for remote import under the D1 free plan's 100k writes/day limit. See "Deploy" below.
- `db/rxclass_cache/` (gitignored) — cached NLM RxClass `may_treat` responses, one per ingredient, fetched throttled under 10 requests/second. Only a cold cache is slow; re-running the build after the first time is instant.
- `tests/fixtures.json` — a few well-known drug/effect pairs and weights, independently re-derivable from the raw CSVs, checked by `tests/fixtures.test.ts` against `db/seed.sql`.
- `tests/condition_fixtures.json` — known matched and known-gap condition pairs (see "Condition edges" below), checked by `tests/condition-fixtures.test.ts` against `db/seed.sql`.
- `public/data-info.json` (gitignored) — a static asset, deployed with the rest of `public/`, recording the OnSIDES release, build date, and graph size. Read client-side by `public/data-info.js` to show the version badge in the header and the data-currency note on `/disclaimer`.
- `public/stats.json` (gitignored) — static asset behind `/stats`: totals, the 20 drugs with the most distinct listed effects, and the distribution of listed effects per drug (quartiles and histogram, over drugs with at least one). Computed by `scripts/dataset_stats.py`. There is deliberately no "fewest" ranking: the low end is mostly drugs with little or no US label coverage, and a bottom list would read as "safest drugs".

Effect edges include `boxed_warning=1` when at least one US OnSIDES label lists the effect in its `BW` (boxed-warning) section.

### Rebuilding from a new OnSIDES release

Running `python3 scripts/build_seed.py` is the one command that rebuilds everything above from scratch — nodes, edges, search index, staged import batches, condition edges, test fixtures, and `data-info.json`. To pick up a new OnSIDES release:

1. Replace the CSVs (and, if present, the `onsides-vX.Y.Z.zip` archive) in `../prototype/data-raw/` with the new release's.
2. Run `python3 scripts/build_seed.py` again from `app/`. `data-info.json`'s `onsides_release` is read from the `onsides-vX.Y.Z.zip` archive's filename, so it updates automatically; if no archive is present it falls back to the last-known version hardcoded in `build_seed.py` (`FALLBACK_ONSIDES_RELEASE`) — update that constant too in that case.
3. Re-apply the schema and re-run the staged import (see "Deploy" below) so the remote database picks up the new data.

Tested on the current release (OnSIDES v3.1.1, 2026-12-04): a clean run produces 1,866 drugs, 3,620 effects, 46,938 effect edges, and 1,567 condition edges, and `npm test` passes against the result.

### Condition edges

Clicking an effect shows up to 50 drugs under the heading "Drugs listed for this condition" (never "treats"). These are `condition`-kind edges, direction `effect -> drug`, weight 1, sourced from NLM RxClass's MED-RT `may_treat` relation and shown with a link to NLM's MED-RT source documentation.

Matching is a crude exact-string match, after collapsing whitespace and casefolding: a MED-RT disease class name is matched to a MedDRA effect name only if the two are identical that way (see `scripts/condition_matching.py`, tested by `scripts/test_condition_matching.py`). A class name matching more than one effect id gets an edge to every one of them, rather than guessing.

MED-RT's disease-class vocabulary is patchy and does not use MedDRA IDs, so this misses real indications. A verified example: ondansetron, widely used for nausea, has no MED-RT `may_treat` class named "Nausea" — its only MED-RT disease class is "Alcoholism" (checked against the live RxClass API on 2026-12-04). This gap is intentionally left visible rather than special-cased, and `tests/condition_fixtures.json` asserts it stays absent so a future OnSIDES/MED-RT update that fixes it is noticed, not silently assumed.

## Run locally

```sh
npm install
npm run seed:build
npx wrangler d1 execute meds-graph --local --file=db/schema.sql
npx wrangler d1 execute meds-graph --local --file=db/seed.sql
npx wrangler dev --local
```

The local site is served by Wrangler. API routes:

- `GET /api/search?q=metf` — drug name prefix suggestions, up to 10 results.
- `GET /api/node/drug%3A6809/neighbors?limit=50&offset=0` — effects listed for a drug, up to 50 per page, ordered by label weight. Each edge includes a `boxed_warning` boolean. `has_more` is `true` when another page exists; request it with `offset` set to the number already loaded (this backs the "Show more" control).
- `GET /api/node/effect%3A10020772/neighbors?limit=50` — drugs listed for a condition (an effect node), up to 50, each edge sourced from MED-RT. Same endpoint as above; the response shape only depends on the node's own outgoing edges.
- `GET /disclaimer` — full information-only disclaimer, including required data credits and the data-currency note.
- `GET /data-info.json` — static asset with the OnSIDES release, build date, and graph size, used by the header version badge and the disclaimer's currency note.
- `GET /stats` — dataset stats page (reads `/stats.json`). Each ranked drug links to `/?drug=<id>`, which opens the graph with that drug expanded.
- `GET /api/node/drug%3A6809` — `{ node: { id, type, label } }`, or `{ node: null }` for an unknown id. Used by the `?drug=` link so the label shown always comes from the data, never from the URL.

The first-visit banner is shown once per browser, can be dismissed, and is tracked in local storage. The footer disclaimer link remains available. The count is the number of distinct effects loaded across drugs opened during the current page visit; it is labelled as listed on labels, not how often.

Expansion is cumulative: selecting an unopened node adds up to 50 of its neighbours in concentric rows around it (full rings for the searched drug, half-rings facing outward for anything deeper), "Show more" fills the next rows out, and selecting an opened node again collapses it, removing whatever is no longer connected to the searched drug. See `docs/adr/0001-deterministic-ring-placement.md` for why placement is deterministic and cose is not used.

## Test

The Vitest Worker pool runs the real Worker against its local D1 database, and a plain Node suite checks banned content in both the static site (`public/*.html`, `public/*.js`, `src/*`) and the built database (every node label and edge `src_name`, in `tests/db-content-check.test.ts`), the condition-matching self-test (`scripts/test_condition_matching.py`), the required credits and version/date display (`tests/attribution.test.ts`), and (when `db/seed.sql` and `public/data-info.json` have been built) the known pairs in `tests/fixtures.json` and `tests/condition_fixtures.json` against the generated data:

```sh
npm test
```

## Deploy

Requires an authenticated Wrangler account. Create a new database once, then copy its returned `database_id` into `wrangler.toml`:

```sh
npx wrangler d1 create meds-graph
```

Apply the schema, then run the staged import. If the database was created before condition edges existed, apply `db/migrations/0003_condition_edges.sql` first (it rebuilds the `edges` table to allow `kind = 'condition'`; SQLite cannot `ALTER` a `CHECK` constraint):

```sh
npm run seed:build
npm test   # includes tests/db-content-check.test.ts — a non-OnSIDES source (#26/#29) must pass this before import
npx wrangler d1 execute meds-graph --remote --file=db/schema.sql
python3 scripts/import_staged.py
```

`import_staged.py` applies each `db/import/day-NN.sql` batch in order via `wrangler d1 execute --remote`, tracking progress in the gitignored `db/import/.progress.json`. If the database already holds data (e.g. the earlier walking-skeleton sample), its first run clears `nodes`/`edges`/`node_search` before loading day 1, since node IDs overlap between the sample and the full dataset. Re-running the script after an interruption, or on a later UTC day if the total exceeds the D1 free plan's 100,000 writes/day, continues from the next pending day instead of re-running completed ones:

```sh
python3 scripts/import_staged.py --status   # see which day is next, without running anything
python3 scripts/import_staged.py --local    # target the local dev database instead of --remote
```

Once the import is complete, deploy the Worker and static files:

```sh
npx wrangler deploy
```
