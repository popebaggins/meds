interface D1Result<T> {
  results: T[];
}

interface D1Statement<T> {
  bind(...values: unknown[]): D1Statement<T>;
  all(): Promise<D1Result<T>>;
}

interface D1Database {
  prepare<T>(query: string): D1Statement<T>;
}

interface Env {
  DB: D1Database;
  ASSETS: { fetch(request: Request): Promise<Response> };
}

interface SearchRow {
  id: string;
  type: "drug";
  label: string;
}

interface NeighborRow {
  src: string;
  dst: string;
  kind: "effect" | "condition";
  weight: number;
  src_name: string;
  boxed_warning: number;
  neighbor_type: "drug" | "effect";
  neighbor_label: string;
}

interface NodeRow {
  id: string;
  type: "drug" | "effect";
  label: string;
}

const CACHE_CONTROL = "public, max-age=3600, s-maxage=86400";
const PAGES: Record<string, string> = { "/disclaimer": "/disclaimer.html", "/stats": "/stats.html" };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

async function cachedJson(request: Request, body: unknown): Promise<Response> {
  const text = JSON.stringify(body);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  const tag = `"${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}"`;
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": CACHE_CONTROL,
    ETag: tag,
  });
  const matches = (request.headers.get("If-None-Match") ?? "")
    .split(",")
    .map((value) => value.trim())
    .some((value) => value === "*" || value.replace(/^W\//, "") === tag);

  return matches
    ? new Response(null, { status: 304, headers })
    : new Response(text, { status: 200, headers });
}

function searchExpression(query: string): string | null {
  const terms = query.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (terms.length === 0) return null;
  return terms.map((term) => `label : "${term.replaceAll('"', '""')}"*`).join(" AND ");
}

async function handleSearch(request: Request, env: Env, url: URL): Promise<Response> {
  const query = (url.searchParams.get("q") ?? "").trim();
  const expression = searchExpression(query);
  const prefix = `${query.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
  const rows = expression
    ? await env.DB.prepare<SearchRow>(`
        SELECT s.id, n.type, n.label
        FROM node_search AS s
        JOIN nodes AS n ON n.id = s.id
        WHERE node_search MATCH ? AND n.type = 'drug'
          AND n.label LIKE ? ESCAPE '\\'
        ORDER BY n.label COLLATE NOCASE, n.id
        LIMIT 10
      `).bind(expression, prefix).all()
    : { results: [] as SearchRow[] };

  return cachedJson(request, { results: rows.results });
}

async function handleNode(request: Request, env: Env, id: string): Promise<Response> {
  const result = await env.DB.prepare<NodeRow>("SELECT id, type, label FROM nodes WHERE id = ?").bind(id).all();
  return cachedJson(request, { node: result.results[0] ?? null });
}

async function handleNeighbors(request: Request, env: Env, url: URL, id: string): Promise<Response> {
  const parsedLimit = Number.parseInt(url.searchParams.get("limit") ?? "50", 10);
  const limit = Number.isFinite(parsedLimit) ? Math.max(1, Math.min(50, parsedLimit)) : 50;
  const parsedOffset = Number.parseInt(url.searchParams.get("offset") ?? "0", 10);
  const offset = Number.isFinite(parsedOffset) ? Math.max(0, parsedOffset) : 0;
  // Fetch one extra row to detect more pages without a second COUNT query.
  const result = await env.DB.prepare<NeighborRow>(`
    SELECT e.src, e.dst, e.kind, e.weight, e.src_name, e.boxed_warning,
           n.type AS neighbor_type, n.label AS neighbor_label
    FROM edges AS e
    JOIN nodes AS n ON n.id = e.dst
    WHERE e.src = ? AND e.kind IN ('effect', 'condition')
    ORDER BY e.weight DESC, n.label COLLATE NOCASE ASC, n.id ASC
    LIMIT ? OFFSET ?
  `).bind(id, limit + 1, offset).all();

  const hasMore = result.results.length > limit;
  const page = hasMore ? result.results.slice(0, limit) : result.results;

  const body = {
    nodes: page.map((row) => ({
      id: row.dst,
      type: row.neighbor_type,
      label: row.neighbor_label,
    })),
    edges: page.map(({ src, dst, kind, weight, src_name, boxed_warning }) => ({
      src,
      dst,
      kind,
      weight,
      src_name,
      boxed_warning: Boolean(boxed_warning),
    })),
    has_more: hasMore,
  };
  return cachedJson(request, body);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/") && request.method !== "GET") {
      return json({ error: "Method not allowed" }, 405);
    }
    if (request.method === "GET" && url.pathname === "/api/search") {
      return handleSearch(request, env, url);
    }

    const nodeMatch = url.pathname.match(/^\/api\/node\/([^/]+)(\/neighbors)?$/);
    if (request.method === "GET" && nodeMatch) {
      let id: string;
      try {
        id = decodeURIComponent(nodeMatch[1]);
      } catch {
        return json({ error: "Invalid node id" }, 400);
      }
      return nodeMatch[2] ? handleNeighbors(request, env, url, id) : handleNode(request, env, id);
    }

    if (url.pathname.startsWith("/api/")) return json({ error: "Not found" }, 404);
    const page = PAGES[url.pathname];
    if (request.method === "GET" && page) {
      return env.ASSETS.fetch(new Request(new URL(page, request.url), {
        method: request.method,
        headers: request.headers,
      }));
    }
    return env.ASSETS.fetch(request);
  },
};
