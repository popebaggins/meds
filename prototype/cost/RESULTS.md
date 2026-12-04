# D1 cost prototype results

## Result

The SQL import completed in local D1 without splitting the file: Wrangler executed **558 commands successfully** from `meds-import.sql` (**3,220,249 bytes**). The imported local database reports **4,929 nodes**, **48,675 edges**, and **4,929 search rows**. The local Worker started on port `8799`; both requested routes returned HTTP 200, and the measurement run completed.

This is a local Miniflare/Wrangler result, not a remote Cloudflare performance test.

## Method and artifacts

- Import: `npx wrangler d1 execute meds-cost-local --local --file meds-import.sql`
- Server: `npx wrangler dev --local --port 8799`
- Smoke tests: `GET /api/search?q=metformin` and `GET /api/node/drug%3A6809/neighbors?limit=50`
- Benchmark: `BASE_URL=http://127.0.0.1:8799 node measure.mjs`
- `measure.mjs` sends requests serially: **20 heaviest nodes** (ranked by total incident edge weight, then degree), **200 seeded random nodes**, and the script's **10 search queries**. It records each response's D1 `rows_read`, `rows_written`, and `duration` metadata in [`measurement.json`](./measurement.json). Gzip sizes are computed by gzip-compressing each identity-encoded response body in Node.
- The imported counts were checked with a local D1 `SELECT COUNT(*)` query. The script also reports D1 `meta.size_after`.

## Measurements

| Endpoint set | Calls | D1 rows read (sum; max/call) | D1 rows written (sum) | D1 `duration` p50 / p95 / max (ms) | Wall p50 / p95 / max (ms) | Gzip response p50 / p95 / max (bytes) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Neighbors (20 heavy + 200 random) | 220 | 29,035; 2,321 | 0 | 0 / 1 / 2 | 2.809 / 3.939 / 27.692 | 389 / 1,249 / 1,308 |
| Search | 10 | 318; 162 | 0 | 0 / 0 / 1 | 2.540 / 3.182 / 3.182 | 324 / 443 / 443 |
| Combined | 230 | 29,353; 2,321 | 0 | 0 / 1 / 2 | See per-endpoint rows | See per-endpoint rows |

D1 metadata was present for all **230** benchmark calls. The combined `duration` sum was **33 ms**; this is local D1 metadata, not Worker CPU time. The benchmark's most-read single query was the neighbor lookup for **Nausea** (`effect:10028813`): **2,321 rows read**, D1 duration **2 ms**, **1,243 gzip bytes**, and **6.106 ms wall time**. By the benchmark's heaviest-node ranking, the first node was **pregabalin** (`drug:187832`), with incident weight **70,435** and degree **330**; that lookup read **992 rows**.

The `metformin` search smoke test returned the `metformin` drug result and a related effect result. The neighbor smoke test returned **49** edges/nodes for `drug:6809`. Wrangler's local D1 metadata for the smoke tests reported **4** rows read for search and **343** for neighbors.

## Measured/projected versus free-plan limits

“Yes” means the measurement or explicitly stated traffic projection is within the cited limit. Daily-average projections assume traffic is evenly distributed across a 30-day month; real burst distribution is not known.

| Metric | Measured or projected use | Workers Free / D1 Free limit | Within limit? |
| --- | ---: | ---: | :---: |
| One database storage | 7,892,992 bytes (`meta.size_after`) | 500 MB per database | Yes |
| D1 reads, modeled baseline | 1,276,217 rows/month; about 42,541/day | 5 million rows/day | Yes |
| D1 reads, 10× case | 12,762,174 rows/month; about 425,406/day | 5 million rows/day | Yes |
| D1 writes for initial import | 209,487 logical rows | 100,000 rows/day | **No, not in one day** |
| Worker requests, modeled baseline | 10,000/month; about 334/day | 100,000 requests/day | Yes |
| Worker requests, 10× case | 100,000/month; about 3,334/day | 100,000 requests/day | Yes, on the even-distribution assumption |
| D1 queries per Worker invocation | 1 query in each tested handler | 50 queries per invocation | Yes |
| Local D1 query duration | Maximum observed 2 ms | 30 seconds maximum SQL query duration | Yes, local-only evidence |
| Worker CPU time | Not measured | 10 ms per HTTP request | **Unverified** |

The modeled read volumes use the benchmark's combined mean of **127.6217 D1 rows read per request** (29,353 rows / 230 calls). They assume the production request mix resembles this benchmark. No writes occurred in the read-only API benchmark.

## Import plan

The build log's D1 write-counting rule estimates **209,487 logical writes**: node rows, node primary-key index entries, edge rows, edge primary-key index entries, two edge-index entries, and one FTS row per node. Against D1 Free's **100,000 rows-written/day**, that is **3 UTC days** if staged as no more than 100,000 writes, 100,000 writes, and the remaining 9,487 writes. A single-day import would exceed the Free daily write allowance. Alternatively, Workers Paid has a **$5/month minimum** and includes **50 million D1 rows written/month**, so this import fits the paid monthly write allowance. The import file itself was accepted whole by local Wrangler; it did not need splitting for local execution or file size.

The 209,487 figure is the project's logical write estimate, not a measurement of billed production writes. DDL/index accounting may affect actual Cloudflare usage; verify actual `rows_written` using a remote deployment before relying on the exact import staging count.

## Traffic and monthly cost model

- **Baseline supplied:** 100 viewers × 5 visits/month × 20 clicks/visit = **10,000 calls/month**.
- **10× pessimistic case:** **100,000 calls/month**.
- Applying the measured mean of 127.6217 rows read/call gives approximately **1,276,217 D1 rows read/month** baseline and **12,762,174/month** at 10×. Evenly spread across 30 days, those are about **42,541/day** and **425,406/day**, below D1 Free's **5 million/day**.
- Worker request use is below Workers Free's **100,000/day** in both evenly distributed cases. The 10× case has little burst headroom if all monthly calls were concentrated into one day; requests are limited per day, not per month.
- **Estimated monthly platform cost for these modeled workloads:** **$0 on Workers Free**, assuming daily limits are respected and no other account usage changes the result. **Workers Paid: at least $5/month**; this is the option to avoid stretching the initial import across Free-plan days. The modeled monthly request/read volumes fall within the documented Paid included allowances, so this estimate adds no modeled overage. It excludes unrelated Cloudflare products or account usage.

## Explicitly unverified

- **Real Cloudflare Worker CPU milliseconds:** local wall time and Miniflare D1 durations do not establish production Worker CPU consumption against the Free **10 ms/request** cap.
- **Edge cache hit rate:** no production edge cache was exercised or instrumented.
- **Remote D1 latency:** all latency measurements were against the local Wrangler/Miniflare instance; remote-region and production D1 latency remain unknown.
- **Production D1 write billing for the import:** the 209,487 value is the build's logical count estimate, not remote-account billing telemetry.
- **Actual request mix and daily bursts:** cost projections extrapolate the observed test mix and assume even distribution for daily comparisons.

## Cloudflare documentation consulted

Fetched **2026-12-03**:

- [D1 limits](https://developers.cloudflare.com/d1/platform/limits/): Free D1 database size **500 MB**, account storage **5 GB**, **50** D1 queries per Worker invocation, **30 seconds** maximum SQL query duration, and **5 GB** maximum `d1 execute` import file.
- [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/): Free allowance **5 million rows read/day**, **100,000 rows written/day**, **5 GB total storage**; Paid allowance **25 billion rows read/month** and **50 million rows written/month** included.
- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/): Free **100,000 requests/day**, **10 ms CPU per HTTP request**, **128 MB** memory, and **50 subrequests per request**.
- [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/): Workers Paid has a **$5/month minimum**. The page lists **10 million requests/month** and **30 million CPU milliseconds/month** included on Standard Paid pricing.
