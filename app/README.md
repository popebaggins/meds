# Meds graph

A Cloudflare Worker and static page for searching drug names and viewing effects listed on labels. The graph sample comes from `../prototype/data/graph.json`; this application does not use the prototype at runtime.

Unknown node IDs return HTTP 200 with empty `nodes` and `edges` arrays.

## Build data

From `app/`:

```sh
python3 scripts/build_seed.py
```

This writes `db/schema.sql`, the generated `db/seed.sql`, and `db/migrations/0002_boxed_warning.sql`. The seed contains drug nodes, effect nodes, drug-to-effect edges, and drug search rows. Effect edges include `boxed_warning=1` when at least one US OnSIDES label lists the effect in its `BW` (boxed-warning) section. The migration adds the column and updates only flagged edge pairs; it is intended for an already-seeded database. The generated seed is ignored by Git.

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

The Vitest Worker pool runs the real Worker against its local D1 database:

```sh
npm test
```

## Deploy

Requires an authenticated Wrangler account. Create a new database once, then copy its returned `database_id` into `wrangler.toml`:

```sh
npx wrangler d1 create meds-graph
```

For a **new, empty** remote database, build and apply the schema and seed, then deploy the Worker and static files:

```sh
npm run seed:build
npx wrangler d1 execute meds-graph --remote --file=db/schema.sql
npx wrangler d1 execute meds-graph --remote --file=db/seed.sql
npx wrangler deploy
```

For an **already seeded** database, do not apply the seed again. Build the small boxed-warning migration and apply it once, then deploy:

```sh
npm run seed:build
npx wrangler d1 execute meds-graph --remote --file=db/migrations/0002_boxed_warning.sql
npx wrangler deploy
```

The migration writes only rows with a US `BW` label-section match. Wrangler reports the rows written; do not rerun this non-idempotent migration after the column is added.
