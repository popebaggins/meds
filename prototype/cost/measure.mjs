import { gzipSync } from "node:zlib";
import { writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { performance } from "node:perf_hooks";

const root = new URL(".", import.meta.url);
const dbPath = new URL("meds.sqlite", root);
const outputPath = new URL("measurement.json", root);
const base = (process.env.BASE_URL || "http://127.0.0.1:8787").replace(/\/$/, "");
const local = new DatabaseSync(dbPath.pathname, { readOnly: true });

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

const heaviest = local.prepare(`
  SELECT n.id, n.type, n.label, COALESCE(SUM(e.weight), 0) AS incident_weight,
         COUNT(e.src) AS degree
  FROM nodes n LEFT JOIN edges e ON e.src=n.id OR e.dst=n.id
  GROUP BY n.id ORDER BY incident_weight DESC, degree DESC, n.id LIMIT 20
`).all();
const allNodes = local.prepare("SELECT id FROM nodes ORDER BY id").all().map((r) => r.id);
const random = seededRandom(31012026);
const randomNodes = [];
const pool = [...allNodes];
for (let i = 0; i < Math.min(200, pool.length); i++) {
  const j = i + Math.floor(random() * (pool.length - i));
  [pool[i], pool[j]] = [pool[j], pool[i]];
  randomNodes.push(pool[i]);
}
local.close();

const wallTimes = { neighbors: [], search: [] };
const records = { base_url: base, created_at: new Date().toISOString(), heaviest_definition: "top 20 by sum of incident edge weights, then degree", random_seed: 31012026, node_count: allNodes.length, heavy_nodes: [], random_nodes: [], searches: [] };

async function call(path, category) {
  const start = performance.now();
  const response = await fetch(base + path, { headers: { "accept-encoding": "identity" } });
  const body = await response.text();
  const wallMs = performance.now() - start;
  if (!response.ok) throw new Error(`${response.status} ${path}: ${body.slice(0, 300)}`);
  const parsed = JSON.parse(body);
  const result = {
    path,
    status: response.status,
    wall_ms: Number(wallMs.toFixed(3)),
    response_bytes: Buffer.byteLength(body),
    response_gzip_bytes: gzipSync(Buffer.from(body)).byteLength,
    d1_meta: parsed.meta || null,
  };
  wallTimes[category].push(wallMs);
  return { result, parsed };
}

for (const node of heaviest) {
  const { result, parsed } = await call(`/api/node/${encodeURIComponent(node.id)}/neighbors?limit=50`, "neighbors");
  records.heavy_nodes.push({ ...result, node: { id: node.id, type: node.type, label: node.label, incident_weight: node.incident_weight, degree: node.degree }, returned_neighbors: parsed.nodes?.length ?? 0, returned_edges: parsed.edges?.length ?? 0 });
}
for (const id of randomNodes) {
  const { result, parsed } = await call(`/api/node/${encodeURIComponent(id)}/neighbors?limit=50`, "neighbors");
  records.random_nodes.push({ ...result, id, returned_neighbors: parsed.nodes?.length ?? 0, returned_edges: parsed.edges?.length ?? 0 });
}
const searchQueries = ["metformin", "headache", "nausea", "diabetes", "rash", "blood pressure", "fatigue", "pain", "sertraline", "sleep"];
for (const q of searchQueries) {
  const { result, parsed } = await call(`/api/search?q=${encodeURIComponent(q)}`, "search");
  records.searches.push({ ...result, query: q, returned_results: parsed.results?.length ?? 0 });
}

function percentile(values, pct) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Number(sorted[Math.ceil(pct * sorted.length) - 1].toFixed(3));
}
records.summary = {};
for (const category of Object.keys(wallTimes)) {
  const times = wallTimes[category];
  const categoryRecords = category === "search" ? records.searches : [...records.heavy_nodes, ...records.random_nodes];
  const gzipSizes = categoryRecords.map((r) => r.response_gzip_bytes);
  const allMetas = [...records.heavy_nodes, ...records.random_nodes, ...(category === "search" ? records.searches : [])]
    .filter((r) => category === "search" ? "query" in r : "id" in r || "node" in r);
  const readMetas = allMetas.filter((r) => r.d1_meta && Number.isFinite(Number(r.d1_meta.rows_read)));
  const writeMetas = allMetas.filter((r) => r.d1_meta && Number.isFinite(Number(r.d1_meta.rows_written)));
  const readValues = readMetas.map((r) => Number(r.d1_meta.rows_read));
  const writeValues = writeMetas.map((r) => Number(r.d1_meta.rows_written));
  records.summary[category] = {
    calls: times.length,
    wall_ms_p50: percentile(times, 0.5),
    wall_ms_p95: percentile(times, 0.95),
    wall_ms_max: times.length ? Number(Math.max(...times).toFixed(3)) : null,
    response_gzip_bytes_p50: percentile(gzipSizes, 0.5),
    response_gzip_bytes_p95: percentile(gzipSizes, 0.95),
    response_gzip_bytes_max: gzipSizes.length ? Math.max(...gzipSizes) : null,
    total_rows_read: readMetas.length ? readValues.reduce((a, b) => a + b, 0) : null,
    mean_rows_read: readMetas.length ? Number((readValues.reduce((a, b) => a + b, 0) / readMetas.length).toFixed(3)) : null,
    max_rows_read: readMetas.length ? Math.max(...readValues) : null,
    total_rows_written: writeMetas.length ? writeValues.reduce((a, b) => a + b, 0) : null,
    max_rows_written: writeMetas.length ? Math.max(...writeValues) : null,
    meta_available_reads: readMetas.length,
    meta_available_writes: writeMetas.length,
  };
}
await writeFile(outputPath, JSON.stringify(records, null, 2) + "\n");
console.log(JSON.stringify(records.summary, null, 2));
console.log(`Saved ${outputPath.pathname}`);
