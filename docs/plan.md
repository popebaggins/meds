# Meds Graph Explorer: Plan

Status: draft. Not a medical advice tool; informational only.

## 1. Concept
Click-to-expand graph of medications, side effects and indications.

- Drug -treats-> Indication
- Drug -causes-> Side effect (edge props: frequency, severity)
- Side effect <-treats- Drug (drugs that relieve that symptom)

Start with a search box and one node. Click a drug to show its side effects and indications. Click a side effect to show drugs that treat it. Each new drug brings its own side effects, so the graph grows along prescribing-cascade paths (drug A -> nausea -> drug B -> drowsiness). Highlighting these cascades is a core feature.

## 2. Data sources
- SIDER / OnSIDES: drug-side-effect pairs with frequencies
- RxNorm (NIH): drug names and IDs
- openFDA / FAERS, DailyMed: labels and adverse events
- DrugBank: licensing limits apply
- MeSH / UMLS: term normalisation

Licensing: SIDER is CC BY-NC-SA (non-commercial only). Check before any commercial launch. OnSIDES and openFDA are friendlier.

Size: tens of thousands of nodes, a few hundred thousand edges. Read-mostly, so a live graph DB is not required.

## 3. Language and backend options considered

| | TypeScript | Rust | Elixir |
|---|---|---|---|
| Backend | Hono / Fastify | Axum, or workers-rs on Cloudflare | Phoenix / Bandit |
| Speed and memory | Good | Best | Good, strong concurrency |
| Graph DB drivers | Best | Fine | Weakest |
| Dev speed | Fastest | Slowest | Fast |
| Runs on Cloudflare Workers | Yes (first-class) | Yes (WASM) | No |

Graph DBs considered: Neo4j, Memgraph, Kuzu (archived 2025, check status), SurrealDB, Postgres + recursive CTEs / AGE. None of the dedicated graph DBs run on Cloudflare.

**Decision: TypeScript on Cloudflare Workers + D1.** The Worker is I/O-bound, so Rust adds build complexity for little gain. Elixir cannot run on Workers. Revisit Rust only if the API leaves Cloudflare.

## 4. Architecture (all Cloudflare)
- **Frontend:** static assets (HTML, JS, Cytoscape.js ~110 KB gz) via Workers Static Assets. Free and unlimited requests. Use Svelte/Preact or plain JS. No large UI kit.
- **API:** one Worker (Hono).
  - `GET /api/search?q=` autocomplete (D1 FTS)
  - `GET /api/node/:id/neighbors?type=side_effect|drug|indication&limit=25` returns `{nodes:[...], edges:[...]}`
- **Storage:** D1 (SQLite) with `nodes`, `edges(src, dst, type, freq, severity)` and an FTS table. Index `edges(src)` and `edges(dst)`. A neighbour lookup is one indexed query.
- **Caching:** `Cache-Control` and ETag, since data is read-only. The browser and edge cache absorb repeat clicks.
- **Alternative:** precompute neighbour lists to static JSON and drop the DB and Worker. Near-zero cost.
- Cap neighbours per click (top N by frequency) with "show more" to avoid a hairball.

## 5. Cost (100 viewers/month)
Assumption: 100 viewers x 5 visits x 20 clicks = about 10k API calls/month.

| Item | Free plan limit | Expected use |
|---|---|---|
| Worker requests | 100,000/day | under 1% |
| CPU per request | 10 ms | about 1-3 ms for a keyed lookup |
| D1 rows read | 5M/day | tens of thousands/month |
| D1 storage | 5 GB | about 50-200 MB |
| Egress | none charged | $0 |

**Total: $0/month on the free plan.**

Paid plan ($5/month) includes 10M requests and 25B D1 rows read. Overage is $0.30 per million requests, and a spending limit can cap it. A custom domain is about $10/year, and `*.workers.dev` is free.

Caveats:
- Free CPU cap of 10 ms/request. Keep traversals to one hop per click, or use the paid plan (30 s CPU).
- D1 free writes are 100k rows/day. The bulk import of about 300k rows must be split across days, or do it in one paid month.
- Source: Cloudflare Workers, D1 and R2 pricing docs, checked 2026-12-03. Re-verify before committing.

## 6. UX
- Click to expand, click again to collapse. Double-click opens a detail panel with label text and sources.
- Node colours by type (drug, indication, side effect). Edge thickness shows frequency.
- Filters: severity, frequency, drug class.
- "My medications" mode that flags overlapping side effects.
- Prominent medical disclaimer.

## 7. Milestones and acceptance criteria
1. **Data loader.** Script builds a SQLite file from SIDER (or OnSIDES) with normalised names. AC: row counts logged, indexes present, DB under 200 MB.
2. **D1 + API.** Import to D1 via `wrangler d1 execute`. Implement both endpoints. AC: neighbours query under 50 ms p95 at the edge, ETag works, limit param enforced.
3. **Frontend.** Cytoscape page with search, expand/collapse, type colours. AC: initial JS under 200 KB gz, 60 fps with 500 nodes.
4. **Cascade highlighting and filters.**
5. **Deploy.** `wrangler deploy`, spending limit and email alert configured, disclaimer live.

Tests: Vitest for the Worker (with Miniflare/D1 local), loader unit tests, Playwright smoke test for click-to-expand.

## 8. Open questions
- Commercial or non-commercial? This decides the dataset (SIDER vs OnSIDES).
- Custom domain?
- Is multi-hop cascade search (server-side) wanted in v1? It may exceed the free CPU cap.

## 9. Delegation
Code changes go through OpenCode, in order: loader, API, frontend. Review `git diff` and test output after each step.
