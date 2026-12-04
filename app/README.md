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
- `tests/fixtures.json` — a few well-known drug/effect pairs and weights, independently re-derivable from the raw CSVs, checked by `tests/fixtures.test.ts` against `db/seed.sql`.

Effect edges include `boxed_warning=1` when at least one US OnSIDES label lists the effect in its `BW` (boxed-warning) section.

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
- `GET /api/node/drug%3A6809/neighbors?limit=50` — effects listed for a drug, up to 50, ordered by label weight. Each edge includes a `boxed_warning` boolean.
- `GET /disclaimer` — full information-only disclaimer.

The first-visit banner is shown once per browser, can be dismissed, and is tracked in local storage. The footer disclaimer link remains available. The count is the number of distinct effects loaded across drugs opened during the current page visit; it is labelled as listed on labels, not how often.

## Test

The Vitest Worker pool runs the real Worker against its local D1 database, and a plain Node suite checks banned content and (when `db/seed.sql` has been built) the known pairs in `tests/fixtures.json` against it:

```sh
npm test
```

## Deploy

Requires an authenticated Wrangler account. Create a new database once, then copy its returned `database_id` into `wrangler.toml`:

```sh
npx wrangler d1 create meds-graph
```

Apply the schema, then run the staged import:

```sh
npm run seed:build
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
