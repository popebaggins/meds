# Meds graph

A Cloudflare Worker and static page for searching drug names and viewing effects listed on labels. The graph sample comes from `../prototype/data/graph.json`; this application does not use the prototype at runtime.

Unknown node IDs return HTTP 200 with empty `nodes` and `edges` arrays.

## Build data

From `app/`:

```sh
python3 scripts/build_seed.py
```

This writes `db/schema.sql` and the generated `db/seed.sql`. The seed contains drug nodes, effect nodes, drug-to-effect edges, and drug search rows only. The generated seed is ignored by Git.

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
- `GET /api/node/drug%3A6809/neighbors?limit=50` — effects listed for a drug, up to 50, ordered by label weight.

## Test

The Vitest Worker pool runs the real Worker against its local D1 database:

```sh
npm test
```

## Deploy

Requires an authenticated Wrangler account. Create the database once, then copy its returned `database_id` into `wrangler.toml`:

```sh
npx wrangler d1 create meds-graph
```

Build and apply the schema and sample to the remote database, then deploy the Worker and static files:

```sh
npm run seed:build
npx wrangler d1 execute meds-graph --remote --file=db/schema.sql
npx wrangler d1 execute meds-graph --remote --file=db/seed.sql
npx wrangler deploy
```

The generated sample is below the Cloudflare free-plan daily write allowance. Wrangler prints the D1 rows written for each command.
