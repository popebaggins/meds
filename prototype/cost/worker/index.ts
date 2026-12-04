interface D1Meta {
  rows_read?: number;
  rows_written?: number;
  duration?: number;
  [key: string]: unknown;
}

interface D1Result<T> {
  results: T[];
  meta: D1Meta;
}

interface D1Statement<T> {
  bind(...values: unknown[]): D1Statement<T>;
  all(): Promise<D1Result<T>>;
}

interface D1Database {
  prepare<T = Record<string, unknown>>(query: string): D1Statement<T>;
}

interface Env {
  DB: D1Database;
}

interface SearchRow {
  id: string;
  label: string;
  type: string;
}

interface NeighborRow {
  src: string;
  dst: string;
  kind: string;
  weight: number;
  src_name: string;
  neighbor_id: string;
  neighbor_type: string;
  neighbor_label: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/api/search") {
      const q = (url.searchParams.get("q") || "").trim();
      const terms = q.match(/[\p{L}\p{N}]+/gu) || [];
      if (!terms.length) {
        return Response.json({ query: q, results: [], meta: { rows_read: 0, rows_written: 0, duration: 0 } });
      }
      const match = terms.map((term) => `"${term.replaceAll('"', '""')}"*`).join(" AND ");
      const result = await env.DB.prepare<SearchRow>(
        "SELECT id, label, type FROM node_search WHERE node_search MATCH ? ORDER BY bm25(node_search) LIMIT 20",
      ).bind(match).all();
      return Response.json({ query: q, results: result.results, meta: result.meta });
    }

    const nodeMatch = url.pathname.match(/^\/api\/node\/([^/]+)\/neighbors$/);
    if (request.method === "GET" && nodeMatch) {
      const id = decodeURIComponent(nodeMatch[1]);
      const requested = Number.parseInt(url.searchParams.get("limit") || "50", 10);
      const limit = Number.isFinite(requested) ? Math.max(1, Math.min(50, requested)) : 50;
      const result = await env.DB.prepare<NeighborRow>(`
        SELECT e.src, e.dst, e.kind, e.weight, e.src_name,
               n.id AS neighbor_id, n.type AS neighbor_type, n.label AS neighbor_label
        FROM edges AS e
        JOIN nodes AS n ON n.id = CASE WHEN e.src = ? THEN e.dst ELSE e.src END
        WHERE e.src = ? OR e.dst = ?
        ORDER BY e.weight DESC, n.label COLLATE NOCASE ASC
        LIMIT ?
      `).bind(id, id, id, limit).all();
      const nodes = [...new Map(result.results.map((row) => [row.neighbor_id, {
        id: row.neighbor_id,
        type: row.neighbor_type,
        label: row.neighbor_label,
      }])).values()];
      const edges = result.results.map(({ src, dst, kind, weight, src_name }) => ({
        src, dst, kind, weight, src_name,
      }));
      return Response.json({ id, nodes, edges, meta: result.meta });
    }

    return new Response("Not found", { status: 404 });
  },
};
