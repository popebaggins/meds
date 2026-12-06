import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index";
import schema from "../db/schema.sql?raw";

const assets = { fetch: async (request: Request) => new Response(new URL(request.url).pathname) };
const drugId = "drug:metformin";
const conditionEffectId = "effect:01";

async function resetDatabase() {
  for (const table of ["node_search", "edges", "nodes"]) {
    await env.DB.prepare(`DROP TABLE IF EXISTS ${table}`).run();
  }
  for (const statement of schema.split(";").map((part) => part.trim()).filter(Boolean)) {
    await env.DB.prepare(statement).run();
  }

  const statements = [
    ["drug:metformin", "drug", "metformin"],
    ["drug:metformin-xr", "drug", "metformin extended release"],
    ["drug:metoprolol", "drug", "metoprolol"],
    ["effect:metformin", "effect", "metformin-related label term"],
    ...Array.from({ length: 60 }, (_, index) => [
      `effect:${String(index + 1).padStart(2, "0")}`,
      "effect",
      `Effect ${String(index + 1).padStart(2, "0")}`,
    ]),
  ];
  await env.DB.batch(statements.map(([id, type, label]) =>
    env.DB.prepare("INSERT INTO nodes (id, type, label) VALUES (?, ?, ?)").bind(id, type, label),
  ));
  await env.DB.batch(statements.filter(([, type]) => type === "drug").map(([id, , label]) =>
    env.DB.prepare("INSERT INTO node_search (id, label, type) VALUES (?, ?, 'drug')").bind(id, label),
  ));
  await env.DB.batch(Array.from({ length: 60 }, (_, index) =>
    env.DB.prepare(
      "INSERT INTO edges (src, dst, kind, weight, src_name, boxed_warning) VALUES (?, ?, 'effect', ?, 'OnSIDES', ?)",
    ).bind(drugId, `effect:${String(index + 1).padStart(2, "0")}`, index + 1, index === 59 ? 1 : 0),
  ));

  await env.DB.prepare(
    "INSERT INTO edges (src, dst, kind, weight, src_name, boxed_warning) VALUES (?, ?, 'condition', 1, 'MED-RT', 0)",
  ).bind(conditionEffectId, "drug:metoprolol").run();
}

async function call(path: string, headers?: HeadersInit) {
  return worker.fetch(new Request(`https://meds-graph.test${path}`, { headers }), {
    DB: env.DB,
    ASSETS: assets,
  });
}

beforeEach(resetDatabase);

describe("static disclaimer route", () => {
  it("serves the static disclaimer page at /disclaimer", async () => {
    const response = await call("/disclaimer");
    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe("/disclaimer.html");
  });

  it("serves the static stats page at /stats", async () => {
    const response = await call("/stats");
    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe("/stats.html");
  });
});

describe("GET /api/node/:id", () => {
  it("returns the node's id, type and label from the data, with an ETag", async () => {
    const response = await call(`/api/node/${encodeURIComponent(drugId)}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("ETag")).toBeTruthy();
    await expect(response.json()).resolves.toEqual({ node: { id: drugId, type: "drug", label: "metformin" } });
  });

  it("returns null with 200 for an unknown id", async () => {
    const response = await call("/api/node/drug%3Amissing");
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ node: null });
  });
});

describe("GET /api/search", () => {
  it("returns drug names by prefix and excludes effects", async () => {
    const response = await call("/api/search?q=metf");
    const body = await response.json() as { results: Array<{ id: string; type: string; label: string }> };

    expect(response.status).toBe(200);
    expect(body.results.map((item) => item.label)).toEqual(["metformin", "metformin extended release"]);
    expect(body.results.every((item) => item.type === "drug")).toBe(true);
  });

  it("matches the beginning of the complete drug label", async () => {
    const response = await call("/api/search?q=extended");
    const body = await response.json() as { results: unknown[] };
    expect(body.results).toEqual([]);
  });

  it("returns at most ten matches", async () => {
    await env.DB.batch(Array.from({ length: 12 }, (_, index) => {
      const id = `drug:match-${index}`;
      return env.DB.prepare("INSERT INTO nodes (id, type, label) VALUES (?, 'drug', ?)").bind(id, `match ${index}`);
    }));
    await env.DB.batch(Array.from({ length: 12 }, (_, index) => {
      const id = `drug:match-${index}`;
      return env.DB.prepare("INSERT INTO node_search (id, label, type) VALUES (?, ?, 'drug')").bind(id, `match ${index}`);
    }));

    const response = await call("/api/search?q=match");
    const body = await response.json() as { results: unknown[] };
    expect(body.results).toHaveLength(10);
  });
});

describe("GET /api/node/:id/neighbors", () => {
  it("returns at most fifty neighbors ordered by weight and includes a source on every edge", async () => {
    const response = await call(`/api/node/${encodeURIComponent(drugId)}/neighbors?limit=60`);
    const body = await response.json() as {
      nodes: unknown[];
      edges: Array<{ weight: number; src_name: string; boxed_warning: boolean }>;
    };

    expect(response.status).toBe(200);
    expect(body.nodes).toHaveLength(50);
    expect(body.edges).toHaveLength(50);
    expect(body.edges.map((edge) => edge.weight)).toEqual(
      [...body.edges.map((edge) => edge.weight)].sort((a, b) => b - a),
    );
    expect(body.edges.every((edge) => edge.src_name === "OnSIDES")).toBe(true);
    expect(body.edges.every((edge) => typeof edge.boxed_warning === "boolean")).toBe(true);
    expect(body.edges.some((edge) => edge.boxed_warning)).toBe(true);
  });

  it("caps a limit above fifty", async () => {
    const response = await call(`/api/node/${encodeURIComponent(drugId)}/neighbors?limit=5000`);
    const body = await response.json() as { nodes: unknown[] };
    expect(body.nodes).toHaveLength(50);
  });

  it("reports has_more when a page does not reach the end, for show-more paging", async () => {
    const response = await call(`/api/node/${encodeURIComponent(drugId)}/neighbors?limit=50`);
    const body = await response.json() as { nodes: unknown[]; has_more: boolean };
    expect(body.nodes).toHaveLength(50);
    expect(body.has_more).toBe(true);
  });

  it("returns the next page with offset, and has_more false once exhausted", async () => {
    const response = await call(`/api/node/${encodeURIComponent(drugId)}/neighbors?limit=50&offset=50`);
    const body = await response.json() as { nodes: Array<{ id: string }>; has_more: boolean };
    expect(body.nodes).toHaveLength(10);
    expect(body.has_more).toBe(false);

    const firstPage = await call(`/api/node/${encodeURIComponent(drugId)}/neighbors?limit=50&offset=0`);
    const firstBody = await firstPage.json() as { nodes: Array<{ id: string }> };
    const firstIds = new Set(firstBody.nodes.map((node) => node.id));
    expect(body.nodes.every((node) => !firstIds.has(node.id))).toBe(true);
  });

  it("returns a 304 for a matching ETag", async () => {
    const first = await call(`/api/node/${encodeURIComponent(drugId)}/neighbors?limit=3`);
    const etag = first.headers.get("ETag");
    expect(etag).toBeTruthy();
    expect(first.headers.get("Cache-Control")).toContain("max-age");

    const second = await call(`/api/node/${encodeURIComponent(drugId)}/neighbors?limit=3`, {
      "If-None-Match": etag!,
    });
    expect(second.status).toBe(304);
    expect(second.headers.get("ETag")).toBe(etag);
  });

  it("returns an empty result with 200 for an unknown id", async () => {
    const response = await call("/api/node/drug%3Amissing/neighbors");
    const body = await response.json() as { nodes: unknown[]; edges: unknown[] };
    expect(response.status).toBe(200);
    expect(body.nodes).toEqual([]);
    expect(body.edges).toEqual([]);
  });

  it("returns drugs listed for a condition when the node is an effect, sourced from MED-RT", async () => {
    const response = await call(`/api/node/${encodeURIComponent(conditionEffectId)}/neighbors`);
    const body = await response.json() as {
      nodes: Array<{ id: string; type: string; label: string }>;
      edges: Array<{ src: string; dst: string; kind: string; src_name: string }>;
    };

    expect(response.status).toBe(200);
    expect(body.nodes).toEqual([{ id: "drug:metoprolol", type: "drug", label: "metoprolol" }]);
    expect(body.edges).toEqual([{
      src: conditionEffectId,
      dst: "drug:metoprolol",
      kind: "condition",
      weight: 1,
      src_name: "MED-RT",
      boxed_warning: false,
    }]);
  });
});
